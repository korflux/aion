// Guarda de saída do modal de Configurações: uma tela com alteração não salva (o formulário do cofre) se registra aqui, e o modal pergunta a ela antes de fechar
// (X, Esc, toque fora) ou de voltar à lista do celular. Sem tela registrada, sai direto. Uma tela por vez: a última que registrou é a que responde, e a
// desmontagem libera.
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
