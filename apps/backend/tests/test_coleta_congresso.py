import json

import pytest

from mandatometro.cli import main
from mandatometro.coleta import camara, senado
from mandatometro.coleta.tipos import ResumoColeta


@pytest.mark.parametrize("falha", [None, "camara", "senado"])
def test_coleta_as_duas_casas_no_mesmo_periodo(monkeypatch, capsys, falha):
    def coletor(casa):
        def coletar(inicio, fim, **kwargs):
            return ResumoColeta(casa, inicio, fim, completa=casa != falha)

        return coletar

    monkeypatch.setattr(camara, "coletar", coletor("camara"))
    monkeypatch.setattr(senado, "coletar", coletor("senado"))
    periodo = ["--inicio", "2026-11-09", "--fim", "2026-11-15"]
    assert main(["coleta", "congresso", *periodo]) == int(falha is not None)
    resumos = [json.loads(linha) for linha in capsys.readouterr().out.splitlines()]
    assert [r["casa"] for r in resumos] == ["camara", "senado"]
    assert all(r["inicio"] == periodo[1] and r["fim"] == periodo[3] for r in resumos)


def test_recusa_periodo_incompleto():
    with pytest.raises(SystemExit) as erro:
        main(["coleta", "congresso", "--inicio", "2026-11-09"])
    assert erro.value.code == 2
