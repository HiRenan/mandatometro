"""Contador público de páginas vistas, com cotas por página e global, sem credenciais."""

import logging
from collections import Counter
from datetime import UTC, timedelta
from math import ceil
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Connection, delete, func, literal, select, union_all
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from mandatometro import db
from mandatometro.api.contas import validar_origem
from mandatometro.api.pedidos_publicos import agente_e_robo, ler_json_limitado, tipo_do_corpo
from mandatometro.db.modelos import (
    TAMANHO_CAMINHO_VISITA,
    Edicao,
    LimiteVisita,
    LimiteVisitaPagina,
    Parlamentar,
    Visita,
    Votacao,
)
from mandatometro.paginas_publicas import CAMINHOS_PUBLICOS, normalizar_caminho

logger = logging.getLogger(__name__)
router = APIRouter(tags=["visitas"])
LIMITE_POR_PAGINA = 600
LIMITE_GLOBAL_POR_MINUTO = 3000
LIMITE_DO_CORPO = 2048
LIMITE_DO_LOTE = 10
TIPO_DO_LOTE = "text/plain"
_FUSO = ZoneInfo("America/Sao_Paulo")
_ITENS = {"edicoes": Edicao, "parlamentares": Parlamentar, "votacoes": Votacao}


class PedidoVisita(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    caminho: str = Field(max_length=TAMANHO_CAMINHO_VISITA)


class LoteDeVisitas(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    caminhos: list[str] = Field(min_length=1, max_length=LIMITE_DO_LOTE)


async def _ler_caminhos(request: Request) -> list[str]:
    if tipo_do_corpo(request) != TIPO_DO_LOTE:
        # O formato de antes da #409, que uma aba aberta ainda pode mandar.
        return [(await ler_json_limitado(request, PedidoVisita, LIMITE_DO_CORPO)).caminho]
    # O text/plain dispensa a consulta prévia do CORS, que barrava os outros sites.
    validar_origem(request)
    lote = await ler_json_limitado(request, LoteDeVisitas, LIMITE_DO_CORPO, tipo=TIPO_DO_LOTE)
    return lote.caminhos


def _agrupar(caminhos: list[str]) -> Counter[str]:
    """Quantas vezes cada página aparece. O caminho inválido sai sozinho, sem levar o lote."""
    normalizados = (
        normalizar_caminho(caminho)
        for caminho in caminhos
        if len(caminho) <= TAMANHO_CAMINHO_VISITA
    )
    return Counter(caminho for caminho in normalizados if caminho is not None)


def _existentes(conexao: Connection, vistas: Counter[str]) -> dict[str, int]:
    """Só as páginas que existem, com os itens do banco conferidos numa consulta."""
    ids: dict[str, list[int]] = {}
    for caminho in vistas.keys() - CAMINHOS_PUBLICOS:
        _, tipo, id_ = caminho.split("/")
        ids.setdefault(tipo, []).append(int(id_))
    if not ids:
        return dict(vistas)

    consultas = []
    for tipo, do_tipo in ids.items():
        modelo = _ITENS[tipo]
        consulta = select(literal(tipo), modelo.id).where(modelo.id.in_(do_tipo))
        if modelo is Edicao:
            consulta = consulta.where(Edicao.estado == "publicada")
        consultas.append(consulta)
    itens = {f"/{tipo}/{id_}" for tipo, id_ in conexao.execute(union_all(*consultas))}
    return {
        caminho: vezes
        for caminho, vezes in vistas.items()
        if caminho in CAMINHOS_PUBLICOS or caminho in itens
    }


def _admitir(vistas: dict[str, int], na_pagina: dict[str, int], no_site: int) -> dict[str, int]:
    """O que cabe nas duas cotas, em ordem alfabética, e não na ordem do lote."""
    admitidas: dict[str, int] = {}
    for caminho, vezes in sorted(vistas.items()):
        cabem = min(
            vezes,
            LIMITE_POR_PAGINA - na_pagina.get(caminho, 0),
            LIMITE_GLOBAL_POR_MINUTO - no_site - sum(admitidas.values()),
        )
        if cabem > 0:
            admitidas[caminho] = cabem
    return admitidas


def _somar(
    conexao: Connection,
    tabela: type[LimiteVisita | LimiteVisitaPagina | Visita],
    linhas: list[dict[str, object]],
) -> None:
    gravar = insert(tabela).values(linhas)
    conexao.execute(
        gravar.on_conflict_do_update(
            index_elements=list(tabela.__table__.primary_key.columns),
            set_={"quantidade": tabela.quantidade + gravar.excluded.quantidade},
        )
    )


def _contar(vistas: Counter[str]) -> int | None:
    """Soma o que cabe nas cotas. Se nada cabe, devolve os segundos até o próximo minuto."""
    with db.engine().begin() as conexao:
        existentes = _existentes(conexao, vistas)
        if not existentes:
            return None

        # O dia e o minuto são os da chegada, antes de esperar a vez.
        instante = conexao.execute(select(func.clock_timestamp())).scalar_one().astimezone(UTC)
        minuto = instante.replace(second=0, microsecond=0)
        # Entre ler o saldo e gravar, nenhum outro pedido do mesmo minuto entra. A trava acaba
        # com a transação, porque o pool do Neon troca de conexão a cada uma.
        conexao.execute(
            select(
                func.pg_advisory_xact_lock(
                    func.hashtext("mandatometro.visitas"), int(minuto.timestamp()) // 60
                )
            )
        )
        na_pagina = dict(
            conexao.execute(
                select(LimiteVisitaPagina.caminho, LimiteVisitaPagina.quantidade).where(
                    LimiteVisitaPagina.janela == minuto, LimiteVisitaPagina.caminho.in_(existentes)
                )
            ).all()
        )
        no_site = conexao.scalar(
            select(LimiteVisita.quantidade).where(LimiteVisita.janela == minuto)
        )
        admitidas = _admitir(existentes, na_pagina, no_site or 0)
        if not admitidas:
            return ceil((minuto + timedelta(minutes=1) - instante).total_seconds())

        por_pagina = [
            {"janela": minuto, "caminho": caminho, "quantidade": vezes}
            for caminho, vezes in admitidas.items()
        ]
        no_total = [{"janela": minuto, "quantidade": sum(admitidas.values())}]
        for cota, linhas in ((LimiteVisitaPagina, por_pagina), (LimiteVisita, no_total)):
            if no_site is None:
                # Só a primeira visita do minuto limpa, para a fila andar mais depressa.
                conexao.execute(delete(cota).where(cota.janela < minuto - timedelta(minutes=1)))
            _somar(conexao, cota, linhas)
        dia = instante.astimezone(_FUSO).date()
        no_dia = [
            {"dia": dia, "caminho": caminho, "quantidade": vezes}
            for caminho, vezes in admitidas.items()
        ]
        _somar(conexao, Visita, no_dia)
    return None


def _resposta(codigo: int, *, tentar_em: int | None = None) -> Response:
    cabecalhos = {"Cache-Control": "no-store"}
    if tentar_em is not None:
        cabecalhos["Retry-After"] = str(tentar_em)
    return Response(status_code=codigo, headers=cabecalhos)


@router.post(
    "/visitas",
    status_code=204,
    response_class=Response,
    summary="Contar páginas vistas",
    description=(
        "Soma as páginas públicas vistas no site, pelo caminho sem query ou fragmento. O site "
        "manda até 10 caminhos por pedido, num JSON com o tipo text/plain, aceito só com a "
        "origem do site. O formato anterior, de um caminho em application/json, continua "
        "valendo. A contagem usa o dia em Brasília na chegada do pedido. Caminhos inválidos e "
        "robôs conhecidos são ignorados com a mesma resposta vazia de uma visita contada. "
        "Quando só parte do lote cabe nas cotas, a API conta essa parte."
    ),
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {"schema": PedidoVisita.model_json_schema()},
                TIPO_DO_LOTE: {
                    "schema": {
                        "type": "string",
                        "contentMediaType": "application/json",
                        "contentSchema": LoteDeVisitas.model_json_schema(),
                    }
                },
            },
        }
    },
    responses={
        429: {
            "description": "Nenhuma visita coube na cota por página ou na global do minuto.",
            "headers": {
                "Retry-After": {
                    "schema": {"type": "integer"},
                    "description": "Segundos até o próximo minuto.",
                }
            },
        },
        503: {"description": "Operação no banco não confirmada."},
    },
)
async def registrar_visita(request: Request) -> Response:
    if agente_e_robo(request):
        return _resposta(204)
    try:
        vistas = _agrupar(await _ler_caminhos(request))
    except HTTPException:
        return _resposta(204)
    if not vistas:
        return _resposta(204)

    try:
        tentar_em = await run_in_threadpool(_contar, vistas)
    except SQLAlchemyError:
        logger.warning("Banco indisponível no contador de visitas.")
        return _resposta(503)

    return _resposta(204) if tentar_em is None else _resposta(429, tentar_em=tentar_em)
