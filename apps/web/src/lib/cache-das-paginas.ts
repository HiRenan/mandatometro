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

/**
 * A página que o ISR da Vercel guarda por 24 horas. O prazo é dele, e a rota só
 * diz a etiqueta, também no "não encontrado" e no 301, que ele guarda como as
 * outras.
 *
 * A página que veio sem uma parte leva o no-store. O ISR decide pelo status, e
 * não pelo cabeçalho: quem cumpre o pedido é a entrada do site
 * (servidor.server.ts).
 */
export function cabecalhosDoIsr(etiqueta: string, inteira = true) {
	return ENV.VERCEL_ENV
		? {
				"Vercel-Cache-Tag": etiqueta,
				...(inteira ? {} : { "Cache-Control": "no-store" }),
			}
		: undefined;
}
