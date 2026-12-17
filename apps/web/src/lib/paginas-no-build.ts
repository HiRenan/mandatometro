import { join } from "node:path";
import type { NitroConfig, PrerenderRoute } from "nitro/types";
import { lerConteudo } from "./conteudo/conferir.ts";
import { cabecalhosDaPagina } from "./meta.ts";
import { paginasNoIsr } from "./paginas-no-isr.ts";

/**
 * Os endereços das páginas que só mostram o conteúdo do repositório, lidos do
 * disco como o site lê: um artigo, uma trilha ou um jogo novo entra sozinho. As
 * páginas com dados da API (parlamentares, votações e edições) ficam fora.
 */
export function paginasDoConteudo(raiz: string): string[] {
	const { trilhas, jogos } = lerConteudo(raiz);
	return [
		"/",
		"/trilhas",
		...trilhas.flatMap(({ slug, artigos, quiz, quizFinal }) => [
			`/trilhas/${slug}`,
			...artigos.map((artigo) => `/trilhas/${slug}/${artigo.slug}`),
			...(quiz ? [`/trilhas/${slug}/quiz`] : []),
			...(quizFinal ? [`/trilhas/${slug}/quiz-final`] : []),
		]),
		"/jogos",
		...jogos.map(({ slug }) => `/jogos/${slug}`),
		"/opiniao",
		"/termo",
	];
}

/** O erro do loader nos dados que o roteador põe no HTML da página de erro. */
const ERRO_DO_LOADER = /\be:\$R\[\d+\]=new Error\(("(?:[^"\\]|\\.)*")\)/;

/** A marca do React no lugar de um pedaço que falhou ao virar HTML. */
const PEDACO_QUE_FALHOU = "<!--$!-->";

/** O que impede a resposta de virar arquivo, ou undefined com a página inteira. */
function problemaDa({ contents = "", contentType }: PrerenderRoute) {
	if (!contentType?.includes("text/html")) {
		return (
			contents.slice(0, 300) ||
			"a resposta veio sem página, como a de um redirecionamento"
		);
	}
	const doLoader = ERRO_DO_LOADER.exec(contents)?.[1];
	if (doLoader) {
		return doLoader;
	}
	if (contents.includes(PEDACO_QUE_FALHOU)) {
		return 'um componente falhou, e o motivo está no "Error in render..." do log';
	}
	if (!contents.trimEnd().endsWith("</html>")) {
		return "o HTML não chegou ao fim";
	}
}

/**
 * Confere cada página antes de o Nitro gravar o arquivo. O Nitro aceita um
 * redirecionamento e uma página com um componente que falhou, que vem com HTTP
 * 200, e no HTTP 500 diz só o número: aqui, a página entra na lista das que
 * falharam, com o motivo, e o build para (failOnError).
 */
export function conferirPagina(pagina: PrerenderRoute): void {
	const problema = problemaDa(pagina);
	if (problema) {
		pagina.error = new Error(`${pagina.error?.message ?? ""}${problema}`);
	}
}

/**
 * Confere se toda página da lista virou arquivo ou falhou. Quando a gravação de
 * um arquivo dá erro, o Nitro só registra no log e segue.
 */
export function conferirLista(
	paginas: string[],
	resultado: Record<"prerenderedRoutes" | "failedRoutes", PrerenderRoute[]>,
): void {
	const vistas = new Set(
		[...resultado.prerenderedRoutes, ...resultado.failedRoutes].map(
			({ route }) => route,
		),
	);
	const faltam = paginas.filter((pagina) => !vistas.has(pagina));
	if (faltam.length > 0) {
		throw new Error(
			`O build não gerou ${faltam.join(", ")}. Procure o erro acima, no log.`,
		);
	}
}

/**
 * O que o Nitro faz a mais no build da Vercel: gera as páginas de conteúdo, que
 * passam a sair como arquivo, sem chamar a função, e liga o ISR nas páginas com
 * dados da API. Sem o endereço dela, como na prévia de um PR, não há o que
 * guardar.
 */
export function nitroDaVercel(
	raiz: string,
	ambiente: string | undefined,
	enderecoDaApi?: string,
) {
	const paginas = paginasDoConteudo(raiz);
	const cabecalhos = cabecalhosDaPagina(ambiente);
	const isr = enderecoDaApi ? paginasNoIsr() : { routeRules: {}, routes: [] };
	return {
		routeRules: isr.routeRules,
		prerender: {
			routes: paginas,
			crawlLinks: false,
			failOnError: true,
			// O arquivo sai como trilhas.html, e o Nitro diz à Vercel para servir em
			// /trilhas, sem a barra no fim.
			autoSubfolderIndex: false,
		},
		hooks: {
			// A trava da API entra só no servidor que gera as páginas.
			"prerender:config": (gerador: NitroConfig) => {
				gerador.plugins = [
					...(gerador.plugins ?? []),
					join(raiz, "src/lib/paginas-no-build.server.ts"),
				];
			},
			"prerender:generate": conferirPagina,
			"prerender:done": (
				resultado: Parameters<typeof conferirLista>[1],
			): void => conferirLista(paginas, resultado),
		},
		vercel: {
			config: {
				version: 3,
				routes: [
					// A Vercel serviria o mesmo arquivo em /trilhas e em /trilhas/. A
					// função do Nitro redireciona o segundo para o primeiro.
					{ src: "^/.+/$", dest: "/__server" },
					// E o arquivo da inicial também em /index.html, que não é uma página
					// do site: a função responde 404.
					{ src: "^/index\\.html$", dest: "/__server" },
					...isr.routes,
					...(cabecalhos
						? paginas.map((pagina) => ({
								src: `^${pagina}$`,
								headers: cabecalhos,
								continue: true,
							}))
						: []),
				],
			},
		},
	} satisfies NitroConfig;
}
