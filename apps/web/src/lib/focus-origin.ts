// Origem do foco de um diálogo, folha ou painel controlado: o elemento que recebe o foco de volta quando ele fecha. Esses componentes não têm `Dialog.Trigger`
// (o botão que os abre só muda um estado ou a URL), então guardam o elemento em foco no momento de abrir. Fonte única dessa captura: `ui/modal.tsx`, o modal de
// Configurações, o painel do artefato, os editores e a exclusão das tabelas e a exclusão de arquivos.
//
// Quando a abertura vem de um item de menu (os "Mais" do desktop, W7 e W8 do plano do web), o item em foco some junto com o menu e o foco cairia no <body>,
// tirando a posição de quem navega por teclado. Nesse caso a origem é o botão que abriu o menu: o Radix liga o conteúdo do menu ao gatilho pelo `aria-labelledby`.

/** O elemento que deve receber o foco quando o que está abrindo agora fechar; nulo fora do navegador ou sem foco em elemento. */
export function focusOrigin(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  const triggerId = active.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  const trigger = triggerId ? document.getElementById(triggerId) : null;
  return trigger ?? active;
}
