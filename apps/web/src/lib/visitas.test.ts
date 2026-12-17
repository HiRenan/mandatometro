// @vitest-environment jsdom

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acompanharVisitas, avisarVisitas, caminhoQueConta } from "./visitas";

// A API é um endereço de mentira, e o fetch, simulado. O API_URL muda por teste.
const ambiente = vi.hoisted(() => ({
	API_URL: "https://api.exemplo.test" as string | undefined,
}));
vi.mock("@/env", () => ({ ENV: ambiente }));

beforeEach(() => {
	ambiente.API_URL = "https://api.exemplo.test";
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** Simula a API: cada pedido recebe 204, e o pedido fica guardado. */
function api(
	responder: () => Promise<Response> = async () =>
		new Response(null, { status: 204 }),
) {
	const pedidos: Request[] = [];
	const fetch = vi.fn(async (endereco: string, opcoes: RequestInit) => {
		pedidos.push(new Request(endereco, opcoes));
		return responder();
	});
	vi.stubGlobal("fetch", fetch);
	return { fetch, pedidos };
}

describe("o caminho que conta", () => {
	it("as páginas públicas contam pelo caminho", () => {
		expect(caminhoQueConta("/")).toBe("/");
		expect(caminhoQueConta("/trilhas/processo-legislativo/apresentacao")).toBe(
			"/trilhas/processo-legislativo/apresentacao",
		);
		expect(caminhoQueConta("/parlamentares/123-nome")).toBe(
			"/parlamentares/123-nome",
		);
		expect(caminhoQueConta("/votacoes/139")).toBe("/votacoes/139");
	});

	it("o painel e as telas da conta não contam", () => {
		for (const caminho of [
			"/painel",
			"/painel/",
			"/painel/numeros",
			"/perfil",
			"/login",
			"/cadastro",
			"/cadastro/confirmar",
			"/cadastro/excluir",
			"/newsletter/sair",
		]) {
			expect(caminhoQueConta(caminho), caminho).toBeNull();
		}
	});

	it("uma página que só começa com o mesmo nome conta", () => {
		expect(caminhoQueConta("/paineis")).toBe("/paineis");
		expect(caminhoQueConta("/perfilado")).toBe("/perfilado");
	});

	it("um endereço que a API não aceita não conta", () => {
		const maior = `/${"a".repeat(159)}`;
		expect(caminhoQueConta(maior)).toBe(maior);
		for (const caminho of [
			`${maior}a`,
			"/trilhas/política",
			"/Trilhas",
			'/trilhas/"',
			"/trilhas/%25",
			"",
		]) {
			expect(caminhoQueConta(caminho), caminho).toBeNull();
		}
	});
});

describe("o aviso das visitas", () => {
	it("manda as páginas num POST sem cookie e sem consulta prévia do CORS", async () => {
		const { pedidos } = api();

		await avisarVisitas(["/", "/", "/trilhas"]);

		expect(pedidos).toHaveLength(1);
		const [pedido] = pedidos;
		expect(pedido.method).toBe("POST");
		expect(pedido.url).toBe("https://api.exemplo.test/visitas");
		expect(pedido.credentials).toBe("omit");
		expect(pedido.keepalive).toBe(true);
		// Outro tipo ou outro cabeçalho faria o navegador mandar o OPTIONS antes.
		expect([...pedido.headers]).toEqual([
			["content-type", "text/plain;charset=UTF-8"],
		]);
		expect(await pedido.json()).toEqual({ caminhos: ["/", "/", "/trilhas"] });
	});

	it("o pedido sai na hora, porque a página pode estar fechando", () => {
		const { fetch } = api();

		void avisarVisitas(["/"]);

		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("sem o AbortSignal.timeout do navegador, desiste nos mesmos 10 segundos", async () => {
		vi.useFakeTimers();
		const timeout = AbortSignal.timeout;
		Reflect.set(AbortSignal, "timeout", undefined);
		try {
			// A API nunca responde: só o prazo termina o pedido.
			const fetch = vi.fn(
				(_endereco: string, { signal }: RequestInit) =>
					new Promise((_resolver, recusar) => {
						signal?.addEventListener("abort", () => recusar(signal.reason));
					}),
			);
			vi.stubGlobal("fetch", fetch);
			const terminou = vi.fn();

			void avisarVisitas(["/jogos"]).then(terminou);
			await vi.advanceTimersByTimeAsync(9_999);
			expect(fetch).toHaveBeenCalledTimes(1);
			expect(terminou).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);

			expect(terminou).toHaveBeenCalledTimes(1);
		} finally {
			Reflect.set(AbortSignal, "timeout", timeout);
		}
	});

	it("sem o API_URL, nada é pedido", async () => {
		const { fetch } = api();
		ambiente.API_URL = "";

		await avisarVisitas(["/votacoes"]);

		expect(fetch).not.toHaveBeenCalled();
	});

	it.each([
		["a rede caída", () => Promise.reject(new TypeError("Failed to fetch"))],
		["a API fora do ar", async () => new Response(null, { status: 503 })],
		["a cota cheia", async () => new Response(null, { status: 429 })],
	])(
		"com %s, o aviso some sem erro, sem console e sem outra tentativa",
		async (_caso, responder) => {
			const erro = vi.spyOn(console, "error").mockImplementation(() => {});
			const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
			const { fetch } = api(responder);

			await expect(avisarVisitas(["/trilhas"])).resolves.toBeUndefined();

			expect(fetch).toHaveBeenCalledTimes(1);
			expect(erro).not.toHaveBeenCalled();
			expect(aviso).not.toHaveBeenCalled();
		},
	);
});

describe("as páginas de uma visita", () => {
	/** Um site pequeno, com o router de verdade, num histórico de memória. */
	async function site(comeco: string) {
		const raiz = createRootRoute();
		const rotas = ["/", "/trilhas", "/votacoes/$id", "/painel"].map((path) =>
			createRoute({ getParentRoute: () => raiz, path }),
		);
		const router = createRouter({
			routeTree: raiz.addChildren(rotas),
			history: createMemoryHistory({ initialEntries: [comeco] }),
		});
		await router.load();
		return router;
	}

	/** A aba sai da frente da pessoa ou volta para ela. */
	function aba(estado: DocumentVisibilityState) {
		vi.spyOn(document, "visibilityState", "get").mockReturnValue(estado);
		document.dispatchEvent(new Event("visibilitychange"));
	}

	it("seguem juntas, só quando a aba sai da frente", async () => {
		const router = await site("/votacoes/139");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		await router.navigate({ to: "/trilhas" });
		await router.navigate({ to: "/" });
		await router.navigate({ to: "/trilhas" });
		expect(avisar).not.toHaveBeenCalled();
		aba("hidden");

		// Em ordem alfabética, para não revelar a ordem da visita. A repetida fica.
		expect(avisar.mock.calls).toEqual([
			[["/", "/trilhas", "/trilhas", "/votacoes/139"]],
		]);
		parar();
	});

	it("voltar para a aba não soma nem reenvia", async () => {
		const router = await site("/");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		aba("hidden");
		aba("visible");
		aba("hidden");
		aba("visible");
		expect(avisar.mock.calls).toEqual([[["/"]]]);
		await router.navigate({ to: "/trilhas" });
		aba("visible");
		expect(avisar).toHaveBeenCalledTimes(1);
		aba("hidden");

		expect(avisar.mock.calls).toEqual([[["/"]], [["/trilhas"]]]);
		parar();
	});

	it("o pagehide avisa quando o visibilitychange não vem, e só uma vez", async () => {
		const router = await site("/");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		window.dispatchEvent(new Event("pagehide"));
		expect(avisar.mock.calls).toEqual([[["/"]]]);
		aba("hidden");
		expect(avisar).toHaveBeenCalledTimes(1);
		aba("visible");
		await router.navigate({ to: "/trilhas" });
		aba("hidden");
		window.dispatchEvent(new Event("pagehide"));

		expect(avisar.mock.calls).toEqual([[["/"]], [["/trilhas"]]]);
		parar();
	});

	it("na décima página, o aviso sai na hora e começa outra lista", async () => {
		const { pedidos } = api();
		// Os endereços mais longos que contam: o corpo ainda cabe no que a API lê.
		const ids = ["a", "b"].map((letra) => letra.repeat(150));
		const router = await site(`/votacoes/${ids[0]}`);

		const parar = acompanharVisitas(router);
		for (let pagina = 2; pagina <= 9; pagina++) {
			await router.navigate({
				to: "/votacoes/$id",
				params: { id: ids[(pagina + 1) % 2] },
			});
		}
		expect(pedidos).toHaveLength(0);
		await router.navigate({
			to: "/votacoes/$id",
			params: { id: ids[1] },
		});
		expect(pedidos).toHaveLength(1);
		await router.navigate({ to: "/" });
		expect(pedidos).toHaveLength(1);
		aba("hidden");

		const corpos = await Promise.all(pedidos.map((pedido) => pedido.text()));
		expect(corpos.map((corpo) => JSON.parse(corpo).caminhos)).toEqual([
			[
				...Array(5).fill(`/votacoes/${ids[0]}`),
				...Array(5).fill(`/votacoes/${ids[1]}`),
			],
			["/"],
		]);
		expect(new TextEncoder().encode(corpos[0]).length).toBeLessThanOrEqual(
			2048,
		);
		parar();
	});

	it("o painel não entra na lista e, sozinho, não avisa", async () => {
		const router = await site("/painel");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		aba("hidden");
		expect(avisar).not.toHaveBeenCalled();
		aba("visible");
		await router.navigate({ to: "/" });
		await router.navigate({ to: "/painel" });
		aba("hidden");

		expect(avisar.mock.calls).toEqual([[["/"]]]);
		parar();
	});

	it("a troca só da busca ou do trecho não conta de novo", async () => {
		const router = await site("/votacoes/139");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		await router.navigate({ to: ".", search: { uf: "SC" } });
		await router.navigate({ to: ".", hash: "votos" });
		aba("hidden");

		expect(avisar.mock.calls).toEqual([[["/votacoes/139"]]]);
		parar();
	});

	it("ligar de novo no mesmo router não conta a primeira página outra vez nem perde a lista", async () => {
		// No dev, o React em modo estrito monta o efeito, desmonta e monta de novo.
		const router = await site("/");
		const avisar = vi.fn();

		acompanharVisitas(router, avisar)();
		const parar = acompanharVisitas(router, avisar);
		await router.navigate({ to: "/trilhas" });
		aba("hidden");

		expect(avisar.mock.calls).toEqual([[["/", "/trilhas"]]]);
		parar();
	});

	it("depois de parar, nada mais conta nem avisa", async () => {
		const router = await site("/");
		const avisar = vi.fn();

		const parar = acompanharVisitas(router, avisar);
		aba("hidden");
		aba("visible");
		await router.navigate({ to: "/trilhas" });
		parar();
		await router.navigate({ to: "/" });
		aba("hidden");
		window.dispatchEvent(new Event("pagehide"));

		expect(avisar.mock.calls).toEqual([[["/"]]]);
	});

	it("a lista fica só na memória da página", async () => {
		const { pedidos } = api();
		const guardar = vi.spyOn(Storage.prototype, "setItem");
		const router = await site("/");

		const parar = acompanharVisitas(router);
		await router.navigate({ to: "/trilhas" });
		aba("hidden");

		expect(pedidos).toHaveLength(1);
		expect(guardar).not.toHaveBeenCalled();
		expect(document.cookie).toBe("");
		parar();
	});
});
