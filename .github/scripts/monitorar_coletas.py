"""Confere a execução agendada bem-sucedida mais recente de coleta.yml."""

import json
import sys
from datetime import UTC, datetime, timedelta


def conferir(execucoes, agora):
    if execucoes:
        ultima = execucoes[0]
        inicio = datetime.fromisoformat(ultima["createdAt"])
        print(f"Última coleta diária com sucesso iniciada em {inicio}: {ultima['url']}")
        if agora - inicio <= timedelta(hours=48):
            return 0
    return 1


if __name__ == "__main__":
    if conferir(json.load(sys.stdin), datetime.now(UTC)):
        sys.exit("Sem coleta diária bem-sucedida nas últimas 48 h. Confira Coletar Congresso.")
