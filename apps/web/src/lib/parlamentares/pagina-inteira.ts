import type { PaginaDoParlamentar } from "./parlamentares.server";

/**
 * A página da pessoa veio com todas as partes? O patrimônio e os votos contra o
 * partido podem falhar sem derrubar a página. Ela abre com o aviso no lugar da
 * parte, e ninguém guarda uma cópia dela.
 */
export function veioInteira(pagina: PaginaDoParlamentar): boolean {
	return (
		pagina.tipo !== "parlamentar" ||
		(pagina.patrimonio.tipo !== "indisponivel" &&
			pagina.votosContra.tipo !== "indisponivel")
	);
}
