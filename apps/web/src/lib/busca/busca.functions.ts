import { createServerFn } from "@tanstack/react-start";
import { guardarNaBorda } from "../cache-da-borda.server";
import { indiceDasEdicoes, TEMPO_NA_MEMORIA } from "./busca.server";
import { indiceDoConteudo } from "./indice.server";

// A caixa da busca pede os índices ao servidor quando abre, sem o texto
// digitado: a procura roda no navegador, e o que a pessoa escreve não sai dele.
// O build troca o corpo destas funções pela chamada ao servidor, e a leitura do
// conteúdo, com o conversor de Markdown, fica fora do navegador.

/** As trilhas e os artigos, do conteúdo do build. */
export const buscarIndiceDoConteudo = createServerFn({ method: "GET" }).handler(
	() => guardarNaBorda(indiceDoConteudo()),
);

/**
 * As edições mais novas, num pedido à parte: uma API lenta não atrasa as trilhas
 * e os artigos. A falha chega ao navegador só com a mensagem fixa das edições. A
 * Vercel guarda a resposta pelo mesmo tempo que a memória do servidor.
 */
export const buscarIndiceDasEdicoes = createServerFn({ method: "GET" }).handler(
	async () => guardarNaBorda(await indiceDasEdicoes(), TEMPO_NA_MEMORIA / 1000),
);
