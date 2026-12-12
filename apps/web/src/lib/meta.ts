type Pagina = {
	titulo: string;
	descricao: string;
	tipo?: "website" | "article";
};

/**
 * O título da aba, a descrição e as tags do Open Graph, que viram a prévia do
 * link no WhatsApp e nas redes. O nome do site e o idioma vêm da rota raiz.
 */
export function metaDaPagina({ titulo, descricao, tipo = "website" }: Pagina) {
	return [
		{ title: `${titulo} · Mandatômetro` },
		{ name: "description", content: descricao },
		{ property: "og:title", content: titulo },
		{ property: "og:description", content: descricao },
		{ property: "og:type", content: tipo },
	];
}

export const LEMA_DO_SITE = "A política brasileira de perto.";

/** A busca, a prévia e os dados estruturados descrevem a mesma página. */
export function metaDaInicial(enderecoDoSite: string, comApi: boolean) {
	const titulo = "Mandatômetro · Educação política com trilhas e jogos";
	const descricao = comApi
		? "Aprenda como uma ideia vira lei em trilhas e jogos gratuitos. Confira os votos de deputados e senadores e leia o jornal semanal com fontes oficiais."
		: "Aprenda como uma ideia vira lei com trilhas gratuitas e jogos sobre casos reais do Congresso. Com fontes oficiais, sem cadastro.";
	return [
		{ title: titulo },
		{ name: "description", content: descricao },
		{ property: "og:title", content: titulo },
		{ property: "og:description", content: descricao },
		{ property: "og:type", content: "website" },
		{
			"script:ld+json": {
				"@context": "https://schema.org",
				"@type": "WebSite",
				name: "Mandatômetro",
				alternateName: "Mandatometro",
				url: new URL("/", enderecoDoSite).href,
				inLanguage: "pt-BR",
				description: descricao,
				publisher: { "@type": "Organization", name: "Mandatômetro" },
			},
		},
	];
}

/** O endereço público só leva os parâmetros que mudam o conteúdo da página. */
export function enderecoCanonico(
	enderecoDoSite: string,
	paginas: readonly {
		status: string;
		_notFound?: boolean;
		pathname: string;
		search: Record<string, unknown>;
	}[],
) {
	const pagina = paginas.at(-1);
	if (!pagina || paginas.some((p) => p.status !== "success" || p._notFound)) {
		return;
	}
	const caminho = pagina.pathname.replace(/\/$/, "") || "/";
	if (
		caminho !== "/" &&
		!/^\/(trilhas|jogos|parlamentares|votacoes|edicoes)(\/|$)/.test(caminho)
	) {
		return;
	}
	const url = new URL(caminho, enderecoDoSite);
	const { uf, pagina: numero } = pagina.search;
	if (
		caminho === "/parlamentares" &&
		typeof uf === "string" &&
		/^[A-Z]{2}$/.test(uf)
	) {
		url.searchParams.set("uf", uf);
	}
	if (
		(caminho === "/edicoes" || caminho.startsWith("/parlamentares/")) &&
		typeof numero === "number" &&
		numero > 1 &&
		Number.isSafeInteger(numero)
	) {
		url.searchParams.set("pagina", String(numero));
	}
	return url.href;
}

/**
 * A imagem da prévia do link, a mesma em todas as páginas (public/previa.png,
 * que sai de imagens/gerar.mjs). O WhatsApp e as redes só acham a imagem pelo
 * endereço completo, com o do site na frente (APP_BASE_URL).
 */
export function metaDaImagem(enderecoDoSite: string) {
	return [
		{
			property: "og:image",
			content: new URL("/previa.png", enderecoDoSite).href,
		},
		{ property: "og:image:width", content: "1200" },
		{ property: "og:image:height", content: "630" },
		{ property: "og:image:type", content: "image/png" },
		{
			property: "og:image:alt",
			content: `Livro em forma de M com cinco fitas. Mandatômetro. ${LEMA_DO_SITE} Entenda a política brasileira, um passo de cada vez.`,
		},
		{ name: "twitter:card", content: "summary_large_image" },
	];
}

/**
 * O pedido de uma fonte no começo da página, junto com o CSS: ela chega antes de
 * o texto aparecer, e o texto não pula quando troca a fonte reserva. Com o
 * `media`, o navegador só pede a fonte nas telas em que ela aparece.
 */
export function preloadDaFonte(href: string, media?: string) {
	return {
		rel: "preload",
		href,
		as: "font",
		type: "font/woff2",
		crossOrigin: "anonymous" as const,
		...(media ? { media } : {}),
	};
}

/**
 * Os cabeçalhos de toda página. Na Vercel, fora da produção (nas prévias e na
 * develop), a página pede aos buscadores para não indexá-la; na produção e fora
 * da Vercel, nada muda. O ambiente é o VERCEL_ENV.
 */
export function cabecalhosDaPagina(ambienteDaVercel?: string) {
	return ambienteDaVercel && ambienteDaVercel !== "production"
		? { "X-Robots-Tag": "noindex" }
		: undefined;
}

export const TITULO_NAO_ENCONTRADA = "Página não encontrada · Mandatômetro";
export const TITULO_DE_ERRO = "Erro ao carregar a página · Mandatômetro";

/**
 * O título de uma página que ficou sem os dados: ou ela não existe, ou o pedido ao
 * servidor falhou e a página de erro está no lugar dela.
 */
export function metaSemPagina(match: { status: string }) {
	return [
		{
			title: match.status === "error" ? TITULO_DE_ERRO : TITULO_NAO_ENCONTRADA,
		},
	];
}
