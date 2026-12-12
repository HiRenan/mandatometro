from datetime import UTC, date, datetime, timedelta

import pytest

from mandatometro.coleta.http import ErroColeta
from mandatometro.coleta.integridade import conferir, periodo_agendado
from mandatometro.coleta.persistencia import conferir_lista
from mandatometro.db.modelos import Fonte, Mandato, Parlamentar, Votacao, Voto


def test_recupera_desde_o_dia_da_ultima_agenda_em_brasilia():
    hoje = date(2026, 12, 12)
    assert periodo_agendado("2026-12-02T01:00:00Z", hoje) == (date(2026, 12, 1), date(2026, 12, 11))
    assert periodo_agendado("2026-12-11T08:00:00Z", hoje)[0] == date(2026, 12, 5)
    assert periodo_agendado("", hoje)[0] == date(2026, 12, 5)


def test_lista_truncada_preserva_o_cadastro(sessao):
    fonte = Fonte(url="https://example.com")
    for codigo in range(1, 11):
        pessoa = Parlamentar(casa="senado", id_externo=codigo, nome="Teste", fonte=fonte)
        sessao.add(
            Mandato(parlamentar=pessoa, legislatura=57, uf="SP", em_exercicio=True, fonte=fonte)
        )
    conferir_lista(sessao, "senado", 9)
    with pytest.raises(ErroColeta, match="Cadastro preservado"):
        conferir_lista(sessao, "senado", 8)


@pytest.mark.parametrize("casa", ["camara", "senado"])
def test_conferencia_exige_fontes_novas_e_aceita_recesso(sessao, casa):
    agora = datetime.now(UTC)
    dia = agora.date()
    fonte = Fonte(url="https://example.com", coletado_em=agora)
    pessoa = Parlamentar(casa=casa, id_externo=1, nome="Parlamentar de teste", fonte=fonte)
    sessao.add(Mandato(parlamentar=pessoa, legislatura=57, uf="SP", em_exercicio=True, fonte=fonte))
    assert conferir(sessao, casa, dia, dia, agora, 0, 0)
    assert not conferir(sessao, casa, dia, dia, agora + timedelta(seconds=1), 0, 0)
    votacao = Votacao(
        casa=casa, id_externo="1", data=dia, descricao="Teste", resultado="aprovada", fonte=fonte
    )
    sessao.add(Voto(parlamentar=pessoa, votacao=votacao, valor="sim", fonte=fonte))
    assert conferir(sessao, casa, dia, dia, agora, 1, 1)
    assert not conferir(sessao, casa, dia, dia, agora, 0, 0)
    assert not conferir(sessao, casa, dia, dia, agora, 1, 2)
