import { getRequest, setResponseHeader } from "@tanstack/react-start/server";

/** O maior prazo da Vercel, um ano. A publicação nova começa com o cache vazio. */
const ATE_A_PROXIMA_PUBLICACAO = 31_536_000;

/**
 * Devolve os dados e pede à Vercel que guarde a resposta na borda pelo prazo, em
 * segundos: a próxima pessoa da região recebe a cópia, sem rodar a função. Serve
 * a uma leitura igual para todo mundo, e só no return, depois de tudo o que pode
 * falhar: o Start responde 200 também com o erro e com o "não encontrado", e a
 * Vercel guardaria os dois.
 *
 * Só a chamada da navegação (/_serverFn/) é guardada. Na montagem do HTML, a
 * mesma leitura roda dentro do servidor, e a resposta é a página inteira, que
 * pode ser a de uma conta.
 *
 * O Start responde 403 à chamada que não vem do próprio site, pelo
 * Sec-Fetch-Site: como ele muda a resposta, entra no Vary. Sem ele, o navegador
 * antigo continua na função.
 */
export function guardarNaBorda<T>(
	dados: T,
	segundos = ATE_A_PROXIMA_PUBLICACAO,
): T {
	const pedido = getRequest();
	if (
		pedido.method === "GET" &&
		new URL(pedido.url).pathname.startsWith("/_serverFn/") &&
		pedido.headers.get("Sec-Fetch-Site") === "same-origin"
	) {
		setResponseHeader("Vercel-CDN-Cache-Control", `max-age=${segundos}`);
		setResponseHeader("Vary", "Sec-Fetch-Site");
	}
	return dados;
}
