'use client';

// O "⋯" de uma resposta (`docs/identidade/telas/20-conversa-ui.html`): Copiar e, no fim, o modelo que respondeu. Na mensagem que o agente começou sozinho (P9) entram também "Menos
// mensagens assim" e o atalho para Ajustes. Menu junto do botão no desktop e folha no celular (MOB-02, WEB-07). A marca vem da própria mensagem (`proactive.less`, atualizada pelo SSE):
// marcada, a opção vira "Desfazer menos mensagens assim", para o dono voltar atrás também depois que o aviso some.
import { Copy, MoreHorizontal, Settings, SlidersHorizontal, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';
import { modelFullName } from '@/components/models/model-label';
import { useModelEntry } from '@/components/models/use-models';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { setProactiveLess } from '@/components/settings/settings-api';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions, SheetSeparator } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useMediaQuery } from '@/lib/use-media-query';

const LABEL = 'Mais ações da mensagem';

/**
 * O modelo da resposta: o nome completo `provedor/nome` (A28 da phase 17), com o `display_name` do provedor lido dos perfis persistidos, sem consultar o provedor. Até a entrada chegar,
 * ou sem perfil, mostra o id local.
 */
function ModelName({ model }: { model: string }) {
  return <p className="truncate px-2 py-1.5 text-xs text-subtle">{modelFullName(model, useModelEntry(model))}</p>;
}

export function AnswerMenu({ botId, botName, model, onCopy, proactive }: { botId: string; botName: string; model: string | null; onCopy: () => void; proactive: { messageId: string; less: boolean } | null }) {
  const less = proactive?.less === true;
  const { csrfToken } = useSession();
  const desktop = useMediaQuery('(min-width: 768px)');
  const href = useSettingsHref()('proatividade');
  const [open, setOpen] = useState(false);
  const busy = useRef(false);

  async function change(next: boolean) {
    if (busy.current || proactive === null) return;
    busy.current = true;
    try {
      await setProactiveLess(botId, proactive.messageId, next, csrfToken);
      if (next) toast(`Certo. ${botName} vai levar isso em conta.`, { action: { label: 'Desfazer', onClick: undo } });
      else toast('Desfeito. Mensagens assim podem voltar.');
    } catch (error) {
      toast.error(apiErrorMessage(error), { duration: Infinity });
    } finally {
      busy.current = false;
    }
  }

  function undo(event: MouseEvent<HTMLButtonElement>) {
    // O Sonner devolve o foco à página quando ele sai do aviso. Devolvido já aqui, não fecha um menu que o dono abra logo em seguida.
    event.currentTarget.blur();
    void change(false);
  }

  const LessIcon = less ? Undo2 : SlidersHorizontal;
  const lessLabel = less ? 'Desfazer menos mensagens assim' : 'Menos mensagens assim';
  const button = (
    <Button variant="ghost" size="icon" aria-label={LABEL} className="shrink-0" {...(desktop ? {} : { 'aria-haspopup': 'dialog' as const, onClick: () => setOpen(true) })}>
      <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
    </Button>
  );

  if (desktop) {
    return (
      <Menu>
        <Tooltip>
          <TooltipTrigger asChild>
            <MenuTrigger asChild>{button}</MenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Mais ações</TooltipContent>
        </Tooltip>
        <MenuContent align="end">
          <MenuItem onSelect={onCopy}>
            <Copy className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
            Copiar resposta
          </MenuItem>
          {proactive ? (
            <>
              <MenuItem onSelect={() => void change(!less)}>
                <LessIcon className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                {lessLabel}
              </MenuItem>
              <MenuItem asChild>
                <Link href={href} scroll={false}>
                  <Settings className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
                  Ajustar proatividade
                </Link>
              </MenuItem>
            </>
          ) : null}
          {model ? (
            <>
              <MenuSeparator />
              <ModelName model={model} />
            </>
          ) : null}
        </MenuContent>
      </Menu>
    );
  }
  return (
    <>
      {button}
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent title={LABEL}>
          <SheetHeader title="Mais ações" />
          <SheetOptions>
            <SheetOption icon={<Copy strokeWidth={1.5} />} label="Copiar resposta" onClick={() => { setOpen(false); onCopy(); }} />
            {proactive ? (
              <>
                <SheetOption icon={<LessIcon strokeWidth={1.5} />} label={lessLabel} onClick={() => { setOpen(false); void change(!less); }} />
                <SheetOption icon={<Settings strokeWidth={1.5} />} label="Ajustar proatividade" href={href} onClick={() => setOpen(false)} />
              </>
            ) : null}
            {model ? (
              <>
                <SheetSeparator />
                <ModelName model={model} />
              </>
            ) : null}
          </SheetOptions>
        </BottomSheetContent>
      </BottomSheet>
    </>
  );
}
