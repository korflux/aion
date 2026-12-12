// Mapa da navegação do celular (phase 5, T6; spec F3, Suposição 6; A15 do plano "agentes com perfil"): FONTE ÚNICA de para onde "Voltar" leva em cada rota abaixo
// de 768 px, sem React e sem leitura de estado, para a prova unitária cobrir cada rota do app. Sem barra inferior desde o passo 5 do plano: o Início é a única tela
// sem pai (lista os agentes e tem a engrenagem), e toda outra tela volta ao PAI FIXO da hierarquia, nunca ao histórico do navegador: a tela aberta por push, atalho ou
// link digitado não tem histórico do app atrás, e o botão tem de funcionar igual nos dois casos.
// Hierarquia do agente: Início ← conversa ← perfil (`/bots/:id/perfil`) ← páginas do perfil (Alma, memória, Biblioteca, arquivos e tarefas) ← histórico da tarefa.
// Quem consome: `back-link.tsx` (botão Voltar dos cabeçalhos).

/**
 * Pai fixo de cada tela, da regra mais específica à mais geral (a primeira que casa vale):
 *  - a seção `/bots` e a conversa do agente → Início (criar agente é o diálogo da cor, sem rota; `/bots/novo` redireciona para `/bots`);
 *  - perfil → conversa do agente; Alma, memória, Biblioteca, arquivos e tarefas (nova e existente) do agente → perfil (o editor do agente é a seção Agentes do modal
 *    de Configurações; `/bots/:id/editar` redireciona para ele);
 *  - histórico da tarefa → a tarefa;
 *  - a página de um doc ou de uma tabela (`/docs/:id`, `/tabelas/:id`) → Início: o artefato pode ser de vários agentes ou de nenhum, então não tem um perfil como pai.
 *    Rotinas, Aprovações, Artefatos e o Chat geral (`/chat`, `/chats`) não têm mais tela (redirecionam, `next.config.ts`); `/rotinas/:id` só resolve a rotina e troca o endereço, sem "Voltar";
 *  - lista de arquivos → seção Atividade e armazenamento do modal de Configurações (`/?config=dados`). Configurações não tem rota: é o modal `?config=` sobre a tela
 *    atual, com o próprio "Voltar" às seções; as rotas antigas de `/configuracoes/*` redirecionam para ele (`next.config.ts`).
 * Caminho fora do mapa (o Início, "Não encontrado") não tem pai: a tela de erro leva ao Início por conta própria.
 */
const PARENTS: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  [/^\/bots\/([^/]+)\/perfil$/, (match) => `/bots/${match[1]}`],
  [/^\/bots\/([^/]+)\/tarefas\/([^/]+)\/historico$/, (match) => `/bots/${match[1]}/tarefas/${match[2]}`],
  [/^\/bots\/([^/]+)\/(?:arquivos|memoria|alma|biblioteca|tarefas\/[^/]+)$/, (match) => `/bots/${match[1]}/perfil`],
  [/^\/bots(?:\/[^/]+)?$/, () => '/'],
  [/^\/(?:docs|tabelas)\/[^/]+$/, () => '/'],
  [/^\/configuracoes\/arquivos$/, () => '/?config=dados'],
];

/** Destino de "Voltar" para o caminho (o pai fixo), ou `null` no Início e fora do mapa. */
export function backHrefFor(pathname: string): string | null {
  for (const [pattern, parent] of PARENTS) {
    const match = pattern.exec(pathname);
    if (match) return parent(match);
  }
  return null;
}
