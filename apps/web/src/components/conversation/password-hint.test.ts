import { describe, expect, it } from 'vitest';
import { passwordLike } from './password-hint';

describe('passwordLike', () => {
  it('acha a palavra que parece senha', () => {
    expect(passwordLike('a senha do wifi é Casa#2024!')).toBe('Casa#2024!');
    expect(passwordLike('usa k7#Vq2!pLm9$wRz4 lá')).toBe('k7#Vq2!pLm9$wRz4');
    expect(passwordLike('minha senha: banana123X.')).toBe('banana123X');
    expect(passwordLike('"senhaforte9!"')).toBe('senhaforte9!');
  });

  it('frases comuns, valores, datas, endereços e e-mails não disparam', () => {
    for (const text of [
      'qual meu login da Amazon?',
      'Configura o roteador novo pra mim amanhã?',
      'paguei R$1.500,00 em 12/12/2026 às 14:30',
      'o pedido 2026-12-17 chegou',
      'abre https://exemplo.com/a?b=Casa2024 pra mim',
      'manda para marco.kormo2024@exemplo.com',
      'olha o arquivo ./src/Casa2024.ts',
      'o código `useState2` quebrou',
      'senha',
      'Brasil2026',
      'Windows11',
      'ABC123XYZ',
    ]) expect(passwordLike(text), text).toBeNull();
  });

  it('respeita os limites de tamanho', () => {
    expect(passwordLike('aB3#xyz')).toBeNull();
    expect(passwordLike('aB3#xyzw')).toBe('aB3#xyzw');
    expect(passwordLike(`a1B${'x'.repeat(62)}`)).toBeNull();
  });
});
