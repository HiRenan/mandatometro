// @vitest-environment jsdom

import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArtigoNaLista, PaginaInicial as Dados } from "@/lib/conteudo";
import { PaginaInicial } from "./pagina-inicial";

const LIDOS = "mandatometro:artigos-lidos";
const ABERTURA =
	"O Mandatômetro é um site gratuito de educação política para quem vota. Aprenda como uma ideia vira lei e tome decisões em jogos sobre casos reais.";

/** Se `depois` vem depois de `antes` no HTML. */
function vemDepois(antes: Node, depois: Node) {
	return Boolean(
		antes.compareDocumentPosition(depois) & Node.DOCUMENT_POSITION_FOLLOWING,
	);
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function artigo(slug: string, titulo: string, ordem: number): ArtigoNaLista {
	return {
		trilha: "processo-legislativo",
		slug,
		titulo,
		resumo: `O resumo de ${titulo}.`,
		ordem,
		fontes: [
			{
				titulo: "Câmara dos Deputados, Entenda o processo legislativo",
				url: "https://www.camara.leg.br/entenda-o-processo-legislativo/",
				consultadoEm: "2026-11-10",
			},
		],
		minutos: 2,
	};
}

const FONTE = {
	titulo: "Câmara dos Deputados, Entenda o processo legislativo",
	url: "https://www.camara.leg.br/entenda-o-processo-legislativo/",
	consultadoEm: "2026-11-10",
};

const pagina: Dados = {
	trilha: {
		slug: "processo-legislativo",
		titulo: "Processo legislativo",
		descricao: "Como uma ideia vira lei no Brasil.",
		ordem: 1,
		artigos: [
			artigo("quem-pode-propor-uma-lei", "Quem pode propor uma lei", 1),
			artigo("onde-o-projeto-comeca", "Onde o projeto começa", 2),
			artigo(
				"o-projeto-passa-pelas-comissoes",
				"O projeto passa pelas comissões",
				3,
			),
		],
	},
	caminho: {
		titulo: "O caminho de um projeto de lei",
		resumo: "Os passos de um projeto de lei ordinária no Congresso.",
		passos: [
			{
				titulo: "Apresentação",
				texto: "O texto do passo Apresentação.",
				artigos: ["quem-pode-propor-uma-lei", "onde-o-projeto-comeca"],
				desvios: [],
				fontes: [FONTE],
			},
			{
				titulo: "Comissões",
				texto: "O texto do passo Comissões.",
				artigos: ["o-projeto-passa-pelas-comissoes"],
				desvios: ["Um desvio do passo Comissões, conforme o art. 58."],
				fontes: [FONTE],
			},
			{
				titulo: "Plenário",
				texto: "O texto do passo Plenário.",
				artigos: [],
				desvios: [],
				fontes: [FONTE],
			},
			{
				titulo: "A outra Casa",
				texto: "O texto do passo A outra Casa.",
				artigos: ["onde-o-projeto-comeca"],
				desvios: [],
				fontes: [FONTE],
			},
			{
				titulo: "Sanção ou veto",
				texto: "O texto do passo Sanção ou veto.",
				artigos: [],
				desvios: [],
				fontes: [FONTE],
			},
		],
	},
};

/**
 * Mostra a página num site de mentira, com as rotas da trilha e dos artigos para
 * os links. A folha da newsletter e o bloco dos parlamentares só aparecem com a
 * API (o `newsletter` e o `parlamentares`).
 */
async function mostrar(
	dados: Dados = pagina,
	{ newsletter = false, parlamentares = false } = {},
) {
	const raiz = createRootRoute({ component: () => <Outlet /> });
	const inicio = createRoute({
		getParentRoute: () => raiz,
		path: "/",
		component: () => (
			<PaginaInicial
				pagina={dados}
				newsletter={newsletter}
				parlamentares={parlamentares}
			/>
		),
	});
	const trilha = createRoute({
		getParentRoute: () => raiz,
		path: "/trilhas/$trilha",
		component: () => null,
	});
	const artigoDaTrilha = createRoute({
		getParentRoute: () => raiz,
		path: "/trilhas/$trilha/$artigo",
		component: () => null,
	});
	const edicoes = createRoute({
		getParentRoute: () => raiz,
		path: "/edicoes",
		component: () => null,
	});
	const router = createRouter({
		routeTree: raiz.addChildren([inicio, trilha, artigoDaTrilha, edicoes]),
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	const { container } = render(<RouterProvider router={router} />);
	await screen.findByRole("heading", { level: 1 });
	return container;
}

function lerAntes(...slugs: string[]) {
	localStorage.setItem(
		LIDOS,
		JSON.stringify(slugs.map((slug) => `processo-legislativo/${slug}`)),
	);
}

function parada(caminho: HTMLElement, titulo: string): HTMLElement {
	const item = within(caminho)
		.getByRole("heading", { level: 3, name: titulo })
		.closest("li");
	if (!item) {
		throw new Error(`a parada "${titulo}" não está numa lista`);
	}
	return item;
}

describe("página inicial", () => {
	it("tem um título só, que diz o que a pessoa vai fazer", async () => {
		await mostrar();
		const titulos = screen.getAllByRole("heading", { level: 1 });

		expect(titulos.map((h1) => h1.textContent)).toEqual([
			"Entenda a política brasileira, um passo de cada vez.",
		]);
		// Quem lê o HTML sem CSS ou ARIA também precisa dos espaços entre palavras.
		const titulo = titulos[0];
		expect(titulo.hasAttribute("aria-label")).toBe(false);
		expect(titulo.querySelector("[aria-hidden]")).toBeNull();
		expect(titulo.firstChild?.textContent).toBe(
			"Entenda a política brasileira, ",
		);
		expect(titulo.querySelector("em")?.textContent).toBe(
			"um passo de cada vez.",
		);
	});

	it("identifica a equipe e a revisão do jornal logo na abertura", async () => {
		const tela = await mostrar(pagina, {
			newsletter: true,
			parlamentares: true,
		});
		const cartaz = tela.querySelector(".cartaz");
		expect(cartaz?.textContent).toContain("revisão humana");
		expect(cartaz?.textContent).toContain("Hack Brasil 2026");
		const equipe = screen.getByRole("link", { name: "Equipe e código aberto" });
		expect(cartaz?.contains(equipe)).toBe(true);
		expect(
			vemDepois(screen.getByText(/fontes oficiais, sem criar conta/), equipe),
		).toBe(true);
		expect(equipe.getAttribute("href")).toBe(
			"https://github.com/HiRenan/mandatometro#time",
		);
	});

	it("diz o que é, para quem é e como praticar sem uma conta", async () => {
		await mostrar();

		expect(screen.getByText(ABERTURA)).toBeTruthy();
		expect(screen.getByText(/fontes oficiais, sem criar conta/)).toBeTruthy();
		const jogos = screen.getByRole("link", { name: "Explorar os jogos" });
		expect(jogos.getAttribute("href")).toBe("/jogos");
		expect(
			vemDepois(screen.getByRole("link", { name: "Começar a trilha" }), jogos),
		).toBe(true);
	});

	it("apresenta os votos e o jornal uma única vez no cartaz com a API", async () => {
		const tela = await mostrar(pagina, {
			newsletter: true,
			parlamentares: true,
		});
		const cartaz = tela.querySelector(".cartaz");
		expect(cartaz?.querySelectorAll(".para-quem")).toHaveLength(1);
		expect(cartaz?.textContent).toContain(
			"Veja como cada parlamentar votou e acompanhe o Congresso no jornal semanal.",
		);
		expect(cartaz?.textContent).toContain("fontes oficiais, sem criar conta");
	});

	it("começa a trilha pelo primeiro artigo, sem progresso", async () => {
		const tela = await mostrar();

		expect(
			screen
				.getByRole("link", { name: "Começar a trilha" })
				.getAttribute("href"),
		).toBe("/trilhas/processo-legislativo/quem-pode-propor-uma-lei");
		expect(tela.textContent).not.toContain("Você leu");
	});

	it("sem progresso, diz o tamanho da trilha logo acima do botão", async () => {
		await mostrar();

		const linha = screen.getByText("3 artigos · 6 min de leitura");
		// O trim tira o espaço antes da seta (o SETA_DO_BOTAO).
		expect(linha.nextElementSibling?.textContent?.trim()).toBe(
			"Começar a trilha",
		);
	});

	it("continua do primeiro artigo não lido, com o progresso em palavras", async () => {
		lerAntes("quem-pode-propor-uma-lei");
		await mostrar();

		expect(screen.getByText("Você leu 1 de 3.")).toBeTruthy();
		expect(screen.queryByText("3 artigos · 6 min de leitura")).toBeNull();
		expect(
			screen
				.getByRole("link", { name: "Continuar a trilha" })
				.getAttribute("href"),
		).toBe("/trilhas/processo-legislativo/onde-o-projeto-comeca");
	});

	it("com a trilha terminada, leva à página da trilha", async () => {
		lerAntes(
			"quem-pode-propor-uma-lei",
			"onde-o-projeto-comeca",
			"o-projeto-passa-pelas-comissoes",
		);
		await mostrar();

		expect(screen.getByText("Você terminou a trilha.")).toBeTruthy();
		expect(
			screen.getByRole("link", { name: "Ver a trilha" }).getAttribute("href"),
		).toBe("/trilhas/processo-legislativo");
	});

	it("mostra o caminho de um projeto de lei em cinco passos, numa lista ordenada", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});

		expect(
			within(caminho)
				.getAllByRole("heading", { level: 3 })
				.map((titulo) => titulo.textContent),
		).toEqual([
			"Apresentação",
			"Comissões",
			"Plenário",
			"A outra Casa",
			"Sanção ou veto",
		]);
		// O HTML traz os cinco passos, cada um com o texto: sem JavaScript, eles
		// ficam abertos, um embaixo do outro (index.css).
		expect(
			caminho.querySelectorAll('ol.passos-lista[role="list"] > li'),
		).toHaveLength(5);
		expect(
			within(caminho).getByText(
				"Os passos de um projeto de lei ordinária no Congresso.",
			),
		).toBeTruthy();
	});

	it("tem um azulejo por passo, que leva ao passo dele", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});
		const abas = [
			...caminho.querySelectorAll('ol.passos-abas[role="list"] > li > button'),
		];

		// O número gigante é desenho: o nome do botão é "Passo N: título".
		expect(
			abas.map((aba) => aba.querySelector(".aba-nome")?.textContent),
		).toEqual([
			"Passo 1: Apresentação",
			"Passo 2: Comissões",
			"Passo 3: Plenário",
			"Passo 4: A outra Casa",
			"Passo 5: Sanção ou veto",
		]);
		expect(
			within(caminho).getByRole("button", { name: "Passo 2: Comissões" }),
		).toBe(abas[1]);
		expect(abas.map((aba) => aba.getAttribute("aria-current"))).toEqual([
			"step",
			null,
			null,
			null,
			null,
		]);
	});

	it("o azulejo de cada passo desenha o assunto dele", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});
		const azulejos = [
			...caminho.querySelectorAll<HTMLElement>("ol.passos-abas .grande"),
		];

		// O símbolo do passo (lib/simbolos.ts), dividido nas quatro peças.
		expect(azulejos.map((azulejo) => azulejo.dataset.simbolo)).toEqual([
			"folha",
			"mesa",
			"hemiciclo",
			"duas-casas",
			"caneta",
		]);
		for (const azulejo of azulejos) {
			expect(azulejo.querySelectorAll(".az > svg")).toHaveLength(4);
		}
	});

	it("mostra um passo de cada vez e avisa o leitor de tela na troca", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});
		const daVez = () =>
			[...caminho.querySelectorAll("li.passo[data-ativo]")].map(
				(passo) => passo.querySelector("h3")?.textContent,
			);
		const voltar = within(caminho).getByRole("button", { name: "Voltar" });

		expect(daVez()).toEqual(["Apresentação"]);
		expect(voltar.hasAttribute("disabled")).toBe(true);

		fireEvent.click(
			within(caminho).getByRole("button", { name: "Próximo passo" }),
		);
		expect(daVez()).toEqual(["Comissões"]);
		expect(voltar.hasAttribute("disabled")).toBe(false);
		expect(within(caminho).getByRole("status").textContent).toBe(
			"Passo 2 de 5: Comissões",
		);
		expect(
			within(caminho)
				.getByRole("button", { name: "Passo 2: Comissões" })
				.getAttribute("aria-current"),
		).toBe("step");

		// No último passo, o botão volta ao começo.
		fireEvent.click(
			within(caminho).getByRole("button", { name: "Passo 5: Sanção ou veto" }),
		);
		expect(daVez()).toEqual(["Sanção ou veto"]);
		fireEvent.click(
			within(caminho).getByRole("button", { name: "Ver do começo" }),
		);
		expect(daVez()).toEqual(["Apresentação"]);
	});

	it("cada passo traz o texto, o que pode mudar o caminho e a fonte, com a data", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});
		const comissoes = parada(caminho, "Comissões");

		expect(comissoes.textContent).toContain("Passo 2 de 5");
		expect(comissoes.textContent).toContain("O texto do passo Comissões.");
		// Na tela, o desvio leva um fio da cor do passo; para o leitor de tela, a
		// lista diz o que é. O "art. 58" não quebra entre o "art." e o número.
		expect(
			within(comissoes).getByRole("list", {
				name: "O que pode mudar o caminho",
			}).textContent,
		).toBe("Um desvio do passo Comissões, conforme o art.\u00a058.");
		expect(
			within(comissoes)
				.getByRole("link", { name: FONTE.titulo })
				.getAttribute("href"),
		).toBe(FONTE.url);
		expect(comissoes.textContent).toContain(
			"consultada em 10 de novembro de 2026",
		);
		// O passo sem desvio não tem a lista.
		expect(
			within(parada(caminho, "Plenário")).queryByRole("list", {
				name: "O que pode mudar o caminho",
			}),
		).toBeNull();
	});

	it("leva de cada parada aos artigos que a explicam, com o número da folha", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});
		const links = (titulo: string) =>
			within(parada(caminho, titulo))
				.queryAllByRole("link")
				.map((link) => [link.textContent, link.getAttribute("href")])
				// Os links para a trilha: as fontes, de fora, têm o teste delas.
				.filter(([, href]) => href?.startsWith("/"));

		expect(links("Apresentação")).toEqual([
			[
				"Artigo 1: Quem pode propor uma lei",
				"/trilhas/processo-legislativo/quem-pode-propor-uma-lei",
			],
			[
				"Artigo 2: Onde o projeto começa",
				"/trilhas/processo-legislativo/onde-o-projeto-comeca",
			],
		]);
		expect(links("Comissões")).toEqual([
			[
				"Artigo 3: O projeto passa pelas comissões",
				"/trilhas/processo-legislativo/o-projeto-passa-pelas-comissoes",
			],
		]);
		expect(links("Plenário")).toEqual([
			[
				"Ler este passo na trilha: Plenário",
				"/trilhas/processo-legislativo#passo-plenario",
			],
		]);
		expect(links("A outra Casa")).toEqual([
			[
				"Artigo 2: Onde o projeto começa",
				"/trilhas/processo-legislativo/onde-o-projeto-comeca",
			],
		]);
		expect(links("Sanção ou veto")).toEqual([
			[
				"Ler este passo na trilha: Sanção ou veto",
				"/trilhas/processo-legislativo#passo-sancao-ou-veto",
			],
		]);
		for (const lista of caminho.querySelectorAll("li ul")) {
			expect(lista.getAttribute("role")).toBe("list");
		}
	});

	it("leva ao caminho completo, na trilha", async () => {
		await mostrar();
		const caminho = screen.getByRole("region", {
			name: "O caminho de um projeto de lei",
		});

		const link = within(caminho).getByRole("link", {
			name: "Ver o caminho na trilha",
		});
		expect(link.getAttribute("href")).toBe(
			"/trilhas/processo-legislativo#caminho",
		);
		// Uma ação em texto em linha: o padding do link faz a área de toque, e o
		// anel de foco contorna só o texto, que fica num span (index.css).
		expect(link.classList.contains("acao-de-texto")).toBe(true);
		expect(link.firstElementChild?.tagName).toBe("SPAN");
	});

	it("deixa os desenhos fora do leitor de tela", async () => {
		const tela = await mostrar();

		const desenhos = tela.querySelectorAll(".painel, .grande, .az, svg");
		expect(desenhos.length).toBeGreaterThan(0);
		for (const desenho of desenhos) {
			expect(desenho.getAttribute("aria-hidden")).toBe("true");
		}
	});

	it("sem a API, não pede dado nenhum e não fala do que ainda não existe", async () => {
		const tela = await mostrar();

		expect(
			tela.querySelector("form, input:not([type=range]), select, textarea"),
		).toBeNull();
		expect(tela.querySelector('a[href^="/edicoes"]')).toBeNull();
		expect(tela.textContent).not.toContain("revisão humana");
		expect(tela.querySelector('a[href^="/parlamentares"]')).toBeNull();
		expect(tela.textContent).not.toMatch(
			/status da api|newsletter|inscri|edições|quiz|em breve|em construção/i,
		);
	});

	it("com a API, separa os votos reais da fonte das regras do simulador", async () => {
		await mostrar(pagina, { parlamentares: true });
		const simulador = within(
			screen.getByRole("region", { name: "Quantos votos bastam?" }),
		);
		const fonte = simulador.getByRole("link", {
			name: "Senado Federal · Como são feitas as leis",
		});
		const votos = simulador.getByRole("link", {
			name: "Ver os votos reais dos parlamentares",
		});

		expect(fonte.getAttribute("href")).toContain("www12.senado.leg.br");
		expect(votos.getAttribute("href")).toBe("/parlamentares");
		expect(votos.classList.contains("acao-de-texto")).toBe(true);
		expect(vemDepois(fonte, votos)).toBe(true);
	});

	it("com a API, pede só o e-mail, na folha da newsletter depois do caminho", async () => {
		const tela = await mostrar(pagina, { newsletter: true });

		const folha = screen.getByRole("region", { name: "O jornal legislativo" });
		expect(tela.querySelectorAll("form")).toHaveLength(1);
		expect(
			[
				...tela.querySelectorAll("input:not([type=range]), select, textarea"),
			].map((campo) => campo.getAttribute("type")),
		).toEqual(["email"]);
		expect(folha.querySelector("form")).not.toBeNull();
		expect(
			vemDepois(
				screen.getByRole("region", { name: pagina.caminho?.titulo }),
				folha,
			),
		).toBe(true);
		expect(folha.classList.contains("revelar")).toBe(true);
		expect(tela.textContent).not.toMatch(
			/status da api|quiz|em breve|em construção/i,
		);
	});

	it("com a API, o bloco dos parlamentares vem depois do caminho, com o campo Estado, que pede a lista sem JavaScript", async () => {
		await mostrar(pagina, { parlamentares: true });
		const bloco = screen.getByRole("region", {
			name: "Quem representa o seu estado",
		});
		const formulario = bloco.querySelector("form");

		expect(
			vemDepois(
				screen.getByRole("region", { name: pagina.caminho?.titulo }),
				bloco,
			),
		).toBe(true);
		expect(bloco.classList.contains("revelar")).toBe(true);
		expect(
			within(bloco).getByRole("combobox", { name: "Estado" }),
		).toBeTruthy();
		expect(formulario?.getAttribute("action")).toBe("/parlamentares");
		expect(formulario?.getAttribute("method")).toBe("get");
		expect(
			bloco.querySelector(".mapa-de-enfeite")?.getAttribute("aria-hidden"),
		).toBe("true");
	});

	it("ao lado do bloco dos parlamentares, o enfeite é o mapa da lista: os 27 estados nas fitas das regiões, sem link", async () => {
		await mostrar(pagina, { parlamentares: true });
		const enfeite = screen
			.getByRole("region", { name: "Quem representa o seu estado" })
			.querySelector("svg.mapa-de-enfeite");

		expect(enfeite?.getAttribute("aria-hidden")).toBe("true");
		expect(enfeite?.querySelector("a")).toBeNull();
		expect(
			[...(enfeite?.querySelectorAll(".regiao-do-mapa") ?? [])].map(
				(regiao) =>
					`${regiao.classList[1]} ${regiao.querySelectorAll("path").length}`,
			),
		).toEqual([
			"fita-verde 7",
			"fita-amarela 9",
			"fita-azul 4",
			"fita-rosa 3",
			"fita-vermelha 4",
		]);
	});

	it("sem a API, o bloco dos parlamentares não aparece", async () => {
		await mostrar();

		expect(
			screen.queryByRole("region", { name: "Quem representa o seu estado" }),
		).toBeNull();
	});

	it("na folha da newsletter, depois da nota, o link leva às edições", async () => {
		await mostrar(pagina, { newsletter: true });
		const folha = screen.getByRole("region", { name: "O jornal legislativo" });
		const link = within(folha).getByRole("link", { name: "Ler as edições" });
		const nota = folha.querySelector(".newsletter-nota");

		expect(link.getAttribute("href")).toBe("/edicoes");
		expect(link.classList.contains("acao-de-texto")).toBe(true);
		expect(nota && vemDepois(nota, link)).toBe(true);
	});

	it("com a letra grande, o título tem teto, dentro do cartaz", async () => {
		await mostrar();
		const titulo = screen.getByRole("heading", { level: 1 });

		// O título cresce até "BRASILEIRA," encostar nas margens, e o cartaz dá as
		// margens de 20 px do celular (index.css).
		expect(titulo.classList.contains("letra-com-teto")).toBe(true);
		expect(titulo.closest("section.cartaz")).not.toBeNull();
	});

	it("sem o caminho, mantém o simulador e o botão para começar a trilha", async () => {
		await mostrar({ trilha: pagina.trilha });

		expect(
			screen.queryByRole("region", { name: pagina.caminho?.titulo }),
		).toBeNull();
		expect(
			screen.getByRole("region", { name: "Quantos votos bastam?" }),
		).toBeTruthy();
		expect(
			screen
				.getByRole("link", { name: "Começar a trilha" })
				.getAttribute("href"),
		).toBe("/trilhas/processo-legislativo/quem-pode-propor-uma-lei");
	});
});
