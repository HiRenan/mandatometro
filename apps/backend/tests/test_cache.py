"""O que a CDN da Vercel pode guardar da API, pela entrada que a Vercel carrega."""

import importlib
import re
import runpy
from datetime import date
from pathlib import Path

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute, iter_route_contexts
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from mandatometro import db
from mandatometro.api.cache import CacheDasLeituras
from mandatometro.config import config
from mandatometro.db.modelos import Fonte, Mandato, Parlamentar, Votacao, Voto

BACKEND = Path(__file__).resolve().parents[1]
NA_CDN = "Vercel-CDN-Cache-Control"
METODOS = ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
# Escrita à mão, e não importada: uma rota só entra no cache quando alguém muda os dois lados.
PODE_GUARDAR = {
    "/parlamentares",
    "/parlamentares/{id}",
    "/parlamentares/{id}/patrimonio",
    "/parlamentares/{id}/votos",
    "/temas",
    "/votacoes/{id}",
}


@pytest.fixture(scope="module")
def entrada():
    """Um app novo: o dos outros testes fica como no Docker e no `pnpm dev`, sem o cache."""
    importlib.reload(importlib.import_module("mandatometro.api.app"))
    return runpy.run_path(str(BACKEND / "app.py"))["app"]


@pytest.fixture
def cliente(entrada, sessao, monkeypatch):
    conexao = sessao.connection()
    monkeypatch.setattr(db, "engine", lambda: conexao)
    monkeypatch.setattr("mandatometro.api.parlamentares.sessao_de_leitura_repetivel", db.sessao)
    return TestClient(entrada)


def _sem_cache(resposta):
    return NA_CDN not in resposta.headers and resposta.headers["Cache-Control"] == "no-store"


def test_rota_fora_da_lista_nunca_ganha_cache_nem_com_sucesso(entrada, monkeypatch):
    """Toda rota da API, inclusive as ocultas, responde 200 a todo método."""

    async def responder(_rota, scope, receive, send):
        await JSONResponse({})(scope, receive, send)

    monkeypatch.setattr(APIRoute, "handle", responder)
    monkeypatch.setattr("mandatometro.api.painel.exigir_administradora", lambda _sessao: None)
    cliente = TestClient(entrada)
    percorridas, guardadas = set(), set()
    for rota in iter_route_contexts(entrada.routes):
        for metodo in METODOS:
            resposta = cliente.request(metodo, re.sub(r"{\w+}", "1", rota.path_format))
            if isinstance(rota.original_route, APIRoute):
                assert resposta.status_code == 200, (metodo, rota.path_format)
                percorridas.add(rota.path_format)
            if NA_CDN in resposta.headers:
                guardadas.add((metodo, rota.path_format))
    assert percorridas >= set(entrada.openapi()["paths"]) | PODE_GUARDAR
    assert guardadas == {("GET", caminho) for caminho in PODE_GUARDAR}


def test_rota_nova_parecida_com_uma_leitura_nasce_sem_cache():
    """O fim ou o começo do caminho é o de uma leitura pública, mas a resposta é de uma pessoa."""
    nova = APIRouter()
    nova.get("/temas")(lambda: {"tema": "o da pessoa"})
    contas = APIRouter(prefix="/contas")
    contas.include_router(nova)
    app = FastAPI()
    app.include_router(contas)
    app.get("/votacoes/{id}/anotacoes")(lambda: {"anotacao": "a da pessoa"})
    app.add_middleware(CacheDasLeituras)

    for caminho in ("/contas/temas", "/votacoes/1/anotacoes"):
        resposta = TestClient(app).get(caminho)
        assert resposta.status_code == 200, caminho
        assert NA_CDN not in resposta.headers, caminho


def test_leitura_com_sucesso_fica_dez_minutos_na_cdn_e_nada_no_navegador(cliente, sessao):
    fonte = Fonte(url="https://dadosabertos.camara.leg.br/api/v2/cadastro-ficticio")
    pessoa = Parlamentar(casa="camara", id_externo=900001, nome="Ágata Cedrolume", fonte=fonte)
    votacao = Votacao(
        casa="camara",
        id_externo="900001-1",
        data=date(2026, 11, 20),
        descricao="Votação do texto fictício.",
        resultado="aprovada",
        fonte=fonte,
    )
    sessao.add_all(
        [
            Mandato(parlamentar=pessoa, legislatura=57, uf="SC", em_exercicio=True, fonte=fonte),
            Voto(
                parlamentar=pessoa,
                votacao=votacao,
                valor="sim",
                valor_bruto="Sim",
                partido="PFA",
                uf="SC",
                fonte=fonte,
            ),
        ]
    )
    sessao.flush()

    for rota in sorted(PODE_GUARDAR):
        id_ = votacao.id if rota.startswith("/votacoes") else pessoa.id
        url = rota.replace("{id}", str(id_))
        resposta = cliente.get(url)
        assert resposta.status_code == 200, rota
        assert resposta.headers[NA_CDN] == "max-age=600", rota
        assert resposta.headers["Cache-Control"] == "public, max-age=0, must-revalidate", rota

        # A cópia vai para todo mundo: o visitante não pode mudar a resposta nem ganhar cookie.
        de_outra_pessoa = cliente.get(
            url, headers={"Authorization": "Bearer ficticio", "Cookie": "sessao_conta=ficticia"}
        )
        assert de_outra_pessoa.content == resposta.content, rota
        assert "Set-Cookie" not in resposta.headers, rota
        assert "Set-Cookie" not in de_outra_pessoa.headers, rota


@pytest.mark.parametrize("origem", [None, "do site", "https://outro.example"])
def test_copia_de_outra_origem_nunca_chega_ao_site(entrada, origem):
    """Sem o `Vary` em toda resposta, a cópia de um pedido sem origem chegaria ao navegador."""
    do_site = config().app_base_url
    if origem == "do site":
        origem = do_site
    resposta = TestClient(entrada).get("/temas", headers={"Origin": origem} if origem else {})
    assert NA_CDN in resposta.headers
    assert "Origin" in resposta.headers["Vary"]
    liberada = resposta.headers.get("Access-Control-Allow-Origin")
    assert liberada == (do_site if origem == do_site else None)


@pytest.mark.parametrize(
    ("url", "status"),
    [
        ("/parlamentares?uf=ZZ", 422),
        ("/parlamentares/abc", 422),
        ("/votacoes/0", 422),
        ("/parlamentares/2147483647", 404),
        ("/parlamentares/2147483647/patrimonio", 404),
        ("/parlamentares/2147483647/votos", 404),
        ("/votacoes/2147483647", 404),
    ],
)
def test_pedido_invalido_e_registro_que_nao_existe_saem_sem_cache(cliente, url, status):
    resposta = cliente.get(url)
    assert resposta.status_code == status
    assert _sem_cache(resposta)


@pytest.mark.parametrize("url", sorted(PODE_GUARDAR - {"/temas"}))
def test_banco_fora_do_ar_sai_sem_cache(entrada, monkeypatch, url):
    def banco_indisponivel():
        raise OperationalError("SELECT dado_ficticio", {}, RuntimeError("banco.interno.example"))

    monkeypatch.setattr(db, "engine", banco_indisponivel)
    resposta = TestClient(entrada).get(url.replace("{id}", "1"))
    assert resposta.status_code == 503
    assert _sem_cache(resposta)


def test_edicoes_continuam_lidas_do_banco_a_cada_pedido(cliente):
    resposta = cliente.get("/edicoes?limite=1")
    assert resposta.status_code == 200
    assert _sem_cache(resposta)
