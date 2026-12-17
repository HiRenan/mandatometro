// @vitest-environment jsdom

import { RouterProvider } from "@tanstack/react-router";
import { hydrate } from "@tanstack/react-router/ssr/client";
import {
	createRequestHandler,
	defaultRenderHandler,
} from "@tanstack/react-router/ssr/server";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buscarTrilha } from "@/lib/conteudo";
import { getRouter } from "./router";

const ENDERECO = "/trilhas/processo-legislativo";
const UM_DIA = 24 * 60 * 60 * 1000;

const rede = vi.hoisted(() => ({ parada: false }));
vi.mock("@/env", () => ({
	ENV: { APP_BASE_URL: "https://mandatometro.com.br" },
}));
vi.mock("@/lib/conteudo", async () => {
	const { acharTrilha, listarTrilhas, trilhas } = await import(
		"@/lib/conteudo/paginas.server"
	);
	/** A resposta do servidor. Com a rede parada, ela nunca chega. */
	const responder = async (dados: unknown) =>
		rede.parada ? new Promise(() => {}) : dados;
	return {
		buscarTrilhas: vi.fn(() => responder(listarTrilhas(trilhas))),
		buscarTrilha: vi.fn(() =>
			responder(acharTrilha(trilhas, "processo-legislativo")),
		),
	};
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	rede.parada = false;
});

/** O HTML da página, montado pelo servidor do site há um dia, como no build. */
async function gerarOntem(): Promise<string> {
	vi.useFakeTimers({ now: Date.now() - UM_DIA, toFake: ["Date"] });
	// O router sabe que está no servidor pela falta do document.
	vi.stubGlobal("document", undefined);
	const resposta = await createRequestHandler({
		request: new Request(`http://localhost${ENDERECO}`),
		createRouter: getRouter,
	})(defaultRenderHandler);
	const html = await resposta.text();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	return html;
}

/** Abre a página no navegador: os dados do HTML, a hidratação e a tela. */
async function abrir(html: string) {
	const { scripts } = new DOMParser().parseFromString(html, "text/html");
	for (const { text } of scripts) {
		if (text.includes("$_TSR")) {
			new Function("document", text)({ currentScript: { remove() {} } });
		}
	}
	window.history.replaceState(null, "", ENDERECO);
	const router = getRouter();
	await hydrate(router);

	// O documento inteiro é montado à parte, e o React estranha o <html> na caixa.
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(window, "scrollTo").mockImplementation(() => {});
	vi.stubGlobal("matchMedia", (media: string) => ({
		matches: false,
		media,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	const outro = document.implementation.createHTMLDocument();
	const caixa = outro.body.appendChild(outro.createElement("div"));
	render(<RouterProvider router={router} />, { container: caixa });
	return { router, titulo: () => outro.querySelector("h1")?.textContent };
}

it("a volta para a primeira página da visita não espera a rede, com o HTML gerado ontem", async () => {
	const { router, titulo } = await abrir(await gerarOntem());
	expect(titulo()).toBe("Processo legislativo");
	await act(() => router.navigate({ to: "/trilhas" }));
	expect(titulo()).toBe("Trilhas");

	rede.parada = true;
	router.history.back();

	await waitFor(() => expect(titulo()).toBe("Processo legislativo"));
	// A primeira leitura foi a do servidor. A da volta corre por trás da página.
	expect(buscarTrilha).toHaveBeenCalledTimes(2);
});
