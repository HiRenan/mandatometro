// O contexto que a Vercel põe no processo da função. O addCacheTag do
// @vercel/functions só lê este símbolo, e o Nitro também lê. O pacote inteiro
// gastaria de 60 a 110 ms de CPU a cada função que sobe (medido em 16/12/2026).
const CONTEXTO = Symbol.for("@vercel/request-context");

type ContextoDaVercel = {
	get?: () => { addCacheTag?: (etiqueta: string) => Promise<void> } | undefined;
};

/**
 * Cumpre o que a página pede ao ISR nos cabeçalhos (cache-das-paginas.ts), que
 * ele não lê:
 * - a etiqueta vai pelo contexto da função;
 * - a página que pede para não ser guardada sai com HTTP 503 e o mesmo HTML. O
 *   ISR guarda o 200 pelo dia inteiro. No 503, fica com a cópia boa que tiver e
 *   tenta de novo depois de 30 segundos.
 *
 * A página sem etiqueta não fica guardada e sai como está.
 */
export async function entregarAoIsr(resposta: Response): Promise<Response> {
	const etiqueta = resposta.headers.get("Vercel-Cache-Tag");
	if (!etiqueta) {
		return resposta;
	}
	if (resposta.headers.get("Cache-Control") === "no-store") {
		return new Response(resposta.body, {
			status: 503,
			headers: resposta.headers,
		});
	}
	const contexto = (
		globalThis as unknown as Record<symbol, ContextoDaVercel | undefined>
	)[CONTEXTO];
	try {
		await contexto?.get?.()?.addCacheTag?.(etiqueta);
	} catch {
		// Sem a etiqueta, a página só muda no fim do prazo.
		console.error("[cache] A página saiu sem a etiqueta.");
	}
	return resposta;
}
