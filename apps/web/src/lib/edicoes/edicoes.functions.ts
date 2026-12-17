import { createServerFn } from "@tanstack/react-start";
import { guardarNaBorda } from "../cache-da-borda.server";
import { lerEdicao, lerEdicoes } from "./edicoes.server";
import { paginaDaBusca } from "./pagina";

// Os loaders das páginas das edições chamam estas funções. No servidor, elas rodam
// direto; numa navegação dentro do site, o navegador pede a página pronta ao
// servidor, e o build troca o corpo delas por essa chamada. Quem fala com a API
// é sempre o servidor: a falha vira o erro genérico do edicoes.server.ts, e o
// navegador não recebe a mensagem original.

/** Por quanto tempo, em segundos, a Vercel guarda a resposta de uma navegação. */
const DEZ_MINUTOS = 10 * 60;

export const buscarEdicoes = createServerFn({ method: "GET" })
	.validator((dados: { pagina?: number }) => ({
		pagina: paginaDaBusca(dados?.pagina) ?? 1,
	}))
	.handler(async ({ data }) =>
		guardarNaBorda(await lerEdicoes(data.pagina), DEZ_MINUTOS),
	);

// O id segue como veio: o lerEdicao confere e dá a página não encontrada sem
// chamar a API quando ele não pode ser de uma edição.
export const buscarEdicao = createServerFn({ method: "GET" })
	.validator((dados: { id: string }) => ({
		id: typeof dados?.id === "string" ? dados.id : "",
	}))
	.handler(async ({ data }) =>
		guardarNaBorda(await lerEdicao(data.id), DEZ_MINUTOS),
	);
