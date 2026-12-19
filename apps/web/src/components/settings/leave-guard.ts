// Guarda de saída: uma tela com alteração não salva (o formulário do cofre) se registra aqui, e quem a tira da tela pergunta a ela antes: o modal de
// Configurações (fechar, trocar de seção, voltar à lista do celular), o trilho do desktop e a barra do celular (`guardLinkClick`). Sem tela registrada, sai
// direto. Uma tela por vez: a última que registrou é a que responde, e a desmontagem libera.
import type { MouseEvent } from 'react';
//
// O guarda recebe `proceed` e decide: devolve `false` para seguir na hora, ou `true` quando assumiu a pergunta (abriu a confirmação) e chamará `proceed` se o
// dono descartar.
type Guard = (proceed: () => void) => boolean;

let current: Guard | null = null;

/** Registra o guarda da tela; devolve a função que o retira (chamada na desmontagem). */
export function registerLeaveGuard(guard: Guard): () => void {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

/** Sai pelo caminho pedido, depois de a tela registrada confirmar (ou na hora, sem tela registrada). */
export function leaveGuarded(proceed: () => void): void {
  if (!current || !current(proceed)) proceed();
}

/**
 * Clique num link que tira a tela: com uma tela registrada, segura a navegação e sai por `go` depois da confirmação. Sem tela registrada, ou com modificador
 * (abrir em outra aba), o link segue como sempre.
 */
export function guardLinkClick(event: MouseEvent, go: () => void): void {
  if (!current || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  leaveGuarded(go);
}
