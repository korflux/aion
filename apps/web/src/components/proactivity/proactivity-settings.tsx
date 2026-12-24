'use client';

// Configurações → Proatividade (telas aprovadas em `docs/identidade/telas/15-proatividade-ui.html` e `18-cuidar-do-assunto-ui.html`): a chave, o nível de 0 a 10, a chave de
// cada agente (`proactive-agents.tsx`), o silêncio, o que os agentes podem olhar e as últimas decisões (`recent-decisions.tsx`). Os nomes, textos e números dos níveis vêm de `@aion/shared` (proactivity.ts), os mesmos que o servidor faz valer.
//
// Tudo grava ao mudar, só o campo que mudou. A tela mostra a mudança na hora; se a gravação falha, avisa e relê o servidor. O 0 do nível é a própria chave: só
// desliga ao SOLTAR o controle (evento nativo `change`), porque desligar cancela os acompanhamentos e passar pelo 0 arrastando não pode fazer isso. O nível guardado
// não muda ao desligar, então religar volta a ele.
import { PROACTIVITY_MAX_LEVEL, PROACTIVITY_MESSAGES_PER_DAY, proactivityBand, type ProactivitySettings as Settings, type ProactivityUpdate } from '@aion/shared';
import { CalendarDays, Mail, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { fetchProactivity, saveProactivity } from '@/components/settings/settings-api';
import { Button } from '@/components/ui/button';
import { ListGroup, ListSkeleton, SectionLabel } from '@/components/ui/list';
import { Switch } from '@/components/ui/switch-track';
import { apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session-context';
import { ProactiveAgents } from './proactive-agents';
import { RecentDecisions } from './recent-decisions';

/** Pausa depois da última tecla antes de gravar a hora: digitar "23:30" passa por horas intermediárias que não são a escolha. */
const TIME_SAVE_DELAY_MS = 700;

const messagesText = (level: number): string => {
  const count = PROACTIVITY_MESSAGES_PER_DAY[level] ?? 0;
  if (count === 0) return 'Nenhuma mensagem por conta própria';
  return `Até ${count} ${count === 1 ? 'mensagem' : 'mensagens'} por dia, somando os agentes`;
};

/** Linha com chave: a linha inteira é o alvo (`Switch`). */
function ToggleRow({ title, detail, label, icon: Icon, checked, onToggle }: { title: string; detail: string; label: string; icon?: LucideIcon; checked: boolean; onToggle: () => void }) {
  return (
    <li className="relative flex min-h-14 items-center gap-3 px-3 py-1.5 hover:bg-surface-hover">
      {Icon ? (
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-selected text-fg">
          <Icon className="size-4" strokeWidth={1.5} />
        </span>
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-fg">{title}</span>
        <span className="text-[13px]/[18px] text-muted">{detail}</span>
      </span>
      <Switch checked={checked} label={label} onToggle={onToggle} className="-mr-1" />
    </li>
  );
}

/** O nível de 0 a 10. Arrastar só muda o que a tela mostra; `onCommit` recebe o valor ao soltar ou a cada tecla. */
function LevelControl({ level, onCommit }: { level: number; onCommit: (level: number) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? level;
  const band = proactivityBand(shown);

  // O `onChange` do React é o evento `input` (a cada passo do arraste); o `change` nativo, que só dispara ao soltar, precisa do ouvinte direto.
  useEffect(() => {
    const element = input.current;
    if (element === null) return;
    const commit = () => {
      setDraft(null);
      onCommit(Number(element.value));
    };
    element.addEventListener('change', commit);
    return () => element.removeEventListener('change', commit);
  }, [onCommit]);

  return (
    <li className="p-3">
      <div className="flex items-baseline justify-between gap-3 text-sm font-medium text-fg">
        <label htmlFor={id}>Quanto ele puxa conversa</label>
        <output htmlFor={id} className="flex items-baseline gap-2 whitespace-nowrap font-semibold">
          <b className="text-[24px]/[32px] font-semibold tabular-nums">{shown}</b>
          {band.name}
        </output>
      </div>
      <div className="relative mt-0.5">
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line-strong" />
        {/* Até o centro do polegar de 22 px, que anda entre 11 px de cada ponta. */}
        <span aria-hidden className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-action" style={{ width: `calc(11px + (100% - 22px) * ${shown / PROACTIVITY_MAX_LEVEL})` }} />
        <input
          ref={input}
          id={id}
          type="range"
          min={0}
          max={PROACTIVITY_MAX_LEVEL}
          step={1}
          value={shown}
          onChange={(event) => setDraft(Number(event.target.value))}
          aria-valuetext={`${shown}, ${band.name}`}
          className="level-range relative"
        />
      </div>
      <div aria-hidden className="flex justify-between px-px text-xs text-subtle tabular-nums">
        {PROACTIVITY_MESSAGES_PER_DAY.map((_, mark) => (
          <span key={mark} className={cn('w-5 text-center', mark === shown && 'font-semibold text-fg')}>
            {mark}
          </span>
        ))}
      </div>
      {/* No celular a frase ocupa sempre duas linhas, para a tela não pular ao arrastar. */}
      <p className="mt-2.5 text-sm text-fg max-md:min-h-10">{band.talks}</p>
      <p className="text-[13px]/5 text-muted">{messagesText(shown)}</p>
    </li>
  );
}

/** Hora do silêncio: grava depois de uma pausa na digitação ou ao sair do campo. */
function QuietTime({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = useCallback(
    (next: string) => {
      setDraft(null);
      if (next !== '' && next !== value) onCommit(next);
    },
    [onCommit, value],
  );
  useEffect(() => {
    if (draft === null || draft === '') return;
    const timer = setTimeout(() => commit(draft), TIME_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, commit]);

  return (
    <input
      type="time"
      aria-label={label}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => (draft === null ? undefined : commit(draft))}
      className="h-9 w-[84px] rounded-md border border-line-strong bg-app px-1.5 text-sm text-fg max-md:h-11 max-md:w-[92px] max-md:text-base [&::-webkit-calendar-picker-indicator]:hidden"
    />
  );
}

/** A tela com os dados lidos; separada da leitura para o teste desenhar cada estado. `agents` e `decisions` são as listas que leem o servidor por conta própria. */
export function ProactivityForm({ settings, save, agents, decisions }: { settings: Settings; save: (patch: ProactivityUpdate) => void; agents?: ReactNode; decisions?: ReactNode }) {
  const on = settings.enabled === true;
  const commitLevel = useCallback((level: number) => save(level === 0 ? { enabled: false } : { enabled: true, level }), [save]);
  const commitFrom = useCallback((quietFrom: string) => save({ quietFrom }), [save]);
  const commitTo = useCallback((quietTo: string) => save({ quietTo }), [save]);
  return (
    <div className="flex flex-col">
      <ListGroup>
        <ToggleRow title="Proatividade" detail="Pode gastar mais tokens" label="Proatividade" checked={on} onToggle={() => save({ enabled: !on })} />
        <LevelControl level={on ? settings.level : 0} onCommit={commitLevel} />
      </ListGroup>
      {on ? (
        <>
          <SectionLabel as="h3">Agentes proativos</SectionLabel>
          {agents}
          <Help>Desligar um agente cancela o que ele acompanha. As tarefas dele continuam.</Help>
          <SectionLabel as="h3">Quando</SectionLabel>
          <ListGroup>
            <li className="flex min-h-12 items-center justify-between gap-3 px-3 py-1.5 text-sm font-medium text-fg">
              Não falar entre
              <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-normal text-muted">
                <QuietTime label="Início do silêncio" value={settings.quietFrom} onCommit={commitFrom} />e
                <QuietTime label="Fim do silêncio" value={settings.quietTo} onCommit={commitTo} />
              </span>
            </li>
          </ListGroup>
          <SectionLabel as="h3">O que eles podem olhar</SectionLabel>
          <ListGroup>
            <ToggleRow title="E-mail" detail="Nas contas liberadas ao agente" label="Olhar o e-mail" icon={Mail} checked={settings.email} onToggle={() => save({ email: !settings.email })} />
            <ToggleRow title="Agenda" detail="Nas contas liberadas ao agente" label="Olhar a agenda" icon={CalendarDays} checked={settings.calendar} onToggle={() => save({ calendar: !settings.calendar })} />
          </ListGroup>
          <Help>Conversa, memória e tarefas do próprio agente já entram.</Help>
          <SectionLabel as="h3">Últimas decisões</SectionLabel>
          {decisions}
        </>
      ) : (
        <Help>Desligar cancela os acompanhamentos pendentes. Ao religar, o nível volta para {settings.level}.</Help>
      )}
    </div>
  );
}

const Help = ({ children }: { children: ReactNode }) => <p className="mt-2 text-[13px]/5 text-subtle">{children}</p>;

type Load = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; settings: Settings };

/** A seção Proatividade do modal de Configurações, com a própria leitura e o próprio erro. */
export function ProactivitySettings() {
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** Número da última gravação pedida: a resposta de uma anterior não desfaz na tela o que veio depois. */
  const latest = useRef(0);

  const read = useCallback(async () => {
    const turn = latest.current;
    const next = await fetchProactivity().then(
      (settings): Load => ({ status: 'ready', settings }),
      (error: unknown): Load => ({ status: 'error', message: apiErrorMessage(error) }),
    );
    if (turn === latest.current) setLoad(next);
  }, []);
  useEffect(() => {
    void read();
  }, [read]);

  const save = useCallback(
    (patch: ProactivityUpdate) => {
      const turn = ++latest.current;
      setLoad((current) => (current.status === 'ready' ? { status: 'ready', settings: { ...current.settings, ...patch } } : current));
      saveProactivity(patch, csrfToken).then(
        (settings) => {
          if (turn === latest.current) setLoad({ status: 'ready', settings });
        },
        (error: unknown) => {
          toast.error(apiErrorMessage(error));
          void read();
        },
      );
    },
    [csrfToken, read],
  );

  if (load.status === 'loading') return <ListSkeleton label="Carregando a proatividade" rows={3} />;
  if (load.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          {load.message}
        </p>
        <Button onClick={() => void read()}>Tentar novamente</Button>
      </div>
    );
  }
  return <ProactivityForm settings={load.settings} save={save} agents={<ProactiveAgents />} decisions={<RecentDecisions />} />;
}
