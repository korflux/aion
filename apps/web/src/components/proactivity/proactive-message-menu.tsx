'use client';

// O "⋯" da mensagem que o agente começou sozinho (P9, tela aprovada em `docs/identidade/telas/15-proatividade-ui.html`): "Menos mensagens assim" e o atalho para
// Ajustes. Menu junto do botão no desktop e folha no celular (MOB-02, WEB-07). A marca vem da própria mensagem (`proactive.less`, atualizada pelo SSE): marcada, a
// opção vira "Desfazer menos mensagens assim", para o dono voltar atrás também depois que o aviso some.
import { MoreHorizontal, Settings, SlidersHorizontal, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';
import { useSettingsHref } from '@/components/settings/use-settings-href';
import { setProactiveLess } from '@/components/settings/settings-api';
import { BottomSheet, BottomSheetContent, SheetHeader, SheetOption, SheetOptions } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiErrorMessage } from '@/lib/api-client';
import { useSession } from '@/lib/session-context';
import { useMediaQuery } from '@/lib/use-media-query';

/** Os cliques do menu e da folha sobem pela árvore do React, e não pela da página: sem isto, escolher uma opção também fecharia a barra da mensagem. */
const keepBar = (event: MouseEvent) => event.stopPropagation();

const LABEL = 'Mais ações da mensagem';

export function ProactiveMessageMenu({ botId, botName, messageId, less }: { botId: string; botName: string; messageId: string; less: boolean }) {
  const { csrfToken } = useSession();
  const desktop = useMediaQuery('(min-width: 768px)');
  const href = useSettingsHref()('proatividade');
  const [open, setOpen] = useState(false);
  const busy = useRef(false);

  async function change(next: boolean) {
    if (busy.current) return;
    busy.current = true;
    try {
      await setProactiveLess(botId, messageId, next, csrfToken);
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
    <Button variant="ghost" size="icon" aria-label={LABEL} {...(desktop ? {} : { 'aria-haspopup': 'dialog' as const, onClick: () => setOpen(true) })}>
      <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden />
    </Button>
  );

  if (desktop) {
    return (
      <span className="contents" onClick={keepBar}>
        <Menu>
          <Tooltip>
            <TooltipTrigger asChild>
              <MenuTrigger asChild>{button}</MenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Mais ações</TooltipContent>
          </Tooltip>
          <MenuContent align="start">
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
          </MenuContent>
        </Menu>
      </span>
    );
  }
  return (
    <span className="contents" onClick={keepBar}>
      {button}
      <BottomSheet open={open} onOpenChange={setOpen}>
        <BottomSheetContent title={LABEL}>
          <SheetHeader title="Mais ações" />
          <SheetOptions>
            <SheetOption
              icon={<LessIcon strokeWidth={1.5} />}
              label={lessLabel}
              onClick={() => {
                setOpen(false);
                void change(!less);
              }}
            />
            <SheetOption icon={<Settings strokeWidth={1.5} />} label="Ajustar proatividade" href={href} onClick={() => setOpen(false)} />
          </SheetOptions>
        </BottomSheetContent>
      </BottomSheet>
    </span>
  );
}
