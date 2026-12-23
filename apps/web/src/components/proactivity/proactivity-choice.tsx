'use client';

// A pergunta "O Aion pode puxar conversa?" (P1 e P2 do plano da proatividade; tela aprovada em `docs/identidade/telas/15-proatividade-ui.html`). Uma só para quem já
// usa ("Novidade") e para o primeiro acesso ("Boas-vindas", antes do primeiro agente). Abre sobre o Início enquanto o servidor não tem resposta
// (`enabled` nulo), então volta a cada abertura do app, e só fecha com uma escolha: sem X, sem Esc e sem toque fora. Até lá a proatividade está desligada.
//
// Escolher grava e leva a Configurações → Proatividade. Com o modal de Configurações aberto a pergunta espera, e ao fechá-lo ela relê o servidor, porque o dono pode
// ter respondido por lá. Se a leitura falha, a pergunta não aparece: ela não pode travar o app.
import { PROACTIVITY_DEFAULT_LEVEL, PROACTIVITY_MAX_LEVEL } from '@aion/shared';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Info } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { fetchProactivity, saveProactivity } from '@/components/settings/settings-api';
import { SETTINGS_PARAM } from '@/components/settings/settings-sections';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';

const OPTIONS = [
  { value: true, title: 'Proativo', detail: `Lembra, pergunta como foi e avisa do que importa. Começa no nível ${PROACTIVITY_DEFAULT_LEVEL} de ${PROACTIVITY_MAX_LEVEL}.` },
  { value: false, title: 'Só quando eu chamar', detail: 'Responde e roda as tarefas que você criou.' },
] as const;

export function ProactivityChoice({ firstAccess }: { firstAccess: boolean }) {
  const settingsOpen = useSearchParams().has(SETTINGS_PARAM);
  const [unanswered, setUnanswered] = useState(false);

  useEffect(() => {
    if (settingsOpen) return;
    let cancelled = false;
    fetchProactivity().then(
      (settings) => {
        if (!cancelled) setUnanswered(settings.enabled === null);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
      setUnanswered(false);
    };
  }, [settingsOpen]);

  return unanswered && !settingsOpen ? <ChoiceDialog firstAccess={firstAccess} onAnswered={() => setUnanswered(false)} /> : null;
}

function ChoiceDialog({ firstAccess, onAnswered }: { firstAccess: boolean; onAnswered: () => void }) {
  const id = useId();
  const router = useRouter();
  const settingsHref = useSettingsHref();
  const { csrfToken } = useSession();
  const [choice, setChoice] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (saving) return;
    if (choice === null) {
      setError('Escolha uma das opções.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveProactivity({ enabled: choice }, csrfToken);
      onAnswered();
      router.push(settingsHref('proatividade'), { scroll: false });
    } catch (cause) {
      setError(apiErrorMessage(cause));
      setSaving(false);
    }
  }

  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/60 data-[state=open]:animate-[overlay-in_200ms_var(--ease-out)]" />
        {/* Diálogo no desktop e folha presa embaixo no celular. */}
        <DialogPrimitive.Content
          // O foco inicial fica no diálogo: na primeira opção, o anel a faria parecer já escolhida.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="fixed z-[60] overflow-y-auto outline-none! border-line shadow-float max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[92dvh] max-md:rounded-t-lg max-md:border-t max-md:bg-surface max-md:px-4 max-md:pb-[calc(18px+env(safe-area-inset-bottom))] max-md:pt-1.5 max-md:data-[state=open]:animate-[sheet-in_250ms_var(--ease-drawer)] md:left-1/2 md:top-1/2 md:max-h-[calc(100dvh-2rem)] md:w-[440px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:bg-panel md:p-6 md:data-[state=open]:animate-[overlay-in_200ms_var(--ease-out)]"
        >
          <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-line-strong md:hidden" />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="mb-4 flex flex-col items-center gap-1 text-center">
              <BotAvatar owner={null} size={72} alive />
              <span className="mt-1 inline-flex h-5 items-center rounded-full bg-faisca-suave px-2 text-xs/4 font-medium text-info">{firstAccess ? 'Boas-vindas' : 'Novidade'}</span>
              <DialogPrimitive.Title className="mt-2 text-[18px]/[26px] font-semibold text-fg">O Aion pode puxar conversa?</DialogPrimitive.Title>
              <DialogPrimitive.Description className="max-w-[38ch] text-sm text-muted">
                Seus agentes acompanham o que você conta e falam quando algo merece sua atenção.
              </DialogPrimitive.Description>
            </div>
            <fieldset aria-describedby={error === null ? undefined : `${id}-erro`} className="flex flex-col gap-2">
              <legend className="sr-only">O Aion pode puxar conversa?</legend>
              {OPTIONS.map(({ value, title, detail }) => (
                <label
                  key={title}
                  className="flex cursor-pointer items-start gap-3 rounded-md border border-line-strong px-3.5 py-3 hover:bg-surface-hover has-[:checked]:border-action has-[:checked]:bg-selected has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
                >
                  <input
                    type="radio"
                    name={id}
                    checked={choice === value}
                    onChange={() => {
                      setChoice(value);
                      setError(null);
                    }}
                    aria-describedby={`${id}-${value}`}
                    aria-label={title}
                    className="mt-px size-5 shrink-0 appearance-none rounded-full border-[1.5px] border-line-strong outline-none! checked:border-[6px] checked:border-action"
                  />
                  <span className="flex flex-col">
                    <span className="text-[15px]/[22px] font-semibold text-fg">{title}</span>
                    <span id={`${id}-${value}`} className="text-[13px]/[18px] text-muted">
                      {detail}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="mb-4 mt-3 flex gap-2 text-[13px]/[18px] text-muted">
              <Info aria-hidden className="mt-px size-4 shrink-0 text-warning" strokeWidth={1.5} />
              O modo proativo pode gastar mais tokens. Você muda isso em Ajustes.
            </p>
            {error === null ? null : (
              <p id={`${id}-erro`} role="alert" className="-mt-2 mb-3 text-[13px] text-danger">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" disabled={saving} aria-busy={saving || undefined} className="w-full">
              {saving ? 'Salvando…' : 'Continuar'}
            </Button>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
