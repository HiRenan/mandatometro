// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SimuladorDeVotacao } from "./simulador-de-votacao";

afterEach(cleanup);

function preparar() {
	const { container } = render(<SimuladorDeVotacao />);
	const barra = screen.getByRole("slider", { name: "Votos a favor" });
	const menos = screen.getByRole("button", { name: "Diminuir votos a favor" });
	const mais = screen.getByRole("button", { name: "Aumentar votos a favor" });
	const resultados = () =>
		[...container.querySelectorAll("dd strong")].map(
			(texto) => texto.textContent,
		);
	return { barra, menos, mais, resultados };
}

describe("simulador de votação no Senado", () => {
	it("identifica os votos fictícios junto ao placar e explica o turno já no HTML", () => {
		const raiz = document.createElement("div");
		raiz.innerHTML = renderToString(<SimuladorDeVotacao />);

		expect(raiz.querySelector(".placar-simulado figcaption")?.textContent).toBe(
			"Exemplo didático com votos fictícios",
		);
		expect(raiz.textContent).toContain("61 senadores votam");
		expect(raiz.textContent).toContain("passar em um turno");
	});

	it("o HTML já traz o placar e a regra, mas só libera os controles depois de hidratar", () => {
		const simulador = <SimuladorDeVotacao />;
		const raiz = document.createElement("div");
		raiz.innerHTML = renderToString(simulador);
		const ajuste = raiz.querySelector(".ajuste-do-placar");
		const contagem = raiz.querySelector(".contagem-simulada");
		expect(ajuste?.hasAttribute("inert")).toBe(true);
		expect(
			ajuste?.querySelector("input[type=range]")?.getAttribute("value"),
		).toBe("48");
		expect(ajuste?.querySelectorAll("button")).toHaveLength(2);
		expect(contagem?.textContent).toContain("48 Sim");
		expect(contagem?.textContent).toContain("13 Não");
		expect(raiz.querySelector(".regras-do-placar")?.textContent).toContain(
			"49 votos",
		);
		expect(raiz.textContent).toContain("Falta 1 voto");

		const erros = vi.fn();
		const { getByRole } = render(simulador, {
			container: raiz,
			hydrate: true,
			onRecoverableError: erros,
		});
		expect(erros).not.toHaveBeenCalled();
		expect(ajuste?.hasAttribute("inert")).toBe(false);
		const barra = getByRole("slider", { name: "Votos a favor" });
		fireEvent.input(barra, { target: { value: "49" } });
		expect(contagem?.textContent).toContain("49 Sim");
		expect(barra.getAttribute("aria-valuetext")).toBe("49 sim, 12 não");
		expect(raiz.querySelector(".resumo-do-placar")?.textContent).toBe(
			"As duas propostas passam.",
		);
		fireEvent.click(getByRole("button", { name: "Diminuir votos a favor" }));
		expect(barra.getAttribute("aria-valuetext")).toBe("48 sim, 13 não");
		expect(raiz.textContent).toContain("Falta 1 voto");
	});

	it("um único voto muda o resultado da PEC e o leitor de tela ouve o novo placar", () => {
		const { barra, mais, menos, resultados } = preparar();
		expect(barra.getAttribute("aria-valuetext")).toBe("48 sim, 13 não");
		expect(resultados()).toEqual(["Passa", "Falta 1 voto"]);
		fireEvent.click(mais);
		expect(barra.getAttribute("aria-valuetext")).toBe("49 sim, 12 não");
		expect(resultados()).toEqual(["Passa", "Passa"]);
		expect(screen.getByRole("status").textContent).toContain("49 sim, 12 não");
		expect(screen.getByRole("status").textContent).toContain(
			"As duas propostas passam.",
		);
		fireEvent.click(menos);
		expect(resultados()).toEqual(["Passa", "Falta 1 voto"]);
	});

	it.each([
		[0, "Faltam 31 votos", "Faltam 49 votos"],
		[30, "Falta 1 voto", "Faltam 19 votos"],
		[31, "Passa", "Faltam 18 votos"],
		[47, "Passa", "Faltam 2 votos"],
		[48, "Passa", "Falta 1 voto"],
		[49, "Passa", "Passa"],
		[61, "Passa", "Passa"],
	])(
		"com %i votos favoráveis aplica as duas regras e conserva o total",
		(sim, lei, pec) => {
			const { barra, menos, mais, resultados } = preparar();
			fireEvent.change(barra, { target: { value: String(sim) } });
			expect(barra.getAttribute("aria-valuetext")).toBe(
				`${sim} sim, ${61 - sim} não`,
			);
			expect(resultados()).toEqual([lei, pec]);
			const resumo =
				sim < 31
					? "Nenhuma proposta passa."
					: sim < 49
						? "Só o projeto de lei passa."
						: "As duas propostas passam.";
			expect(screen.getByText(resumo)).toBeTruthy();
			expect(
				[...document.querySelectorAll("svg path")].map(
					(traco) => traco.getAttribute("d")?.match(/M/g)?.length ?? 0,
				),
			).toEqual([sim, 61 - sim]);
			expect(menos.hasAttribute("disabled")).toBe(sim === 0);
			expect(mais.hasAttribute("disabled")).toBe(sim === 61);
			expect(document.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
				"true",
			);
		},
	);
});
