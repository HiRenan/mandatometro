"""Coleta em lote: APIs da Câmara e do Senado e páginas lidas com o Firecrawl.

Roda pela linha de comando (`mandatometro.cli`), à mão ou agendada, e grava no banco. Nunca roda
dentro de uma requisição da API. Os conectores do MVP entram nas issues #10 e #11; os do TSE (#12
e #13), depois.
"""

# Reserva tempo no job de 30 minutos para o preparo do ambiente e a saída do CLI.
LIMITE_COLETA_COM_OPCIONAIS_S = 25 * 60
# O job da Câmara tem 120 minutos desde as 908 votações de 16/12/2026 (#414). Os vídeos e os temas
# fecham em 55 minutos, para que a segunda tentativa da agenda e a espera de dois minutos caibam.
LIMITE_CAMARA_COM_OPCIONAIS_S = 55 * 60
