// Formato do gasto do mês (A1): dólar como o dono lê, o conjunto sem preço conhecido dito por extenso, e o nome de cada linha (agente, Chat geral removido, agente excluído).
import { describe, expect, it } from 'vitest';
import { formatUsd, spendLabel } from './monthly-spend';

describe('gasto do mês', () => {
  it('formata em dólar no padrão brasileiro e diz quando falta preço', () => {
    expect(formatUsd(4.82).replace(/\s/g, ' ')).toBe('US$ 4,82');
    expect(formatUsd(0).replace(/\s/g, ' ')).toBe('US$ 0,00');
    expect(formatUsd(null)).toBe('sem preço conhecido');
  });

  it('nomeia a linha pelo agente, o gasto sem agente como o Chat geral removido e o agente apagado como excluído', () => {
    const base = { calls: 1, totalUsd: 1 };
    expect(spendLabel({ ...base, botId: '1d8e6c2a-0a4b-4f53-9d3e-1c2b3a4d5e6f', name: 'Nina' })).toBe('Nina');
    expect(spendLabel({ ...base, botId: null, name: null })).toBe('Chat geral (removido)');
    expect(spendLabel({ ...base, botId: '1d8e6c2a-0a4b-4f53-9d3e-1c2b3a4d5e6f', name: null })).toBe('Agente excluído');
  });
});
