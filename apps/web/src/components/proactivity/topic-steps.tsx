'use client';

// As etapas de um assunto que o agente cuida (tela "Etapas" de `docs/identidade/telas/18-cuidar-do-assunto-ui.html`): folha no celular, janela no desktop. O X tira uma etapa,
// e "Parar de cuidar" encerra o assunto. Usada pelo cartão da conversa e pela aba Tarefas do perfil, que passam o que fazer depois de cada mudança (`onChanged`).
import type { TopicView } from '@aion/shared';
import { Clock, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { cancelFollowUp, cancelTopic } from '@/components/agent/agent-api';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { BottomSheet, BottomSheetContent, SheetHeader } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Modal, ModalContent } from '@/components/ui/modal';
import { apiErrorMessage } from '@/lib/api-client';
import { formatDayInZone, formatTimeInZone } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { useMediaQuery } from '@/lib/use-media-query';

export const inCalendar = ({ calendar }: Pick<TopicView, 'calendar'>): boolean => calendar === 'created' || calendar === 'existing';

export function TopicSteps({ topic, bot, open, onOpenChange, onChanged }: { topic: TopicView; bot: { id: string; name: string }; open: boolean; onOpenChange: (open: boolean) => void; onChanged: (change: 'step' | 'stopped') => void }) {
  const { csrfToken } = useSession();
  const timeZone = useOwnerTimeZone();
  const mobile = useMediaQuery('(max-width: 767px)');
  const [busy, setBusy] = useState(false);
  /** Etapas tiradas aqui: somem na hora, sem esperar o servidor devolver o assunto de novo. */
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const steps = topic.steps.filter((step) => step.status === 'pending' && !removed.has(step.id));

  async function run(change: 'step' | 'stopped', action: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      after?.();
      onChanged(change);
    } catch (error) {
      toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }
  const stop = () => run('stopped', () => cancelTopic(bot.id, topic.id, csrfToken), () => onOpenChange(false));
  // Tirar a última etapa encerra o assunto: é o mesmo que parar de cuidar.
  const remove = (id: string) => (steps.length === 1 ? stop() : run('step', () => cancelFollowUp(bot.id, id, csrfToken), () => setRemoved((current) => new Set([...current, id]))));

  const when = topic.startsAt === null ? undefined : `${formatDayInZone(topic.startsAt, timeZone)}, às ${formatTimeInZone(topic.startsAt, timeZone)}${inCalendar(topic) ? ' · na sua agenda' : ''}`;
  const body = (
    <>
      <ul aria-label="Etapas" className="flex flex-col divide-y divide-line">
        {steps.map((step) => (
          <li key={step.id} className="flex min-h-14 items-center gap-3 py-1.5">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-selected text-fg">
              <Clock className="size-4" strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-medium text-fg [overflow-wrap:anywhere]">{step.what}</span>
              <span className="text-[13px]/[18px] text-muted">
                {formatDayInZone(step.dueAt, timeZone)}, {formatTimeInZone(step.dueAt, timeZone)}
              </span>
            </span>
            <Button variant="ghost" size="icon" disabled={busy} aria-label={`Tirar etapa: ${step.what}`} title="Tirar etapa" onClick={() => void remove(step.id)}>
              <X className="size-4" strokeWidth={1.5} />
            </Button>
          </li>
        ))}
      </ul>
      <p className="mt-2 mb-3 text-[13px]/5 text-subtle">Para mudar a data ou incluir algo, é só falar com {bot.name}.</p>
      <Button className="w-full" disabled={busy} onClick={() => void stop()}>
        Parar de cuidar
      </Button>
    </>
  );

  if (mobile) {
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange}>
        <BottomSheetContent title={`Etapas: ${topic.title}`}>
          <SheetHeader title={topic.title} description={when} />
          <div className="min-h-0 overflow-y-auto px-4 pb-4">{body}</div>
        </BottomSheetContent>
      </BottomSheet>
    );
  }
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent title={topic.title} description={when} className="max-w-[480px]">
        <Button variant="ghost" size="icon" aria-label="Fechar" title="Fechar" className="absolute top-4 right-4" onClick={() => onOpenChange(false)}>
          <X className="size-4" strokeWidth={1.5} />
        </Button>
        <div className="mt-2">{body}</div>
      </ModalContent>
    </Modal>
  );
}
