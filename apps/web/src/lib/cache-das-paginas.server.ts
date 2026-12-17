// O contexto que a Vercel põe no processo da função. O addCacheTag do
// @vercel/functions só lê este símbolo, e o Nitro também lê. O pacote inteiro
// gastaria de 60 a 110 ms de CPU a cada função que sobe (medido em 16/12/2026).
const CONTEXTO = Symbol.for("@vercel/request-context");

type ContextoDaVercel = {
	get?: () => { addCacheTag?: (etiqueta: string) => Promise<void> } | undefined;
};

/** O endereço da função de uma página do ISR, como /votacoes/[id]-isr. */
const ENDERECO_INTERNO = /(?:^\/parlamentares|\]|%5D)-isr$/i;

/** A mesma página, com o status que o ISR não guarda. */
function semGuardar(resposta: Response): Response {
	return new Response(resposta.body, {
		status: 503,
		headers: resposta.headers,
	});
}

/**
 * Cumpre o que a página pede ao ISR nos cabeçalhos (cache-das-paginas.ts), porque
 * ele decide pelo status:
 * - a etiqueta vai pelo contexto da função;
 * - a página que pede para não ser guardada sai com HTTP 503 e o mesmo HTML. O
 *   ISR guarda o 200 pelo dia inteiro. No 503, fica com a cópia boa que tiver e
 *   tenta de novo depois de 30 segundos.
 *
 * A função do ISR atende num endereço interno, e o Nitro põe o da página de volta
 * antes do Start. Se não conseguir (nitrojs/nitro#4446), o Start responde que a
 * página não existe, e o 404 também ficaria guardado: ele sai com 503.
 *
 * A resposta sem etiqueta sai como está. É o caso do redirecionamento de um
 * filtro vazio ou repetido (307), que o roteador faz sozinho. O ISR o guarda pelo
 * mesmo dia, e atualizar por etiqueta não o alcança.
 */
export async function entregarAoIsr(
	caminho: string,
	resposta: Response,
): Promise<Response> {
	if (ENDERECO_INTERNO.test(caminho)) {
		console.error("[cache] A função não recebeu o endereço da página.");
		return semGuardar(resposta);
	}
	const etiqueta = resposta.headers.get("Vercel-Cache-Tag");
	if (!etiqueta) {
		return resposta;
	}
	if (resposta.headers.get("Cache-Control") === "no-store") {
		return semGuardar(resposta);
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
