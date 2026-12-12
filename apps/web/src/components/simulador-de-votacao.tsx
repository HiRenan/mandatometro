import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";
import { AcaoDeTexto, LinkDeAcao } from "./acao-de-texto";
import { Aviso, useAviso } from "./aviso";

// Um turno fictício, só com votos sim e não. O número ímpar evita o desempate.
const VOTOS = 61;
const MAIORIA_SIMPLES = Math.floor(VOTOS / 2) + 1;
const TRES_QUINTOS = Math.ceil((81 * 3) / 5);

// Quatro fileiras em semicírculo, com um azulejo por voto. A ordem pelo
// ângulo deixa os votos a favor juntos, da esquerda para a direita.
const ASSENTOS = [9, 13, 17, 22]
	.flatMap((quantos, fileira) =>
		Array.from({ length: quantos }, (_, i) => {
			const angulo = ((i + 0.5) * Math.PI) / quantos;
			const raio = 58 + fileira * 24;
			const x = Math.round(140 - raio * Math.cos(angulo));
			const y = Math.round(140 - raio * Math.sin(angulo));
			return { angulo, quadrado: `M${x - 6} ${y - 6}h12v12h-12Z` };
		}),
	)
	.sort((a, b) => a.angulo - b.angulo)
	.map(({ quadrado }) => quadrado);

function resultado(sim: number, minimo: number) {
	const faltam = minimo - sim;
	if (faltam <= 0) return "Passa";
	return faltam === 1 ? "Falta 1 voto" : `Faltam ${faltam} votos`;
}

function placar(sim: number) {
	return `${sim} sim, ${VOTOS - sim} não`;
}

function resumo(sim: number) {
	if (sim < MAIORIA_SIMPLES) return "Nenhuma proposta passa.";
	if (sim < TRES_QUINTOS) return "Só o projeto de lei passa.";
	return "As duas propostas passam.";
}

/** O exemplo completo vem no HTML. Mudar um voto só muda o desenho e o texto. */
export function SimuladorDeVotacao({
	parlamentares = false,
}: {
	parlamentares?: boolean;
}) {
	const hidratado = useHydrated();
	const [sim, definirSim] = useState(48);
	const { aviso, avisar } = useAviso();

	function mudar(votos: number) {
		definirSim(votos);
		avisar(`${placar(votos)}. ${resumo(votos)}`);
	}

	return (
		<section
			className="simulador"
			id="simulador"
			aria-labelledby="titulo-do-simulador"
			tabIndex={-1}
		>
			<div className="pergunta-do-placar">
				<p className="rotulo">Simulador de votação · Senado</p>
				<h2
					id="titulo-do-simulador"
					className="titulo-condensado letra-com-teto [--palavra:3.65]"
				>
					Quantos votos bastam?
				</h2>
				<p className="abertura">
					Aqui, {VOTOS} senadores votam sem abstenções. O mínimo de votos a
					favor para passar em um turno depende do tipo de proposta.
				</p>
			</div>

			<figure className="placar-simulado">
				<figcaption>Exemplo didático com votos fictícios</figcaption>
				<svg viewBox="0 0 280 140" aria-hidden="true" focusable="false">
					<path fill="currentColor" d={ASSENTOS.slice(0, sim).join("")} />
					<path
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						d={ASSENTOS.slice(sim).join("")}
					/>
				</svg>
				{/* biome-ignore lint/a11y/noRedundantRoles: o Edge precisa do papel explícito quando a frase fica no filho em flex (#174). */}
				<p role="paragraph">
					<span className="contagem-simulada">
						<span>
							<b>{sim}</b> Sim
						</span>
						<span>
							<b>{VOTOS - sim}</b> Não
						</span>
					</span>
				</p>
				{/* Antes de hidratar, a barra nativa mudaria sem atualizar o placar. */}
				<div className="ajuste-do-placar" inert={!hidratado}>
					<button
						type="button"
						aria-label="Diminuir votos a favor"
						disabled={sim === 0}
						onClick={() => mudar(sim - 1)}
					>
						−
					</button>
					<input
						type="range"
						min={0}
						max={VOTOS}
						value={sim}
						aria-label="Votos a favor"
						aria-valuetext={placar(sim)}
						onChange={(evento) => mudar(evento.currentTarget.valueAsNumber)}
					/>
					<button
						type="button"
						aria-label="Aumentar votos a favor"
						disabled={sim === VOTOS}
						onClick={() => mudar(sim + 1)}
					>
						+
					</button>
				</div>
				<p className="resumo-do-placar">{resumo(sim)}</p>
				<p className="dica-do-placar">Mude um voto ou arraste a barra.</p>
				<Aviso texto={aviso} />
			</figure>

			<dl className="regras-do-placar">
				<div>
					<dt>Projeto de lei ordinária</dt>
					<dd>
						<strong>{resultado(sim, MAIORIA_SIMPLES)}</strong>. A maioria
						simples exige mais votos a favor do que contra. Aqui, bastam{" "}
						{MAIORIA_SIMPLES} votos.
					</dd>
				</div>
				<div>
					<dt>Proposta de emenda à Constituição (PEC)</dt>
					<dd>
						<strong>{resultado(sim, TRES_QUINTOS)}</strong>. O mínimo de três
						quintos dos 81 senadores exige {TRES_QUINTOS} votos. A PEC precisa
						passar em dois turnos na Câmara e dois no Senado.
					</dd>
				</div>
			</dl>
			<div className="links-do-placar">
				<AcaoDeTexto
					texto="Senado Federal · Como são feitas as leis"
					href="https://www12.senado.leg.br/jovemsenador/home/paginas/como-sao-feitas-as-leis"
				/>
				{parlamentares && (
					<LinkDeAcao
						to="/parlamentares"
						texto="Ver os votos reais dos parlamentares"
					/>
				)}
			</div>
		</section>
	);
}
