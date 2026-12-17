import { isNotFound } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buscarIndiceDoConteudo } from "./busca/busca.functions";
import { guardarNaBorda } from "./cache-da-borda.server";
import {
	buscarArtigo,
	buscarInicio,
	buscarQuiz,
	buscarQuizFinal,
	buscarTrilha,
	buscarTrilhas,
} from "./conteudo/paginas.functions";
import {
	edicaoDeExemplo,
	listaDeExemplo as edicoesDeExemplo,
} from "./edicoes/exemplos-de-teste";
import { buscarJogo, buscarJogos } from "./jogo/paginas.functions";
import {
	detalheDeExemplo,
	listaDeExemplo,
	patrimonioDeExemplo,
	votacaoDeExemplo,
	votosContraDeExemplo,
	votosDeExemplo,
} from "./parlamentares/exemplos-de-teste";

const { start } = vi.hoisted(() => ({
	start: {
		pedido: new Request("https://example.com/"),
		resposta: new Headers(),
	},
}));
vi.mock("@tanstack/react-start/server", () => ({
	getRequest: () => start.pedido,
	setResponseHeader: (nome: string, valor: string) =>
		start.resposta.set(nome, valor),
}));

vi.mock("@/env", () => ({ ENV: { API_URL: "https://api.exemplo.test" } }));
// O build troca o corpo de cada função pela chamada ao servidor. Aqui, ela é o
// próprio corpo, o que roda no servidor.
vi.mock("@tanstack/react-start", () => ({
	createServerFn: () => {
		const funcao = {
			validator: () => funcao,
			handler: (corpo: unknown) => corpo,
		};
		return funcao;
	},
}));

const NAVEGACAO = "https://example.com/_serverFn/abc?payload=%7B%7D";

/** O pedido que o Start está atendendo, com o Sec-Fetch-Site do navegador. */
function pedir(url: string, doNavegador?: string, method = "GET") {
	start.pedido = new Request(url, {
		method,
		headers: doNavegador ? { "Sec-Fetch-Site": doNavegador } : {},
	});
}

beforeEach(() => {
	start.resposta = new Headers();
});

it("guarda a chamada da navegação por um ano: a publicação nova começa vazia", () => {
	pedir(NAVEGACAO, "same-origin");
	const dados = { titulo: "Um artigo" };

	expect(guardarNaBorda(dados)).toBe(dados);

	expect(Object.fromEntries(start.resposta)).toEqual({
		"vercel-cdn-cache-control": "max-age=31536000",
		vary: "Sec-Fetch-Site",
	});
});

it("guarda pelo prazo pedido", () => {
	pedir(NAVEGACAO, "same-origin");

	guardarNaBorda({}, 600);

	expect(start.resposta.get("Vercel-CDN-Cache-Control")).toBe("max-age=600");
});

// Na montagem do HTML, a resposta é a página, que pode ser a de uma conta.
it.each([
	["na montagem do HTML", "https://example.com/perfil", "same-origin"],
	["de outro site, que o Start recusa", NAVEGACAO, "cross-site"],
	["sem o Sec-Fetch-Site", NAVEGACAO, undefined],
	["que escreve", NAVEGACAO, "same-origin", "POST"],
])("não guarda a chamada %s", (_, url, doNavegador, method?: string) => {
	pedir(url, doNavegador, method);
	const dados = [1, 2];

	expect(guardarNaBorda(dados)).toBe(dados);

	expect([...start.resposta]).toEqual([]);
});

describe("as leituras do conteúdo", () => {
	const trilha = "processo-legislativo";
	const buscar = async (funcao: unknown, data?: Record<string, string>) =>
		(funcao as (pedido: { data: unknown }) => unknown)({ data });

	it.each([
		["a lista das trilhas", buscarTrilhas],
		["a página inicial", buscarInicio],
		["uma trilha", buscarTrilha, { trilha }],
		["um artigo", buscarArtigo, { trilha, artigo: "quem-pode-propor-uma-lei" }],
		["o quiz", buscarQuiz, { trilha }],
		["o quiz final", buscarQuizFinal, { trilha }],
		["a lista dos jogos", buscarJogos],
		["um jogo", buscarJogo, { jogo: "comissoes" }],
		["o índice da busca", buscarIndiceDoConteudo],
	])("guarda %s", async (_, funcao, data?: Record<string, string>) => {
		pedir(NAVEGACAO, "same-origin");

		expect(await buscar(funcao, data)).toBeTypeOf("object");

		expect(start.resposta.get("Vercel-CDN-Cache-Control")).toBe(
			"max-age=31536000",
		);
	});

	it.each([
		["uma trilha", buscarTrilha, { trilha: "nao-existe" }],
		["um artigo", buscarArtigo, { trilha, artigo: "nao-existe" }],
		["o quiz", buscarQuiz, { trilha: "tres-poderes" }],
		["o quiz final", buscarQuizFinal, { trilha: "tres-poderes" }],
		["um jogo", buscarJogo, { jogo: "nao-existe" }],
	])("não guarda %s que não existe", async (_, funcao, data) => {
		pedir(NAVEGACAO, "same-origin");

		const erro = await buscar(funcao, data).catch((motivo) => motivo);

		expect(isNotFound(erro)).toBe(true);
		expect([...start.resposta]).toEqual([]);
	});
});

describe("as leituras da API", () => {
	const FICHA = { id: "81-agata-cedrolume", pagina: 1 };
	const LEITURAS = [
		["a lista das edições", "buscarEdicoes", { pagina: 1 }, 600],
		["uma edição", "buscarEdicao", { id: "7" }, 600],
		["as edições da busca", "buscarIndiceDasEdicoes", undefined, 300],
		["a lista dos parlamentares", "buscarParlamentares", {}, 600],
		["a página de um parlamentar", "buscarParlamentar", FICHA, 600],
		["uma votação", "buscarVotacao", { id: "139" }, 600],
	] as const;

	beforeEach(() => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		pedir(NAVEGACAO, "same-origin");
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	/** A API com os exemplos. O endereço com o trecho `sem` responde o `status`. */
	function api(sem?: string, status = 500) {
		const corpoDe = ({ pathname, search }: URL) => {
			const [, recurso, id, parte] = pathname.split("/");
			if (recurso === "votacoes") {
				return votacaoDeExemplo();
			}
			if (recurso === "edicoes") {
				return id
					? { ...edicaoDeExemplo(), id: Number(id) }
					: edicoesDeExemplo(2);
			}
			if (parte === "patrimonio") {
				return patrimonioDeExemplo();
			}
			if (parte === "votos") {
				return search.includes("com_o_partido")
					? votosContraDeExemplo()
					: votosDeExemplo(3);
			}
			return id ? detalheDeExemplo() : listaDeExemplo();
		};
		vi.stubGlobal("fetch", async ({ url }: Request) =>
			sem !== undefined && url.includes(sem)
				? new Response("{}", { status })
				: Response.json(corpoDe(new URL(url))),
		);
	}

	/** Uma leitura num módulo novo: o índice das edições fica na memória dele. */
	async function buscar(
		nome: (typeof LEITURAS)[number][1],
		data: unknown,
	): Promise<unknown> {
		vi.resetModules();
		const leituras = {
			...(await import("./busca/busca.functions")),
			...(await import("./edicoes/edicoes.functions")),
			...(await import("./parlamentares/parlamentares.functions")),
		};
		return (leituras[nome] as (pedido: { data: unknown }) => unknown)({ data });
	}

	it.each(LEITURAS)(
		"guarda %s por pouco tempo",
		async (_, nome, data, prazo) => {
			api();

			expect(await buscar(nome, data)).toBeTypeOf("object");

			expect(start.resposta.get("Vercel-CDN-Cache-Control")).toBe(
				`max-age=${prazo}`,
			);
		},
	);

	it.each(LEITURAS)(
		"não guarda %s com a API fora do ar",
		async (_, nome, data) => {
			api("");

			await expect(buscar(nome, data)).rejects.toThrow("não carregaram");

			expect([...start.resposta]).toEqual([]);
		},
	);

	// Quem abre a edição logo depois da publicação não pode receber o "não
	// encontrado" de quem abriu antes.
	it.each([
		["uma edição", "buscarEdicao", { id: "8" }],
		["a página de um parlamentar", "buscarParlamentar", FICHA],
		["uma votação", "buscarVotacao", { id: "140" }],
	] as const)("não guarda %s que não existe", async (_, nome, data) => {
		api("", 404);

		const erro = await buscar(nome, data).catch((motivo) => motivo);

		expect(isNotFound(erro)).toBe(true);
		expect([...start.resposta]).toEqual([]);
	});

	it.each([
		["o patrimônio", "/patrimonio"],
		["os votos contra o partido", "com_o_partido"],
	])("não guarda a página do parlamentar que veio sem %s", async (_, parte) => {
		api(parte);

		expect(await buscar("buscarParlamentar", FICHA)).toHaveProperty(
			"tipo",
			"parlamentar",
		);

		expect([...start.resposta]).toEqual([]);
	});
});
