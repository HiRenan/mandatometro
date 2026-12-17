"""Cópia curta das leituras públicas na CDN da Vercel.

Só a entrada da Vercel (`apps/backend/app.py`) usa este módulo: no Docker e no `pnpm dev`, a API
responde como sempre.
"""

import re

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# A lista inteira do que pode ser guardado. Rota nova nasce sem cache. Vale o caminho inteiro do
# pedido: num roteador dentro de outro, a rota casada só traz o fim dele, e /contas/temas passaria
# por /temas.
LEITURAS_PUBLICAS = re.compile(
    r"""
    /parlamentares
    | /parlamentares/[0-9]+
    | /parlamentares/[0-9]+/patrimonio
    | /parlamentares/[0-9]+/votos
    | /temas
    | /votacoes/[0-9]+
    """,
    re.VERBOSE,
)


class CacheDasLeituras:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] != "GET"
            or not LEITURAS_PUBLICAS.fullmatch(scope["path"])
        ):
            await self.app(scope, receive, send)
            return

        async def com_cache(mensagem: Message) -> None:
            if mensagem["type"] == "http.response.start" and mensagem["status"] == 200:
                cabecalhos = MutableHeaders(scope=mensagem)
                cabecalhos["Vercel-CDN-Cache-Control"] = "max-age=600"
                cabecalhos["Cache-Control"] = "public, max-age=0, must-revalidate"
            await send(mensagem)

        await self.app(scope, receive, com_cache)
