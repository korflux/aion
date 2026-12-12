'use client';

// Campo "Pergunte ao Aion" do Início (phase 5, T5; A6 do plano "agentes com perfil"): o MESMO composer da conversa (texto, modelo e effort, anexos e ditado), que
// escreve na conversa de um agente escolhido em "Para". O Chat geral, que era o destino sem agente, saiu no passo 8 do plano.
//
// Fluxo:
// - "Para" começa no último agente aberto neste navegador (`readLastBot`, o mesmo de `/bots`), ou no primeiro ativo. O campo usa o modelo da conversa dele (lido do
//   servidor ao escolher), anexa e envia direto nela e abre `/bots/<id>`; a troca de modelo feita aqui vale para a conversa do agente, como no composer dela.
//   Trocar o destino remonta o composer (`key`): anexos já enviados pertencem à conversa do destino anterior e não podem seguir para outra; o texto fica (está no
//   `localStorage`).
// - O texto não enviado fica no `localStorage` do aparelho (`HOME_DRAFT_KEY`, gravado pelo `Composer`) até o envio dar certo; uma falha mantém o texto e mostra o motivo
//   acima do campo (o próprio `Composer`).
// - Sem provedor: campo desabilitado e a mesma faixa da conversa ("Abrir Conexões"). Falha ao ler as credenciais: campo desabilitado com "Tentar de novo", sem esconder o
//   resto do Início.
// - Sem agente ativo não há destino: quem monta o Início não mostra o campo (`home-view.tsx`).
import { hasModelProvider, type EffortLevel, type ModelChoiceView } from '@aion/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { readLastBot } from '@/components/bots/bots-store';
import { Composer } from '@/components/conversation/composer';
import { ContextPanel } from '@/components/conversation/context-panel';
import { fetchConversation, saveModelPreference, sendMessage } from '@/components/conversation/conversation-api';
import { PROVIDER_REASON, SetupBanner } from '@/components/conversation/setup-banner';
import type { ActionResult } from '@/components/conversation/use-conversation';
import { fetchModelProfiles } from '@/components/models/models-api';
import { fetchCredentials } from '@/components/settings/credentials-api';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';

/** Chave do `localStorage` do texto não enviado do campo "Pergunte ao Aion" (por aparelho). Só o texto digitado: sem arquivo e sem credencial. */
export const HOME_DRAFT_KEY = 'aion:home-draft';

const PROMPT = 'Pergunte ao Aion';
/** Escolha de modelo enquanto o modelo do agente não chegou: o composer desabilitado não a mostra. */
const NO_MODEL: ModelChoiceView = { model: null, effort: null, effortLevels: [] };

/** O que o composer precisa saber do servidor antes de escolher o agente: se há provedor. */
type Setup = { status: 'loading' } | { status: 'error' } | { status: 'ready'; providerConfigured: boolean };

/** Lê se há provedor (o mesmo endpoint de Conexões); `retry` repete depois de uma falha. */
function useProviderSetup(): { setup: Setup; retry: () => void } {
  const [setup, setSetup] = useState<Setup>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchCredentials().then(
      (credentials) => {
        if (!cancelled) setSetup({ status: 'ready', providerConfigured: hasModelProvider(credentials) });
      },
      () => {
        if (!cancelled) setSetup({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setSetup({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  return { setup, retry };
}

/** Apaga o texto guardado no aparelho depois de um envio aceito (o `Composer` também o apaga ao esvaziar o campo; aqui é a garantia antes de a tela trocar). */
function forgetStoredText(): void {
  try {
    window.localStorage.removeItem(HOME_DRAFT_KEY);
  } catch {
    // Storage bloqueado: não havia o que apagar.
  }
}

/** O modelo da conversa do agente escolhido; `null` enquanto lê (com a leitura falha, `NO_MODEL`: vale o padrão do agente no servidor). */
function useAgentModel(botId: string): ModelChoiceView | null {
  const [state, setState] = useState<{ botId: string; model: ModelChoiceView } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchConversation({ botId }).then(
      (snapshot) => {
        if (!cancelled) setState({ botId, model: snapshot.model });
      },
      () => {
        if (!cancelled) setState({ botId, model: NO_MODEL });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [botId]);
  return state?.botId === botId ? state.model : null;
}

/** O campo do meio do Início, com o "Para". `agents` são os agentes ativos (pelo menos um: sem eles o Início não monta o campo). */
export function HomeComposer({ agents }: { agents: readonly { id: string; name: string }[] }) {
  const [chosen, setChosen] = useState<string | null>(null);
  // Sem escolha feita aqui (ou com o escolhido arquivado ou excluído depois), vale o último agente aberto neste navegador, ou o primeiro ativo.
  const current = agents.find((bot) => bot.id === chosen) ?? agents.find((bot) => bot.id === readLastBot()) ?? agents[0];
  if (!current) return null;
  return (
    <>
      <div className="mx-auto flex w-full max-w-[760px] items-center gap-2 px-3 pb-2 md:px-6">
        <label htmlFor="inicio-para" className="text-sm text-muted">
          Para
        </label>
        <Select id="inicio-para" value={current.id} onChange={(event) => setChosen(event.target.value)} className="max-w-64">
          {agents.map((bot) => (
            <option key={bot.id} value={bot.id}>
              {bot.name}
            </option>
          ))}
        </Select>
      </div>
      <TargetComposer key={current.id} botId={current.id} />
    </>
  );
}

function TargetComposer({ botId }: { botId: string }) {
  const router = useRouter();
  const { csrfToken } = useSession();
  const { setup, retry } = useProviderSetup();
  const agentModel = useAgentModel(botId);
  /** Modelo e effort escolhidos neste campo; nulo enquanto o dono não mexeu (vale o da conversa do agente e nada é gravado). */
  const [choice, setChoice] = useState<ModelChoiceView | null>(null);
  const [source] = useState(() => ({ botId }));

  const providerMissing = setup.status === 'ready' && !setup.providerConfigured;
  /** O que o campo mostra: a escolha feita aqui ou, sem ela, o modelo da conversa do agente. */
  const model = choice ?? agentModel ?? NO_MODEL;

  /**
   * Troca de modelo ou de effort só na tela (a gravação na conversa é no envio). Com o mesmo modelo os níveis de effort já são conhecidos; com outro, vêm da lista do
   * provedor (o mesmo teste que o seletor mostra), e enquanto não chegam o seletor de effort do campo fica de fora.
   */
  const changeModel = (next: string, effort: EffortLevel | null): void => {
    const sameModel = model.model === next;
    setChoice({ model: next, effort, effortLevels: sameModel ? (model.effortLevels ?? []) : [] });
    if (sameModel) return;
    void fetchModelProfiles().then(
      (models) => {
        const levels = models.find((entry) => entry.id === next)?.test?.effortLevels ?? [];
        setChoice((current) => (current?.model === next ? { ...current, effortLevels: levels } : current));
      },
      () => undefined,
    );
  };

  /** Envia pelo Início: modelo e effort escolhidos aqui (se mexidos), a mensagem, e a conversa do agente abre. Falha devolve o motivo e o campo mantém o texto e os arquivos. */
  const send = async (content: string, attachmentIds: string[] = []): Promise<ActionResult> => {
    try {
      if (choice?.model) await saveModelPreference(source, choice.model, choice.effort, csrfToken);
      await sendMessage(source, content, csrfToken, attachmentIds);
      forgetStoredText();
      router.push(`/bots/${botId}`);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: apiErrorMessage(error) };
    }
  };

  return (
    <>
      {providerMissing ? <SetupBanner text={PROVIDER_REASON} section="conexoes" action="Abrir Conexões" /> : null}
      {setup.status === 'error' ? (
        <div className="px-3 pb-3 md:px-6">
          <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3">
            <p role="alert" className="text-sm text-danger">
              Não foi possível preparar o campo de mensagem.
            </p>
            <Button variant="secondary" size="sm" onClick={retry}>
              Tentar de novo
            </Button>
          </div>
        </div>
      ) : null}
      <Composer
        large
        contextPanel={<ContextPanel mode="opening" state={null} />}
        disabled={setup.status !== 'ready' || providerMissing || agentModel === null}
        disabledReason={providerMissing ? PROVIDER_REASON : PROMPT}
        model={model}
        onModelChange={changeModel}
        source={source}
        onSend={send}
        onSent={() => undefined}
        prompt={PROMPT}
        storageKey={HOME_DRAFT_KEY}
      />
    </>
  );
}
