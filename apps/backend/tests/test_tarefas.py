"""Os jobs pulam sem configuração inicial e nunca imprimem a falha bruta."""

import json
import logging
import runpy
import sys
from contextlib import nullcontext
from datetime import UTC, date, datetime
from functools import partial
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy.orm import Session

from mandatometro.coleta.tipos import ResumoColeta
from mandatometro.db.modelos import Edicao, Fonte, ItemEdicao

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "tarefas.py"


@pytest.fixture
def tarefa(monkeypatch, tmp_path):
    for nome in (
        "DATABASE_URL",
        "GITHUB_EVENT_NAME",
        "COLETA_INICIO",
        "COLETA_FIM",
        "AGENDA_SABADO_ATIVA",
        "AGENDA_REFAZER",
    ):
        monkeypatch.delenv(nome, raising=False)
    monkeypatch.setenv("GITHUB_OUTPUT", str(tmp_path / "saida"))
    return runpy.run_path(str(SCRIPT))["main"]


def test_migration_automatica_sem_segredo_pula(tarefa, monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "push")
    assert tarefa(["preparar-migration"]) == 0
    assert (tmp_path / "saida").read_text() == "executar=false\n"
    assert "não executada" in capsys.readouterr().out


def test_migration_configurada_e_liberada_sem_expor_url(tarefa, monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "push")
    monkeypatch.setenv("DATABASE_URL", "postgresql://ficticio:segredo@banco.invalid/db")
    assert tarefa(["preparar-migration"]) == 0
    assert (tmp_path / "saida").read_text() == "executar=true\n"
    assert "segredo" not in capsys.readouterr().out


def test_migration_manual_sem_segredo_falha(tarefa, monkeypatch):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    assert tarefa(["preparar-migration"]) == 2


@pytest.mark.parametrize("operacao", [["migrar"], ["coletar", "camara"]])
def test_execucao_sem_banco_nao_usa_padrao_local(tarefa, monkeypatch, operacao):
    monkeypatch.setattr("mandatometro.cli.main", lambda *_: pytest.fail("executou CLI"))
    monkeypatch.setattr("alembic.command.upgrade", lambda *_: pytest.fail("migrou"))
    assert tarefa(operacao) == 2


@pytest.mark.parametrize("casa", ["camara", "senado"])
@pytest.mark.parametrize("codigo", [0, 1, 2])
def test_coleta_preserva_codigo_e_datas(tarefa, monkeypatch, casa, codigo):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("COLETA_INICIO", "2026-11-09")
    monkeypatch.setenv("COLETA_FIM", "2026-11-15")
    recebidos = []

    def executar(argv):
        recebidos.extend(argv)
        return codigo

    monkeypatch.setattr("mandatometro.cli.main", executar)
    assert tarefa(["coletar", casa]) == codigo
    assert recebidos == ["coleta", casa, "--inicio", "2026-11-09", "--fim", "2026-11-15"]


@pytest.mark.parametrize(
    "codigo,conferencias,esperado",
    [(0, [True], 0), (0, [False, True], 0), (0, [False, False], 1), (1, [], 1)],
)
def test_agenda_repete_so_divergencia_uma_vez(tarefa, monkeypatch, codigo, conferencias, esperado):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    monkeypatch.setenv("ULTIMA_AGENDA", "")
    chamadas, esperas = [], []
    resultados = iter(conferencias)

    def executar(args):
        chamadas.append(args)
        print(json.dumps({"votacoes": 0, "votos": 0}))
        return codigo

    monkeypatch.setattr("mandatometro.cli.main", executar)
    monkeypatch.setattr("mandatometro.db.sessao_de_leitura_repetivel", nullcontext)
    monkeypatch.setattr("mandatometro.coleta.integridade.conferir", lambda *args: next(resultados))
    monkeypatch.setattr("time.sleep", esperas.append)
    assert tarefa(["coletar", "camara"]) == esperado
    assert len(chamadas) == max(1, len(conferencias))
    assert esperas == ([120] if len(chamadas) == 2 else [])
    assert chamadas[0] == chamadas[-1]


def test_agenda_cancelada_deixa_no_log_o_progresso_da_camara(tarefa, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    monkeypatch.setenv("ULTIMA_AGENDA", "2026-12-16T17:14:35Z")
    linha = "Câmara: 50 de 948 votações (48 gravadas, 2 indisponíveis, 0 com falha, 0 votos)"

    def coletar(inicio, fim, **kwargs):
        kwargs["progresso"](linha)
        # O Actions interrompe o processo quando o job passa do limite.
        raise KeyboardInterrupt

    monkeypatch.setattr("mandatometro.coleta.camara.coletar", coletar)
    anterior = logging.root.manager.disable
    with pytest.raises(KeyboardInterrupt):
        tarefa(["coletar", "camara"])

    assert logging.root.manager.disable == anterior
    saida = capsys.readouterr()
    # O resumo do stdout só sai no fim; o progresso no stderr chega ao log antes do corte.
    assert (saida.out, saida.err) == ("", linha + "\n")


def test_coleta_sem_datas_usa_a_janela_existente(tarefa, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    recebidos = []
    monkeypatch.setattr("mandatometro.cli.main", lambda args: recebidos.extend(args))
    assert tarefa(["coletar", "senado"]) == 0
    assert recebidos == ["coleta", "senado"]


@pytest.mark.parametrize("casa", ["camara", "senado"])
@pytest.mark.parametrize("modo", ["--somente-videos", "--somente-temas"])
def test_coleta_manual_chama_o_cli_com_o_modo_de_preenchimento_e_as_datas(
    tarefa, monkeypatch, casa, modo
):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    monkeypatch.setenv("COLETA_INICIO", "2026-11-09")
    monkeypatch.setenv("COLETA_FIM", "2026-11-15")
    recebidos = []
    monkeypatch.setattr("mandatometro.cli.main", lambda args: recebidos.extend(args))

    assert tarefa(["coletar", casa, modo]) == 0
    assert recebidos == [
        "coleta",
        casa,
        modo,
        "--inicio",
        "2026-11-09",
        "--fim",
        "2026-11-15",
    ]


def test_coleta_manual_recusa_os_dois_modos_de_preenchimento(tarefa, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    assert tarefa(["coletar", "camara", "--somente-videos", "--somente-temas"]) == 2


@pytest.mark.parametrize("casa", ["camara", "senado"])
@pytest.mark.parametrize("completa", [True, False])
def test_coleta_no_actions_mostra_so_o_resumo(tarefa, monkeypatch, capsys, caplog, casa, completa):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")

    def coletar(inicio, fim, **kwargs):
        logging.getLogger(f"mandatometro.coleta.{casa}").warning("Aviso da coleta.")
        logging.getLogger("httpx2").info("GET /senador/990001/mandatos.json")
        return ResumoColeta(casa, inicio, fim, completa=completa)

    monkeypatch.setattr(f"mandatometro.coleta.{casa}.coletar", coletar)
    anterior = logging.root.manager.disable
    with caplog.at_level(logging.INFO):
        assert tarefa(["coletar", casa]) == (0 if completa else 1)
    assert logging.root.manager.disable == anterior
    saida = capsys.readouterr()
    assert len(saida.out.splitlines()) == 1
    resumo = json.loads(saida.out)
    assert resumo["casa"] == casa
    assert resumo["completa"] == completa
    assert saida.err == ""
    assert caplog.records == []


@pytest.mark.parametrize("inicio,fim", [("invalido", "2026-11-15"), ("2026-11-09", "")])
def test_datas_invalidas_param_antes_da_coleta(tarefa, monkeypatch, inicio, fim, capsys):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("COLETA_INICIO", inicio)
    monkeypatch.setenv("COLETA_FIM", fim)
    monkeypatch.setattr("mandatometro.cli.main", lambda *_: pytest.fail("executou CLI"))
    assert tarefa(["coletar", "camara"]) == 2
    assert "invalido" not in capsys.readouterr().out


@pytest.mark.parametrize("operacao", [["migrar"], ["coletar", "senado"]])
def test_erro_inesperado_falha_sem_segredos(tarefa, monkeypatch, operacao, capsys):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")

    def falhar(*args, **kwargs):
        raise RuntimeError("segredo-ficticio-nao-mostrar")

    monkeypatch.setattr("mandatometro.cli.main", falhar)
    monkeypatch.setattr("alembic.command.upgrade", falhar)
    anterior = logging.root.manager.disable
    assert tarefa(operacao) == 1
    assert logging.root.manager.disable == anterior
    saida = capsys.readouterr()
    assert "segredo-ficticio-nao-mostrar" not in saida.out + saida.err
    assert "Traceback" not in saida.out + saida.err


def test_migration_usa_head_e_configuracao_do_projeto(tarefa, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    chamadas = []
    monkeypatch.setattr("alembic.command.upgrade", lambda *args: chamadas.append(args))
    assert tarefa(["migrar"]) == 0
    configuracao, revisao = chamadas[0]
    assert revisao == "head"
    assert Path(configuracao.toml_file_name) == SCRIPT.parents[1] / "pyproject.toml"


@pytest.mark.parametrize(
    "evento,momento,datas,esperado",
    [
        ("schedule", (21, 7), ("", ""), ("2026-11-14", "2026-11-20")),
        # A fila pode adiar a execução até domingo.
        ("schedule", (22, 7), ("", ""), ("2026-11-14", "2026-11-20")),
        # Domingo em UTC ainda é sábado em Brasília.
        ("workflow_dispatch", (22, 1), ("", ""), ("2026-11-14", "2026-11-20")),
        ("workflow_dispatch", (22, 7), ("", ""), ("2026-11-15", "2026-11-21")),
        (
            "workflow_dispatch",
            (22, 7),
            ("2026-11-07", "2026-11-13"),
            ("2026-11-07", "2026-11-13"),
        ),
    ],
)
def test_agenda_usa_o_mesmo_periodo_na_ordem_e_sem_refazer(
    tarefa, monkeypatch, capsys, evento, momento, datas, esperado
):
    dia, hora = momento

    class Relogio:
        @staticmethod
        def now(fuso):
            assert fuso.key == "America/Sao_Paulo"
            return datetime(2026, 11, dia, hora, tzinfo=UTC).astimezone(fuso)

    monkeypatch.setitem(tarefa.__globals__, "datetime", Relogio)
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", evento)
    monkeypatch.setenv("AGENDA_SABADO_ATIVA", "true")
    monkeypatch.setenv("COLETA_INICIO", datas[0])
    monkeypatch.setenv("COLETA_FIM", datas[1])
    comandos = []

    def executar(argv):
        comandos.append(argv)
        print("{}")

    monkeypatch.setattr("mandatometro.cli.main", executar)

    assert tarefa(["agenda"]) == 0
    periodo = ["--inicio", esperado[0], "--fim", esperado[1]]
    assert comandos == [
        ["coleta", "legislacao", *periodo],
        ["coleta", "destaques", *periodo],
        ["edicao", "rascunho", *periodo],
    ]
    saida = capsys.readouterr()
    assert [json.loads(linha) for linha in saida.out.splitlines()] == [
        {"etapa": etapa, "codigo": 0} for etapa in ("legislacao", "destaques", "rascunho")
    ]
    assert saida.err == ""


@pytest.mark.parametrize(
    "evento,refazer,falha,refaz,ignorado",
    [
        ("workflow_dispatch", "true", None, True, False),
        ("workflow_dispatch", "true", "legislacao", False, True),
        ("workflow_dispatch", "true", "destaques", False, True),
        ("schedule", "true", None, False, False),
        ("push", "true", None, False, False),
        ("workflow_dispatch", "", None, False, False),
        ("workflow_dispatch", "false", None, False, False),
        ("workflow_dispatch", "True", None, False, False),
        ("workflow_dispatch", "1", None, False, False),
    ],
)
def test_agenda_refaz_so_no_manual_com_as_duas_coletas_completas(
    tarefa, monkeypatch, capsys, evento, refazer, falha, refaz, ignorado
):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", evento)
    monkeypatch.setenv("AGENDA_SABADO_ATIVA", "true")
    monkeypatch.setenv("AGENDA_REFAZER", refazer)
    monkeypatch.setenv("COLETA_INICIO", "2026-11-14")
    monkeypatch.setenv("COLETA_FIM", "2026-11-20")
    comandos = []

    def executar(argv):
        comandos.append(argv)
        print("{}")
        return int(argv[1] == falha)

    monkeypatch.setattr("mandatometro.cli.main", executar)

    assert tarefa(["agenda"]) == int(falha is not None)
    periodo = ["--inicio", "2026-11-14", "--fim", "2026-11-20"]
    rascunho = ["edicao", "rascunho", *periodo]
    if refaz:
        rascunho.append("--refazer")
    assert comandos == [
        ["coleta", "legislacao", *periodo],
        ["coleta", "destaques", *periodo],
        rascunho,
    ]
    saida = capsys.readouterr()
    legislacao, destaques, resumo = map(json.loads, saida.out.splitlines())
    assert legislacao == {"etapa": "legislacao", "codigo": int(falha == "legislacao")}
    assert destaques == {"etapa": "destaques", "codigo": int(falha == "destaques")}
    esperado = {"etapa": "rascunho", "codigo": 0}
    if ignorado:
        esperado["refazer_ignorado"] = "coleta_incompleta"
    assert resumo == esperado
    assert saida.err == ""


def test_agenda_com_refazer_preserva_edicao_publicada(tarefa, monkeypatch, capsys, sessao):
    from mandatometro.cli import main as cli
    from mandatometro.ia import cli as edicao_cli

    publicada_em = datetime(2026, 11, 21, tzinfo=UTC)
    edicao = Edicao(
        titulo="Edição fictícia",
        inicio=date(2026, 11, 14),
        fim=date(2026, 11, 20),
        estado="publicada",
        publicada_em=publicada_em,
        itens=[
            ItemEdicao(
                ordem=1,
                titulo="Item fictício",
                texto="Texto fictício revisado.",
                fonte=Fonte(url="https://example.com/fonte", coletado_em=publicada_em),
            )
        ],
    )
    sessao.add(edicao)
    sessao.flush()
    edicao_id = edicao.id
    itens = [(item.id, item.texto) for item in edicao.itens]

    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    monkeypatch.setenv("AGENDA_REFAZER", "true")
    monkeypatch.setenv("COLETA_INICIO", edicao.inicio.isoformat())
    monkeypatch.setenv("COLETA_FIM", edicao.fim.isoformat())
    monkeypatch.setattr(edicao_cli, "config", lambda: SimpleNamespace(llm_provider=None))
    monkeypatch.setattr(
        edicao_cli,
        "sessao_do_banco",
        partial(Session, bind=sessao.connection(), join_transaction_mode="create_savepoint"),
    )
    comandos_edicao = []

    def executar(argv):
        if argv[0] == "coleta":
            print('{"completa": true}')
            return 0
        comandos_edicao.append(argv)
        return cli(argv)

    monkeypatch.setattr("mandatometro.cli.main", executar)

    assert tarefa(["agenda"]) == 0
    saida = capsys.readouterr()
    rascunho = json.loads(saida.out.splitlines()[-1])
    assert (rascunho["situacao"], rascunho["edicao_id"]) == ("ja_publicada", edicao_id)
    sessao.expire_all()
    assert (edicao.estado, edicao.publicada_em, edicao.titulo) == (
        "publicada",
        publicada_em,
        "Edição fictícia",
    )
    assert [(item.id, item.texto) for item in edicao.itens] == itens
    assert len(comandos_edicao) == 1 and "--refazer" in comandos_edicao[0]


@pytest.mark.parametrize("ativo", ["", "false", "TRUE", "true "])
def test_agenda_automatica_exige_true_literal(tarefa, monkeypatch, capsys, ativo):
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setenv("AGENDA_SABADO_ATIVA", ativo)
    monkeypatch.setattr("mandatometro.cli.main", lambda _: pytest.fail("executou CLI"))

    assert tarefa(["agenda"]) == 0
    assert capsys.readouterr() == ("", "")


@pytest.mark.parametrize(
    "banco,inicio,fim",
    [
        ("", "", ""),
        ("banco-ficticio", "valor-reservado", "2026-11-20"),
        ("banco-ficticio", "2026-11-14", ""),
        ("banco-ficticio", "", "2026-11-20"),
        ("banco-ficticio", "2026-11-20", "2026-11-14"),
    ],
)
def test_agenda_valida_banco_e_periodo_antes_dos_comandos(
    tarefa, monkeypatch, capsys, banco, inicio, fim
):
    monkeypatch.setenv("DATABASE_URL", banco)
    monkeypatch.setenv("COLETA_INICIO", inicio)
    monkeypatch.setenv("COLETA_FIM", fim)
    monkeypatch.setattr("mandatometro.cli.main", lambda _: pytest.fail("executou CLI"))

    assert tarefa(["agenda"]) == 2
    saida = capsys.readouterr()
    assert "erro" in json.loads(saida.out)
    assert "valor-reservado" not in saida.out
    assert saida.err == ""


@pytest.mark.parametrize(
    "falha,tipo",
    [
        (None, None),
        ("legislacao", "incompleta"),
        ("destaques", "incompleta"),
        ("destaques", "firecrawl"),
        ("destaques", "excecao"),
        ("destaques", "parser"),
        ("rascunho", "excecao"),
        ("rascunho", "configuracao"),
    ],
)
def test_agenda_tenta_as_tres_etapas_emite_resumos_e_restaura_logging(
    tarefa, monkeypatch, capsys, caplog, falha, tipo
):
    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    marcador = "conteudo-ficticio-reservado"

    def executar(argv):
        etapa = argv[1]
        assert logging.root.manager.disable == logging.CRITICAL
        logging.getLogger("sqlalchemy.engine").critical(marcador)
        if etapa != falha:
            print(json.dumps({"confirmados": 1}))
            return 0
        if tipo in {"excecao", "parser"}:
            print(marcador)
            print(marcador, file=sys.stderr)
            if tipo == "parser":
                raise SystemExit(2)
            raise RuntimeError(marcador)
        print(json.dumps({"erro": tipo}))
        return 2 if tipo == "configuracao" else 1

    monkeypatch.setattr("mandatometro.cli.main", executar)
    original = logging.root.manager.disable
    logging.disable(logging.WARNING)
    try:
        assert tarefa(["agenda"]) == int(falha is not None)
        assert logging.root.manager.disable == logging.WARNING
    finally:
        logging.disable(original)
    saida = capsys.readouterr()
    assert saida.err == ""
    assert caplog.records == []
    assert marcador not in saida.out
    resumos = [json.loads(linha) for linha in saida.out.splitlines()]
    assert [r["etapa"] for r in resumos] == ["legislacao", "destaques", "rascunho"]
    for resumo in resumos:
        if resumo["etapa"] != falha:
            assert (resumo["codigo"], resumo["confirmados"]) == (0, 1)
        elif tipo in {"excecao", "parser"}:
            assert (resumo["codigo"], resumo["falhas_gerais"]) == (1, 1)
        else:
            assert (resumo["codigo"], resumo["erro"]) == (2 if tipo == "configuracao" else 1, tipo)


def test_agenda_sem_chave_firecrawl_ainda_gera_rascunho(tarefa, monkeypatch, capsys):
    from mandatometro.cli import main as cli
    from mandatometro.coleta import destaques

    monkeypatch.setenv("DATABASE_URL", "banco-ficticio")
    monkeypatch.setattr(destaques, "config", lambda: SimpleNamespace(firecrawl_api_key=None))
    monkeypatch.setattr(
        destaques, "ClienteFirecrawl", lambda *_: pytest.fail("abriu cliente Firecrawl")
    )

    def executar(argv):
        if argv[1] == "destaques":
            return cli(argv)
        if argv[1] == "legislacao":
            print('{"atos": 1, "completa": true}')
        else:
            print('{"situacao": "rascunho_criado"}')
        return 0

    monkeypatch.setattr("mandatometro.cli.main", executar)

    assert tarefa(["agenda"]) == 1
    saida = capsys.readouterr()
    assert saida.err == ""
    legislacao, destaques, rascunho = map(json.loads, saida.out.splitlines())
    assert (legislacao["etapa"], legislacao["atos"], legislacao["codigo"]) == ("legislacao", 1, 0)
    assert destaques == {
        "etapa": "destaques",
        "codigo": 2,
        "erro": "Falta FIRECRAWL_API_KEY.",
        "completa": False,
        "chamadas": 0,
    }
    assert (rascunho["etapa"], rascunho["situacao"], rascunho["codigo"]) == (
        "rascunho",
        "rascunho_criado",
        0,
    )


def test_envio_agendado_filtra_semana_no_fuso_de_brasilia(tarefa, monkeypatch):
    class Relogio:
        @classmethod
        def now(cls, fuso):
            # Segunda em UTC ainda é domingo em Brasília.
            return datetime(2026, 11, 23, 1, tzinfo=UTC).astimezone(fuso)

    monkeypatch.setitem(tarefa.__globals__, "datetime", Relogio)

    for nome in ("DATABASE_URL", "RESEND_API_KEY", "RESEND_FROM", "APP_BASE_URL", "API_URL"):
        monkeypatch.setenv(nome, "ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    recebidos = []
    monkeypatch.setattr("mandatometro.cli.main", lambda args: recebidos.extend(args))
    assert tarefa(["enviar"]) == 0
    assert recebidos[:2] == ["edicao", "enviar"]
    indice = recebidos.index("--publicada-desde")
    segunda = date.fromisoformat(recebidos[indice + 1])
    assert segunda == date(2026, 11, 16)
    assert "--simular" not in recebidos


def test_envio_manual_simulado_sem_chave_mantem_id_limite_e_saida(tarefa, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "ficticio")
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    monkeypatch.setenv("ENVIO_EDICAO_ID", "7")
    monkeypatch.setenv("ENVIO_LIMITE", "30")
    monkeypatch.setenv("ENVIO_SIMULAR", "true")
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    recebidos = []

    def cli(args):
        recebidos.extend(args)
        return 1

    monkeypatch.setattr("mandatometro.cli.main", cli)
    assert tarefa(["enviar"]) == 1
    assert recebidos == ["edicao", "enviar", "7", "--limite", "30", "--simular"]


def test_envio_real_sem_configuracao_falha_sem_abrir_banco(tarefa, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "ficticio")
    monkeypatch.setenv("ENVIO_SIMULAR", "false")
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setattr("mandatometro.cli.main", lambda _: pytest.fail("abriu banco"))
    assert tarefa(["enviar"]) == 2
    assert json.loads(capsys.readouterr().out) == {"configuracao_invalida": 1}


@pytest.mark.parametrize("anterior", [logging.NOTSET, logging.ERROR])
@pytest.mark.parametrize("resultado", ["concluido", "parcial", "excecao"])
def test_envio_no_actions_mostra_so_json_e_restaura_logging(
    tarefa, monkeypatch, capsys, caplog, anterior, resultado
):
    from mandatometro.avisos import cli

    for nome in ("DATABASE_URL", "RESEND_API_KEY", "RESEND_FROM", "APP_BASE_URL", "API_URL"):
        monkeypatch.setenv(nome, "ficticio")
    monkeypatch.setenv("ENVIO_SIMULAR", "false")
    monkeypatch.setattr(cli, "engine", lambda: None)
    monkeypatch.setattr(
        cli,
        "config",
        lambda: SimpleNamespace(
            resend_api_key=None,
            resend_from=None,
            app_base_url="https://site.example.com",
            api_url="https://api.example.com",
        ),
    )
    resumo = {"edicao_id": 7, "aceitos_nesta_execucao": 1, "faltam": int(resultado == "parcial")}
    codigo = int(resultado != "concluido")
    privado = (
        "pessoa@example.com codigo=398e2288-0bda-4e47-a7e5-b8fc41f4e962 "
        "<p>Corpo ficticio da mensagem</p>"
    )

    async def enviar(*args, **kwargs):
        # Mesmo uma biblioteca registrando conteúdo ou exceção não pode publicá-los no Actions.
        logging.getLogger("httpx2").info('HTTP Request: POST https://api.resend.com/emails "200"')
        for nome in ("sqlalchemy.engine.Engine", "psycopg", "mandatometro.avisos.resend"):
            try:
                raise RuntimeError(privado)
            except RuntimeError:
                logging.getLogger(nome).critical("Falha: %s", privado, exc_info=True)
        if resultado == "excecao":
            raise RuntimeError(privado)
        return resumo, codigo

    monkeypatch.setattr(cli, "enviar_edicao", enviar)
    caplog.set_level(logging.INFO)
    original = logging.root.manager.disable
    logging.disable(anterior)
    try:
        assert tarefa(["enviar"]) == codigo
        assert logging.root.manager.disable == anterior
    finally:
        logging.disable(original)
    saida = capsys.readouterr()
    assert len(saida.out.splitlines()) == 1
    assert json.loads(saida.out) == ({"falhas_gerais": 1} if resultado == "excecao" else resumo)
    assert saida.err == ""
    assert caplog.records == []


@pytest.mark.parametrize("falha_no_parser", [False, True])
def test_envio_no_actions_restaura_logging_quando_cli_interrompe(
    tarefa, monkeypatch, capsys, caplog, falha_no_parser
):
    monkeypatch.setenv("DATABASE_URL", "ficticio")
    monkeypatch.setenv("ENVIO_SIMULAR", "true")
    if falha_no_parser:
        monkeypatch.setenv("ENVIO_EDICAO_ID", "pessoa@example.com")
    else:

        def falhar(_):
            logging.getLogger("psycopg").error("pessoa@example.com excecao-ficticia")
            raise RuntimeError("pessoa@example.com excecao-ficticia")

        monkeypatch.setattr("mandatometro.cli.main", falhar)
    anterior = logging.root.manager.disable
    if falha_no_parser:
        with pytest.raises(SystemExit) as erro:
            tarefa(["enviar"])
        assert erro.value.code == 2
    else:
        assert tarefa(["enviar"]) == 1
    assert logging.root.manager.disable == anterior
    saida = capsys.readouterr()
    assert json.loads(saida.out) == {
        "argumentos_invalidos" if falha_no_parser else "falhas_gerais": 1
    }
    assert saida.err == ""
    assert caplog.records == []
