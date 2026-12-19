// Mapa da navegação do celular (phase 5, T6; spec F3, Suposição 6; A15 do plano "agentes com perfil"; M1 do plano do celular): FONTE ÚNICA de quais telas são abas da barra
// inferior e para onde "Voltar" leva em cada rota abaixo de 768 px, sem React e sem leitura de estado, para a prova unitária cobrir cada rota do app.
// As abas (Início, Agentes, Aprovações e Cofre; Ajustes é o modal `?config=` sobre a aba atual) não têm pai. Toda outra tela volta ao PAI FIXO
// da hierarquia, nunca ao histórico do navegador: a tela aberta por push, atalho ou link digitado não tem histórico do app atrás, e o botão tem de funcionar igual nos dois casos.
// Hierarquia do agente: Início ← conversa ← perfil (`/bots/:id/perfil`) ← páginas do perfil (Alma, memória, Biblioteca, arquivos e tarefas) ← histórico da tarefa.
// Quem consome: `back-link.tsx` (botão Voltar dos cabeçalhos), `app-shell.tsx` e `tab-bar.tsx` (barra inferior pela `tabBarFor`).

/** Caminhos das abas da barra inferior, na ordem da barra (Ajustes não tem rota). `/pendencias` é nova porque `/aprovacoes` ficou com um 308 permanente ao Início (M8). */
export const TAB_PATHS = ['/', '/bots', '/pendencias', '/cofre'] as const;

/** A tela é uma aba da barra inferior (sem "Voltar", com a barra)? */
export function isTabPath(pathname: string): boolean {
  return (TAB_PATHS as readonly string[]).includes(pathname);
}

/** Abas da barra inferior. Ajustes não tem rota: fica ativa com o modal `?config=` aberto (decidido em `tab-bar.tsx`). */
export type TabId = 'inicio' | 'agentes' | 'aprovacoes' | 'cofre';

/**
 * Barra inferior por rota (UI-01 revista em 2026-12-13, regra "Barra inferior" do catálogo do celular): a barra aparece nas telas de NAVEGAÇÃO (abas, listas e
 * leituras), com a aba do PAI ativa, e some nas de TAREFA (conversa e formulários com Salvar), que devolvem `null`. Perfil, páginas do perfil, histórico da
 * tarefa, doc e tabela ficam em Agentes; a lista de arquivos de Configurações, em Ajustes (`ajustes`).
 * A rota só diz o caso de partida: a Alma, a memória e o doc também são editores, e a tela em edição esconde a barra por conta própria (`useHideTabBar`), como
 * o teclado aberto (`tab-bar.tsx`).
 */
const TAB_ROUTES: readonly (readonly [RegExp, TabId | 'ajustes'])[] = [
  [/^\/$/, 'inicio'],
  [/^\/bots$/, 'agentes'],
  [/^\/pendencias$/, 'aprovacoes'],
  // O cofre é uma aba só (V16): a lista, o item e os ajustes dele são a mesma rota, pela query; o formulário esconde a barra por conta própria.
  [/^\/cofre$/, 'cofre'],
  [/^\/bots\/[^/]+\/(?:perfil|alma|memoria|biblioteca|arquivos)$/, 'agentes'],
  [/^\/bots\/[^/]+\/tarefas\/[^/]+\/historico$/, 'agentes'],
  [/^\/(?:docs|tabelas)\/[^/]+$/, 'agentes'],
  [/^\/configuracoes\/arquivos$/, 'ajustes'],
];

/** Aba ativa da barra inferior na rota, ou `null` quando a tela é de tarefa (ou fora do mapa) e fica sem barra. */
export function tabBarFor(pathname: string): TabId | 'ajustes' | null {
  for (const [pattern, tab] of TAB_ROUTES) if (pattern.test(pathname)) return tab;
  return null;
}

/**
 * Pai fixo de cada tela, da regra mais específica à mais geral (a primeira que casa vale):
 *  - a conversa do agente → Início (criar agente é o diálogo da cor, sem rota; `/bots/novo` redireciona para `/bots`);
 *  - perfil → conversa do agente; Alma, memória, Biblioteca, arquivos e tarefas (nova e existente) do agente → perfil (o editor do agente é a seção Agentes do modal
 *    de Configurações; `/bots/:id/editar` redireciona para ele);
 *  - histórico da tarefa → a tarefa;
 *  - a página de um doc ou de uma tabela (`/docs/:id`, `/tabelas/:id`) → Início: o artefato pode ser de vários agentes ou de nenhum, então não tem um perfil como pai.
 *    Rotinas, Artefatos, o Chat geral (`/chat`, `/chats`) e o endereço antigo `/aprovacoes` não têm mais tela (redirecionam, `next.config.ts`); `/rotinas/:id` só resolve a rotina e troca o endereço, sem "Voltar";
 *  - lista de arquivos → seção Atividade e armazenamento do modal de Configurações (`/?config=dados`). Configurações não tem rota: é o modal `?config=` sobre a tela
 *    atual, com o próprio "Voltar" às seções; as rotas antigas de `/configuracoes/*` redirecionam para ele (`next.config.ts`).
 * As abas (`TAB_PATHS`) e o caminho fora do mapa ("Não encontrado") não têm pai: a tela de erro leva ao Início por conta própria.
 */
const PARENTS: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  [/^\/bots\/([^/]+)\/perfil$/, (match) => `/bots/${match[1]}`],
  [/^\/bots\/([^/]+)\/tarefas\/([^/]+)\/historico$/, (match) => `/bots/${match[1]}/tarefas/${match[2]}`],
  // Cada página do perfil volta à aba dela (M3 do plano do celular): a Alma é a aba aberta de início, as outras vão pelo `?aba=`.
  [/^\/bots\/([^/]+)\/(?:memoria|alma)$/, (match) => `/bots/${match[1]}/perfil`],
  [/^\/bots\/([^/]+)\/(?:arquivos|biblioteca)$/, (match) => `/bots/${match[1]}/perfil?aba=biblioteca`],
  [/^\/bots\/([^/]+)\/tarefas\/[^/]+$/, (match) => `/bots/${match[1]}/perfil?aba=tarefas`],
  [/^\/bots\/[^/]+$/, () => '/'],
  [/^\/(?:docs|tabelas)\/[^/]+$/, () => '/'],
  [/^\/configuracoes\/arquivos$/, () => '/?config=dados'],
];

/** Destino de "Voltar" para o caminho (o pai fixo), ou `null` nas abas e fora do mapa. */
export function backHrefFor(pathname: string): string | null {
  for (const [pattern, parent] of PARENTS) {
    const match = pattern.exec(pathname);
    if (match) return parent(match);
  }
  return null;
}
