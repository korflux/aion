// Faixa que orienta o que falta configurar para conversar, com o link da seção do modal de Configurações que resolve: o provedor (F3, "Abrir Conexões"). Fonte única da faixa e dos textos: a conversa (`conversation-view.tsx`) e o Início (`home/home-composer.tsx`) mostram a MESMA
// faixa acima do composer desabilitado, então a frase e o destino nunca divergem entre as duas telas.
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import type { SettingsSectionId } from '@/components/settings/settings-sections';
import { useSettingsHref } from '@/components/settings/use-settings-href';

/** Sem provedor configurado o composer fica desabilitado e diz isto (campo e faixa). */
export const PROVIDER_REASON = 'Configure um provedor para conversar.';

/** A faixa: o texto e o botão que abre a seção certa do modal de Configurações (`section`, `action`), na largura da coluna do composer. */
export function SetupBanner({ text, section, action }: { text: string; section: SettingsSectionId; action: string }) {
  const settingsHref = useSettingsHref();
  return (
    <div className="px-3 pb-3 md:px-6">
      <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface grad-sheen p-3">
        <p className="text-sm text-fg">{text}</p>
        <Button asChild variant="secondary" size="sm">
          <Link href={settingsHref(section)} scroll={false}>{action}</Link>
        </Button>
      </div>
    </div>
  );
}
