import { AsyncLocalStorage } from "node:async_hooks";
import { definePlugin } from "nitro";

// O plugin do Nitro que entra só no servidor que gera as páginas no build
// (paginas-no-build.ts). A página gerada fica igual até a próxima publicação:
// com uma leitura da API, ela mostraria um dado velho ou o aviso de que a API
// não respondeu. Por isso, a chamada nem sai, e a página que tentou falha, mesmo
// quando o código dela trata o erro.

/** As chamadas da página que está sendo gerada. */
const chamadas = new AsyncLocalStorage<string[]>();

export default definePlugin((app) => {
	globalThis.fetch = async (recurso) => {
		const { origin, pathname } = new URL(
			recurso instanceof Request ? recurso.url : recurso,
		);
		chamadas.getStore()?.push(origin + pathname);
		throw new Error("O build não usa a API.");
	};

	const gerar = app.fetch;
	app.fetch = (pedido) => {
		const feitas: string[] = [];
		return chamadas.run(feitas, async () => {
			const resposta = await gerar(pedido);
			// O corpo inteiro, porque uma chamada pode vir enquanto ele sai.
			const corpo = await resposta.arrayBuffer();
			return feitas.length > 0
				? new Response(
						`a página chamou ${feitas.join(" e ")}, e o build não usa a API`,
						{ status: 500 },
					)
				: new Response(corpo, resposta);
		});
	};
});
