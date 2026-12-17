'use client';

// Endereço do modal de Configurações sobre a tela atual (caminho e query preservados), para os links que levam a uma seção: a engrenagem do Início e do perfil,
// os avisos "Configure um provedor" e "Abrir Conexões", o atalho das Regras globais, os ajustes de um agente (`('agentes', botId)`) e o detalhe de uma conexão no
// celular (`('conexoes', 'composio')`). O endereço puro sai de `settingsHref` (`settings-sections.ts`).
import { usePathname, useSearchParams } from 'next/navigation';
import { settingsHref, type SettingsSectionId } from './settings-sections';

export function useSettingsHref(): (section?: SettingsSectionId, itemId?: string) => string {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  return (section, itemId) => settingsHref(pathname, search, section, itemId);
}
