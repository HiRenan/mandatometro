import { describe, expect, it } from "vitest";
import {
	cabecalhosDaPagina,
	metaDaImagem,
	metaDaInicial,
	metaDaPagina,
	preloadDaFonte,
} from "./meta";

describe("metaDaInicial", () => {
	it("associa as grafias da marca ao mesmo endereço da página inicial", () => {
		expect(metaDaInicial("https://mandatometro.com.br", true)).toContainEqual({
			"script:ld+json": expect.objectContaining({
				"@type": "WebSite",
				name: "Mandatômetro",
				alternateName: "Mandatometro",
				url: "https://mandatometro.com.br/",
			}),
		});
	});

	it("explica a oferta na aba, na busca e na prévia", () => {
		const titulo = "Mandatômetro · Educação política com trilhas e jogos";
		const descricao =
			"Aprenda como uma ideia vira lei em trilhas e jogos gratuitos. Confira os votos de deputados e senadores e leia o jornal semanal com fontes oficiais.";
		expect(metaDaInicial("https://exemplo.test", true)).toEqual(
			expect.arrayContaining([
				{ title: titulo },
				{ name: "description", content: descricao },
				{ property: "og:title", content: titulo },
				{ property: "og:description", content: descricao },
				{ property: "og:type", content: "website" },
			]),
		);
	});

	it("a prévia sem API anuncia apenas o que oferece", () => {
		const meta = JSON.stringify(metaDaInicial("https://exemplo.test", false));
		expect(meta).toContain("jogos");
		expect(meta).not.toMatch(/parlamentar|jornal/);
	});
});

describe("metaDaPagina", () => {
	it("continua com o nome do site depois do título da página", () => {
		expect(
			metaDaPagina({ titulo: "Trilhas", descricao: "Artigos curtos." })[0],
		).toEqual({ title: "Trilhas · Mandatômetro" });
	});
});

describe("metaDaImagem", () => {
	it("aponta a prévia pelo endereço completo do site, com ou sem a barra no fim", () => {
		for (const site of [
			"https://mandatometro.com.br",
			"https://mandatometro.com.br/",
		]) {
			expect(metaDaImagem(site)).toContainEqual({
				property: "og:image",
				content: "https://mandatometro.com.br/previa.png",
			});
		}
	});

	it("diz o tamanho, o tipo e o que a imagem mostra, e pede o cartão grande", () => {
		expect(metaDaImagem("http://localhost:3001")).toEqual([
			{ property: "og:image", content: "http://localhost:3001/previa.png" },
			{ property: "og:image:width", content: "1200" },
			{ property: "og:image:height", content: "630" },
			{ property: "og:image:type", content: "image/png" },
			{
				property: "og:image:alt",
				content:
					"Livro em forma de M com cinco fitas. Mandatômetro. A política brasileira de perto. Entenda a política brasileira, um passo de cada vez.",
			},
			{ name: "twitter:card", content: "summary_large_image" },
		]);
	});
});

describe("preloadDaFonte", () => {
	it("pede a fonte junto com o CSS, e só nas telas do media, quando há", () => {
		expect(preloadDaFonte("/fonte.woff2")).toEqual({
			rel: "preload",
			href: "/fonte.woff2",
			as: "font",
			type: "font/woff2",
			crossOrigin: "anonymous",
		});
		expect(preloadDaFonte("/fonte.woff2", "(min-width: 48rem)").media).toBe(
			"(min-width: 48rem)",
		);
	});
});

describe("cabecalhosDaPagina", () => {
	it("pede aos buscadores para não indexar a página fora da produção da Vercel", () => {
		for (const ambiente of ["preview", "development"]) {
			expect(cabecalhosDaPagina(ambiente)).toEqual({
				"X-Robots-Tag": "noindex",
			});
		}
	});

	it("não pede nada na produção nem fora da Vercel, no Docker e no pnpm dev", () => {
		for (const ambiente of ["production", undefined]) {
			expect(cabecalhosDaPagina(ambiente)).toBeUndefined();
		}
	});
});
