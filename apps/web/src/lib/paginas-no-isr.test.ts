import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Route as RotaDoParlamentar } from "@/routes/parlamentares/$id";
import { Route as RotaDosParlamentares } from "@/routes/parlamentares/index";
import { Route as RotaDaVotacao } from "@/routes/votacoes/$id";
import { paginasNoIsr } from "./paginas-no-isr";
import { ESTADOS } from "./parlamentares/estados";

vi.mock("@/env", () => ({ ENV: {} }));

const { routeRules, routes } = paginasNoIsr();
const [escritoDeOutroJeito, foraDaForma] = routes;

/**
 * A primeira rota do site que pega um pedido, se alguma pegar. O `has` pede todas
 * as condições e o `missing`, nenhuma. Cada condição olha um parâmetro do endereço
 * ou um cabeçalho.
 */
function rotaQuePega(
	endereco: string,
	metodo = "GET",
	cabecalhos: Record<string, string> = {},
) {
	const [pathname = "", busca] = endereco.split("?");
	const recebidos = {
		query: new URLSearchParams(busca),
		header: new Headers(cabecalhos),
	};
	const tem = ({
		type,
		key,
		value,
	}: {
		type: "query" | "header";
		key: string;
		value?: string;
	}) => {
		const recebido = recebidos[type].get(key);
		return (
			recebido !== null &&
			(value === undefined || new RegExp(`^${value}$`).test(recebido))
		);
	};
	return routes.find(
		({ src, caseSensitive, methods, has = [], missing = [] }) =>
			new RegExp(src, caseSensitive ? "" : "i").test(pathname) &&
			(methods?.includes(metodo) ?? true) &&
			has.every(tem) &&
			!missing.some(tem),
	);
}

/**
 * Para onde a Vercel manda um pedido: a chave da cópia no ISR ou a função. É o
 * roteamento da Build Output API: as rotas do site vêm antes das que o Nitro gera.
 * O Nitro testa a página mais funda antes, e a chave só leva os parâmetros do
 * allowQuery: nenhum cabeçalho entra nela.
 *
 * A função de cada página também atende no endereço dela. As rotas olham o caminho
 * como ele veio, e a Vercel acha um arquivo também com o caminho escrito com % ou
 * com a barra invertida. Aqui, ela acha a função do mesmo jeito, e também pelo
 * caminho com . ou .., que nós não testamos.
 */
function destino(
	endereco: string,
	metodo = "GET",
	cabecalhos: Record<string, string> = {},
): string {
	const rota = rotaQuePega(endereco, metodo, cabecalhos);
	if (rota) {
		expect(rota.dest).toBe("/__server");
		return "função";
	}
	const [pathname = "", busca] = endereco.split("?");
	const searchParams = new URLSearchParams(busca);
	if (decodeURIComponent(pathname).endsWith("-isr")) {
		return "a função do ISR, pelo endereço dela";
	}
	const regras = Object.entries(routeRules).sort(
		([a], [b]) => b.split("/").length - a.split("/").length,
	);
	for (const [pagina, { isr }] of regras) {
		const src = `^${pagina.replace(/:\w+/g, "[^/]+")}$`;
		if (new RegExp(src, "i").test(pathname)) {
			const chave = new URLSearchParams(
				isr.allowQuery.flatMap((nome) =>
					searchParams.getAll(nome).map((valor) => [nome, valor]),
				),
			);
			return chave.size > 0 ? `${pathname}?${chave}` : pathname;
		}
	}
	return "função";
}

const FICHA = "/parlamentares/362-ana-inventada";

describe("as páginas que o ISR guarda", () => {
	it("cada estado, cada página de votos e cada filtro tem a sua cópia", () => {
		for (const endereco of [
			"/parlamentares",
			"/parlamentares?uf=SP",
			"/parlamentares?uf=RJ",
			FICHA,
			`${FICHA}?pagina=2`,
			`${FICHA}?pagina=37`,
			"/parlamentares/362",
			"/votacoes/1946",
			"/votacoes/1946?uf=SP",
			"/votacoes/1946?partido=PT",
			"/votacoes/1946?uf=SP&partido=PT",
		]) {
			expect(destino(endereco)).toBe(endereco);
		}
	});

	it("aceita os 27 estados e as siglas como a Câmara e o Senado escrevem", () => {
		for (const { sigla } of ESTADOS) {
			expect(destino(`/parlamentares?uf=${sigla}`)).toContain(sigla);
			expect(destino(`/votacoes/1?uf=${sigla}`)).toContain(sigla);
		}
		for (const sigla of ["PCdoB", "UNIÃO", "S/Partido", "sem-partido"]) {
			const filtro = new URLSearchParams({ partido: sigla });
			expect(destino(`/votacoes/1?${filtro}`)).toBe(`/votacoes/1?${filtro}`);
		}
	});

	it("o parâmetro de rastreio usa a cópia da página, sem criar outra", () => {
		expect(destino("/parlamentares?utm_source=x")).toBe("/parlamentares");
		expect(destino("/parlamentares?fbclid=1&uf=SP")).toBe(
			"/parlamentares?uf=SP",
		);
		expect(destino(`${FICHA}?utm_source=x&pagina=2`)).toBe(`${FICHA}?pagina=2`);
		// O parâmetro de uma página não vale em outra.
		expect(destino("/votacoes/1946?pagina=2")).toBe("/votacoes/1946");
	});
});

// A função responde como antes, e o endereço inventado não ocupa o ISR.
describe("o que vai direto para a função, sem cópia guardada", () => {
	it.each([
		"/parlamentares?uf=ZZ",
		"/parlamentares?uf=sp",
		"/parlamentares?uf=",
		"/parlamentares?uf=SP%26partido%3DPT",
		`${FICHA}?pagina=abc`,
		`${FICHA}?pagina=1`,
		`${FICHA}?pagina=02`,
		`${FICHA}?pagina=100`,
		"/votacoes/1946?uf=ZZ",
		"/votacoes/1946?partido=qualquercoisa",
		"/votacoes/1946?uf=SP&partido=qualquercoisa",
		"/votacoes/1946?uf=ZZ&partido=PT",
	])("o valor fora da lista, como em %s", (endereco) => {
		expect(destino(endereco)).toBe("função");
	});

	// O "&" no caminho poderia entrar na chave como se fosse o filtro de outra
	// página, e o Nitro só reconhece a página do ISR em minúsculas.
	it.each([
		`${FICHA}&pagina=2`,
		"/votacoes/1946&uf=SP",
		"/votacoes/1946%26uf=SP",
		"/parlamentares/abc",
		"/parlamentares/081-nome",
		`${FICHA}/`,
		"/parlamentares/",
		"/votacoes",
		"/votacoes/abc",
		"/votacoes/1946-nome",
		"/Parlamentares",
		"/PARLAMENTARES/362-ana-inventada",
		"/Votacoes/1946",
	])("o endereço fora da forma, como %s", (endereco) => {
		expect(destino(endereco)).toBe("função");
	});

	// No roteador daqui, o que nenhuma rota pega também vai para a função. Na Vercel, a
	// regra do Nitro poderia pegar estes: ela não marca o fim do endereço, e a Vercel não
	// documenta se o exige. Por isso, o teste confere qual rota pega.
	it.each(["/parlamentaresx", "/parlamentares;x=1", "/votacoes.html"])(
		"o endereço que só começa como uma página, como %s",
		(endereco) => {
			expect(destino(endereco)).toBe("função");
			expect(rotaQuePega(endereco)).toBe(foraDaForma);
		},
	);

	// O HEAD volta sem corpo. Guardada, a resposta dele deixaria a página em branco
	// para todo mundo.
	it.each(["HEAD", "POST", "OPTIONS"])(
		"o %s, que não abre a página",
		(metodo) => {
			for (const endereco of [
				"/parlamentares",
				FICHA,
				"/votacoes/1946?uf=SP",
			]) {
				expect(destino(endereco, metodo)).toBe("função");
			}
		},
	);

	// É por este parâmetro que o Nitro sabe qual página montar. Vindo de fora, ele
	// poderia guardar uma página no lugar de outra.
	it.each([
		"/parlamentares?__isr_route=/votacoes/1946",
		`${FICHA}?pagina=2&__isr_route=/parlamentares`,
		"/parlamentares-isr?__isr_route=/parlamentares",
		"/votacoes/[id]-isr?__isr_route=/votacoes/1946",
		"/%70arlamentares-isr?__isr_route=/parlamentares",
		"/%76otacoes/%5Bid%5D-isr?__isr_route=/votacoes/1946",
		"/votacoes\\[id]-isr?__isr_route=/votacoes/1946",
	])("o endereço interno do Nitro, como em %s", (endereco) => {
		expect(destino(endereco)).toBe("função");
	});

	// O Nitro procura a mesma escolha neste cabeçalho, e antes do endereço.
	it.each(["/parlamentares?uf=SP", FICHA, "/votacoes/1946"])(
		"o cabeçalho interno da Vercel num pedido de %s",
		(endereco) => {
			const outra = { "x-now-route-matches": "__isr_route=%2Fvotacoes%2F1" };

			expect(destino(endereco)).toBe(endereco);
			expect(destino(endereco, "GET", outra)).toBe("função");
		},
	);

	// A Vercel não documenta o que faz com estes caminhos, e nós não testamos. Aqui
	// também, o teste confere qual rota pega.
	it.each([
		"/./parlamentares-isr?__isr_route=/parlamentares",
		"/x/../votacoes/[id]-isr?__isr_route=/votacoes/1946",
		"/./parlamentares",
		"/x/../votacoes/1946",
		"/votacoes/1946/.",
		"/parlamentares/..",
	])("o caminho com . ou .., como %s", (endereco) => {
		expect(destino(endereco)).toBe("função");
		expect(rotaQuePega(endereco)).toBe(escritoDeOutroJeito);
	});

	it.each([
		"/",
		"/edicoes",
		"/edicoes/5",
		"/edicoes?pagina=2",
		"/perfil",
		"/piloto",
		"/_serverFn/abc?payload=%7B%7D",
		"/parlamentares-novos",
		"/trilhas/votacoes",
	])("as outras páginas, como %s", (endereco) => {
		expect(destino(endereco)).toBe("função");
	});

	it("as rotas não tocam em nenhum endereço de fora das duas páginas", () => {
		for (const endereco of [
			"/assets/index-abc.js",
			"/jogo/capa.webp",
			"/robots.txt",
			"/.well-known/teste",
			"/",
		]) {
			for (const { src } of routes) {
				expect(endereco).not.toMatch(new RegExp(src, "i"));
			}
		}
	});

	// O arquivo que uma rota pegasse abriria no pnpm dev e, na Vercel, responderia 404.
	// O espaço e o acento viram % no endereço, e a rota do caminho com % os pegaria.
	it("o nome de um arquivo de public/ não muda no endereço, e nenhuma rota o pega", () => {
		const nomes = readdirSync(join(import.meta.dirname, "../../public"), {
			encoding: "utf8",
			recursive: true,
		}).map((nome) => `/${nome.replaceAll("\\", "/")}`);
		const noEndereco = (nome: string) =>
			new URL(nome, "https://mandatometro.com.br").pathname;

		expect(nomes).toContain("/robots.txt");
		expect(nomes.filter((nome) => noEndereco(nome) !== nome)).toEqual([]);
		expect(nomes.filter((nome) => rotaQuePega(nome))).toEqual([]);
	});
});

it("guarda por um dia, passa o filtro à função e mostra a página de erro do site", () => {
	expect(Object.keys(routeRules)).toEqual([
		"/parlamentares",
		"/parlamentares/:id",
		"/votacoes/:id",
	]);
	for (const { isr } of Object.values(routeRules)) {
		expect(isr).toMatchObject({
			expiration: 86_400,
			passQuery: true,
			exposeErrBody: true,
		});
	}
});

// A Vercel tira do endereço o parâmetro que o ISR não conhece, antes da função.
// Um filtro novo fora da lista funcionaria no pnpm dev e, no ar, mostraria a
// página sem filtro para todo mundo.
it.each([
	["/parlamentares", RotaDosParlamentares],
	["/parlamentares/:id", RotaDoParlamentar],
	["/votacoes/:id", RotaDaVotacao],
])("o ISR conhece todo parâmetro que %s lê do endereço", (pagina, rota) => {
	const ler = rota.options.validateSearch as (busca: object) => object;

	expect(routeRules[pagina].isr.allowQuery).toEqual(Object.keys(ler({})));
});
