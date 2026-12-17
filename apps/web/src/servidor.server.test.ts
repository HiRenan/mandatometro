import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import servidor from "./servidor.server";

const { start } = vi.hoisted(() => ({
	start: vi.fn<(pedido: Request) => Promise<Response>>(),
}));
vi.mock("@tanstack/react-start/server", () => ({
	createServerEntry: (entrada: unknown) => entrada,
	createStartHandler: () => start,
	defaultStreamHandler: vi.fn(),
}));

const ACAO = "https://example.com/_serverFn/acao";
const LIMITE = 24 * 1024;

beforeEach(() => {
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	start.mockImplementation(async (pedido) => {
		try {
			const dados =
				pedido.method === "GET"
					? JSON.parse(
							new URL(pedido.url).searchParams.get("payload") ?? "null",
						)
					: await pedido.json();
			return Response.json(dados);
		} catch (erro) {
			console.error(String(erro));
			return Response.json({ erro: String(erro) }, { status: 500 });
		}
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	start.mockReset();
});

function fluxo(blocos: string[]) {
	const proximo = vi.fn((controle: ReadableStreamDefaultController) => {
		const bloco = blocos.shift();
		if (bloco === undefined) controle.close();
		else controle.enqueue(new TextEncoder().encode(bloco));
	});
	return {
		corpo: new ReadableStream({ pull: proximo }, { highWaterMark: 0 }),
		proximo,
	};
}

function post(body: BodyInit, cabecalhos?: HeadersInit, url = ACAO) {
	const headers = new Headers(cabecalhos);
	headers.set("Content-Type", "application/json");
	const opcoes = { method: "POST", headers, body, duplex: "half" as const };
	return new Request(url, opcoes);
}

async function conferirRecusa(
	resposta: Response,
	status: number,
	erro: string,
) {
	expect(resposta.status).toBe(status);
	expect(resposta.headers.get("Cache-Control")).toBe("no-store");
	expect(await resposta.json()).toEqual({ erro });
	expect(console.warn).toHaveBeenCalledExactlyOnceWith(
		`[server-functions] Pedido recusado: ${erro}.`,
	);
	expect(console.error).not.toHaveBeenCalled();
	expect(start).not.toHaveBeenCalled();
}

it("recusa tamanho declarado acima do teto antes de puxar o primeiro bloco", async () => {
	const { corpo, proximo } = fluxo(["{}"]);
	const resposta = await servidor.fetch(
		post(corpo, { "Content-Length": String(LIMITE + 1) }),
	);
	expect(proximo).not.toHaveBeenCalled();
	await conferirRecusa(resposta, 413, "corpo_grande");
});

it("recusa um fluxo sem tamanho declarado assim que ele excede o teto", async () => {
	const { corpo, proximo } = fluxo([
		"{}".padEnd(LIMITE / 2),
		" ".repeat(LIMITE / 2),
		" ",
		" ",
	]);
	const resposta = await servidor.fetch(post(corpo));
	expect(proximo).toHaveBeenCalledTimes(3);
	await conferirRecusa(resposta, 413, "corpo_grande");
});

it.each([ACAO, "https://example.com/_s%65rverFn/acao"])(
	"recusa JSON malformado sem repetir o corpo em %s",
	async (url) => {
		const marcador = "MARCADOR_FICTICIO";
		const resposta = await servidor.fetch(post(marcador, undefined, url));
		expect(await resposta.clone().text()).not.toContain(marcador);
		await conferirRecusa(resposta, 400, "corpo_invalido");
	},
);

it("também recusa JSON malformado na consulta GET da função", async () => {
	const marcador = "CONSULTA_FICTICIA";
	const resposta = await servidor.fetch(
		new Request(`${ACAO}?payload=${marcador}`),
	);
	expect(await resposta.clone().text()).not.toContain(marcador);
	await conferirRecusa(resposta, 400, "corpo_invalido");
});

it("encaminha o POST válido com os bytes no teto e conserva o agente", async () => {
	const json = JSON.stringify({ texto: "Uma opinião 🎲" });
	const bytes = new TextEncoder().encode(json).byteLength;
	const corpo = json.padEnd(json.length + LIMITE - bytes);
	const resposta = await servidor.fetch(
		post(corpo, { "User-Agent": "Navegador fictício" }),
	);
	expect(resposta.status).toBe(200);
	expect(await resposta.json()).toEqual({ texto: "Uma opinião 🎲" });
	expect(start).toHaveBeenCalledOnce();
	expect(start.mock.calls[0][0].headers.get("User-Agent")).toBe(
		"Navegador fictício",
	);
	expect(console.warn).not.toHaveBeenCalled();
});

it.each([
	new Request(ACAO),
	new Request(`${ACAO}?payload=%7B%7D`),
	post("{}", undefined, "https://example.com/opiniao"),
])("entrega as outras requisições intactas ao Start", async (pedido) => {
	start.mockResolvedValue(new Response(null, { status: 204 }));
	expect((await servidor.fetch(pedido)).status).toBe(204);
	expect(start.mock.calls[0][0]).toBe(pedido);
});

// O ISR da Vercel guarda a página com 200, 404 ou redirecionamento e não lê os
// cabeçalhos dela (lib/cache-das-paginas.ts).
describe("a página que o ISR guarda", () => {
	const FICHA = "https://example.com/parlamentares/81-agata-cedrolume";

	/** O contexto que a Vercel põe no processo da função, como o @vercel/functions lê. */
	function naVercel(addCacheTag: (etiqueta: string) => Promise<void>) {
		vi.stubGlobal(Symbol.for("@vercel/request-context") as never, {
			get: () => ({ addCacheTag }),
		});
	}

	function pagina(cabecalhos: Record<string, string>, status = 200) {
		const resposta = new Response("<html>A página.</html>", {
			status,
			headers: { "Content-Type": "text/html; charset=utf-8", ...cabecalhos },
		});
		start.mockResolvedValue(resposta);
		return resposta;
	}

	it("leva a etiqueta pelo contexto da função, antes de sair", async () => {
		const etiquetas: string[] = [];
		naVercel(async (etiqueta) => {
			await Promise.resolve();
			etiquetas.push(etiqueta);
		});
		const doStart = pagina({ "Vercel-Cache-Tag": "parlamentares" });

		const resposta = await servidor.fetch(new Request(FICHA));

		expect(resposta).toBe(doStart);
		expect(etiquetas).toEqual(["parlamentares"]);
	});

	it("sai com 503 e o mesmo HTML quando pede para não ser guardada", async () => {
		naVercel(async () => {});
		pagina({
			"Vercel-Cache-Tag": "parlamentares",
			"Cache-Control": "no-store",
		});

		const resposta = await servidor.fetch(new Request(FICHA));

		expect(resposta.status).toBe(503);
		expect(resposta.headers.get("Content-Type")).toBe(
			"text/html; charset=utf-8",
		);
		expect(await resposta.text()).toBe("<html>A página.</html>");
	});

	// O Nitro recompõe o endereço da página dentro da função. Se um dia não
	// conseguir, o Start recebe o endereço interno, e o 404 dele ficaria guardado
	// no lugar da página (nitrojs/nitro#4446).
	it.each([
		"/parlamentares-isr?__isr_route=",
		"/parlamentares/[id]-isr",
		"/votacoes/[id]-isr?uf=SP",
	])(
		"sai com 503 quando a função recebe o endereço interno, como %s",
		async (endereco) => {
			naVercel(async () => {});
			pagina({}, 404);

			const { status } = await servidor.fetch(
				new Request(`https://example.com${endereco}`),
			);

			expect(status).toBe(503);
			expect(vi.mocked(console.error).mock.calls).toEqual([
				["[cache] A função não recebeu o endereço da página."],
			]);
		},
	);

	it("o não encontrado de verdade continua 404", async () => {
		naVercel(async () => {});
		for (const endereco of [FICHA, "https://example.com/nao-existe-isr"]) {
			const doStart = pagina({}, 404);

			expect(await servidor.fetch(new Request(endereco))).toBe(doStart);
		}
	});

	it("a falha da etiqueta vai ao log, e a página sai do mesmo jeito", async () => {
		naVercel(async () => {
			throw new Error("MARCADOR_FICTICIO");
		});
		const doStart = pagina({ "Vercel-Cache-Tag": "votacoes" });

		expect(await servidor.fetch(new Request(FICHA))).toBe(doStart);

		expect(vi.mocked(console.error).mock.calls).toEqual([
			["[cache] A página saiu sem a etiqueta."],
		]);
	});

	it("as outras páginas saem como o Start respondeu", async () => {
		const addCacheTag = vi.fn(async () => {});
		naVercel(addCacheTag);
		for (const doStart of [
			pagina({ "Cache-Control": "no-store" }),
			pagina({}, 500),
		]) {
			start.mockResolvedValue(doStart);

			expect(await servidor.fetch(new Request(FICHA))).toBe(doStart);
		}
		expect(addCacheTag).not.toHaveBeenCalled();
	});

	it("fora da Vercel, sem o contexto, a etiqueta não faz nada", async () => {
		const doStart = pagina({ "Vercel-Cache-Tag": "parlamentares" });

		expect(await servidor.fetch(new Request(FICHA))).toBe(doStart);
		expect(console.error).not.toHaveBeenCalled();
	});
});
