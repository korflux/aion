// /tabelas/[tableId]: a página própria da tabela (phase 14, A7), a rota canônica que a Biblioteca do agente e o "Abrir em tela inteira" do painel usam, alcançável por
// link direto. As páginas antigas (`/artefatos/tabelas/:id`, `/bots/:id/tabelas/:id`, `/configuracoes/tabelas/:id`) redirecionam para cá. O pai fixo é o Início
// (a tabela pode ser de vários agentes ou de nenhum). O id da URL é validado aqui antes de virar caminho de API; quem pode ver a tabela é decidido pela API autenticada.
import { tableIdSchema } from '@aion/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TableEditor } from '@/components/tables/table-editor';

export const metadata: Metadata = { title: 'Tabela' };

export default async function TablePage({ params }: { params: Promise<{ tableId: string }> }) {
  const { tableId } = await params;
  if (!tableIdSchema.safeParse(tableId).success) notFound();
  return <TableEditor key={tableId} tableId={tableId} parentHref="/" />;
}
