// Página do cofre (V16 do plano do cofre): destino próprio no trilho do desktop e aba na barra do celular, fora de Ajustes. Lista, item, formulários e ajustes do
// cofre são a mesma rota, pela query `?item=` (`vault-model.ts`); o endereço antigo `?config=cofre` chega aqui por `settings-modal.tsx`.
import type { Metadata } from 'next';
import { VaultPage } from '@/components/vault/vault-section';

export const metadata: Metadata = { title: 'Cofre' };

export default function CofrePage() {
  return <VaultPage />;
}
