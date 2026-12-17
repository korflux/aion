// Configuração do Next.js (serviço `web`).
//
// - `output: 'standalone'`: a imagem Docker leva só o servidor mínimo rastreado (sem node_modules inteiro);
//   `outputFileTracingRoot` na raiz do monorepo inclui o pacote workspace @aion/shared no rastreamento.
// - `transpilePackages`: @aion/shared é TypeScript de workspace, compilado pelo próprio Next.
// - Cabeçalhos de segurança e CSP com nonce NÃO ficam aqui: são aplicados por request em src/proxy.ts.
// - `rewrites` só em desenvolvimento: `next dev` encaminha /api para a API local (mesma origem, como em
//   produção, onde o Easypanel roteia /api direto ao serviço `api`).
// - `redirects`: as rotas antigas de Configurações (as 6 áreas da phase 5, as 11 anteriores e o índice) levam de forma PERMANENTE (308) ao modal de Configurações
//   no Início (`/?config=<secao>`, plano "agentes com perfil"), para links salvos, avisos e favoritos continuarem valendo. O Next junta a query string da requisição à
//   do destino (`/configuracoes/conta?a=1` vai a `/?config=seguranca&a=1`). Ficam aqui, e não no `proxy.ts`, porque o redirecionamento acontece antes do proxy e não
//   depende de sessão (o login, depois, preserva o destino novo em `next`). `/bots/novo` (o editor de criação antigo) leva à lista de agentes, onde fica o "Novo
//   agente" (diálogo da cor), e `/bots/:id/editar` leva ao editor do agente na seção Agentes do modal, sobre a conversa dele. Rotinas, Aprovações e Artefatos foram
//   para dentro do agente: as listas (`/rotinas`, `/aprovacoes`, `/artefatos`) levam ao Início, que lista os agentes e reúne as pendências; as páginas de doc e de
//   tabela (de Artefatos e as antigas por bot e em Configurações) levam a `/docs/:id` e `/tabelas/:id`; a lista antiga de tabelas por bot leva à Biblioteca dele, e a
//   de Configurações à seção Atividade e armazenamento. `/rotinas/:id` não está aqui: a URL não diz o agente, e a página resolve a rotina (`routine-resolver.tsx`).
//   O Chat geral saiu (passo 8): `/chat`, as sessões (`/chat/:id`) e a lista `/chats` levam ao Início, onde o campo escreve a um agente.
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const apiInternalUrl = process.env.AION_API_INTERNAL_URL ?? 'http://localhost:3001';

/**
 * Rota antiga de Configurações → seção do modal (`SETTINGS_SECTIONS` em `components/settings/settings-sections.ts`). `/configuracoes/arquivos` (a lista completa de
 * arquivos) continua página; as tabelas de Configurações estão em `AGENT_AREA_REDIRECTS`.
 */
const SETTINGS_REDIRECTS: Record<string, string> = {
  conexoes: 'conexoes',
  preferencias: 'geral',
  personalizacao: 'regras',
  notificacoes: 'notificacoes',
  'atividade-e-arquivos': 'dados',
  'conta-e-seguranca': 'seguranca',
  provedores: 'conexoes',
  conectores: 'conexoes',
  'pesquisa-na-web': 'conexoes',
  python: 'conexoes',
  'chat-geral': 'geral',
  'idioma-e-fuso': 'geral',
  'regras-globais': 'regras',
  atividades: 'dados',
  conta: 'seguranca',
};

/** Endereços antigos de Rotinas, Aprovações, Artefatos e do Chat geral (fonte → destino), todos permanentes. A ordem não importa: cada fonte casa só o próprio número de segmentos. */
const AGENT_AREA_REDIRECTS: Record<string, string> = {
  '/rotinas': '/',
  '/aprovacoes': '/',
  '/artefatos': '/',
  '/artefatos/docs/:docId': '/docs/:docId',
  '/artefatos/tabelas/:tableId': '/tabelas/:tableId',
  '/bots/:id/tabelas/:tableId': '/tabelas/:tableId',
  '/configuracoes/tabelas/:tableId': '/tabelas/:tableId',
  '/bots/:id/tabelas': '/bots/:id/biblioteca',
  '/configuracoes/tabelas': '/?config=dados',
  '/chat': '/',
  '/chat/:sessionId': '/',
  '/chats': '/',
};

const config: NextConfig = {
  // A pilha E2E builda em `.next-e2e-<base>` (AION_E2E_BUILD_DIR, validado em tests/support/e2e-env.ts) para não apagar nem encerrar uma prévia local
  // em .next, nem o build de outra execução do E2E no mesmo checkout.
  distDir: process.env.AION_E2E_BUILD_DIR ?? '.next',
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@aion/shared'],
  poweredByHeader: false,
  // Em `next dev` o /api passa pelo proxy (rewrite) do Next, e a compressão dele põe o SSE da conversa em buffer (os quadros só
  // chegam ao fim). Em produção o Easypanel roteia /api direto à API, sem passar pelo Next, então a compressão das páginas segue ligada.
  compress: process.env.NODE_ENV !== 'development',
  reactStrictMode: true,
  async redirects() {
    return [
      { source: '/configuracoes', destination: '/?config=', permanent: true },
      ...Object.entries(SETTINGS_REDIRECTS).map(([from, to]) => ({ source: `/configuracoes/${from}`, destination: `/?config=${to}`, permanent: true })),
      { source: '/bots/novo', destination: '/bots', permanent: true },
      { source: '/bots/:id/editar', destination: '/bots/:id?config=agentes&agente=:id', permanent: true },
      ...Object.entries(AGENT_AREA_REDIRECTS).map(([source, destination]) => ({ source, destination, permanent: true })),
    ];
  },
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return [];
    return [{ source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` }];
  },
};

export default config;
