'use client';

// A resposta do agente numa caixa (`docs/identidade/telas/20-conversa-ui.html`; C1 a C6 em `docs/plano-conversa.md`): uma execução inteira, com a origem quando o dono não pediu, a hora,
// os textos que valem leitura, as ações e frases de andamento guardadas em "N ações" e, no pé, o que mudou. O que entra em cada parte é decidido em `timeline.ts`; aqui só o desenho.
//
// Toda mensagem que a caixa representa continua sendo destino de salto (`#message-<id>`, "ver na conversa"): as à vista levam o id no próprio elemento e as guardadas, numa âncora vazia
// no topo da caixa.
import type { Bot } from '@aion/shared';
import { ChevronRight, Clock, ListTodo, Mail } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { ArtifactLines, type ArtifactLinks } from '@/components/artifacts/artifact-card';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { taskHref } from '@/components/routines/task-href';
import { useOwnerTimeZone } from '@/components/settings/settings-provider';
import { cn } from '@/lib/cn';
import { formatTimeInZone } from '@/lib/format';
import { StepList } from './activity-block';
import { AnswerMenu } from './answer-menu';
import { GeneratedFiles } from './attachment-list';
import type { ConversationSource } from './conversation-api';
import { CopyButton } from './copy-button';
import { Markdown } from './markdown';
import { SystemCardMessage } from './system-card';
import { actionsLabel, type AnswerEntry } from './timeline';
import { useCopy } from './use-copy';

/** Por que o agente falou sem o dono pedir: a tarefa (com o link dela) ou a origem da mensagem proativa. */
function Origin({ entry, botId }: { entry: AnswerEntry; botId: string }) {
  const { routine } = entry;
  const proactive = entry.texts[0]?.proactive;
  if (routine === null && !proactive) return null;
  const Icon = routine ? ListTodo : proactive?.email ? Mail : Clock;
  const task = routine ? `Tarefa ${routine.routineName}${routine.state === 'interrupted' ? ' · interrompida' : ''}` : '';
  return (
    <p className="flex items-center gap-1.5 text-fg">
      <Icon className="size-3.5 shrink-0 text-muted" strokeWidth={1.5} aria-hidden />
      {routine?.routineId ? (
        <Link href={taskHref(botId, routine.routineId)} title="Ver tarefa" className="min-w-0 truncate underline-offset-4 hover:underline">
          {task}
        </Link>
      ) : (
        <span className="min-w-0 truncate">{routine ? task : proactive?.origin}</span>
      )}
    </p>
  );
}

export function AnswerBox({ entry, bot, source, artifactLinks, highlightId, onJump }: { entry: AnswerEntry; bot: Bot; source: ConversationSource; artifactLinks: ArtifactLinks; highlightId: string | null; onJump: (messageId: string) => void }) {
  const timeZone = useOwnerTimeZone();
  const [open, setOpen] = useState(false);
  const stepsId = useId();
  const { copy } = useCopy();
  const time = formatTimeInZone(entry.at, timeZone);
  const count = entry.steps.filter((step) => step.type === 'action').length;
  const text = entry.texts.map((message) => message.content).join('\n\n');
  const answer = entry.texts.at(-1);
  const inSight = new Set([...entry.texts, ...entry.changes].map((message) => message.id));
  return (
    <article
      aria-label={`${bot.name}, ${time}`}
      data-answer=""
      className={cn('message-group relative rounded-lg border border-line bg-panel', highlightId !== null && entry.itemIds.includes(highlightId) && 'outline-2 outline-focus')}
    >
      {entry.itemIds.filter((id) => !inSight.has(id)).map((id) => (
        <span key={id} id={`message-${id}`} className="absolute top-0" />
      ))}
      <header className="flex min-h-[46px] items-center gap-2.5 pt-2.5 pr-2 pl-3.5">
        <BotAvatar owner={bot} size={28} still />
        <div className="min-w-0 flex-1 text-[13px]/[18px] text-muted">
          {/* Só o nome encolhe: a hora fica à vista também com um nome longo. */}
          <p className="flex whitespace-pre">
            <span className="truncate text-sm/[18px] font-semibold text-fg">{bot.name}</span>
            <span className="shrink-0">{' · '}<time dateTime={entry.at}>{time}</time></span>
          </p>
          <Origin entry={entry} botId={bot.id} />
        </div>
        {count > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={stepsId}
            onClick={() => setOpen((value) => !value)}
            className={cn('flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] text-muted hover:bg-surface-hover hover:text-fg max-md:h-11', open && 'bg-surface-hover text-fg')}
          >
            {actionsLabel(count)}
            <ChevronRight className={cn('size-4 transition-transform duration-150', open && 'rotate-90')} strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
        {answer ? (
          <span className="-ml-1.5 flex shrink-0 items-center">
            <CopyButton text={text} label="Copiar resposta" />
            <AnswerMenu
              botId={bot.id}
              botName={bot.name}
              model={answer.model ?? null}
              onCopy={() => void copy(text).then((copied) => copied && toast('Resposta copiada'))}
              proactive={answer.proactive ? { messageId: answer.id, less: answer.proactive.less === true } : null}
            />
          </span>
        ) : null}
      </header>
      {open ? <StepList id={stepsId} steps={entry.steps} onJump={onJump} /> : null}
      <div className="flex flex-col gap-2 px-3.5 pt-1.5 pb-3.5 empty:hidden">
        {entry.texts.map((message) => (
          <div key={message.id} id={`message-${message.id}`}>
            <Markdown>{message.content}</Markdown>
            {message.incomplete ? <p className="mt-2 text-sm text-muted">Resposta incompleta: limite de saída atingido.</p> : null}
          </div>
        ))}
        <GeneratedFiles files={entry.files} source={source} />
      </div>
      {entry.artifacts.length + entry.changes.length > 0 ? (
        <ul aria-label="O que mudou" className="border-t border-line px-3.5 py-1">
          <ArtifactLines artifacts={entry.artifacts} links={artifactLinks} />
          {entry.changes.map((change) => (
            <li key={change.id} id={`message-${change.id}`}>
              <SystemCardMessage message={change} bot={bot} />
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}
