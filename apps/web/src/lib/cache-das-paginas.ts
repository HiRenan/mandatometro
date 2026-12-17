import { ENV } from "@/env";

// O que as páginas com dados da API dizem à Vercel sobre a cópia delas, nos
// cabeçalhos da rota. Os prazos e a atualização antes da hora estão no
// docs/hospedagem.md. Fora da Vercel, as páginas saem sem nada disto.

/**
 * A página que a CDN da Vercel guarda pelo prazo, em segundos. A rota só pede
 * isto quando tem os dados: o "não encontrado" e a falha saem sem prazo, e o
 * pedido seguinte roda a função de novo.
 */
export function cabecalhosDaCdn(etiqueta: string, segundos: number) {
	return ENV.VERCEL_ENV
		? {
				"Vercel-CDN-Cache-Control": `max-age=${segundos}`,
				"Vercel-Cache-Tag": etiqueta,
			}
		: undefined;
}
