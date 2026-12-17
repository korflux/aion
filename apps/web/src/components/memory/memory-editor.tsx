'use client';

// Tela Memória (F11 passos 3 a 5; design: Tela Memória), uma só para a memória de um bot (/bots/[id]/memoria), a Alma dele (/bots/[id]/alma, plano "agentes com
// perfil": mesmo editor, com limite de 10.000, a lista dos aprendizados e a chave "Aprende sozinha" ao lado, pelo `aside`) e a global
// (as "Regras globais", antes "Memória global", na seção Regras globais do modal de Configurações: sem "Voltar" nem título, que são do modal): cabeçalho (na do bot,
// com a Faísca parada dele de 32 px) com
// "Versões" e "Salvar", editor de texto Markdown em fonte monoespaçada (sem
// pré-visualização: a memória é um bloco de notas), barra de status com o contador "3.214 / 8.000" e a última alteração, drawer de
// versões e o modal de conflito. Leitura primeiro: no celular as três (Alma, memória e Regras globais) e no desktop a Alma e a memória do agente abrem com o texto
// renderizado como Markdown e "Editar" (catálogos do celular e do web, "Alma aberta" e "Memória"; no celular no rodapé, no desktop no cabeçalho, com "Versões" ao
// lado), e "Editar" abre o mesmo editor, sem a barra inferior do celular; "Cancelar" volta à leitura e pergunta antes de descartar texto não salvo.
//
// Salvar envia a VERSÃO ESPERADA (a que a tela carregou). Se a memória mudou nesse meio tempo (o bot também a edita), o servidor
// responde MEMORY_CONFLICT e o modal oferece "Copiar meu texto" e "Recarregar"; o texto digitado NUNCA é descartado sem o dono
// escolher recarregar. Acima de 8.000 caracteres o Salvar fica desabilitado e a mensagem aparece junto do contador (o servidor
// recusa do mesmo jeito, com MEMORY_TOO_LARGE). Na Alma valem os números e o código de conflito dela (`documentRules`). Com texto não salvo, o navegador avisa antes
// de fechar a aba.
import { countChars, type Bot, type MemoryAuthor, type MemoryView } from '@aion/shared';
import { ArrowLeft, History, LoaderCircle, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { readableNameColor } from '@/components/bots/bot-display';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { BotLoadError, BotLoading, BotNotFound } from '@/components/bots/bot-states';
import { SoulAutolearnSwitch, SoulLearnings } from '@/components/agent/soul-learnings';
import { useBot } from '@/components/bots/use-bot';
import { Markdown } from '@/components/conversation/markdown';
import { BackLink } from '@/components/shell/back-link';
import { Button, FLOATING_BUTTON } from '@/components/ui/button';
import { Modal, ModalActions, ModalContent } from '@/components/ui/modal';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ApiError, apiErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/format';
import { useSession } from '@/lib/session-context';
import { documentRules, fetchMemory, saveMemory, type DocumentRules, type MemoryScope } from './memory-api';
import { MemoryHistory } from './memory-history';
import { useHideTabBar } from '@/components/shell/tab-bar-visibility';

type Load = { status: 'loading' } | { status: 'ready'; memory: MemoryView } | { status: 'not-found' } | { status: 'error'; message: string };

/** Contador "3.214 / 8.000": normal, aviso acima do limiar do documento (7.200 na memória, 9.000 na Alma) e perigo acima do limite. */
function Counter({ size, rules }: { size: number; rules: DocumentRules }) {
  const tone = size > rules.max ? 'text-danger' : size > rules.warn ? 'text-warning' : 'text-subtle';
  return (
    <p id="memoria-contador" className={cn('shrink-0 text-xs tabular-nums', tone)}>
      {size.toLocaleString('pt-BR')} / {rules.max.toLocaleString('pt-BR')}
    </p>
  );
}

/** Modal de conflito (design): o texto digitado continua no editor; o dono copia e/ou recarrega a versão atual. */
function ConflictModal({ open, onOpenChange, text, onReload, noun }: { open: boolean; onOpenChange: (open: boolean) => void; text: string; onReload: () => void; noun: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast('Texto copiado');
    } catch {
      toast.error('Não foi possível copiar. Selecione o texto no editor e copie.', { duration: Infinity });
    }
  }
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent title={`${noun} mudou enquanto você editava`} description="Recarregue para ver a versão atual. Seu texto continua no editor: copie-o antes de recarregar se quiser guardá-lo.">
        <ModalActions>
          <Button variant="secondary" onClick={() => void copy()}>
            Copiar meu texto
          </Button>
          <Button variant="primary" onClick={onReload}>
            Recarregar
          </Button>
        </ModalActions>
      </ModalContent>
    </Modal>
  );
}

interface MemoryScreenProps {
  scope: MemoryScope;
  /** O bot dono da memória (ausente na global): nome e cor do cabeçalho e o autor "bot" do histórico. */
  bot?: Bot;
  /**
   * Coluna ao lado do editor (na Alma: os aprendizados e a chave). Recebe a versão salva, se há texto não salvo e `reload`, para uma ação dela (desfazer um
   * aprendizado) recarregar o editor.
   */
  aside?: (state: { version: number; dirty: boolean; reload: () => void }) => ReactNode;
}

function MemoryScreen({ scope, bot, aside }: MemoryScreenProps) {
  const rules = documentRules(scope);
  const soul = scope.kind === 'soul';
  const { csrfToken } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [text, setText] = useState('');
  // O texto do editor no instante em que o salvamento responde (o `text` da função `save` é o do início dela): decide se o editor pode voltar à leitura.
  const textNow = useRef(text);
  useEffect(() => {
    textNow.current = text;
  }, [text]);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** Incrementar recarrega a memória do servidor. */
  const [reloadKey, setReloadKey] = useState(0);
  const [relativeNow, setRelativeNow] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    fetchMemory(scope).then(
      (memory) => {
        if (cancelled) return;
        setText(memory.content);
        setLoad({ status: 'ready', memory });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.code === 'BOT_NOT_FOUND') setLoad({ status: 'not-found' });
        else setLoad({ status: 'error', message: apiErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope, reloadKey]);

  // "há 2 h" acompanha o tempo sem recarregar a tela.
  useEffect(() => {
    const timer = setInterval(() => setRelativeNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Leitura primeiro (passo 5 do plano do celular; catálogo do web, "Alma aberta" e "Memória"): o texto renderizado e "Editar", que troca para o editor. No celular vale
  // para as três; no desktop só para a Alma e a memória do agente (páginas próprias, com Editar e Versões no cabeçalho), e as Regras globais do modal seguem com o
  // editor aberto. "Cancelar" volta à leitura e, com texto não salvo, pergunta antes de descartar.
  const [editing, setEditing] = useState(false);
  const [discardAsk, setDiscardAsk] = useState(false);
  // Em edição, a tela vira formulário com Salvar: sem a barra inferior do celular (UI-01).
  useHideTabBar(editing);
  const saved = load.status === 'ready' ? load.memory : null;
  const dirty = saved !== null && text !== saved.content;

  // Texto não salvo: o navegador pergunta antes de fechar a aba ou recarregar.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const botName = bot?.name;
  const authorLabel = useCallback((author: MemoryAuthor) => (author === 'bot' ? (botName ?? 'Agente') : 'Você'), [botName]);

  // Sem `useCallback`: o React Compiler memoiza a função (e com o `aside` recebendo `reload`, o manual não se preservava).
  function reload() {
    setConflict(false);
    setLoad({ status: 'loading' });
    setReloadKey((value) => value + 1);
  }

  /**
   * Envia o texto da tela com a versão esperada. O texto enviado fica numa constante porque o dono pode seguir digitando enquanto a
   * requisição está em andamento: ao terminar, o texto da tela só é trocado pelo salvo se ainda for o que foi enviado. Se ele digitou
   * mais, o que está no editor permanece (e continua "não salvo", com o Salvar habilitado), em vez de ser sobrescrito em silêncio.
   */
  async function save() {
    if (saved === null || saving) return;
    const sent = text;
    setSaving(true);
    try {
      const view = await saveMemory(scope, sent, saved.version, csrfToken);
      setLoad({ status: 'ready', memory: view });
      setText((current) => (current === sent ? view.content : current));
      toast(soul ? 'Alma salva' : 'Memória salva');
      // Volta à leitura só se nada foi digitado durante o salvamento; senão o texto novo seguiria "não salvo" mas sumiria da tela (R11).
      if (textNow.current === sent) setEditing(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === rules.conflictCode) setConflict(true);
      else toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      setSaving(false);
    }
  }

  if (load.status === 'loading') return <BotLoading label={soul ? 'Carregando a Alma' : 'Carregando memória'} />;
  if (load.status === 'not-found') return <BotNotFound />;
  if (load.status === 'error') return <BotLoadError message={load.message} onRetry={reload} />;

  const size = countChars(text);
  const over = size > rules.max;
  // O nome da região editável (o rótulo do campo de texto); na global, o mesmo nome da seção do modal.
  const title = bot ? `${soul ? 'Alma' : 'Memória'} de ${bot.name}` : 'Regras globais';
  const updatedBy = load.memory.updatedBy === null ? null : authorLabel(load.memory.updatedBy);
  const readFirst = !editing;
  // Na página do agente o desktop também lê primeiro; nas Regras globais o editor fica aberto a partir de 768 px.
  const readOnDesktop = bot !== undefined;
  const startEditing = () => {
    setEditing(true);
    requestAnimationFrame(() => document.getElementById('memoria-texto')?.focus());
  };
  const stopEditing = () => {
    setText(load.memory.content);
    setEditing(false);
    setDiscardAsk(false);
  };

  return (
    <div className={cn('flex w-full flex-col', bot ? (aside ? 'mx-auto min-h-full max-w-[1100px]' : 'mx-auto h-full min-h-0 max-w-[760px]') : null)}>
      {/* Em 375 px o título desce para a segunda linha, inteiro (lado a lado o nome do bot ficava ilegível), e o "Voltar" e as ações ficam juntos na primeira: o toast do celular entra
          logo abaixo do cabeçalho de uma linha e cobriria os botões se eles ficassem na segunda (E25; o shell sem cabeçalho próprio, phase 5 T6, subiu esta linha 52 px). */}
      {/* Na global o modal de Configurações já tem o título e o fechar: o cabeçalho fica só com as ações, alinhadas à direita. */}
      <header className={cn('flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1', bot ? 'min-h-12 md:min-h-[52px] px-4 py-1 md:px-6' : 'justify-end pb-2')}>
        {bot ? (
          <>
            {/* No celular o "Voltar" do pai fixo (o perfil do agente, `mobile-nav.ts`); no desktop o atalho para a conversa. */}
            <BackLink />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild variant="ghost" size="icon" className="max-md:hidden">
                  <Link href={`/bots/${bot.id}`} aria-label="Voltar à conversa">
                    <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Voltar à conversa</TooltipContent>
            </Tooltip>
            <div className="flex min-w-0 flex-1 basis-56 items-center gap-3 max-md:order-last max-md:basis-full">
              <BotAvatar owner={bot} size={32} still />
              <h1 style={{ color: readableNameColor(bot.color) }} className="min-w-0 flex-1 truncate text-[18px]/[26px] font-semibold text-fg" title={title}>
                {title}
              </h1>
            </div>
          </>
        ) : null}
        <div className={cn('flex items-center justify-end gap-2', bot && 'max-md:ml-auto')}>
          {/* Desktop da página do agente: em leitura, Versões e Editar (a principal); editando, Cancelar e Salvar. No celular e nas Regras globais, Versões e Salvar. */}
          {readOnDesktop && readFirst ? (
            <Button variant="primary" size="sm" className="max-md:hidden" onClick={startEditing}>
              <Pencil className="size-4" strokeWidth={1.5} aria-hidden />
              Editar
            </Button>
          ) : null}
          {readOnDesktop && !readFirst ? (
            <Button variant="ghost" size="sm" className="max-md:hidden" disabled={saving} onClick={() => (dirty ? setDiscardAsk(true) : stopEditing())}>
              Cancelar
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}>
            <History className="size-4" strokeWidth={1.5} aria-hidden />
            Versões
          </Button>
          <Button variant="primary" size="sm" disabled={!dirty || over || saving} className={cn(readOnDesktop && readFirst && 'md:hidden')} onClick={() => void save()}>
            {saving ? <LoaderCircle data-icon="LoaderCircle" className="size-4 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
            Salvar
          </Button>
        </div>
      </header>

      <div className={cn('min-h-0 flex-1 gap-x-6 pb-6', bot && 'px-4 md:px-6', aside ? 'grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px]' : 'flex flex-col')}>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {soul && bot ? (
          <p className="text-sm text-muted">
            Quem {bot.name} é, como trabalha e o que busca. {bot.name} reescreve sozinha quando aprende; você pode editar e desfazer.
          </p>
        ) : null}
        {bot ? null : (
          <p className="text-sm text-muted">
            Regras que todos os agentes leem em toda execução, antes das regras de cada agente. Só você edita; cada salvamento vira uma versão restaurável.
          </p>
        )}
        {readFirst ? (
          <div className={cn('flex flex-col gap-2', !readOnDesktop && 'md:hidden')}>
            {text.trim() === '' ? (
              <p className="text-sm text-muted">{soul ? 'A Alma ainda está vazia.' : bot ? 'A memória ainda está vazia.' : 'Ainda não há regras globais.'}</p>
            ) : (
              <div className="rounded-md border border-line bg-surface px-4 py-3 text-[15px]/[24px]">
                <Markdown>{text}</Markdown>
              </div>
            )}
            <p className="text-[13px]/5 text-subtle">
              {size.toLocaleString('pt-BR')} / {rules.max.toLocaleString('pt-BR')} · v{load.memory.version}
            </p>
            <Button variant="primary" className={cn(FLOATING_BUTTON, 'md:hidden')} onClick={startEditing}>
              <Pencil className="size-4" strokeWidth={1.5} aria-hidden />
              Editar
            </Button>
          </div>
        ) : null}
        <Textarea
          id="memoria-texto"
          aria-label={title}
          aria-invalid={over ? true : undefined}
          aria-describedby={over ? 'memoria-contador memoria-erro' : 'memoria-contador'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={soul ? 'Quem o agente é, o objetivo e como trabalha' : bot ? 'Anotações que o agente deve lembrar' : 'Anotações que todos os agentes devem lembrar'}
          spellCheck={false}
          className={cn('min-h-[55dvh] max-h-none flex-1 font-mono text-base/6 md:text-[14px]/[22px]', readFirst && (readOnDesktop ? 'hidden' : 'max-md:hidden'))}
        />
        <div className={cn('flex items-start justify-between gap-3', readFirst && (readOnDesktop ? 'hidden' : 'max-md:hidden'))}>
          <p className="min-w-0 text-xs text-subtle">
            {over ? (
              <span id="memoria-erro" role="alert" className="text-danger">
                {rules.noun} passou de {rules.max.toLocaleString('pt-BR')} caracteres. Reduza o texto para salvar.
              </span>
            ) : load.memory.updatedAt && updatedBy ? (
              <span>
                Última alteração por {updatedBy} {formatRelativeTime(load.memory.updatedAt, relativeNow)}
              </span>
            ) : (
              <span>Ainda sem alterações.</span>
            )}
          </p>
          <Counter size={size} rules={rules} />
        </div>
      </div>
      {aside ? <aside aria-label={`Sobre a ${title}`} className="flex flex-col gap-4 max-lg:mt-6">{aside({ version: load.memory.version, dirty, reload })}</aside> : null}
      </div>

      <MemoryHistory
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        scope={scope}
        currentVersion={load.memory.version}
        dirty={dirty}
        authorLabel={authorLabel}
        onRestored={(view) => {
          setLoad({ status: 'ready', memory: view });
          setText(view.content);
        }}
        onConflict={() => setConflict(true)}
      />
      <ConflictModal open={conflict} onOpenChange={setConflict} text={text} onReload={reload} noun={rules.noun} />
      <Modal open={discardAsk} onOpenChange={setDiscardAsk}>
        <ModalContent title="Descartar as alterações?" description="O texto que você digitou não foi salvo e será perdido.">
          <ModalActions>
            <Button variant="ghost" onClick={() => setDiscardAsk(false)}>
              Continuar editando
            </Button>
            <Button variant="danger" onClick={stopEditing}>
              Descartar
            </Button>
          </ModalActions>
        </ModalContent>
      </Modal>
    </div>
  );
}

/** /bots/[id]/memoria: carrega o bot (nome e cor do cabeçalho) e entrega a tela da memória dele. */
export function BotMemory({ botId }: { botId: string }) {
  const { load, retry } = useBot(botId);
  const scope = useMemo<MemoryScope>(() => ({ kind: 'bot', botId }), [botId]);
  if (load.status === 'loading') return <BotLoading label="Carregando memória" />;
  if (load.status === 'not-found') return <BotNotFound />;
  if (load.status === 'error') return <BotLoadError message={load.message} onRetry={retry} />;
  return <MemoryScreen scope={scope} bot={load.bot} />;
}

/**
 * /bots/[id]/alma: a Alma do agente no mesmo editor, com os aprendizados recentes (desfazer o último) e a chave "Aprende sozinha" na coluna ao lado. Com texto
 * não salvo o desfazer some da lista, porque recarregar o editor descartaria o texto digitado.
 */
export function BotSoul({ botId }: { botId: string }) {
  const { load, retry } = useBot(botId);
  const scope = useMemo<MemoryScope>(() => ({ kind: 'soul', botId }), [botId]);
  if (load.status === 'loading') return <BotLoading label="Carregando a Alma" />;
  if (load.status === 'not-found') return <BotNotFound />;
  if (load.status === 'error') return <BotLoadError message={load.message} onRetry={retry} />;
  const bot = load.bot;
  return (
    <MemoryScreen
      scope={scope}
      bot={bot}
      aside={({ version, dirty, reload }) => (
        <>
          <section aria-labelledby="alma-aprendeu" className="flex flex-col gap-1">
            <h2 id="alma-aprendeu" className="text-xs font-semibold uppercase tracking-wide text-muted">
              Aprendeu recentemente
            </h2>
            <SoulLearnings botId={bot.id} botName={bot.name} currentVersion={version} limit={SOUL_PAGE_LEARNED} disabled={dirty} onUndone={reload} />
          </section>
          <SoulAutolearnSwitch botName={bot.name} />
        </>
      )}
    />
  );
}

/** Quantos aprendizados a página da Alma lista. */
const SOUL_PAGE_LEARNED = 10;

const GLOBAL_SCOPE: MemoryScope = { kind: 'global' };

/** Seção Regras globais do modal de Configurações: as Regras globais (a antiga memória global), lidas por todos os agentes, editadas só pelo dono. */
export function GlobalMemory() {
  return <MemoryScreen scope={GLOBAL_SCOPE} />;
}
