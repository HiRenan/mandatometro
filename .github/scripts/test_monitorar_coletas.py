import unittest
from datetime import UTC, datetime, timedelta

from monitorar_coletas import conferir


class MonitorarColetas(unittest.TestCase):
    def test_janela_de_48_horas(self):
        agora = datetime(2026, 12, 12, 12, tzinfo=UTC)
        self.assertEqual(conferir([], agora), 1)
        for horas, esperado in [(1, 0), (48, 0), (49, 1)]:
            inicio = agora - timedelta(hours=horas)
            execucao = {"createdAt": inicio.isoformat(), "url": "https://example.com"}
            self.assertEqual(conferir([execucao], agora), esperado)
