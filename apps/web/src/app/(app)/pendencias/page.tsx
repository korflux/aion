// Aba Aprovações da barra inferior do celular (M1 e M8 do plano do celular): as pendências de todos os agentes. A rota é nova porque `/aprovacoes` ficou com um 308
// permanente ao Início, que o navegador pode ter guardado.
import type { Metadata } from 'next';
import { PendingView } from '@/components/approvals/pending-view';

export const metadata: Metadata = { title: 'Aprovações' };

export default function PendingPage() {
  return <PendingView />;
}
