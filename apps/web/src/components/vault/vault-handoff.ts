// Passagem da senha do campo de mensagem para o formulário do cofre (V11, "Salvar no cofre" do aviso do composer). A senha fica só numa variável deste módulo,
// na memória da página: nunca na URL, no armazenamento do navegador nem no servidor antes de o dono salvar. O formulário a toma uma vez ao abrir (`takeHandedPassword`)
// e a variável se esvazia; o que não for tomado em 2 minutos some.
const TTL_MS = 2 * 60 * 1000;

let handed: { password: string; timer: ReturnType<typeof setTimeout> } | null = null;

export function handOffPassword(password: string): void {
  if (handed) clearTimeout(handed.timer);
  handed = { password, timer: setTimeout(() => (handed = null), TTL_MS) };
}

export function takeHandedPassword(): string | undefined {
  if (!handed) return undefined;
  clearTimeout(handed.timer);
  const { password } = handed;
  handed = null;
  return password;
}
