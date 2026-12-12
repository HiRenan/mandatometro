"""Configuração da função, sem abrir conexão durante a importação."""

import importlib
import json
import runpy
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import pytest
import yaml
from pydantic import ValidationError
from sqlalchemy import create_engine, event, text
from sqlalchemy.pool import NullPool, QueuePool

import mandatometro.db as db
from mandatometro.avisos.limite import LimiteAtingido, consumir_cota
from mandatometro.config import Config, config

BACKEND = Path(__file__).resolve().parents[1]
URL_FICTICIA = (
    "postgresql://teste:senha-ficticia@banco.invalid/mandatometro"
    "?sslmode=require&channel_binding=require"
)


@pytest.fixture
def ambiente(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    db.engine.cache_clear()
    yield
    db.engine.cache_clear()


@pytest.mark.parametrize("destino", ["local", "VERCEL", "VERCEL_ENV", "GITHUB_ACTIONS"])
def test_arquivo_env_so_completa_o_ambiente_local(ambiente, monkeypatch, tmp_path, destino):
    for nome in ("VERCEL_ENV", "GITHUB_ACTIONS", "FIRECRAWL_API_KEY"):
        monkeypatch.delenv(nome, raising=False)
    pasta = tmp_path / "apps" / "backend"
    pasta.mkdir(parents=True)
    monkeypatch.chdir(pasta)
    (tmp_path / ".env").write_text(
        f"DATABASE_URL={URL_FICTICIA}\nFIRECRAWL_API_KEY=valor-local\n", encoding="utf-8"
    )
    if destino != "local":
        monkeypatch.setenv(destino, "production" if destino == "VERCEL_ENV" else "1")
    if destino in ("VERCEL", "VERCEL_ENV"):
        with pytest.raises(ValidationError, match="DATABASE_URL"):
            config.__wrapped__()
    monkeypatch.setenv("DATABASE_URL", URL_FICTICIA)
    conf = config.__wrapped__()
    assert conf.url_do_banco() == URL_FICTICIA
    assert (conf.firecrawl_api_key is not None) == (destino == "local")


def test_credenciais_ficam_fora_da_serializacao(ambiente):
    conf = Config(_env_file=None, database_url=URL_FICTICIA, inlabs_usuario="usuario-ficticio")
    for saida in (repr(conf), str(conf.model_dump()), conf.model_dump_json()):
        assert "senha-ficticia" not in saida
        assert "usuario-ficticio" not in saida


def test_modelo_de_ambiente_nao_contem_credenciais():
    exemplo = (BACKEND.parents[1] / ".env.example").read_text(encoding="utf-8").splitlines()
    for linha in exemplo:
        nome, _, valor = linha.partition("=")
        credencial = nome.startswith("DATABASE_URL") or nome.endswith(
            ("_PASSWORD", "_SENHA", "_API_KEY", "_CHAVE", "_USUARIO")
        )
        if credencial and valor.strip():
            pytest.fail(f"Deixe {nome} vazio no .env.example.")


def test_compose_exige_senha_e_publica_o_banco_so_no_computador():
    raiz = BACKEND.parents[1]
    servicos = yaml.safe_load((raiz / "docker-compose.yml").read_text(encoding="utf-8"))["services"]
    assert servicos["db"]["ports"] == ["127.0.0.1:5433:5432"]
    senha = servicos["db"]["environment"]["POSTGRES_PASSWORD"]
    assert senha.startswith("${POSTGRES_PASSWORD:?")
    assert servicos["api"]["environment"]["PGPASSWORD"] == senha
    exemplo = (raiz / ".env.example").read_text(encoding="utf-8").splitlines()
    assert "POSTGRES_PASSWORD=" in exemplo
    assert "DATABASE_URL=" in exemplo


@pytest.mark.parametrize("senha", [None, ""])
def test_banco_local_exige_senha_ao_abrir_conexao(ambiente, monkeypatch, senha):
    monkeypatch.delenv("POSTGRES_PASSWORD", raising=False)
    if senha is not None:
        monkeypatch.setenv("POSTGRES_PASSWORD", senha)
    monkeypatch.setattr(db, "config", lambda: Config(_env_file=None))
    with pytest.raises(ValueError, match="POSTGRES_PASSWORD"):
        db.engine()


def test_banco_local_preserva_senha_com_caracteres_especiais(ambiente, monkeypatch):
    senha = "exemplo:@/%?#"
    monkeypatch.setenv("POSTGRES_PASSWORD", senha)
    monkeypatch.setenv("POSTGRES_USER", "local")
    monkeypatch.setenv("POSTGRES_DB", "desenvolvimento")
    configuracao = Config(_env_file=None)
    monkeypatch.setattr(db, "config", lambda: configuracao)
    url = db.engine().url
    assert (url.host, url.port) == ("127.0.0.1", 5433)
    assert (url.username, url.database) == ("local", "desenvolvimento")
    assert url.password == senha
    assert senha not in repr(configuracao)


@pytest.mark.parametrize("url", [None, ""])
def test_vercel_sem_banco_falha_sem_revelar_configuracao(ambiente, monkeypatch, url):
    monkeypatch.setenv("VERCEL", "1")
    if url is not None:
        monkeypatch.setenv("DATABASE_URL", url)
    with pytest.raises(ValidationError) as erro:
        Config(_env_file=None, resend_api_key="chave-ficticia-nao-mostrar")
    assert "DATABASE_URL" in str(erro.value)
    assert "chave-ficticia-nao-mostrar" not in str(erro.value)


@pytest.mark.parametrize(
    "url",
    ["segredo-ficticio", "postgresql://banco.invalid:segredo-ficticio/db", "postgresql://"],
)
def test_url_invalida_na_vercel_nao_vaza_valores(ambiente, url):
    with pytest.raises(ValidationError) as erro:
        Config(_env_file=None, vercel=True, database_url=url)
    assert "DATABASE_URL" in str(erro.value)
    assert "segredo-ficticio" not in str(erro.value)


@pytest.mark.parametrize("na_vercel", [False, True])
@pytest.mark.parametrize("esquema", ["postgresql://", "postgresql+psycopg://"])
def test_pool_e_conexao_preservam_tls(ambiente, monkeypatch, na_vercel, esquema):
    configuracao = Config(
        _env_file=None,
        vercel=na_vercel,
        database_url=URL_FICTICIA.replace("postgresql://", esquema),
    )
    monkeypatch.setattr(db, "config", lambda: configuracao)
    engine = db.engine()
    assert engine.hide_parameters
    assert isinstance(engine.pool, NullPool if na_vercel else QueuePool)
    assert engine.dialect.driver == "psycopg"

    class ConexaoInterceptada(Exception):
        pass

    @event.listens_for(engine, "do_connect")
    def conferir_parametros(dialect, conn_rec, cargs, cparams):
        assert cparams["sslmode"] == "require"
        assert cparams["channel_binding"] == "require"
        if na_vercel:
            assert cparams["connect_timeout"] == 5
            assert cparams["prepare_threshold"] is None
        raise ConexaoInterceptada

    try:
        with pytest.raises(ConexaoInterceptada):
            engine.connect()
    finally:
        engine.dispose()


def test_entrada_da_vercel_importa_sem_migration_ou_conexao(monkeypatch):
    from alembic import command
    from sqlalchemy import Engine

    def proibido(*args, **kwargs):
        pytest.fail("A importação tentou acessar o banco.")

    monkeypatch.setattr(command, "upgrade", proibido)
    monkeypatch.setattr(Engine, "connect", proibido)
    modulo = importlib.import_module("mandatometro.api.app")
    importlib.reload(modulo)
    entrada = runpy.run_path(str(BACKEND / "app.py"))
    assert entrada["app"] is modulo.app
    assert "/newsletter/saida/{codigo_saida}" in entrada["app"].openapi()["paths"]


def test_vercel_instala_o_pacote_no_ambiente_da_funcao():
    configuracao = json.loads((BACKEND / "vercel.json").read_text(encoding="utf-8"))
    assert configuracao.get("installCommand") == "uv sync --active --locked --no-dev --no-editable"


def test_instancias_sem_pool_compartilham_a_cota(engine_de_teste):
    agora = datetime(2026, 11, 16, 14, 0, 12, tzinfo=UTC)
    with engine_de_teste.begin() as conexao:
        conexao.execute(text("delete from limite_inscricao"))
    engines = [
        create_engine(
            engine_de_teste.url,
            poolclass=NullPool,
            connect_args={"connect_timeout": 5, "prepare_threshold": None},
        )
        for _ in range(8)
    ]

    def tentar(numero):
        try:
            consumir_cota(engines[numero % len(engines)], 7, agora=agora)
            return True
        except LimiteAtingido:
            return False

    try:
        with ThreadPoolExecutor(max_workers=8) as executor:
            assert sum(executor.map(tentar, range(35))) == 7
    finally:
        for engine in engines:
            engine.dispose()
        with engine_de_teste.begin() as conexao:
            conexao.execute(text("delete from limite_inscricao"))
