import logging

import pytest

from mandatometro.db import desempenho


@pytest.mark.parametrize(("ms", "nivel"), [(299, logging.INFO), (300, logging.WARNING)])
def test_tempo_da_agregacao_sem_sql(monkeypatch, caplog, ms, nivel):
    instantes = iter([0, ms * 1_000_000])
    monkeypatch.setattr(desempenho, "perf_counter_ns", lambda: next(instantes))
    caplog.set_level(logging.INFO, logger=desempenho.__name__)
    with desempenho.medir_consulta("votos_partido"):
        pass
    assert caplog.record_tuples == [
        (desempenho.__name__, nivel, f"consulta=votos_partido duracao_ms={ms}")
    ]


def test_falha_lenta_preserva_excecao_sem_registrar_detalhes(monkeypatch, caplog):
    instantes = iter([0, 500_000_000])
    monkeypatch.setattr(desempenho, "perf_counter_ns", lambda: next(instantes))
    erro = RuntimeError("SELECT 'teste@example.com'")
    with pytest.raises(RuntimeError) as falha, desempenho.medir_consulta("patrimonio"):
        raise erro
    assert falha.value is erro
    assert caplog.messages == ["consulta=patrimonio duracao_ms=500"]
    assert "SELECT" not in caplog.text
    assert "teste@example.com" not in caplog.text
