// Prova da forma do composer (phase 18, A18 e A29; celular conforme o catálogo, `docs/identidade/telas/12-celular-e-app.html`): o HTML que `Composer` renderiza no
// servidor, para ler a ORDEM e o AGRUPAMENTO dos controles. No desktop (W5 do plano do web), o "+" de anexar, o modelo e o effort ficam à esquerda e, no grupo da
// direita, "Contexto N%", ditado e enviar, todos na MESMA linha embaixo do campo; no celular, a pílula tem o "+", o campo e UM botão (ditar ou enviar, `mobileAction`), e modelo e effort ficam
// numa linha abaixo dela, sem a bola de contexto (ela mora na folha do "+"). O campo é uma pílula lisa (sem degradê nem brilho). O que a ordem não prova, que em
// 390 px nada some nem se sobrepõe e que o botão troca ao digitar, é medido no navegador real (`e2e/conversation.spec.ts`). Renderização no servidor, sem DOM; o
// ditado é suposto suportado (no servidor ele nunca é).
import type { ContextState, ModelChoiceView } from '@aion/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SessionProvider } from '@/lib/session-context';
import { Composer, mobileAction } from './composer';

vi.mock('./use-dictation', () => ({ useDictation: () => ({ supported: true, listening: false, error: null, toggle: () => undefined, cancel: () => undefined }) }));
vi.mock('@/components/settings/settings-provider', () => ({ useAppSettings: () => ({ load: { status: 'ready', saved: { language: 'pt-BR' } } }) }));

const SESSION = { csrfToken: 'csrf', sessionId: 's1', expiresAt: '2030-01-01T00:00:00.000Z' } as unknown as Parameters<typeof SessionProvider>[0]['session'];
const MODEL: ModelChoiceView = { model: 'opencode/glm-5.1', effort: null, effortLevels: ['low', 'high'] };
/** Medição de 12% (5.652 de 47.104): o rótulo da bola é "Contexto: ≈ 12%". */
const CONTEXT = {
  revision: 1, model: 'opencode/glm-5.1',
  window: { preferredTokens: 65536, effectiveTokens: 65536, origin: 'global', model: 'opencode/glm-5.1', capacity: null },
  measurement: { measuredAt: '2026-10-12T20:00:00.000Z', method: 'utf8-body-upper-bound-v1', inputTokens: 5652, inputBudget: 47104, outputReserve: 16384, margin: 2048, availableTokens: 39404, excessTokens: 0, stale: false },
  phase: 'ready', operation: null, eligibility: { enabled: true, reason: null, summarizeEnabled: true, summarizeReason: null },
  usage: { last: null, main: null, summary: null, total: null, cost: null },
} as unknown as ContextState;

function render(overrides: Partial<Parameters<typeof Composer>[0]> = {}): string {
  return renderToStaticMarkup(
    <SessionProvider session={SESSION}>
      <TooltipProvider>
        <Composer
          disabled={false}
          disabledReason="Configure um provedor."
          model={MODEL}
          onModelChange={() => undefined}
          source={{ botId: 's1' }}
          onSend={async () => ({ ok: true })}
          onSent={() => undefined}
          context={{ state: CONTEXT, source: { botId: 's1' } }}
          {...overrides}
        />
      </TooltipProvider>
    </SessionProvider>,
  );
}

/** Posição de cada controle (nome acessível ou texto do modelo) dentro do HTML, na ordem em que aparecem. */
const order = (html: string, names: string[]): number[] => names.map((name) => html.indexOf(name));

/** O trecho do HTML entre o início de `open` e o fechamento que o segue (`close`), sem o que vem depois. */
const between = (html: string, open: string, close: string): string => {
  const from = html.indexOf(open);
  if (from < 0) return '';
  const to = html.indexOf(close, from + open.length);
  return to < 0 ? '' : html.slice(from, to);
};
const DESKTOP_ROW = '<div class="flex min-w-0 items-center gap-1 max-md:hidden">';
const MOBILE_ROW = '<div class="flex items-end gap-1 md:contents">';
const MOBILE_META = '<div class="flex min-w-0 items-center gap-0.5 px-1.5 pt-1 text-[13px] text-subtle md:hidden">';

describe('composer no desktop (phase 18, A18)', () => {
  const html = render();
  const row = between(html, DESKTOP_ROW, '</form>');

  it('o "+" de anexar, modelo, effort, contexto, ditado e enviar vêm nessa ordem, na linha abaixo do campo (W5 do plano do web)', () => {
    expect(row, 'a linha dos controles do desktop').not.toBe('');
    expect(html.indexOf('<textarea')).toBeLessThan(html.indexOf(DESKTOP_ROW));
    const positions = order(row, ['aria-label="Anexar"', 'opencode/glm-5.1', 'aria-label="Effort: Padrão"', 'aria-label="Contexto: ≈ 12%"', 'aria-label="Ditar"', 'aria-label="Enviar mensagem"']);
    expect(positions.every((position) => position > -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('à esquerda o "+", o modelo e o effort; à direita "Contexto N%", ditado e enviar', () => {
    const groups = /^(.*?)<div class="ml-auto flex shrink-0 items-center gap-2">(.*)$/s.exec(row);
    expect(groups, 'o grupo da direita').not.toBeNull();
    for (const name of ['aria-label="Anexar"', 'opencode/glm-5.1', 'aria-label="Effort: Padrão"']) expect(groups?.[1], name).toContain(name);
    for (const name of ['aria-label="Contexto: ≈ 12%"', 'aria-label="Ditar"', 'aria-label="Enviar mensagem"']) expect(groups?.[2], name).toContain(name);
    // O percentual fica escrito ao lado da bola (o nome acessível segue com o rótulo completo).
    expect(groups?.[2]).toContain('>Contexto 12%<');
  });

  it('o campo é uma pílula lisa, sem degradê nem brilho', () => {
    const form = /<form[^>]*class="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(form).toContain('rounded-[1.75rem]');
    expect(html).not.toMatch(/grad-/);
  });

  it('desabilitado (sem provedor): sem anexar, modelo, effort nem ditado, e o enviar continua à direita, desabilitado', () => {
    const off = render({ disabled: true });
    for (const name of ['aria-label="Anexar"', 'Anexar, ditar e ajustes', 'Effort:', 'Ditar', 'opencode/glm-5.1']) expect(off, name).not.toContain(name);
    expect(off).toMatch(/aria-label="Enviar mensagem"[^>]*disabled/);
  });
});

describe('composer no celular (catálogo, "Composer" e "Conversa: folha do +")', () => {
  const html = render();
  const row = between(html, MOBILE_ROW, '</form>');
  const meta = between(html, MOBILE_META, '</div></div>');

  it('a pílula tem o "+" à esquerda do campo e UM botão à direita, que com o campo vazio é ditar', () => {
    expect(row, 'a linha do campo no celular').not.toBe('');
    const positions = order(row, ['aria-label="Anexar, ditar e ajustes"', '<textarea', 'aria-label="Ditar"']);
    expect(positions.every((position) => position > -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    // O botão único é só um: nem enviar nem o anexar do desktop na linha do campo.
    const field = row.slice(0, row.indexOf(DESKTOP_ROW) < 0 ? undefined : row.indexOf(DESKTOP_ROW));
    expect(field).not.toContain('Enviar mensagem');
    expect(field).not.toContain('aria-label="Anexar"');
    expect(row.match(/md:hidden/g)?.length ?? 0, 'o "+" e o botão único só existem no celular').toBeGreaterThanOrEqual(2);
  });

  it('modelo e effort ficam numa linha abaixo da pílula, sem a bola de contexto', () => {
    expect(meta, 'a linha de modelo e effort').not.toBe('');
    expect(html.indexOf('</form>')).toBeLessThan(html.indexOf(MOBILE_META));
    for (const name of ['opencode/glm-5.1', 'aria-label="Effort: Padrão"']) expect(meta, name).toContain(name);
    expect(meta).not.toContain('Contexto');
  });

  it('desabilitado: sem "+" nem linha de modelo, e o botão único é enviar, desabilitado', () => {
    const off = render({ disabled: true });
    expect(off).not.toContain(MOBILE_META);
    const offRow = between(off, MOBILE_ROW, DESKTOP_ROW);
    expect(offRow).not.toContain('Anexar, ditar e ajustes');
    expect(offRow).toMatch(/aria-label="Enviar mensagem"[^>]*disabled/);
  });
});

describe('botão único do celular (mobileAction)', () => {
  const base = { dictation: true, disabled: false, listening: false, hasText: false, running: false };

  it('campo vazio: ditar; com texto: enviar', () => {
    expect(mobileAction(base)).toBe('dictate');
    expect(mobileAction({ ...base, hasText: true })).toBe('send');
  });

  it('durante a escuta continua ditar ("Parar ditado"), mesmo com o texto que o ditado escreveu', () => {
    expect(mobileAction({ ...base, listening: true, hasText: true })).toBe('dictate');
    expect(mobileAction({ ...base, listening: true, running: true })).toBe('dictate');
  });

  it('execução ativa com o campo vazio: o botão de enviar, que vira parar; com texto, enviar complementa', () => {
    expect(mobileAction({ ...base, running: true })).toBe('send');
    expect(mobileAction({ ...base, running: true, hasText: true })).toBe('send');
  });

  it('sem ditado no navegador, ou com o campo desabilitado, é sempre enviar', () => {
    expect(mobileAction({ ...base, dictation: false })).toBe('send');
    expect(mobileAction({ ...base, disabled: true })).toBe('send');
  });
});
