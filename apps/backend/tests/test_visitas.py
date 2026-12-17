import json
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier, BrokenBarrierError

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.exc import SQLAlchemyError

from mandatometro import db
from mandatometro.api.app import app
from mandatometro.config import config
from mandatometro.db.modelos import Edicao, Fonte, Parlamentar, Votacao

ROTA = "/visitas"
INSTANTE = datetime(2026, 11, 23, 2, 59, 50, tzinfo=UTC)
# Os cabeçalhos do lote que o navegador manda (apps/web/src/lib/visitas.ts).
DO_SITE = {"Content-Type": "text/plain;charset=UTF-8", "Origin": config().app_base_url}


@pytest.fixture
def ambiente(engine_de_teste, relogio_db, monkeypatch):
    banco = engine_de_teste
    monkeypatch.setattr(db, "engine", lambda: banco)
    relogio_db[0] = INSTANTE
    try:
        with TestClient(app, follow_redirects=False) as cliente:
            yield cliente, banco, relogio_db
    finally:
        with banco.begin() as conexao:
            conexao.execute(text("TRUNCATE edicao, fonte CASCADE"))
            if conexao.scalar(text("SELECT to_regclass('visita')")):
                conexao.execute(text("TRUNCATE visita, limite_visita, limite_visita_pagina"))


def _visitas(banco):
    with banco.connect() as conexao:
        return conexao.execute(
            text("SELECT dia::text, caminho, quantidade FROM visita ORDER BY dia, caminho")
        ).all()


def _cota(banco):
    with banco.connect() as conexao:
        return conexao.execute(text("SELECT quantidade FROM limite_visita ORDER BY janela")).all()


def _cota_das_paginas(banco):
    with banco.connect() as conexao:
        return conexao.execute(
            text("SELECT caminho, quantidade FROM limite_visita_pagina ORDER BY janela, caminho")
        ).all()


def _ocupar_cotas(banco, *, site, **paginas):
    janela = INSTANTE.replace(second=0)
    with banco.begin() as conexao:
        conexao.execute(
            text("INSERT INTO limite_visita VALUES (:janela, :quantidade)"),
            {"janela": janela, "quantidade": site},
        )
        for pagina, quantidade in paginas.items():
            conexao.execute(
                text("INSERT INTO limite_visita_pagina VALUES (:janela, :caminho, :quantidade)"),
                {"janela": janela, "caminho": f"/{pagina}", "quantidade": quantidade},
            )


def _post(cliente, caminho, **opcoes):
    return cliente.post(ROTA, json={"caminho": caminho}, **opcoes)


def _post_lote(cliente, *caminhos, **cabecalhos):
    corpo = json.dumps({"caminhos": caminhos})
    return cliente.post(ROTA, content=corpo, headers=DO_SITE | cabecalhos)


def _sem_corpo(resposta, codigo):
    assert resposta.status_code == codigo
    assert resposta.content == b""
    assert resposta.headers["cache-control"] == "no-store"
    assert "set-cookie" not in resposta.headers


def test_conta_por_caminho_e_vira_o_dia_em_brasilia(ambiente):
    cliente, banco, relogio = ambiente
    with ThreadPoolExecutor(max_workers=2) as processos:
        for resposta in processos.map(lambda _: _post(cliente, "/"), range(2)):
            _sem_corpo(resposta, 204)
    _sem_corpo(_post(cliente, "/trilhas/"), 204)
    _sem_corpo(_post(cliente, "/opiniao"), 204)
    relogio[0] += timedelta(seconds=10)
    _sem_corpo(_post(cliente, "/", headers={"Cookie": "sessao_conta=exemplo"}), 204)
    assert _visitas(banco) == [
        ("2026-11-22", "/", 2),
        ("2026-11-22", "/opiniao", 1),
        ("2026-11-22", "/trilhas", 1),
        ("2026-11-23", "/", 1),
    ]


@pytest.mark.parametrize("em_lote", [False, True])
def test_conta_item_publico_pelo_id_e_conteudo_do_catalogo(ambiente, em_lote):
    cliente, banco, _ = ambiente
    with db.sessao() as sessao, sessao.begin():
        fonte = Fonte(url="https://example.com/fonte-ficticia")
        dia = INSTANTE.date()
        sessao.add_all(
            [
                Parlamentar(
                    id=123, casa="camara", id_externo=123, nome="Nome Fictício", fonte=fonte
                ),
                Parlamentar(
                    id=789, casa="senado", id_externo=789, nome="Nome de Exemplo", fonte=fonte
                ),
                Edicao(
                    id=455,
                    titulo="Publicada",
                    inicio=dia,
                    fim=dia,
                    estado="publicada",
                    publicada_em=INSTANTE,
                ),
                Edicao(id=456, titulo="Rascunho", inicio=dia, fim=dia),
                Votacao(
                    id=900,
                    casa="camara",
                    id_externo="100-1",
                    fonte=fonte,
                    data=dia,
                    descricao="Votação fictícia",
                    resultado="aprovada",
                ),
            ]
        )
    caminhos = (
        "/parlamentares/123",
        "/parlamentares/123-texto-injetado",
        "/parlamentares/789",
        "/parlamentares/999",
        "/edicoes/455",
        "/edicoes/456",
        "/votacoes/900",
        "/trilhas/processo-legislativo/onde-o-projeto-comeca",
        "/trilhas/processo-legislativo/quiz-final",
        "/jogos/comissoes",
    )
    if em_lote:
        _sem_corpo(_post_lote(cliente, *caminhos), 204)
    else:
        for caminho in caminhos:
            _sem_corpo(_post(cliente, caminho), 204)
    assert _visitas(banco) == [
        ("2026-11-22", "/edicoes/455", 1),
        ("2026-11-22", "/jogos/comissoes", 1),
        ("2026-11-22", "/parlamentares/123", 2),
        ("2026-11-22", "/parlamentares/789", 1),
        ("2026-11-22", "/trilhas/processo-legislativo/onde-o-projeto-comeca", 1),
        ("2026-11-22", "/trilhas/processo-legislativo/quiz-final", 1),
        ("2026-11-22", "/votacoes/900", 1),
    ]


@pytest.mark.parametrize(
    "caminho",
    [
        "/desconhecida",
        "/trilhas/inventada",
        "/trilhas/processo-legislativo/texto-injetado",
        "/parlamentares/0123",
        "/parlamentares/9999999999",
        "/trilhas?email=inventado@example.com",
        "/trilhas%3Femail",
        "/trilhas#sumario",
        "https://example.com/trilhas",
        "//",
        "/painel",
        "/login",
        "/perfil",
        "/cadastro/confirmar",
        "/newsletter/sair",
    ],
)
def test_ignora_caminho_que_nao_e_publico_e_conta_o_resto_do_lote(ambiente, caminho):
    cliente, banco, _ = ambiente
    _sem_corpo(_post(cliente, caminho), 204)
    _sem_corpo(_post_lote(cliente, caminho), 204)
    assert _visitas(banco) == []
    assert _cota(banco) == []
    _sem_corpo(_post_lote(cliente, "/jogos", caminho, "/"), 204)
    assert _visitas(banco) == [("2026-11-22", "/", 1), ("2026-11-22", "/jogos", 1)]
    assert _cota(banco) == [(2,)]


@pytest.mark.parametrize(
    "agente",
    [
        "Mozilla/5.0 (compatible; Googlebot/2.1)",
        "facebookexternalhit/1.1",
        "DuckDuckBot/1.1",
        "curl/8.0",
    ],
)
def test_ignora_robo_nos_dois_formatos(ambiente, agente):
    cliente, banco, _ = ambiente
    _sem_corpo(_post(cliente, "/", headers={"User-Agent": agente}), 204)
    _sem_corpo(_post_lote(cliente, "/", "/jogos", **{"User-Agent": agente}), 204)
    assert _visitas(banco) == []
    assert _cota(banco) == []


def test_lote_soma_cada_pagina_vista_num_pedido_so(ambiente):
    cliente, banco, relogio = ambiente
    resposta = _post_lote(cliente, "/", "/jogos", "/trilhas/", "/", "/trilhas")
    _sem_corpo(resposta, 204)
    assert resposta.headers["access-control-allow-origin"] == config().app_base_url
    assert _visitas(banco) == [
        ("2026-11-22", "/", 2),
        ("2026-11-22", "/jogos", 1),
        ("2026-11-22", "/trilhas", 2),
    ]
    assert _cota(banco) == [(5,)]
    relogio[0] += timedelta(seconds=10)
    _sem_corpo(_post_lote(cliente, "/"), 204)
    assert _visitas(banco)[-1] == ("2026-11-23", "/", 1)


def test_lote_ignora_so_o_caminho_acima_de_160_caracteres(ambiente):
    cliente, banco, _ = ambiente
    with db.sessao() as sessao, sessao.begin():
        fonte = Fonte(url="https://example.com/fonte-ficticia")
        sessao.add(
            Parlamentar(id=123, casa="camara", id_externo=123, nome="Nome Fictício", fonte=fonte)
        )
    no_limite = "/parlamentares/123-".ljust(160, "a")
    _sem_corpo(_post_lote(cliente, no_limite, no_limite + "a", "/"), 204)
    assert _visitas(banco) == [("2026-11-22", "/", 1), ("2026-11-22", "/parlamentares/123", 1)]


def test_lote_no_teto_de_caminhos_e_de_bytes_conta(ambiente):
    cliente, banco, _ = ambiente
    corpo = json.dumps({"caminhos": ["/"] * 10}).encode().ljust(2048)
    for conteudo in (corpo, iter((corpo[:40], corpo[40:]))):
        _sem_corpo(cliente.post(ROTA, content=conteudo, headers=DO_SITE), 204)
    assert _visitas(banco) == [("2026-11-22", "/", 20)]


@pytest.mark.parametrize(
    "corpo",
    [
        json.dumps({"caminhos": ["/"] * 11}).encode(),
        b'{"caminhos":["/"]}'.ljust(2049),
        b'{"caminhos":[]}',
        b'{"caminhos":"/"}',
        b'{"caminhos":["/",12]}',
        b'{"caminhos":["/"],"email":"inventado@example.com"}',
        b'{"caminho":"/"}',
        b'{"caminhos":["/"',
        b'["/"]',
        b"",
    ],
)
def test_lote_invalido_ou_acima_do_teto_nao_conta_e_nao_aparece(ambiente, caplog, corpo):
    cliente, banco, _ = ambiente
    for conteudo in (corpo, iter((corpo[:9], corpo[9:]))):
        _sem_corpo(cliente.post(ROTA, content=conteudo, headers=DO_SITE), 204)
    assert _visitas(banco) == []
    assert _cota(banco) == []
    assert [r for r in caplog.records if r.name.startswith("mandatometro")] == []


def test_lote_contado_ou_recusado_pela_cota_nao_aparece_no_log(ambiente, caplog, capsys):
    cliente, banco, _ = ambiente
    caplog.set_level(logging.DEBUG)
    _ocupar_cotas(banco, site=2998)
    paginas = ("/jogos", "/trilhas")
    _sem_corpo(_post_lote(cliente, *paginas), 204)
    assert _visitas(banco) == [("2026-11-22", pagina, 1) for pagina in paginas]
    _sem_corpo(_post_lote(cliente, *paginas), 429)
    saida = capsys.readouterr()
    log = caplog.text + saida.out + saida.err
    assert [pagina for pagina in paginas if pagina in log] == []


@pytest.mark.parametrize(
    "origem", ["https://example.com", f"{config().app_base_url}.example.com", "null", None]
)
def test_lote_de_fora_do_site_nao_conta(ambiente, origem):
    cliente, banco, _ = ambiente
    cabecalhos = {"Content-Type": "text/plain"} | ({"Origin": origem} if origem else {})
    corpo = '{"caminhos":["/"]}'
    _sem_corpo(cliente.post(ROTA, content=corpo, headers=cabecalhos), 204)
    assert _visitas(banco) == []
    assert _cota(banco) == []


@pytest.mark.parametrize(
    "corpo",
    [
        b'{"caminho":"/","email":"inventado@example.com"}',
        b'{"caminho":12}',
        b'{"caminho":',
        b'{"caminhos":["/"]}',
        b'{"caminho":"/"}' + b" " * 2048,
    ],
)
def test_ignora_corpo_invalido_e_nao_o_repete(ambiente, corpo):
    cliente, banco, _ = ambiente
    resposta = cliente.post(ROTA, content=corpo, headers={"Content-Type": "application/json"})
    _sem_corpo(resposta, 204)
    assert _visitas(banco) == []
    assert _cota(banco) == []


def test_migracao_da_cota_preserva_visitas_na_ida_e_na_volta(ambiente, alembic):
    _, banco, _ = ambiente
    alembic("downgrade", "0020")
    try:
        with banco.begin() as conexao:
            conexao.execute(
                text(
                    "INSERT INTO visita (dia, caminho, quantidade) VALUES "
                    "('2026-10-01', '/', 4500000000), ('2026-11-22', '/jogos', 17)"
                )
            )
        antes = _visitas(banco)
        alembic("upgrade", "0021")
        assert _visitas(banco) == antes
        alembic("downgrade", "0020")
        assert _visitas(banco) == antes
    finally:
        alembic("upgrade", "head")


def test_cota_por_pagina_isola_picos_e_preserva_o_historico(ambiente):
    cliente, banco, relogio = ambiente
    with banco.begin() as conexao:
        conexao.execute(text("INSERT INTO visita VALUES ('2026-10-01', '/', 4500000000)"))
        conexao.execute(
            text("INSERT INTO limite_visita_pagina VALUES (:janela, '/trilhas', 599)"),
            {"janela": INSTANTE.replace(second=0)},
        )
        conexao.execute(
            text("INSERT INTO limite_visita VALUES (:janela, 599)"),
            {"janela": INSTANTE.replace(second=0)},
        )
    with ThreadPoolExecutor(max_workers=2) as processos:
        respostas = list(processos.map(lambda p: _post(cliente, p), ["/trilhas/", "/trilhas"]))
    assert sorted(r.status_code for r in respostas) == [204, 429]
    assert next(r for r in respostas if r.status_code == 429).headers["retry-after"] == "10"
    _sem_corpo(_post(cliente, "/jogos"), 204)
    assert _cota(banco) == [(601,)]
    relogio[0] += timedelta(seconds=10)
    _sem_corpo(_post(cliente, "/trilhas"), 204)
    assert _visitas(banco) == [
        ("2026-10-01", "/", 4500000000),
        ("2026-11-22", "/jogos", 1),
        ("2026-11-22", "/trilhas", 1),
        ("2026-11-23", "/trilhas", 1),
    ]


def test_cota_global_rejeita_outro_caminho_e_reabre_no_minuto_seguinte(ambiente):
    cliente, banco, relogio = ambiente
    with banco.begin() as conexao:
        conexao.execute(
            text("INSERT INTO limite_visita (janela, quantidade) VALUES (:janela, 2999)"),
            {"janela": INSTANTE.replace(second=0)},
        )
    _sem_corpo(_post(cliente, "/"), 204)
    resposta = _post(cliente, "/jogos", headers={"User-Agent": "outro navegador"})
    _sem_corpo(resposta, 429)
    assert resposta.headers["retry-after"] == "10"
    assert _visitas(banco) == [("2026-11-22", "/", 1)]
    assert _cota(banco) == [(3000,)]
    with banco.connect() as conexao:
        assert conexao.execute(text("SELECT caminho FROM limite_visita_pagina")).all() == [("/",)]
    relogio[0] += timedelta(seconds=10)
    _sem_corpo(_post(cliente, "/jogos"), 204)
    assert _visitas(banco) == [("2026-11-22", "/", 1), ("2026-11-23", "/jogos", 1)]
    assert _cota(banco) == [(3000,), (1,)]


def test_lote_conta_o_que_cabe_na_cota_da_pagina(ambiente):
    cliente, banco, relogio = ambiente
    _ocupar_cotas(banco, site=599, trilhas=599)
    _sem_corpo(_post_lote(cliente, "/trilhas", "/jogos", "/trilhas/"), 204)
    assert _visitas(banco) == [("2026-11-22", "/jogos", 1), ("2026-11-22", "/trilhas", 1)]
    assert _cota(banco) == [(601,)]
    assert _cota_das_paginas(banco) == [("/jogos", 1), ("/trilhas", 600)]

    recusada = _post_lote(cliente, "/trilhas", "/trilhas")
    _sem_corpo(recusada, 429)
    assert recusada.headers["retry-after"] == "10"
    _sem_corpo(_post_lote(cliente, "/trilhas", "/"), 204)
    assert _cota(banco) == [(602,)]
    assert _cota_das_paginas(banco) == [("/", 1), ("/jogos", 1), ("/trilhas", 600)]

    relogio[0] += timedelta(seconds=10)
    _sem_corpo(_post_lote(cliente, "/trilhas", "/trilhas"), 204)
    assert _visitas(banco)[-1] == ("2026-11-23", "/trilhas", 2)


def test_lote_conta_o_que_cabe_na_cota_do_site(ambiente):
    cliente, banco, _ = ambiente
    _ocupar_cotas(banco, site=2997)
    _sem_corpo(_post_lote(cliente, "/trilhas", "/jogos", "/jogos", "/", "/opiniao"), 204)
    # Em ordem alfabética, e não na ordem do lote. A recusada não gasta a cota da página.
    antes = [("2026-11-22", "/", 1), ("2026-11-22", "/jogos", 2)]
    assert _visitas(banco) == antes
    assert _cota_das_paginas(banco) == [("/", 1), ("/jogos", 2)]
    recusada = _post_lote(cliente, "/opiniao", "/")
    _sem_corpo(recusada, 429)
    assert recusada.headers["retry-after"] == "10"
    _sem_corpo(_post(cliente, "/opiniao"), 429)
    assert _visitas(banco) == antes
    assert _cota(banco) == [(3000,)]
    assert _cota_das_paginas(banco) == [("/", 1), ("/jogos", 2)]


def test_lote_limpa_as_cotas_antigas_e_preserva_o_historico(ambiente):
    cliente, banco, relogio = ambiente
    _sem_corpo(_post_lote(cliente, "/", "/jogos"), 204)
    relogio[0] += timedelta(minutes=1)
    _sem_corpo(_post_lote(cliente, "/trilhas"), 204)
    # O minuto anterior fica: um pedido que chegou nele ainda pode estar gravando.
    assert _cota(banco) == [(2,), (1,)]
    assert _cota_das_paginas(banco) == [("/", 1), ("/jogos", 1), ("/trilhas", 1)]
    relogio[0] += timedelta(minutes=1)
    _sem_corpo(_post_lote(cliente, "/trilhas"), 204)
    assert _cota(banco) == [(1,), (1,)]
    assert _cota_das_paginas(banco) == [("/trilhas", 1), ("/trilhas", 1)]
    assert _visitas(banco) == [
        ("2026-11-22", "/", 1),
        ("2026-11-22", "/jogos", 1),
        ("2026-11-23", "/trilhas", 2),
    ]


def test_lotes_seguidos_nao_furam_a_cota_da_pagina(ambiente):
    cliente, banco, _ = ambiente
    _ocupar_cotas(banco, site=565, trilhas=565)
    codigos = [_post_lote(cliente, *["/trilhas"] * 10).status_code for _ in range(5)]
    assert codigos == [204, 204, 204, 204, 429]
    assert _visitas(banco) == [("2026-11-22", "/trilhas", 35)]
    assert _cota_das_paginas(banco) == [("/trilhas", 600)]


def test_os_dois_formatos_esperam_a_vez_para_ler_o_saldo(ambiente):
    cliente, banco, _ = ambiente
    _ocupar_cotas(banco, site=599, trilhas=599)
    # Sem a trava, os dois se encontram depois de ler 599 e somam uma visita cada. Com ela,
    # o segundo espera o primeiro gravar, e o encontro não acontece.
    encontro = Barrier(2)

    def esperar_o_outro(_conexao, _cursor, sql, *_):
        if sql.startswith("SELECT limite_visita.quantidade"):
            with suppress(BrokenBarrierError):
                encontro.wait(timeout=0.5)

    event.listen(banco, "after_cursor_execute", esperar_o_outro)
    try:
        with ThreadPoolExecutor(max_workers=2) as processos:
            lote = processos.submit(_post_lote, cliente, "/trilhas", "/trilhas")
            uma = processos.submit(_post, cliente, "/trilhas")
            codigos = [lote.result().status_code, uma.result().status_code]
    finally:
        event.remove(banco, "after_cursor_execute", esperar_o_outro)
    assert encontro.broken
    assert sorted(codigos) == [204, 429]
    assert _visitas(banco) == [("2026-11-22", "/trilhas", 1)]
    assert _cota(banco) == [(600,)]


@pytest.mark.parametrize(
    "caminhos",
    [
        ["/", "/edicoes", "/jogos", "/opiniao", "/parlamentares", "/piloto", "/termo", "/trilhas"],
        [f"/{tipo}/{id_}" for tipo in ("edicoes", "parlamentares", "votacoes") for id_ in (1, 2)],
    ],
    ids=["paginas-fixas", "itens-do-banco"],
)
def test_lote_faz_as_mesmas_consultas_com_uma_ou_varias_paginas(ambiente, caminhos):
    cliente, banco, relogio = ambiente
    with db.sessao() as sessao, sessao.begin():
        fonte, dia = Fonte(url="https://example.com/fonte-ficticia"), INSTANTE.date()
        for id_ in (1, 2):
            comum = {"id": id_, "casa": "camara", "fonte": fonte}
            sessao.add(Parlamentar(id_externo=id_, nome="Nome Fictício", **comum))
            votacao = {"data": dia, "descricao": "Votação fictícia", "resultado": "aprovada"}
            sessao.add(Votacao(id_externo=f"{id_}-1", **comum, **votacao))
            publicada = {"estado": "publicada", "publicada_em": INSTANTE}
            sessao.add(Edicao(id=id_, titulo="Publicada", inicio=dia, fim=dia, **publicada))
    consultas = []

    def anotar(_conexao, _cursor, sql, *_):
        consultas.append(sql.split("\n")[0])

    event.listen(banco, "before_cursor_execute", anotar)
    try:
        _sem_corpo(_post_lote(cliente, caminhos[0]), 204)
        com_uma, consultas = consultas, []
        relogio[0] += timedelta(minutes=1)
        _sem_corpo(_post_lote(cliente, *caminhos), 204)
    finally:
        event.remove(banco, "before_cursor_execute", anotar)
    assert len(consultas) == len(com_uma) <= 10
    assert sum(quantidade for *_, quantidade in _visitas(banco)) == len(caminhos) + 1


def test_falha_ao_gravar_a_visita_desfaz_as_cotas(ambiente, caplog):
    cliente, banco, _ = ambiente

    def falhar_no_historico(_conexao, _cursor, sql, *_):
        if sql.startswith("INSERT INTO visita "):
            raise SQLAlchemyError("/trilhas")

    event.listen(banco, "before_cursor_execute", falhar_no_historico)
    try:
        _sem_corpo(_post_lote(cliente, "/trilhas", "/jogos"), 503)
    finally:
        event.remove(banco, "before_cursor_execute", falhar_no_historico)
    assert caplog.messages == ["Banco indisponível no contador de visitas."]
    assert _visitas(banco) == []
    assert _cota(banco) == []
    assert _cota_das_paginas(banco) == []


def test_falha_do_banco_tem_resposta_e_log_fixos(monkeypatch, caplog):
    def falhar():
        raise SQLAlchemyError("inventado@example.com")

    monkeypatch.setattr(db, "engine", falhar)
    cliente = TestClient(app)
    _sem_corpo(_post(cliente, "/"), 503)
    _sem_corpo(_post_lote(cliente, "/trilhas", "/jogos"), 503)
    assert caplog.messages == ["Banco indisponível no contador de visitas."] * 2


def test_openapi_da_visita_documenta_os_dois_formatos_e_respostas_sem_conteudo():
    operacao = app.openapi()["paths"][ROTA]["post"]
    assert operacao["operationId"] == "registrar_visita"
    conteudo = operacao["requestBody"]["content"]
    assert set(conteudo) == {"application/json", "text/plain"}
    esquema = conteudo["application/json"]["schema"]
    assert esquema["required"] == ["caminho"]
    assert set(esquema["properties"]) == {"caminho"}
    assert conteudo["text/plain"]["schema"]["type"] == "string"
    lote = conteudo["text/plain"]["schema"]["contentSchema"]
    assert lote["required"] == ["caminhos"]
    assert set(lote["properties"]) == {"caminhos"}
    assert lote["properties"]["caminhos"]["maxItems"] == 10
    assert set(operacao["responses"]) == {"204", "429", "503"}
    assert "Retry-After" in operacao["responses"]["429"]["headers"]
    assert all("content" not in resposta for resposta in operacao["responses"].values())
    assert not operacao.get("parameters")


def _rotas_estaticas(pasta: Path) -> set[str]:
    rotas = set()
    for arquivo in pasta.rglob("*"):
        eh_arquivo = arquivo.is_file()
        if (eh_arquivo and arquivo.stem.endswith("__virtual")) or any(
            caractere in arquivo.name for caractere in "[]{}"
        ):
            raise AssertionError(
                f"{arquivo.relative_to(pasta).as_posix()} usa uma convenção desconhecida. "
                "O coletor de rotas precisa aprender essa convenção antes de a página "
                "entrar na contagem."
            )
        if not eh_arquivo or arquivo.suffix not in {".ts", ".tsx", ".js", ".jsx"}:
            continue
        partes = arquivo.relative_to(pasta).with_suffix("").parts
        if any(parte.startswith(("-", ".")) for parte in partes):
            continue
        # No TanStack, pontos aninham rotas e layouts com _ inicial não ganham caminho.
        segmentos = "/".join(partes).removesuffix(".lazy").replace(".", "/").split("/")
        if segmentos[-1] == "route":
            segmentos.pop()
        if not segmentos or segmentos[-1].startswith("_"):
            continue
        if segmentos[-1] == "index":
            segmentos.pop()
        caminho = "/".join(
            segmento.removesuffix("_")
            for segmento in segmentos
            if not (
                segmento.startswith("_") or (segmento.startswith("(") and segmento.endswith(")"))
            )
        )
        if "$" not in caminho:
            rotas.add(f"/{caminho}")
    return rotas


@pytest.mark.parametrize("nome", ["ajuda/__virtual.ts", "[index].tsx", "{-$pagina}.tsx"])
def test_coletor_de_rotas_rejeita_convencao_desconhecida(tmp_path, nome):
    arquivo = tmp_path / nome
    arquivo.parent.mkdir(parents=True, exist_ok=True)
    arquivo.touch()

    with pytest.raises(AssertionError, match="O coletor de rotas precisa aprender") as erro:
        _rotas_estaticas(tmp_path)

    assert nome in str(erro.value)


def test_catalogo_de_visitas_e_leituras_acompanha_o_conteudo_do_site():
    from mandatometro.paginas_publicas import ARTIGOS_POR_TRILHA, CAMINHOS_PUBLICOS

    site = Path(__file__).resolve().parents[2] / "web"
    conteudo = site / "conteudo"
    trilhas = {
        arquivo.parent.name: arquivo.parent for arquivo in conteudo.glob("trilhas/*/trilha.md")
    }
    especiais = {"infografico", "quiz", "quiz-final", "trilha"}
    artigos = {
        trilha: {arquivo.stem for arquivo in pasta.glob("*.md")} - especiais
        for trilha, pasta in trilhas.items()
    }
    assert {trilha: set(slugs) for trilha, slugs in ARTIGOS_POR_TRILHA.items()} == artigos
    rotas_de_trilhas = {
        f"/trilhas/{trilha}/{arquivo.stem}"
        for trilha, pasta in trilhas.items()
        for arquivo in pasta.glob("*.md")
        if arquivo.stem not in {"trilha", "infografico"}
    } | {f"/trilhas/{trilha}" for trilha in trilhas}
    rotas_de_jogos = {
        f"/jogos/{arquivo.parent.name}" for arquivo in conteudo.glob("jogo/*/jogo.md")
    }
    rotas_estaticas = _rotas_estaticas(site / "src" / "routes")
    excluidas = {
        "/cadastro",
        "/cadastro/confirmar",
        "/cadastro/excluir",
        "/cadastro/recuperar",
        "/cadastro/redefinir",
        "/cadastro/reenvio",
        "/login",
        "/newsletter/sair",
        "/painel",
        "/painel/numeros",
        "/painel/opinioes",
        "/perfil",
    }
    assert excluidas <= rotas_estaticas
    assert excluidas.isdisjoint(CAMINHOS_PUBLICOS)
    rotas_publicas = (rotas_estaticas - excluidas) | rotas_de_trilhas | rotas_de_jogos
    assert rotas_publicas == CAMINHOS_PUBLICOS


def test_dicionario_descreve_o_envio_de_visitas_pela_integracao_do_site():
    dicionario = Path(__file__).resolve().parents[3] / "docs" / "dicionario-de-dados.md"
    paragrafos = dicionario.read_text(encoding="utf-8").split("\n\n")
    integracao = next(
        paragrafo for paragrafo in paragrafos if paragrafo.startswith("`POST /visitas`")
    )
    assert "#298" in integracao
    assert "#409" in integracao
    assert "`text/plain`" in integracao
    assert "`pathname`" in integracao
    assert '`credentials: "omit"`' in integracao
