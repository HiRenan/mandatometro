"""Cópia curta das leituras públicas na CDN da Vercel.

Só a entrada da Vercel (`apps/backend/app.py`) usa este módulo: no Docker e no `pnpm dev`, a API
responde como sempre.
"""

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# A lista inteira do que pode ser guardado. Rota nova nasce sem cache.
LEITURAS_PUBLICAS = frozenset(
    {
        "/parlamentares",
        "/parlamentares/{id}",
        "/parlamentares/{id}/patrimonio",
        "/parlamentares/{id}/votos",
        "/temas",
        "/votacoes/{id}",
    }
)


class CacheDasLeituras:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] != "GET":
            await self.app(scope, receive, send)
            return

        async def com_cache(mensagem: Message) -> None:
            # O roteador põe a rota casada no scope antes de responder.
            if (
                mensagem["type"] == "http.response.start"
                and mensagem["status"] == 200
                and getattr(scope.get("route"), "path_format", None) in LEITURAS_PUBLICAS
            ):
                cabecalhos = MutableHeaders(scope=mensagem)
                cabecalhos["Vercel-CDN-Cache-Control"] = "max-age=600"
                cabecalhos["Cache-Control"] = "public, max-age=0, must-revalidate"
            await send(mensagem)

        await self.app(scope, receive, com_cache)
