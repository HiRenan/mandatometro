"""O transporte da coleta, sem rede e sem esperas reais."""

import json
from pathlib import Path

import httpx2
import pytest

from mandatometro.coleta.http import ClienteHttp, ErroColeta, PrazoConsultaEsgotado

BASE = "https://dadosabertos.camara.leg.br/api/v2"


def cliente(handler, **opcoes):
    return ClienteHttp(
        BASE, cliente=httpx2.Client(transport=httpx2.MockTransport(handler)), intervalo=0, **opcoes
    )


def test_utf8_headers_timeout_e_uma_consulta_a_robots():
    requisicoes = []

    def atender(req):
        requisicoes.append(req)
        if req.url.path == "/robots.txt":
            return httpx2.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx2.Response(200, content='{"dados": ["Não", "Abstenção"]}'.encode())

    with cliente(atender) as http:
        resposta = http.obter_json("/votos", params={"itens": 100})
        http.obter_json("/votos")
        assert http.chamadas == 3
    assert resposta.dados == {"dados": ["Não", "Abstenção"]}
    assert resposta.url == BASE + "/votos?itens=100"
    assert resposta.coletado_em.tzinfo is not None
    assert [r.url.path for r in requisicoes].count("/robots.txt") == 1
    for req in requisicoes:
        assert req.headers["user-agent"] == "mandatometro (Hack Brasil 2026)"
        assert req.extensions["timeout"]["read"] == 30
    assert requisicoes[1].headers["accept"] == "application/json"


def test_utf8_independente_do_charset_declarado():
    def atender(req):
        if req.url.path == "/robots.txt":
            return httpx2.Response(200, text="User-agent: *\nAllow: /\n")
        return httpx2.Response(
            200,
            content='{"valor": "Não"}'.encode(),
            headers={"content-type": "application/json; charset=iso-8859-1"},
        )

    with cliente(atender) as http:
        assert http.obter_json("/teste").dados == {"valor": "Não"}


@pytest.mark.parametrize(
    "status,corpo", [(200, "<html>não encontrado</html>"), (403, ""), (404, "")]
)
def test_robots_indisponivel_permite_a_api(status, corpo):
    def atender(req):
        if req.url.path == "/robots.txt":
            return httpx2.Response(status, text=corpo)
        return httpx2.Response(200, json=[])

    assert cliente(atender).obter_json("/votos").dados == []


def test_robots_proibe_sem_consultar_a_api():
    caminhos = []

    def atender(req):
        caminhos.append(req.url.path)
        return httpx2.Response(200, text="User-agent: mandatometro\nDisallow: /api/\n")

    with pytest.raises(ErroColeta, match="robots"):
        cliente(atender).obter_json("/votos")
    assert caminhos == ["/robots.txt"]


def test_504_e_timeout_recebem_backoff(monkeypatch):
    pausas = []
    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", pausas.append)
    tentativas = 0

    def atender(req):
        nonlocal tentativas
        if req.url.path == "/robots.txt":
            return httpx2.Response(404)
        tentativas += 1
        if tentativas == 1:
            raise httpx2.ReadTimeout("corpo que nunca pode ir ao log")
        return httpx2.Response(504) if tentativas == 2 else httpx2.Response(200, json=[])

    http = cliente(atender)
    assert http.obter_json("/votos").dados == []
    assert pausas == [1, 2]
    assert (http.chamadas, http.tentativas_extras) == (4, 2)


def test_prazo_opcional_limita_timeout_e_tentativas(monkeypatch):
    agora = 0.0
    timeouts = []

    def esperar(segundos):
        nonlocal agora
        agora += segundos

    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", esperar)
    monkeypatch.setattr("mandatometro.coleta.http.time.monotonic", lambda: agora)

    def atender(req):
        if req.url.path == "/robots.txt":
            return httpx2.Response(404)
        timeout = req.extensions["timeout"]["read"]
        timeouts.append(timeout)
        esperar(timeout)
        raise httpx2.ReadTimeout("Tempo de teste esgotado.", request=req)

    with cliente(atender) as http, pytest.raises(PrazoConsultaEsgotado):
        http.obter_json("/temas", prazo=31.5)

    assert timeouts == [30, 0.5]
    assert agora == 31.5


def test_robots_5xx_esgota_tentativas_sem_acessar_api(monkeypatch):
    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", lambda _: None)
    caminhos = []

    def atender(req):
        caminhos.append(req.url.path)
        return httpx2.Response(503, text="conteúdo privado")

    with pytest.raises(ErroColeta) as erro:
        cliente(atender).obter_json("/votos")
    assert caminhos == ["/robots.txt"] * 3
    assert "privado" not in str(erro.value)


@pytest.mark.parametrize("limite_tentativas", [2, 3])
def test_retry_after_e_limite_de_espera(monkeypatch, limite_tentativas):
    pausas = []
    agora = 0

    def esperar(segundos):
        nonlocal agora
        pausas.append(segundos)
        agora += segundos

    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", esperar)
    monkeypatch.setattr("mandatometro.coleta.http.time.monotonic", lambda: agora)
    tentativas = 0

    def atender(req):
        nonlocal tentativas
        if req.url.path == "/robots.txt":
            return httpx2.Response(404)
        tentativas += 1
        if tentativas == 1:
            return httpx2.Response(429, headers={"Retry-After": "5"})
        return httpx2.Response(429, headers={"Retry-After": "120"})

    http = cliente(atender, tentativas=limite_tentativas)
    with pytest.raises(ErroColeta, match="espera"):
        http.obter_json("/votos")
    # Pular a unidade não autoriza consultar outro recurso antes do Retry-After.
    with pytest.raises(ErroColeta, match="espera"):
        http.obter_json("/outra-votacao")
    assert pausas == [5]
    assert tentativas == 2


def test_retry_after_numa_resposta_200_nao_atrasa_alem_do_intervalo(monkeypatch):
    # A Câmara manda Retry-After: 30 em toda resposta, inclusive nas 200 (medido na #414).
    pausas, relogio = [], [10.0]

    def dormir(segundos):
        pausas.append(segundos)
        relogio[0] += segundos

    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", dormir)
    monkeypatch.setattr("mandatometro.coleta.http.time.monotonic", lambda: relogio[0])
    pedidos = []

    def atender(req):
        pedidos.append(req.url.path)
        if req.url.path == "/robots.txt":
            return httpx2.Response(404, headers={"Retry-After": "30"})
        if pedidos.count("/api/v2/votacoes/1-2") == 1:
            return httpx2.Response(503, headers={"Retry-After": "3"})
        return httpx2.Response(200, json={"dados": []}, headers={"Retry-After": "30"})

    with ClienteHttp(
        BASE, cliente=httpx2.Client(transport=httpx2.MockTransport(atender)), intervalo=0.2
    ) as http:
        for caminho in ("/votacoes/1-1", "/votacoes/1-1/votos", "/proposicoes/1"):
            http.obter_json(caminho)
        # Nas 200, só o intervalo de 0,2 s entre os inícios, nunca os 30 s.
        assert pausas == [0.2, 0.2, 0.2]
        # Num 503, o Retry-After continua valendo antes da nova tentativa.
        http.obter_json("/votacoes/1-2")

    assert pausas == [0.2, 0.2, 0.2, 0.2, 3.0]
    assert (http.chamadas, http.tentativas_extras) == (6, 1)


def test_erro_permanente_e_json_invalido_nao_vazam_resposta():
    for status in (400, 403, 200):

        def atender(req, status=status):
            if req.url.path == "/robots.txt":
                return httpx2.Response(404)
            return httpx2.Response(status, content=b"dado pessoal inventado: SEGREDO")

        http = cliente(atender)
        with pytest.raises(ErroColeta) as erro:
            http.obter_json("/votos")
        assert "SEGREDO" not in str(erro.value)
        assert erro.value.status_http == (status if status != 200 else None)
        assert http.chamadas == 2


def test_link_de_paginacao_nao_pode_sair_da_base():
    with pytest.raises(ErroColeta):
        cliente(lambda _: pytest.fail("não deve fazer HTTP")).obter_json(
            "https://outro.example/api"
        )


def test_crawl_delay_e_request_rate_sao_respeitados(monkeypatch):
    pausas = []
    monkeypatch.setattr("mandatometro.coleta.http.time.sleep", pausas.append)
    monkeypatch.setattr("mandatometro.coleta.http.time.monotonic", lambda: 10.0)

    def atender(req):
        if req.url.path == "/robots.txt":
            return httpx2.Response(200, text="User-agent: *\nCrawl-delay: 2\nRequest-rate: 1/3\n")
        return httpx2.Response(200, json=[])

    cliente(atender).obter_json("/votos")
    assert pausas == [3]


def test_redirecionamento_respeita_robots():
    caminhos = []

    def atender(req):
        caminhos.append(req.url.path)
        if req.url.path == "/robots.txt":
            return httpx2.Response(200, text="User-agent: *\nDisallow: /api/v2/vedado\n")
        return httpx2.Response(302, headers={"Location": "/api/v2/vedado"})

    with pytest.raises(ErroColeta, match="robots"):
        cliente(atender).obter_json("/votos")
    assert caminhos == ["/robots.txt", "/api/v2/votos"]


def test_senado_aceita_json_sem_envelope_e_caminho_com_sufixo():
    fixture = Path(__file__).parent / "fixtures/senado/votacao-2026-11-03_2026-11-07.json"
    dados = json.loads(fixture.read_text(encoding="utf-8"))
    caminhos = []

    def atender(req):
        caminhos.append(req.url.path)
        if req.url.path == "/robots.txt":
            return httpx2.Response(403)
        assert req.headers["accept"] == "application/json"
        return httpx2.Response(200, json=dados)

    http = ClienteHttp(
        "https://legis.senado.leg.br/dadosabertos",
        cliente=httpx2.Client(transport=httpx2.MockTransport(atender)),
        intervalo=0,
    )
    assert http.obter_json("/votacao").dados == dados
    http.obter_json("/senador/lista/atual.json")
    assert caminhos[-1] == "/dadosabertos/senador/lista/atual.json"
