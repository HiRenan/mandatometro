import { isNotFound } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
import { buscarJogo, buscarJogos } from "./jogo/paginas.functions";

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

vi.mock("@/env", () => ({ ENV: {} }));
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
