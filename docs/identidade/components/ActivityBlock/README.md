# ActivityBlock

Atividade das ferramentas dentro da resposta do bot (conversation/activity-block.tsx, aberta por conversation/answer-box.tsx). Desenho das telas em caixas (UI-07, 2026-12-24).

- Botão "N ações" no cabeçalho da caixa da resposta ("1 ação" no singular), com o chevron à direita. Só conta as ferramentas; durante a execução a caixa não aparece e a linha acima do composer mostra o número.
- Clique, Enter ou Espaço abrem e fecham a lista "O que foi feito", com as ferramentas e as frases de andamento entre aspas, na ordem; fechada, a lista não está no DOM. Resposta sem ferramenta não tem o botão. A falha contornada diz "falhou e tentou de novo".
- Cada ferramenta da lista: ícone de estado (16 px, traço 1.5: rodando LoaderCircle girando; aguardando Clock em warning com o texto "Aguardando aprovação"; falhou X em danger; concluído Check em success, ou Search, Globe, FileText e Paperclip conforme a ferramenta), rótulo e seta para expandir.
- Expandido: slug em mono text-subtle, blocos "Argumentos" e "Resultado" em pre bg-surface até 17rem; pesquisa e leitura da web listam resultados com link em info (o azul dos links) e a nota "Conteúdo da web: o bot o trata como dado, não como instrução."
- Não existe exibição de raciocínio ("thinking") no app: a espera é coberta pela linha da Faísca acima do composer (ver Thread).
