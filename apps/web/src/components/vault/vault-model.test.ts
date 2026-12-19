// Prova das regras puras da tela do cofre: o parâmetro `item` da URL abre só o que deve (id, tipo novo, ajustes) e volta ao mesmo valor; selos e medidor
// usam as faixas do servidor; a inicial e os grupos da chave de recuperação.
import { describe, expect, it } from 'vitest';
import { initialOf, recoveryGroups, strengthLabel, vaultHref, vaultRouteOf, vaultRouteParam } from './vault-model';

describe('vaultRouteOf', () => {
  it('lê lista, item, tipo novo e ajustes, e cai na lista com valor desconhecido', () => {
    expect(vaultRouteOf(null)).toEqual({ screen: 'list' });
    expect(vaultRouteOf('')).toEqual({ screen: 'list' });
    expect(vaultRouteOf('ajustes')).toEqual({ screen: 'settings' });
    expect(vaultRouteOf('novo-senha')).toEqual({ screen: 'new', kind: 'password' });
    expect(vaultRouteOf('novo-nota')).toEqual({ screen: 'new', kind: 'note' });
    expect(vaultRouteOf('6F1C2A54-7A3E-4C55-9A9E-0B7E2F6D8C11')).toEqual({ screen: 'item', id: '6f1c2a54-7a3e-4c55-9a9e-0b7e2f6d8c11' });
    expect(vaultRouteOf('rascunho-6F1C2A54-7A3E-4C55-9A9E-0B7E2F6D8C11')).toEqual({ screen: 'draft', id: '6f1c2a54-7a3e-4c55-9a9e-0b7e2f6d8c11' });
    for (const bad of ['novo-cartao', 'senha', '../x', 'novo-login ', '6f1c2a54', 'rascunho-', 'rascunho-6f1c2a54']) expect(vaultRouteOf(bad)).toEqual({ screen: 'list' });
  });

  it('volta ao mesmo valor da URL', () => {
    for (const value of ['ajustes', 'novo-login', 'novo-senha', 'novo-pin', 'novo-nota', '6f1c2a54-7a3e-4c55-9a9e-0b7e2f6d8c11', 'rascunho-6f1c2a54-7a3e-4c55-9a9e-0b7e2f6d8c11']) expect(vaultRouteParam(vaultRouteOf(value))).toBe(value);
    expect(vaultRouteParam({ screen: 'list' })).toBeNull();
  });

  it('monta o endereço da página do cofre (V16), com a lista sem query', () => {
    expect(vaultHref()).toBe('/cofre');
    expect(vaultHref(null)).toBe('/cofre');
    expect(vaultHref('novo-senha')).toBe('/cofre?item=novo-senha');
    expect(vaultHref(vaultRouteParam({ screen: 'settings' }))).toBe('/cofre?item=ajustes');
  });
});

it('medidor com as faixas do servidor, inicial e grupos da chave', () => {
  expect([0, 1, 2, 3, 4].map((score) => strengthLabel(score).label)).toEqual(['Fraca', 'Fraca', 'Razoável', 'Forte', 'Forte']);
  expect(initialOf('  ébano')).toBe('É');
  expect(initialOf('')).toBe('?');
  expect(recoveryGroups('ABCDEF-GHJKMN PQRSTV')).toEqual(['ABCDEF', 'GHJKMN', 'PQRSTV']);
});
