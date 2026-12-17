'use client';

// Tela própria do perfil (`/bots/[id]/perfil`): o cabeçalho com "Voltar" à conversa (o pai fixo de `mobile-nav.ts`) e a engrenagem de Configurações, e o perfil
// inteiro (`ProfilePanel`, `variant="page"`) numa coluna, aberto na aba de `?aba=` (a folha do perfil da conversa leva direto a uma aba) ou na Alma. Doc e tabela da Biblioteca abrem nas páginas próprias deles, porque aqui não há conversa ao lado.
import { Settings } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { artifactPageHref } from '@/components/artifacts/artifact-card';
import { BotLoadError, BotLoading, BotNotFound } from '@/components/bots/bot-states';
import { useBot } from '@/components/bots/use-bot';
import { BackLink } from '@/components/shell/back-link';
import { Button } from '@/components/ui/button';
import { ProfilePanel, profileTabOf } from './profile-panel';
import { useSettingsHref } from '@/components/settings/use-settings-href';

export function AgentProfilePage({ id }: { id: string }) {
  const { load, retry } = useBot(id);
  const settingsHref = useSettingsHref();
  const initialTab = profileTabOf(useSearchParams().get('aba'));
  // O "não encontrado" já traz o próprio cabeçalho com "Voltar" (como na conversa e no editor): devolvido sozinho, a tela não fica com dois.
  if (load.status === 'not-found') return <BotNotFound />;
  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col">
      <header className="flex h-12 md:h-[52px] shrink-0 items-center justify-between px-4">
        <BackLink />
        <Button asChild variant="ghost" size="icon" className="ml-auto">
          <Link href={settingsHref()} scroll={false} aria-label="Configurações">
            <Settings className="size-[18px]" strokeWidth={1.5} aria-hidden />
          </Link>
        </Button>
      </header>
      {load.status === 'loading' ? <BotLoading label="Carregando o perfil" /> : null}
      {load.status === 'error' ? <BotLoadError message={load.message} onRetry={retry} /> : null}
      {load.status === 'ready' ? (
        <section aria-label={`Perfil de ${load.bot.name}`}>
          <h1 className="sr-only">Perfil de {load.bot.name}</h1>
          <ProfilePanel bot={load.bot} variant="page" artifactHref={artifactPageHref} initialTab={initialTab} />
        </section>
      ) : null}
    </div>
  );
}
