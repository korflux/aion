'use client';

// Caixa de mensagem da conversa (design: "Composer"): campo que cresce até 40 % da altura, seletor de modelo em texto ("<modelo>
// ▾") e o botão circular de enviar.
//
// Decisões:
// - Enter envia e Shift+Enter quebra a linha (sem enviar no meio de uma composição de IME).
// - Durante uma execução o botão circular vira "Parar execução" SE o campo está vazio; com texto digitado ele continua sendo
//   "Enviar", porque enviar com o bot ocupado COMPLEMENTA o pedido sem interromper nada (phase 4, CONV-03). O Enter envia nos dois casos.
// - Rascunho devolvido (phase 4, F5: parada ou "Cancelar" de um complemento): com o composer vazio (sem texto nem arquivos) ele entra no
//   campo e nos chips sozinho, com um aviso; com algo já digitado aparece a linha "Rascunho devolvido · Usar · Descartar", e "Usar" pede a
//   confirmação "Substituir o texto atual?". Só um aparelho o recebe (o servidor o entrega uma vez).
// - O texto só é apagado quando o envio deu certo ou a mensagem ficou guardada na conversa (ver "Falha de rede" abaixo): uma recusa (fila cheia, sem modelo, limite de
//   mensagens) mostra o motivo acima do campo e mantém o que foi digitado.
// - O seletor de modelo é o mesmo componente do editor do bot (T5), sem a opção "sem modelo": trocar aqui grava a preferência
//   DESTA conversa e não altera o padrão do bot.
// - Forma (phase 18, A18; W5 do plano do web): o campo é uma pílula arredondada, lisa (sem degradê nem brilho). No desktop o texto fica em cima e os controles embaixo:
//   à esquerda o "+" (um menu só com anexos: foto ou imagem e arquivo), o modelo e o effort; à direita "Contexto N%", ditado e enviar. Esc no campo vazio com execução
//   ativa para a execução.
// - Celular (abaixo de 768 px; catálogo `docs/identidade/telas/12-celular-e-app.html`, "Composer" e "Conversa: folha do +"): uma linha só na pílula, com o "+" à esquerda,
//   o campo e UM botão à direita (`mobileAction`): ditar com o campo vazio, enviar com texto, parar com execução ativa e o campo vazio, e "Parar ditado" enquanto escuta
//   (o ditado enche o campo, e o botão não pode virar enviar no meio da escuta). Abaixo da pílula, a linha discreta de modelo e effort (os dois abrem a folha do
//   modelo, que tem o effort na base). O "+" abre a folha "Na mensagem": foto, arquivo, ditar, modelo, effort e contexto; a bola de contexto não aparece no celular, e
//   a linha "Contexto" abre a folha do contexto (`ContextPanel`). Os controles de cada tamanho se escondem por CSS no outro (dois gatilhos de modelo, dois de
//   ditado e de enviar), com o mesmo estado; nenhum controle some nem se sobrepõe em 320 px.
//   A raiz segue subindo 20 px (`-mt-5 pt-5`, sem mover nada), herança do degradê de rodapé da phase 5 que saiu com o tema neutro.
// - Falha de rede ao enviar (catálogo, "Conversa: falha ao enviar"): quando quem usa o composer guarda a mensagem (`kept` no resultado; a conversa a mostra esmaecida com
//   "Tentar de novo"), o campo e os arquivos se esvaziam como num envio aceito, porque a mensagem agora está na conversa. Sem `kept` (recusa do servidor, ou o Início),
//   o texto e os arquivos ficam no campo com o motivo, como antes.
// - Início (phase 5, T5): o MESMO composer serve ao campo "Pergunte ao Aion", que ainda não tem conversa. Para isso: `source` pode ser uma função que abre
//   a conversa sob demanda (só ao anexar ou enviar; ver `use-attachments.ts`), `prompt` troca o nome e o texto de ajuda do campo, `storageKey` guarda o texto
//   NÃO ENVIADO no `localStorage` do aparelho (volta depois de recarregar; sai quando o envio dá certo ou o campo é esvaziado) e as props de execução e de
//   rascunho devolvido são opcionais (sem execução, sem rascunho).
// - Texto que parece senha (V11 do plano do cofre, `password-hint.ts`; catálogo `cofre-chat`): acima do campo, o aviso "Isto parece uma senha" com "Salvar no cofre"
//   (abre o formulário de senha nova do cofre com ela preenchida, só pela memória da página, `vault-handoff.ts`) e "Enviar assim". Não bloqueia o envio. Enquanto o aviso
//   está na tela, o texto não é guardado no aparelho e o que já estava guardado sai.
import { EFFORT_LABELS, LANGUAGES, type DraftView, type EffortLevel, type ModelChoiceView } from '@aion/shared';
import { ArrowUp, ChevronDown, ChevronRight, Cpu, Database, FileText, Gauge, Image as ImageIcon, LoaderCircle, Mic, Plus, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { EffortControl } from '@/components/models/effort-control';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions, SheetSeparator } from '@/components/ui/bottom-sheet';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { modelFullName } from '@/components/models/model-label';
import { ModelSelector } from '@/components/models/model-selector';
import { useModelEntry } from '@/components/models/use-models';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppSettings } from '@/components/settings/settings-provider';
import { useDictation } from './use-dictation';
import { useAttachments } from './use-attachments';
import { FILE_PICKER_ACCEPT, IMAGE_PICKER_ACCEPT } from './use-attachments';
import { AttachmentChips } from './attachment-chips';
import { ContextPanel, contextSummary, type ContextPanelProps } from './context-panel';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { handOffPassword } from '@/components/vault/vault-handoff';
import Link from 'next/link';
import { passwordLike } from './password-hint';
import { useFileDrop } from './use-file-drop';
import type { ActionResult } from './use-conversation';
import type { ConversationSource } from './conversation-api';

/** O que o composer faz com um pedido de rascunho devolvido quando a tela não tem nenhum (Início): nada a receber. */
const NO_DRAFT = async (): Promise<DraftView | null> => null;
const NO_STOP = (): void => undefined;

/**
 * O botão único da direita no celular: ditar (o campo vazio, sem execução ativa, ou a escuta em curso) ou enviar, que vira parar com execução ativa e o campo
 * vazio. Sem ditado no navegador, ou com o campo desabilitado, é sempre enviar (desabilitado sem texto).
 */
export function mobileAction({ dictation, disabled, listening, hasText, running }: { dictation: boolean; disabled: boolean; listening: boolean; hasText: boolean; running: boolean }): 'dictate' | 'send' {
  if (!dictation || disabled) return 'send';
  return listening || (!hasText && !running) ? 'dictate' : 'send';
}

export interface ComposerProps {
  /** Indicador de contexto (bola no desktop, linha da folha do "+" e folha no celular), compartilhado por conversa e abertura; não participa do rascunho nem do envio. */
  context?: Pick<ContextPanelProps, 'mode' | 'state' | 'source' | 'onState'>;
  /** Não dá para conversar ainda (sem provedor): o campo fica desabilitado e a faixa acima explica. */
  disabled: boolean;
  /** O que o campo desabilitado diz no lugar de "Escreva uma mensagem" (a mesma frase da faixa). */
  disabledReason: string;
  model: ModelChoiceView;
  onModelChange: (model: string, effort: EffortLevel | null) => void;
  /** Há execução ativa no bot (padrão: não; o Início nunca tem). */
  running?: boolean;
  /** A parada já foi pedida e a execução ainda não terminou. */
  stopping?: boolean;
  /** De quem são os arquivos anexados: a conversa, ou uma função que a abre sob demanda (Início). */
  source: ConversationSource;
  /** `fileNames`: os nomes dos arquivos anexados, para a conversa mostrar a mensagem guardada depois de uma falha de rede. */
  onSend: (content: string, attachmentIds?: string[], fileNames?: string[]) => Promise<ActionResult>;
  onStop?: () => void;
  /** Depois de um envio aceito (a tela rola até o fim). */
  onSent: () => void;
  /** Rascunho devolvido da conversa ainda não entregue, ou nulo (padrão: nenhum). */
  draft?: DraftView | null;
  /** Pede o rascunho para este composer; nulo quando outro aparelho já o recebeu ou a chamada falhou. */
  onTakeDraft?: (draftId: string) => Promise<DraftView | null>;
  /** Nome e texto de ajuda do campo (padrão: "Mensagem" e "Escreva uma mensagem"); o Início usa "Pergunte ao Aion". */
  prompt?: string;
  /** Chave do `localStorage` onde o texto não enviado fica guardado neste aparelho; sem ela o texto só vive na tela. */
  storageKey?: string;
  /** Campo grande (Início, phase 18): o texto começa com 3 linhas de altura em vez de uma. */
  large?: boolean;
}

/**
 * Linha do rascunho devolvido dentro da caixa do composer (design "Complemento", rascunho devolvido com texto já digitado): o início do texto (ou a
 * contagem de arquivos), "Usar" com a confirmação inline "Substituir o texto atual?" e "Descartar". Quebra em duas linhas no celular.
 */
function ReturnedDraftLine({ draft, busy, onUse, onDiscard }: { draft: DraftView; busy: boolean; onUse: () => void; onDiscard: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const files = draft.attachments.filter((file) => !file.removed).length;
  const preview = draft.content.trim() !== '' ? draft.content : `${files} ${files === 1 ? 'arquivo' : 'arquivos'}`;
  return (
    <div role="group" aria-label="Rascunho devolvido" className="flex flex-wrap items-center gap-2 rounded-md bg-surface-hover px-3 py-2 text-sm">
      {confirming ? (
        <>
          <span className="min-w-0 flex-1 text-fg">Substituir o texto atual?</span>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => { setConfirming(false); onUse(); }}>Substituir</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</Button>
        </>
      ) : (
        <>
          <span className="shrink-0 text-muted">Rascunho devolvido</span>
          <span className="min-w-0 flex-1 truncate text-fg" title={preview}>{preview}</span>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setConfirming(true)}>Usar</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onDiscard}>Descartar</Button>
        </>
      )}
    </div>
  );
}

/**
 * Texto não enviado guardado no aparelho (`localStorage`): lê uma vez ao montar e, a partir daí, grava a cada mudança (texto vazio apaga a chave). A leitura é DEPOIS
 * da montagem (não no estado inicial) para a página do servidor e a do navegador começarem iguais, sem aviso de hidratação. `synced` é o último texto em que o campo e o
 * armazenamento concordam (nulo antes da leitura): o efeito de gravação só age quando o campo difere dele, então o campo vazio do primeiro quadro não apaga o texto
 * guardado antes de ele voltar. O efeito de gravação vem ANTES do de leitura de propósito: na primeira passada `synced` ainda é nulo e nada se escreve. Só texto, nada de
 * arquivo nem credencial. Armazenamento bloqueado (janela privada, dados limpos) ou cheio: o texto só vive na tela, sem erro. Sem `key`, não faz nada.
 */
function useStoredText(key: string | undefined, text: string, setText: (value: string) => void): void {
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (key === undefined || synced.current === null || text === synced.current) return;
    synced.current = text;
    try {
      if (text === '') window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, text);
    } catch {
      // Cheio ou bloqueado: o texto continua na tela.
    }
  }, [key, text]);
  useEffect(() => {
    if (key === undefined) return;
    let saved = '';
    try {
      saved = window.localStorage.getItem(key) ?? '';
    } catch {
      // Armazenamento indisponível: segue sem o rascunho do aparelho.
    }
    synced.current = saved;
    if (saved !== '') setText(saved);
  }, [key, setText]);
}

/**
 * Aviso "Isto parece uma senha" (catálogo `cofre-chat`). "Salvar no cofre" passa a senha pela memória da página (`handOffPassword`) e abre o formulário de senha nova do
 * cofre; "Enviar assim" envia como está. Montado só com o aviso na tela, porque lê o endereço atual para abrir Ajustes por cima dele.
 */
function PasswordWarning({ secret, onSend, sendDisabled }: { secret: string; onSend: () => void; sendDisabled: boolean }) {
  const settingsHref = useSettingsHref();
  return (
    <div role="status" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning/40 bg-surface px-3 py-2.5">
      <div className="min-w-0 flex-[1_1_16rem] text-sm">
        <p className="font-medium text-warning">Isto parece uma senha</p>
        <p className="text-muted">O que vai no chat fica no histórico e chega ao modelo. Salve no cofre: o agente só acha o item e mostra para você.</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button asChild size="sm" variant="primary">
          <Link href={settingsHref('cofre', 'novo-senha')} scroll={false} onClick={() => handOffPassword(secret)}>
            Salvar no cofre
          </Link>
        </Button>
        <Button size="sm" variant="ghost" onClick={onSend} disabled={sendDisabled}>
          Enviar assim
        </Button>
      </div>
    </div>
  );
}

/** Campo e controles da conversa, com modelo e effort independentes usando a mesma preferência persistida. */
export function Composer({ disabled, disabledReason, model, onModelChange, running = false, stopping = false, onSend, onStop = NO_STOP, onSent, source, draft = null, onTakeDraft = NO_DRAFT, prompt, storageKey, context, large = false }: ComposerProps) {
  const attachments = useAttachments(source, model.model);
  // Gatilho do seletor: o nome completo `provedor/nome` (A28) e "(oculto)" quando o dono ocultou o modelo em Conexões (A9, o modelo segue funcionando).
  const modelEntry = useModelEntry(disabled ? null : model.model);
  const modelLabel = model.model === null ? 'Escolher modelo' : `${modelFullName(model.model, modelEntry)}${modelEntry?.hidden === true ? ' (oculto)' : ''}`;
  // Arrastar arquivos para a tela anexa pelo mesmo fluxo do botão (validação, limite de 5 e upload).
  const dragging = useFileDrop(!disabled, (files) => attachments.add(files));
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const secret = passwordLike(text);
  // Com o aviso de senha na tela, o aparelho guarda o campo vazio (apaga o que já estava guardado); o texto continua só na tela.
  useStoredText(storageKey, secret ? '' : text, setText);
  const [effortOpen, setEffortOpen] = useState(false);
  const effortLabel = model.effort === null ? 'Padrão' : EFFORT_LABELS[model.effort];
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { load: settings } = useAppSettings();
  const dictation = useDictation({ field: fieldRef, text, setText, locale: settings.status === 'ready' ? LANGUAGES[settings.saved.language].locale : null, enabled: !disabled && !sending });

  const hasText = text.trim() !== '';
  const showStop = running && !hasText;
  const action = mobileAction({ dictation: dictation.supported, disabled, listening: dictation.listening, hasText, running });

  /** Folhas do celular: a do "+", a do modelo (com o effort na base) e a do contexto. */
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  // Quem abriu a folha do modelo no celular: o gatilho do modelo (foco padrão), a linha de effort ou a folha do "+" (foco no effort e volta a quem abriu).
  const [modelOpener, setModelOpener] = useState<'trigger' | 'effort' | 'plus-model' | 'plus-effort'>('trigger');
  const effortButtonRef = useRef<HTMLButtonElement>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const plusRef = useRef<HTMLButtonElement>(null);
  /** A folha que a linha escolhida na do "+" abre: só depois que a do "+" termina de fechar, para uma folha não disputar o foco com a outra. */
  const nextSheet = useRef<'model' | 'context' | null>(null);
  const hasEffort = model.model !== null && (model.effortLevels?.length ?? 0) > 0;
  const contextLabel = context ? contextSummary(context.state).label : null;

  /** Pedido do rascunho em curso (o id): evita pedir o mesmo duas vezes enquanto a resposta não volta. */
  const [taking, setTaking] = useState<string | null>(null);
  /** Recebe o rascunho e o põe no campo (substituindo o texto) e nos chips; `announce` é o aviso do composer que estava vazio. */
  const takeDraft = useCallback(async (target: DraftView, announce: boolean) => {
    setTaking(target.id);
    const taken = await onTakeDraft(target.id);
    setTaking(null);
    if (!taken) return;
    setText(taken.content);
    attachments.restore(taken.attachments);
    if (announce) toast('Seu complemento voltou para o campo de mensagem.');
    fieldRef.current?.focus();
  }, [onTakeDraft, attachments]);
  /** "Descartar": recebe o rascunho (para nenhum outro aparelho o receber) e solta os arquivos dele. */
  const discardDraft = useCallback(async (target: DraftView) => {
    setTaking(target.id);
    const taken = await onTakeDraft(target.id);
    setTaking(null);
    if (taken) attachments.discard(taken.attachments.map((file) => file.id));
  }, [onTakeDraft, attachments]);
  // Composer vazio recebe o rascunho sozinho, uma vez por rascunho (com texto ou arquivos, a linha inline pede a decisão do dono).
  const empty = !hasText && attachments.items.length === 0 && !sending;
  const autoTaken = useRef<string | null>(null);
  useEffect(() => {
    if (!draft || !empty || taking !== null || autoTaken.current === draft.id) return;
    autoTaken.current = draft.id;
    void takeDraft(draft, true);
  }, [draft, empty, taking, takeDraft]);

  /** Envia preservando o rascunho quando o servidor recusa. */
  async function submit() {
    const content = text.trim();
    if (content === '' || sending || disabled) return;
    dictation.cancel();
    setSending(true);
    setError(null);
    let result: ActionResult;
    try { result = await onSend(content, await attachments.validate(), attachments.items.map((item) => item.file.name)); }
    catch (failure) { result = { ok: false, message: failure instanceof Error ? failure.message : 'Não foi possível anexar.' }; }
    setSending(false);
    // `kept`: a mensagem não saiu (rede), mas ficou guardada na conversa com "Tentar de novo"; o campo se esvazia como num envio aceito.
    if (result.ok || result.kept === true) {
      attachments.sent();
      setText('');
      onSent();
    } else {
      setError(result.message);
    }
    fieldRef.current?.focus();
  }

  /** Intercepta o formulário para enfileirar pelo fluxo da conversa. */
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submit();
  }

  /** Enter envia; composição e Shift+Enter mantêm a edição do texto. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
    // Esc no campo vazio com execução ativa para a execução, o mesmo que o botão Parar (regra "Teclado" do catálogo do web).
    if (event.key === 'Escape' && showStop && !stopping && !disabled) {
      event.preventDefault();
      onStop();
    }
  }

  /** Abre o seletor nativo de arquivos com o filtro pedido (a linha "Foto ou imagem" só oferece imagens); no limite de 5 arquivos avisa em vez de abrir. */
  function pickFiles(accept: string) {
    if (attachments.items.length >= 5) return attachments.atLimit();
    const input = fileRef.current;
    if (!input) return;
    input.accept = accept;
    input.click();
  }

  /** Linha da folha do "+": o seletor de arquivos e o ditado começam no próprio toque (o navegador exige o gesto); modelo e contexto abrem depois que ela fecha. */
  function choose(kind: 'image' | 'file' | 'dictate' | 'model' | 'effort' | 'context') {
    if (kind === 'image') pickFiles(IMAGE_PICKER_ACCEPT);
    else if (kind === 'file') pickFiles(FILE_PICKER_ACCEPT);
    else if (kind === 'dictate') dictation.toggle();
    else if (kind === 'context') nextSheet.current = kind;
    else {
      setModelOpener(kind === 'effort' ? 'plus-effort' : 'plus-model');
      nextSheet.current = 'model';
    }
    setPlusOpen(false);
  }

  const buttonLabel = stopping ? 'Parando execução' : showStop ? 'Parar execução' : 'Enviar mensagem';
  const micButton = (className?: string) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={dictation.listening ? 'Parar ditado' : 'Ditar'} aria-pressed={dictation.listening} disabled={sending || settings.status !== 'ready'} onClick={dictation.toggle} className={cn(dictation.listening ? 'relative shrink-0 bg-selected text-fg hover:bg-selected hover:text-fg' : 'shrink-0', className)}>
          {dictation.listening ? <span aria-hidden className="pointer-events-none absolute inset-0 animate-[pulse-dot_1.2s_linear_infinite] rounded-md border border-fg motion-reduce:animate-none max-md:rounded-full" /> : null}
          <Mic className="size-4 max-md:size-5" strokeWidth={1.5} aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{dictation.listening ? 'Parar ditado' : 'Ditar (o áudio é processado pelo navegador)'}</TooltipContent>
    </Tooltip>
  );
  const sendButton = (className?: string) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type={showStop ? 'button' : 'submit'}
          variant="primary"
          size="icon"
          className={cn('shrink-0 rounded-full', className)}
          aria-label={buttonLabel}
          disabled={disabled || stopping || sending || (!showStop && (!hasText || !attachments.ready))}
          onClick={showStop ? onStop : undefined}
        >
          {stopping || sending ? (
            <LoaderCircle data-icon="LoaderCircle" className="size-4 animate-spin" strokeWidth={1.5} aria-hidden />
          ) : showStop ? (
            <Square className="size-3.5 fill-current" strokeWidth={1.5} aria-hidden />
          ) : (
            <ArrowUp className="size-4" strokeWidth={2} aria-hidden />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{buttonLabel}</TooltipContent>
    </Tooltip>
  );
  const modelTrigger = (className: string) => (
    <button type="button" className={cn('flex min-w-0 items-center gap-1 rounded-md px-2 text-muted hover:bg-surface-hover hover:text-fg', className)}>
      <span className="min-w-0 truncate" title={modelLabel}>
        {modelLabel}
      </span>
      <ChevronDown className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
    </button>
  );
  const pickModel = (choice: { model: string | null; effort: EffortLevel | null }) => choice.model !== null && onModelChange(choice.model, choice.effort);

  return (
    <div className="relative -mt-5 shrink-0 px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5 md:px-6">
      {/* Aviso de soltar: decorativo e sem captura de eventos; o drop é tratado na janela por useFileDrop. */}
      {dragging ? <div aria-hidden className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-line-strong bg-app/80 text-base font-medium text-fg backdrop-blur-sm">Solte para anexar</div> : null}
      <div className="mx-auto w-full max-w-[760px]">
        {error ? (
          <p role="alert" className="mb-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {secret && !sending ? <PasswordWarning secret={secret} onSend={() => void submit()} sendDisabled={disabled || !attachments.ready} /> : null}
        {dictation.error ? <p role={dictation.error.role} className={`mb-2 text-sm ${dictation.error.role === 'alert' ? 'text-danger' : 'text-muted'}`}>{dictation.error.message}</p> : null}
        <form onSubmit={handleSubmit} className="composer flex flex-col gap-2 rounded-[1.75rem] border border-line bg-surface px-4 py-3 max-md:gap-1 max-md:p-1">
          <input ref={fileRef} type="file" multiple accept={FILE_PICKER_ACCEPT} className="hidden" aria-label="Escolher arquivos" onChange={(event) => { attachments.add(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
          {/* Rascunho devolvido e arquivos: a largura toda, acima do campo; no celular com o recuo da pílula (sem nada, o bloco some). */}
          <div className="flex flex-col gap-2 empty:hidden max-md:px-2 max-md:pt-1">
            {draft && !empty ? <ReturnedDraftLine key={draft.id} draft={draft} busy={taking !== null || sending} onUse={() => void takeDraft(draft, false)} onDiscard={() => void discardDraft(draft)} /> : null}
            <AttachmentChips attachments={attachments} busy={sending} />
          </div>
          {/* Celular: "+", campo e o botão único numa linha (o "+" e o botão ficam embaixo quando o campo cresce). No desktop esta caixa some (`contents`) e o campo fica
              sozinho na largura toda, como antes. */}
          <div className="flex items-end gap-1 md:contents">
            {!disabled ? (
              <Button ref={plusRef} variant="ghost" size="icon" className="shrink-0 rounded-full md:hidden" aria-label="Anexar, ditar e ajustes" aria-haspopup="dialog" disabled={sending} onClick={() => setPlusOpen(true)}>
                <Plus className="size-5" strokeWidth={1.5} aria-hidden />
              </Button>
            ) : null}
            <textarea
              ref={fieldRef}
              value={text}
              onChange={(event) => { dictation.cancel(); setText(event.target.value); }}
              onKeyDown={handleKeyDown}
              disabled={disabled}
              rows={1}
              aria-label={prompt ?? 'Mensagem'}
              placeholder={disabled ? disabledReason : (prompt ?? 'Escreva uma mensagem')}
              className={cn('composer-field field-sizing-content max-h-[40dvh] w-full', large ? 'min-h-6 md:min-h-[4.5rem]' : 'min-h-6', ' resize-none bg-transparent text-base/6 text-fg placeholder:text-subtle disabled:opacity-50 max-md:min-w-0 max-md:flex-1 max-md:py-2 md:text-[15px]/6', disabled && 'max-md:pl-3')}
            />
            {action === 'dictate' ? micButton('rounded-full md:hidden') : sendButton('md:hidden')}
          </div>
          {dictation.listening ? <p role="status" className="flex items-center gap-2 text-xs text-muted max-md:px-3 max-md:pb-1"><span aria-hidden className="size-2 shrink-0 animate-[pulse-dot_1.2s_linear_infinite] rounded-full bg-fg motion-reduce:animate-none" />Ouvindo… o áudio é processado pelo navegador.</p> : null}
          {/* Controles do desktop (phase 18, A18): anexar à esquerda e, à direita, modelo, effort, contexto, ditado e enviar, numa linha. No celular eles estão na linha do
              campo, na linha discreta abaixo da pílula e na folha do "+". */}
          <div className="flex min-w-0 items-center gap-1 max-md:hidden">
            {!disabled ? (
              <Menu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <MenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label="Anexar" disabled={sending}>
                        <Plus className="size-4" strokeWidth={1.5} aria-hidden />
                      </Button>
                    </MenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="top">Anexar</TooltipContent>
                </Tooltip>
                <MenuContent side="top" align="start">
                  <MenuItem onSelect={() => pickFiles(IMAGE_PICKER_ACCEPT)}>
                    <ImageIcon className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                    Foto ou imagem
                  </MenuItem>
                  <MenuItem onSelect={() => pickFiles(FILE_PICKER_ACCEPT)}>
                    <FileText className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                    Arquivo
                  </MenuItem>
                </MenuContent>
              </Menu>
            ) : null}
            {disabled ? null : (
              <ModelSelector value={model} onChange={pickModel} side="top">
                {modelTrigger('h-8 max-w-[260px] text-sm')}
              </ModelSelector>
            )}
            {!disabled && hasEffort ? (
              <Popover open={effortOpen} onOpenChange={setEffortOpen}>
                <PopoverTrigger asChild>
                  <button type="button" aria-label={`Effort: ${effortLabel}`} className="flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-muted hover:bg-surface-hover hover:text-fg">
                    {effortLabel}
                    <ChevronDown className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" collisionPadding={16} aria-label="Effort" className="w-[280px] max-w-[calc(100vw-2rem)]">
                  <EffortControl levels={model.effortLevels ?? []} value={model.effort} divider={false} onChange={(effort) => model.model !== null && onModelChange(model.model, effort)} />
                </PopoverContent>
              </Popover>
            ) : null}
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {/* "Contexto N%" (o detalhe e "Compactar agora" abrem num dropdown); a folha do celular é do mesmo componente, com o mesmo estado. */}
              {context ? <ContextPanel {...context} sheetOpen={contextOpen} onSheetOpenChange={setContextOpen} onSheetCloseFocus={() => plusRef.current?.focus()} /> : null}
              {!disabled && dictation.supported ? micButton() : null}
              {sendButton()}
            </div>
          </div>
        </form>
        {/* Celular: modelo e effort numa linha discreta abaixo da pílula (MOB-03); os dois abrem a folha do modelo, que tem o effort na base. */}
        {!disabled ? (
          <div className="flex min-w-0 items-center gap-0.5 px-1.5 pt-1 text-[13px] text-subtle md:hidden">
            <ModelSelector
              value={model}
              onChange={pickModel}
              open={modelOpen}
              onOpenChange={(next) => {
                if (next) setModelOpener('trigger');
                setModelOpen(next);
              }}
              openFocus={modelOpener === 'effort' || modelOpener === 'plus-effort' ? 'effort' : undefined}
              effortLevels={model.effortLevels ?? undefined}
              closeFocus={() => (modelOpener === 'effort' ? effortButtonRef.current : modelOpener === 'trigger' ? null : plusRef.current)}
            >
              {modelTrigger('touch-hit h-7 text-[13px]')}
            </ModelSelector>
            {hasEffort ? (
              <>
                <span aria-hidden>·</span>
                <button
                  ref={effortButtonRef}
                  type="button"
                  aria-label={`Effort: ${effortLabel}`}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setModelOpener('effort');
                    setModelOpen(true);
                  }} className="touch-hit flex h-7 shrink-0 items-center rounded-md px-2 text-muted hover:bg-surface-hover hover:text-fg">
                  {effortLabel}
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {/* Folha do "+" (catálogo, "Conversa: folha do +"): o que entra na mensagem e o que ajusta a conversa. */}
        <BottomSheet open={plusOpen} onOpenChange={setPlusOpen}>
          <BottomSheetContent
            title="Na mensagem"
            onCloseAutoFocus={(event) => {
              const next = nextSheet.current;
              nextSheet.current = null;
              if (next === null) return;
              event.preventDefault();
              if (next === 'model') setModelOpen(true);
              else setContextOpen(true);
            }}
          >
            <SheetHeader title="Na mensagem" />
            <SheetOptions>
              <SheetOption icon={<ImageIcon strokeWidth={1.5} />} label="Foto ou imagem" detail="JPEG, PNG ou WEBP, até 10 MB" onClick={() => choose('image')} />
              <SheetOption icon={<FileText strokeWidth={1.5} />} label="Arquivo" detail="PDF, DOCX, XLSX ou texto" onClick={() => choose('file')} />
              {dictation.supported ? <SheetOption icon={<Mic strokeWidth={1.5} />} label={dictation.listening ? 'Parar ditado' : 'Ditar'} detail="Não envia sozinho" disabled={settings.status !== 'ready'} onClick={() => choose('dictate')} /> : null}
              <SheetSeparator />
              <SheetOption icon={<Cpu strokeWidth={1.5} />} label="Modelo" detail={modelLabel} end={<ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />} onClick={() => choose('model')} />
              {hasEffort ? <SheetOption icon={<Gauge strokeWidth={1.5} />} label="Effort" detail={effortLabel} end={<ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />} onClick={() => choose('effort')} /> : null}
              {context ? (
                <>
                  <SheetSeparator />
                  <SheetOption
                    icon={<Database strokeWidth={1.5} />}
                    label="Contexto"
                    aria-label={`Contexto: ${contextLabel}`}
                    detail={context.mode === 'opening' ? contextLabel : `${contextLabel} · Compactar agora`}
                    end={<ChevronRight className="size-4 shrink-0 text-subtle" strokeWidth={1.5} aria-hidden />}
                    onClick={() => choose('context')}
                  />
                </>
              ) : null}
            </SheetOptions>
          </BottomSheetContent>
        </BottomSheet>
      </div>
    </div>
  );
}
