'use client';

// Endereço do modal de Configurações sobre a tela atual (caminho e query preservados), para os links que levam a uma seção: a engrenagem do Início e do perfil,
// os avisos "Configure um provedor" e "Abrir Conexões", o atalho das Regras globais e os ajustes de um agente (`('agentes', botId)`). O endereço puro sai de
// `settingsHref` (`settings-sections.ts`).
import { usePathname, useSearchParams } from 'next/navigation';
import { settingsHref, type SettingsSectionId } from './settings-sections';

export function useSettingsHref(): (section?: SettingsSectionId, agentId?: string) => string {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  return (section, agentId) => settingsHref(pathname, search, section, agentId);
}
