"""Cobertura da agenda do Congresso e conferência das gravações de cada Casa."""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from mandatometro.db.modelos import Fonte, Mandato, Parlamentar, Votacao, Voto


def periodo_agendado(ultima: str, hoje: date) -> tuple[date, date]:
    inicio = hoje - timedelta(days=7)
    if ultima:
        # A coleta anterior cobriu até a véspera do início do workflow.
        dia = datetime.fromisoformat(ultima).astimezone(ZoneInfo("America/Sao_Paulo")).date()
        inicio = min(inicio, dia)
    return inicio, hoje - timedelta(days=1)


def conferir(
    sessao: Session,
    casa: str,
    inicio: date,
    fim: date,
    desde: datetime,
    votacoes: int,
    votos: int,
) -> bool:
    # Inclui registros anteriores: uma votação que sumiu da resposta precisa de revisão.
    periodo = (Votacao.casa == casa, Votacao.data.between(inicio, fim))
    consultas = (
        (
            select(Mandato.fonte_id)
            .join(Parlamentar)
            .where(Parlamentar.casa == casa, Mandato.em_exercicio),
            None,
        ),
        (select(Votacao.fonte_id).where(*periodo), votacoes),
        (select(Voto.fonte_id).join(Votacao).where(*periodo), votos),
    )
    for nome, (consulta, esperado) in zip(
        ("mandatos", "votações", "votos"), consultas, strict=True
    ):
        registros = consulta.subquery()
        total, recentes = sessao.execute(
            select(func.count(), func.count().filter(Fonte.coletado_em >= desde, Fonte.url != ""))
            .select_from(registros)
            .outerjoin(Fonte, Fonte.id == registros.c.fonte_id)
        ).one()
        print(f"{casa} {nome}: {recentes} de {total} com fonte desta execução.")
        if recentes != total or (total == 0 if esperado is None else total != esperado):
            return False
    return True
