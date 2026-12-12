// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jogos, listarJogos } from "../jogo/paginas.server";
import { listarTrilhas, trilhas } from "./paginas.server";

const SITE = "https://mandatometro.com.br";
const arquivo = (nome: string) =>
	readFileSync(join(import.meta.dirname, "../../../public", nome), "utf8");

const caminhos = [
	"/trilhas",
	"/parlamentares",
	"/jogos",
	"/edicoes",
	"/termo",
	"/opiniao",
	...listarTrilhas(trilhas).flatMap(({ slug, artigos }) => {
		const trilha = `/trilhas/${slug}`;
		return [trilha, ...artigos.map((artigo) => `${trilha}/${artigo.slug}`)];
	}),
	...listarJogos(jogos).map(({ slug }) => `/jogos/${slug}`),
];

describe("arquivos públicos para leitores automáticos", () => {
	it("lista no sitemap.xml só a inicial e as páginas públicas com endereço fixo", () => {
		const xml = new DOMParser().parseFromString(
			arquivo("sitemap.xml"),
			"application/xml",
		);
		const enderecos = Array.from(
			xml.querySelectorAll("loc"),
			(loc) => loc.textContent,
		);
		expect(enderecos.sort()).toEqual(
			["/", ...caminhos].map((caminho) => SITE + caminho).sort(),
		);
	});

	it("liga o llms.txt a cada seção, trilha, artigo e jogo", () => {
		const texto = arquivo("llms.txt");
		const links = Array.from(
			texto.matchAll(/^- \[[^\]\n]+\]\(([^)]+)\): \S/gm),
			(item) => item[1],
		);
		for (const caminho of caminhos) {
			expect(links).toContain(SITE + caminho);
		}
	});

	it("indica o endereço do sitemap no robots.txt", () => {
		expect(arquivo("robots.txt").split(/\r?\n/)).toContain(
			`Sitemap: ${SITE}/sitemap.xml`,
		);
	});
});
