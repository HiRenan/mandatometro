"""Tempo observado pela API, sem SQL, parâmetros, resultados ou dados do pedido."""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from time import perf_counter_ns
from typing import Literal

logger = logging.getLogger(__name__)
LIMITE_MS = 300
Consulta = Literal[
    "parlamentares",
    "votos_por_valor",
    "votos_partido",
    "votos_total",
    "patrimonio",
    "painel_visitas",
    "painel_totais",
    "painel_fontes",
]


@contextmanager
def medir_consulta(nome: Consulta) -> Iterator[None]:
    inicio = perf_counter_ns()
    try:
        yield
    finally:
        ms = (perf_counter_ns() - inicio) // 1_000_000
        nivel = logging.WARNING if ms >= LIMITE_MS else logging.INFO
        logger.log(nivel, "consulta=%s duracao_ms=%d", nome, ms)
