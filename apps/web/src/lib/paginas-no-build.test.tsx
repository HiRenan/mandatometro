import {
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createRootRoute,
	createRoute,
	createRouter,
	redirect,
	Scripts,
} from "@tanstack/react-router";
import {
	createRequestHandler,
	defaultStreamHandler,
} from "@tanstack/react-router/ssr/server";
import type { NitroConfig, PrerenderRoute } from "nitro/types";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	conferirLista,
	conferirPagina,
	nitroDaVercel,
	paginasDoConteudo,
} from "./paginas-no-build";

// A pasta do site (apps/web), onde ficam a conteudo/ e a public/.
const RAIZ_DO_SITE = fileURLToPath(new URL("../..", import.meta.url));

const ARTIGO_NOVO = `---
titulo: Um artigo novo
resumo: Um artigo do teste.
ordem: 99
fontes:
  - titulo: Constituição Federal, art. 61
    url: https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm#art61
    consultadoEm: 2026-11-11
---

Um texto curto.
`;

const pastasTemporarias: string[] = [];

afterEach(() => {
	vi.restoreAllMocks();
	for (const pasta of pastasTemporarias.splice(0)) {
		rmSync(pasta, { recursive: true, force: true });
	}
});

/** Uma pasta temporária com uma cópia do conteúdo do site. */
function copiaDoConteudo(): string {
	const raiz = mkdtempSync(join(tmpdir(), "mandatometro-paginas-"));
	pastasTemporarias.push(raiz);
	cpSync(join(RAIZ_DO_SITE, "conteudo"), join(raiz, "conteudo"), {
		recursive: true,
	});
	return raiz;
}

describe("paginasDoConteudo", () => {
	// O sitemap.xml lista as páginas públicas, e o teste dele confere a lista com
	// o conteúdo (conteudo/arquivos-publicos.test.ts). O quiz e o quiz final
	// ficam fora de lá, e a página deles tem o caminho do arquivo.
	it("tem as páginas do sitemap, menos as que leem a API, e os quizzes", () => {
		const doSitemap = [
			...readFileSync(
				join(RAIZ_DO_SITE, "public/sitemap.xml"),
				"utf8",
			).matchAll(/<loc>([^<]+)<\/loc>/g),
		].map(([, endereco]) => new URL(endereco).pathname);
		const quizzes = readdirSync(join(RAIZ_DO_SITE, "conteudo/trilhas"), {
			encoding: "utf8",
			recursive: true,
		})
			.filter((arquivo) => /\bquiz(?:-final)?\.md$/.test(arquivo))
			.map(
				(arquivo) =>
					`/trilhas/${arquivo.replaceAll("\\", "/").replace(/\.md$/, "")}`,
			);

		expect(quizzes).not.toEqual([]);
		expect(paginasDoConteudo(RAIZ_DO_SITE).sort()).toEqual(
			[
				...doSitemap.filter(
					(caminho) => !["/parlamentares", "/edicoes"].includes(caminho),
				),
				...quizzes,
			].sort(),
		);
	});

	it("um artigo novo entra sozinho", () => {
		const raiz = copiaDoConteudo();
		const antes = paginasDoConteudo(raiz);

		writeFileSync(
			join(raiz, "conteudo/trilhas/tres-poderes/um-artigo-novo.md"),
			ARTIGO_NOVO,
		);

		expect(
			paginasDoConteudo(raiz).filter((pagina) => !antes.includes(pagina)),
		).toEqual(["/trilhas/tres-poderes/um-artigo-novo"]);
	});

	it("sem o arquivo do quiz, a página dele sai da lista", () => {
		const raiz = copiaDoConteudo();
		const antes = paginasDoConteudo(raiz);

		for (const quiz of ["quiz.md", "quiz-final.md"]) {
			rmSync(join(raiz, "conteudo/trilhas/processo-legislativo", quiz));
		}

		const depois = paginasDoConteudo(raiz);
		expect(antes.filter((pagina) => !depois.includes(pagina))).toEqual([
			"/trilhas/processo-legislativo/quiz",
			"/trilhas/processo-legislativo/quiz-final",
		]);
	});
});

describe("nitroDaVercel", () => {
	const paginas = paginasDoConteudo(RAIZ_DO_SITE);
	const naPrevia = nitroDaVercel(RAIZ_DO_SITE, "preview");
	const naProducao = nitroDaVercel(RAIZ_DO_SITE, "production");

	it("gera as páginas da lista, sem seguir os links delas, e para o build na falha", () => {
		expect(naProducao.prerender).toEqual({
			routes: paginas,
			crawlLinks: false,
			failOnError: true,
			autoSubfolderIndex: false,
		});
	});

	// Sem a regra, a Vercel serviria o mesmo arquivo em /trilhas e em /trilhas/. A
	// função manda o segundo para o primeiro.
	it.each([
		["na produção", naProducao],
		["fora da produção", naPrevia],
	])("%s, o endereço com a barra no fim vai para a função", (_, nitro) => {
		const [regra] = nitro.vercel.config.routes;

		expect(regra).toEqual({ src: "^/.+/$", dest: "/__server" });
		const comBarra = new RegExp(regra.src);
		expect(paginas.filter((pagina) => comBarra.test(pagina))).toEqual([]);
		expect(paginas.filter((pagina) => !comBarra.test(`${pagina}/`))).toEqual([
			"/",
		]);
	});

	// Sem a regra, o arquivo da inicial também sairia em /index.html, com HTTP 200.
	// O router não conhece esse endereço, e a página viraria "Página não encontrada"
	// no navegador.
	it.each([
		["na produção", naProducao],
		["fora da produção", naPrevia],
	])("%s, o /index.html vai para a função", (_, nitro) => {
		const [, regra] = nitro.vercel.config.routes;

		expect(regra).toEqual({ src: "^/index\\.html$", dest: "/__server" });
		const doArquivo = new RegExp(regra.src);
		expect(doArquivo.test("/index.html")).toBe(true);
		expect(paginas.filter((pagina) => doArquivo.test(pagina))).toEqual([]);
	});

	// Com o continue, a busca da Vercel segue da regra para os arquivos e, sem
	// arquivo, para a função.
	it("fora da produção, cada página gerada pede para não ser indexada", () => {
		expect(naPrevia.vercel.config.routes.slice(2)).toEqual(
			paginas.map((pagina) => ({
				src: `^${pagina}$`,
				headers: { "X-Robots-Tag": "noindex" },
				continue: true,
			})),
		);
	});

	it("na produção, as páginas saem sem cabeçalho a mais", () => {
		expect(naProducao.vercel.config.routes.slice(2)).toEqual([]);
	});

	// O paginas-no-isr.test.ts confere para onde cada endereço vai. Aqui, só que as
	// regras entram no build e não tiram do lugar as das páginas geradas.
	it("com o endereço da API, as páginas com dados entram no ISR", () => {
		const comApi = nitroDaVercel(
			RAIZ_DO_SITE,
			"preview",
			"https://api.exemplo.test",
		);

		expect(Object.keys(comApi.routeRules)).toEqual([
			"/parlamentares",
			"/parlamentares/:id",
			"/votacoes/:id",
		]);
		const { routes } = comApi.vercel.config;
		const [barra, indice, ...noindex] = naPrevia.vercel.config.routes;
		expect(routes.slice(0, 2)).toEqual([barra, indice]);
		expect(routes.slice(-noindex.length)).toEqual(noindex);
		const doIsr = routes.slice(2, -noindex.length);
		expect(doIsr.map(({ src }) => src)).toContain("^/parlamentares$");
		expect(
			paginas.filter((pagina) =>
				doIsr.some(({ src }) => new RegExp(src, "i").test(pagina)),
			),
		).toEqual([]);
	});

	// Na prévia de um PR, as páginas só dizem que não há dados neste endereço.
	it("sem o endereço da API, nada entra no ISR", () => {
		expect(naPrevia.routeRules).toEqual({});
		expect(naProducao.routeRules).toEqual({});
	});

	// O CI não faz o build da Vercel: sem o arquivo, só o deploy descobriria. A
	// função no ar continua sem a trava, porque as outras páginas leem a API.
	it("põe a trava da API só no servidor que gera as páginas", () => {
		const doGerador: NitroConfig = { plugins: ["outro.ts"] };

		naProducao.hooks["prerender:config"](doGerador);

		expect(doGerador.plugins).toEqual([
			"outro.ts",
			join(RAIZ_DO_SITE, "src/lib/paginas-no-build.server.ts"),
		]);
		expect(existsSync(String(doGerador.plugins?.[1]))).toBe(true);
		expect(naProducao).not.toHaveProperty("plugins");
	});
});

/**
 * O que o Nitro entrega à conferência: a resposta do servidor para uma página
 * com estas opções. Quem monta o HTML é o mesmo código do site no ar, porque a
 * conferência procura nele as marcas que o React e o TanStack deixam.
 */
async function gerar({
	loader,
	component = () => "O texto da página.",
}: {
	loader?: () => unknown;
	component?: () => ReactNode;
}): Promise<PrerenderRoute> {
	const resposta = await createRequestHandler({
		request: new Request("http://localhost/pagina"),
		createRouter: () => {
			const raiz = createRootRoute({
				shellComponent: ({ children }: { children: ReactNode }) => (
					<html lang="pt-BR">
						<head />
						<body>
							{children}
							<Scripts />
						</body>
					</html>
				),
			});
			const rota = createRoute({
				getParentRoute: () => raiz,
				path: "/pagina",
				loader,
				component,
			});
			return createRouter({
				routeTree: raiz.addChildren([rota]),
				defaultErrorComponent: () => "A página de erro.",
			});
		},
	})(defaultStreamHandler);
	return {
		route: "/pagina",
		contents: await resposta.text(),
		contentType: resposta.headers.get("content-type") ?? "text/plain",
		// O Nitro só estranha o status de erro: 200 e 3xx passam.
		...(resposta.status >= 400 && {
			error: new Error(`[${resposta.status}] ${resposta.statusText}`),
		}),
	};
}

describe("conferirPagina", () => {
	it("deixa passar a página inteira", async () => {
		const pagina = await gerar({});

		conferirPagina(pagina);

		expect(pagina.contents).toContain("O texto da página.");
		expect(pagina.error).toBeUndefined();
	});

	it("no loader com erro, põe o motivo na linha da página", async () => {
		const pagina = await gerar({
			loader: () => {
				throw new Error('Falta o <h1> do artigo "a".');
			},
		});

		conferirPagina(pagina);

		// Como o roteador escreve no HTML: entre aspas, com o "<" trocado.
		expect(pagina.error?.message).toBe(
			String.raw`[500] "Falta o \x3Ch1> do artigo \"a\"."`,
		);
	});

	it("recusa a página com um componente que falhou, que vem com HTTP 200", async () => {
		// O React registra o erro no console, que no build vai para o log.
		const registro = vi.spyOn(console, "error").mockImplementation(() => {});
		const pagina = await gerar({
			component: () => {
				throw new Error("O componente falhou.");
			},
		});
		expect(pagina.error).toBeUndefined();

		conferirPagina(pagina);

		expect(String(registro.mock.calls[0]?.[1])).toContain(
			"O componente falhou.",
		);
		expect(pagina.error?.message).toMatch(/^um componente falhou/);
	});

	it("recusa o redirecionamento, que o Nitro aceita", async () => {
		const pagina = await gerar({
			loader: () => {
				throw redirect({ href: "/outra" });
			},
		});
		expect(pagina.error).toBeUndefined();

		conferirPagina(pagina);

		expect(pagina.error?.message).toMatch(/^a resposta veio sem página/);
	});

	it("recusa o HTML cortado no meio", () => {
		const pagina: PrerenderRoute = {
			route: "/pagina",
			contents: "<!DOCTYPE html><html><body><p>O texto",
			contentType: "text/html; charset=utf-8",
		};

		conferirPagina(pagina);

		expect(pagina.error?.message).toMatch(/^o HTML não chegou ao fim/);
	});

	it("quando a resposta é só um aviso, ele vira o motivo", () => {
		const pagina: PrerenderRoute = {
			route: "/pagina",
			contents: "a página chamou https://api.example.com/api/edicoes",
			contentType: "text/plain; charset=utf-8",
			error: new Error("[500] "),
		};

		conferirPagina(pagina);

		expect(pagina.error?.message).toBe(
			"[500] a página chamou https://api.example.com/api/edicoes",
		);
	});
});

describe("conferirLista", () => {
	const pagina = (route: string) => ({ route });

	it("para o build quando uma página da lista não foi gerada", () => {
		expect(() =>
			conferirLista(["/", "/trilhas", "/jogos"], {
				prerenderedRoutes: [pagina("/")],
				failedRoutes: [],
			}),
		).toThrow("/trilhas, /jogos");
	});

	// O Nitro lista as que falharam, com o motivo de cada uma, e para o build.
	it("deixa com o Nitro as que falharam", () => {
		expect(() =>
			conferirLista(["/", "/trilhas"], {
				prerenderedRoutes: [pagina("/")],
				failedRoutes: [pagina("/trilhas")],
			}),
		).not.toThrow();
	});
});
