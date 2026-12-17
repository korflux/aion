'use client';

// "Novo agente" (AGENT-01 do plano "agentes com perfil"): o dono escolhe só a cor, com a Faísca de prévia, e o agente nasce sem nome (`POST /api/bots` com
// `{ color }`). A tela abre a conversa dele, onde o cartão "Como você quer me chamar?" pede o nome. Um clique cria um agente: o botão fica ocupado do envio até o
// diálogo fechar, e a trava em ref impede o segundo envio de um clique duplo antes de o React redesenhar.
//
// `NewAgentButton` é o gatilho com o diálogo, usado no painel dos agentes, na seção Agentes de Configurações, no Início e na lista vazia. É a única forma de criar
// um agente na interface; `/bots/novo` (o editor antigo) redireciona para `/bots`.
import { BOT_DEFAULT_COLOR, isHexColor, type Bot } from '@aion/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { BotAvatar } from '@/components/bots/bot-avatar';
import { Button } from '@/components/ui/button';
import { Modal, ModalActions, ModalContent } from '@/components/ui/modal';
import { apiErrorMessage, apiFetch } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { refreshBots } from './bots-store';
import { ColorPicker } from './color-picker';
import { isPresetColor } from './bot-form';

export function NewAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { csrfToken } = useSession();
  const router = useRouter();
  const [color, setColor] = useState(BOT_DEFAULT_COLOR);
  const [custom, setCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const valid = isHexColor(color);

  async function create() {
    if (busy.current || !valid) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const bot = await apiFetch<Bot>('/api/bots', { method: 'POST', body: { color: color.toUpperCase() }, csrfToken });
      void refreshBots({ background: true });
      // A trava fica ligada até o diálogo sumir: um segundo clique não cria outro agente. O diálogo do painel não se desmonta com a navegação (o painel
      // continua na tela), então ele fecha aqui.
      router.push(`/bots/${bot.id}`);
      onOpenChange(false);
    } catch (cause) {
      busy.current = false;
      setSaving(false);
      setError(apiErrorMessage(cause));
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      {/* No celular o diálogo vira uma folha presa embaixo, sobre a tela de onde veio (passo 7 do plano do celular); o comportamento do modal (foco, Esc) é o mesmo. */}
      <ModalContent
        title="Novo agente"
        description="Escolha a cor. O nome você dá na conversa, quando o agente perguntar."
        className="max-md:bottom-0 max-md:top-auto max-md:w-full max-md:max-w-none max-md:translate-y-0 max-md:rounded-b-none max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
          className="mt-4 flex flex-col gap-4"
        >
          <div className="flex justify-center">
            <BotAvatar owner={{ name: 'Novo agente', color: valid ? color : BOT_DEFAULT_COLOR }} size={64} className="max-md:size-[84px]" />
          </div>
          <ColorPicker
            value={color}
            custom={custom}
            onChange={(value, isCustom) => {
              setColor(value);
              setCustom(isCustom || !isPresetColor(value));
            }}
            error={valid ? undefined : 'Use o formato #RRGGBB, por exemplo #60A5FA.'}
          />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <ModalActions>
            {/* No celular a folha tem uma ação só (catálogo, "Novo agente"): fecha pelo toque fora ou pelo Voltar do aparelho. */}
            <Button variant="secondary" disabled={saving} onClick={() => onOpenChange(false)} className="max-md:hidden">
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={saving || !valid} aria-busy={saving || undefined} className="max-md:w-full">
              {saving ? 'Criando…' : 'Criar agente'}
            </Button>
          </ModalActions>
        </form>
      </ModalContent>
    </Modal>
  );
}

/** Gatilho com o diálogo. `children` desenha o gatilho a partir do `open` (o botão de cada lugar tem a própria forma). */
export function NewAgentButton({ children }: { children: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(() => setOpen(true))}
      {open ? <NewAgentDialog open onOpenChange={setOpen} /> : null}
    </>
  );
}
