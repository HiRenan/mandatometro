import { createFileRoute } from "@tanstack/react-router";
import { PaginaDoPiloto, PilotoSemColeta } from "@/components/piloto";
import { ENV } from "@/env";
import { buscarQuizFinal } from "@/lib/conteudo";
import { lerSituacaoDoPiloto } from "@/lib/envio-do-piloto";
import { metaDaPagina } from "@/lib/meta";
import { TRILHA_DO_PILOTO } from "@/lib/piloto";

// A página do piloto (docs/medicao-do-piloto.md): o antes, com as perguntas do
// quiz final da trilha do piloto, antes de ler a trilha. O endereço é dado a
// quem participa, e nenhum menu leva até ele: a página fica fora dos
// buscadores. Os dados são os da página do quiz final, com a certa de cada
// pergunta, que a tela só usa para contar os acertos.
export const Route = createFileRoute("/piloto")({
	loader: async () => {
		const [pagina, situacao] = await Promise.all([
			buscarQuizFinal({ data: { trilha: TRILHA_DO_PILOTO } }),
			ENV.API_URL ? lerSituacaoDoPiloto() : undefined,
		]);
		return { pagina, situacao };
	},
	head: () => ({
		meta: [
			...metaDaPagina({
				titulo: "Antes da trilha",
				descricao:
					"Aprenda como uma ideia vira lei em seis artigos curtos e confira o que aprendeu nas 12 perguntas do quiz final.",
			}),
			{ name: "robots", content: "noindex" },
		],
	}),
	headers: () => ({ "X-Robots-Tag": "noindex", "Cache-Control": "no-store" }),
	component: Piloto,
});

function Piloto() {
	const { pagina, situacao } = Route.useLoaderData();
	if (situacao === "fechado" || situacao === "indisponivel") {
		return <PilotoSemColeta pagina={pagina} situacao={situacao} />;
	}
	return <PaginaDoPiloto pagina={pagina} comApi={situacao === "aberto"} />;
}
