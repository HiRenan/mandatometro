import { createFileRoute } from "@tanstack/react-router";
import { PaginaDoPiloto, PilotoSemColeta } from "@/components/piloto";
import { ENV } from "@/env";
import { buscarQuizFinal } from "@/lib/conteudo";
import { lerSituacaoDoPiloto } from "@/lib/envio-do-piloto";
import { metaDaPagina } from "@/lib/meta";
import { TRILHA_DO_PILOTO } from "@/lib/piloto";

// A página do piloto (docs/medicao-do-piloto.md): o antes, com as perguntas do
// quiz final da trilha. O convite fica na abertura de Processo legislativo.
// A página fica fora do menu e dos buscadores. Usa os dados do quiz final,
// com as respostas certas, que a tela só usa para contar os acertos.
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
