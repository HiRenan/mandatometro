import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { guardarNaBorda } from "../cache-da-borda.server";
import {
	acharArtigo,
	acharQuiz,
	acharQuizFinal,
	acharTrilha,
	inicio,
	listarTrilhas,
	trilhas,
} from "./paginas.server";

// Os loaders das páginas chamam estas funções. No servidor, elas rodam direto;
// numa navegação dentro do site, o navegador pede a página pronta ao servidor.
// O build troca o corpo delas por essa chamada, e a leitura dos arquivos, com o
// zod, o js-yaml e o markdown-to-jsx, fica fora do navegador. O conteúdo só muda
// numa publicação, e a Vercel guarda a resposta da navegação até lá
// (cache-da-borda.server.ts).

function texto(valor: unknown): string {
	return typeof valor === "string" ? valor : "";
}

export const buscarTrilhas = createServerFn({ method: "GET" }).handler(() =>
	guardarNaBorda(listarTrilhas(trilhas)),
);

export const buscarInicio = createServerFn({ method: "GET" }).handler(() => {
	const pagina = inicio(trilhas);
	// O conteúdo sempre tem a trilha do processo legislativo, e o teste
	// (paginas.test.ts) confere. Sem ela, a página de erro aparece.
	if (!pagina) {
		throw new Error("O conteúdo não tem a trilha da página inicial.");
	}
	return guardarNaBorda(pagina);
});

export const buscarTrilha = createServerFn({ method: "GET" })
	.validator((dados: { trilha: string }) => ({ trilha: texto(dados?.trilha) }))
	.handler(({ data }) => {
		const trilha = acharTrilha(trilhas, data.trilha);
		if (!trilha) {
			throw notFound();
		}
		return guardarNaBorda(trilha);
	});

export const buscarArtigo = createServerFn({ method: "GET" })
	.validator((dados: { trilha: string; artigo: string }) => ({
		trilha: texto(dados?.trilha),
		artigo: texto(dados?.artigo),
	}))
	.handler(({ data }) => {
		const artigo = acharArtigo(trilhas, data.trilha, data.artigo);
		if (!artigo) {
			throw notFound();
		}
		return guardarNaBorda(artigo);
	});

// Só pede a página: as respostas da pessoa ficam no navegador e não vêm aqui.
export const buscarQuiz = createServerFn({ method: "GET" })
	.validator((dados: { trilha: string }) => ({ trilha: texto(dados?.trilha) }))
	.handler(({ data }) => {
		const quiz = acharQuiz(trilhas, data.trilha);
		if (!quiz) {
			throw notFound();
		}
		return guardarNaBorda(quiz);
	});

// O quiz final e, no piloto, o antes (routes/piloto.tsx): como no quiz, só a
// página vem do servidor.
export const buscarQuizFinal = createServerFn({ method: "GET" })
	.validator((dados: { trilha: string }) => ({ trilha: texto(dados?.trilha) }))
	.handler(({ data }) => {
		const quiz = acharQuizFinal(trilhas, data.trilha);
		if (!quiz) {
			throw notFound();
		}
		return guardarNaBorda(quiz);
	});
