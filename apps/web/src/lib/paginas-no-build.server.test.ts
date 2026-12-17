import { afterEach, expect, it, vi } from "vitest";
import semApi from "./paginas-no-build.server";

const HTML = "<!DOCTYPE html><html><body>A página.</body></html>";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** O servidor que gera as páginas, com o plugin e uma página que responde assim. */
function servidorCom(responder: (pedido: Request) => Promise<Response>) {
	// O plugin troca o fetch do processo: o stub o devolve no fim do teste.
	vi.stubGlobal("fetch", vi.fn());
	const app = { fetch: responder } as unknown as Parameters<typeof semApi>[0];
	semApi(app);
	return async (caminho: string) =>
		app.fetch(new Request(`http://localhost${caminho}`));
}

it("a página que chama a API falha, mesmo quando trata o erro", async () => {
	const pedir = servidorCom(async () => {
		await fetch("https://api.example.com/api/edicoes?pagina=2").catch(
			() => null,
		);
		return new Response(HTML);
	});

	const resposta = await pedir("/");

	expect(resposta.status).toBe(500);
	expect(await resposta.text()).toBe(
		"a página chamou https://api.example.com/api/edicoes, e o build não usa a API",
	);
});

it("vê também a chamada feita enquanto o HTML sai", async () => {
	const pedir = servidorCom(
		async () =>
			new Response(
				new ReadableStream({
					async pull(controle) {
						await fetch(
							new Request("https://api.example.com/api/votacoes"),
						).catch(() => null);
						controle.enqueue(new TextEncoder().encode(HTML));
						controle.close();
					},
				}),
			),
	);

	expect((await pedir("/")).status).toBe(500);
});

it("a página que não chama a API sai como o site respondeu, também ao lado de uma que chama", async () => {
	const pedir = servidorCom(async (pedido) => {
		if (new URL(pedido.url).pathname === "/com-api") {
			await fetch("https://api.example.com/").catch(() => null);
		}
		return new Response(HTML, {
			status: 404,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});
	});

	const [comApi, semChamada] = await Promise.all([
		pedir("/com-api"),
		pedir("/sem-api"),
	]);

	expect(comApi.status).toBe(500);
	expect(semChamada.status).toBe(404);
	expect(semChamada.headers.get("Content-Type")).toBe(
		"text/html; charset=utf-8",
	);
	expect(await semChamada.text()).toBe(HTML);
});
