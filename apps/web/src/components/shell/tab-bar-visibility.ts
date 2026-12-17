'use client';

// Quando a barra inferior do celular aparece (UI-01 revista em 2026-12-13): fonte única para a barra (`tab-bar.tsx`), para a reserva de espaço no fim do
// conteúdo (`app-shell.tsx`) e para o modal de Configurações. Três sinais:
//  1. a rota (`tabBarFor`): telas de navegação têm barra com a aba do pai ativa, telas de tarefa não; o modal `?config=` aberto mostra a barra com Ajustes ativa;
//  2. a tela em edição (`useHideTabBar`): Alma, memória e doc começam em leitura e viram editores; o editor do agente no modal é um formulário com Salvar;
//  3. o teclado aberto: um campo editável com foco esconde a barra, para o teclado não empurrá-la sobre o campo. O foco que passa do campo a um botão do
//     mesmo formulário (enviar, anexar, ditar) mantém a barra escondida: se ela voltasse no `pointerdown`, a tela subiria e o clique cairia em outro lugar.
// Sem estado global além de um contador de "quem esconde": cada tela que esconde se registra enquanto está em edição, e a desmontagem libera.
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { SETTINGS_PARAM } from '@/components/settings/settings-sections';
import { tabBarFor, type TabId } from './mobile-nav';

let hiders = 0;
let keyboard = false;
/** Formulário do último campo de texto com foco: enquanto o foco fica nele, a barra segue escondida. */
let keyboardForm: HTMLFormElement | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Esconde a barra enquanto `hide` for verdadeiro (tela de tarefa dentro de uma rota de navegação, como a Alma em edição). */
export function useHideTabBar(hide: boolean): void {
  useEffect(() => {
    if (!hide) return;
    hiders += 1;
    emit();
    return () => {
      hiders -= 1;
      emit();
    };
  }, [hide]);
}

/** O elemento recebe texto pelo teclado virtual (campo de texto, área de texto ou editor rico)? Caixas, rádios e botões não abrem teclado. */
function opensKeyboard(element: EventTarget | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  return element instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(element.type);
}

/** Acompanha o foco para saber se o teclado está aberto. Uma assinatura só, ligada pelo shell. */
export function useKeyboardWatcher(): void {
  useEffect(() => {
    let pressing = false;
    let pending = false;
    const apply = (next: boolean) => {
      if (next === keyboard) return;
      keyboard = next;
      emit();
    };
    const update = (focused: EventTarget | null) => {
      if (opensKeyboard(focused)) keyboardForm = (focused as HTMLElement).closest('form');
      else if (keyboardForm === null || !(focused instanceof Node) || !keyboardForm.contains(focused)) keyboardForm = null;
      const next = opensKeyboard(focused) || keyboardForm !== null;
      // Com o dedo (ou o botão do mouse) ainda pressionado, a barra só volta depois do toque: se voltasse no `pointerdown`, a tela subiria e o toque cairia em outro lugar.
      if (!next && keyboard && pressing) {
        pending = true;
        return;
      }
      pending = false;
      apply(next);
    };
    // Decide pelo elemento que RECEBE o foco (`relatedTarget` no `focusout`), não pelo `activeElement`: entre a saída do campo e a entrada no botão o foco passa
    // pelo `body`, e decidir ali faria a barra voltar antes do toque terminar.
    const onFocusIn = (event: FocusEvent) => update(event.target);
    const onFocusOut = (event: FocusEvent) => update(event.relatedTarget);
    const onPointerDown = () => {
      pressing = true;
    };
    // O `click` vem logo depois do `pointerup`, na mesma tarefa: a barra volta na tarefa seguinte, com o toque já entregue.
    const onPointerUp = () => {
      pressing = false;
      if (pending) setTimeout(() => update(document.activeElement), 0);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', onPointerUp, true);
    };
  }, []);
}

export interface TabBarState {
  /** Aba ativa (`ajustes` com o modal de Configurações aberto). */
  tab: TabId | 'ajustes' | null;
  /** A barra aparece agora (só abaixo de 768 px: a barra e a reserva são `md:hidden`). */
  visible: boolean;
}

export function useTabBar(): TabBarState {
  const pathname = usePathname();
  const settingsOpen = useSearchParams().has(SETTINGS_PARAM);
  const hidden = useSyncExternalStore(subscribe, () => hiders > 0 || keyboard, () => false);
  const tab = settingsOpen ? 'ajustes' : tabBarFor(pathname);
  return { tab, visible: tab !== null && !hidden };
}
