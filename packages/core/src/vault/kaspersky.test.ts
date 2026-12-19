// Formato do `.txt` do Kaspersky (passos 10 e 11), no layout conferido num arquivo exportado pelo próprio Kaspersky: só as seções com itens, na ordem dele; cada
// tipo do Aion na seção do mapeamento; campos extras no comentário; Senha e PIN marcados; quebras de linha que fechariam o bloco neutralizadas; CRLF e o fim
// em `---` com duas quebras. A leitura devolve o que a exportação escreveu, aceita o arquivo do Kaspersky (sem as marcas do Aion) e conta o que deixa de fora.
import { describe, expect, it } from 'vitest';
import { formatKasperskyTxt, parseKasperskyTxt, type KasperskyEntry } from './kaspersky';

const entry = (over: Partial<KasperskyEntry>): KasperskyEntry => ({ kind: 'login', name: 'x', url: null, label: null, username: null, password: null, note: null, fields: [], ...over });

const ALL_KINDS = [
  entry({ name: 'Amazon', url: 'https://amazon.com.br', label: 'Pessoal', username: 'dono@exemplo.com', password: 'S3nha!', fields: [{ label: 'Pergunta', value: 'azul' }] }),
  entry({ name: 'Jogo', username: 'dono', password: 'abc' }),
  entry({ kind: 'pin', name: 'Cartão', password: '1234' }),
  entry({ kind: 'password', name: 'Wi-Fi', password: 'Casa#2024!' }),
  entry({ kind: 'note', name: 'Códigos', note: 'linha 1\nlinha 2' }),
];

describe('formatKasperskyTxt', () => {
  it('cofre vazio: arquivo vazio, como o Kaspersky sem itens', () => {
    expect(formatKasperskyTxt([])).toBe('');
  });

  it('cada tipo na sua seção, só as seções com itens, com os rótulos do Kaspersky e o separador', () => {
    const text = formatKasperskyTxt(ALL_KINDS);
    expect(text.split('\r\n')).toEqual([
      'Websites',
      '',
      'Website name: Amazon',
      'Website URL: https://amazon.com.br',
      'Login name: Pessoal',
      'Login: dono@exemplo.com',
      'Password: S3nha!',
      'Comment: Pergunta: azul',
      '',
      '---',
      '',
      'Applications',
      '',
      'Application: Jogo',
      'Login name: ',
      'Login: dono',
      'Password: abc',
      'Comment: ',
      '',
      '---',
      '',
      'Application: Cartão',
      'Login name: ',
      'Login: ',
      'Password: 1234',
      'Comment: Tipo: PIN',
      '',
      '---',
      '',
      'Application: Wi-Fi',
      'Login name: ',
      'Login: ',
      'Password: Casa#2024!',
      'Comment: Tipo: Senha',
      '',
      '---',
      '',
      'Notes',
      '',
      'Name: Códigos',
      'Text: linha 1',
      'linha 2',
      '',
      '---',
      '',
      '',
    ]);
    expect(text.includes('\n') && !/[^\r]\n/.test(text)).toBe(true);
    expect(text).not.toContain('Other Accounts');
  });

  it('quebra de linha num valor de uma linha vira espaço, e a linha que começaria com --- não fecha o bloco', () => {
    const text = formatKasperskyTxt([entry({ kind: 'note', name: 'Nome\ncom quebra', note: 'antes\n---\ndepois' })]);
    expect(text).toContain('Name: Nome com quebra\r\n');
    expect(text).toContain('Text: antes\r\n ---\r\ndepois\r\n\r\n---');
    // Só os separadores reais começam a linha com "---".
    expect(text.split('\r\n').filter((line) => line.startsWith('---'))).toHaveLength(1);
  });
});

describe('parseKasperskyTxt', () => {
  it('ida e volta: o que a exportação escreve volta com o mesmo tipo, nome, endereço, usuário, senha, nota e campos', () => {
    const separator = entry({ kind: 'note', name: 'Separador', note: 'antes\n---\ndepois' });
    const parsed = parseKasperskyTxt(formatKasperskyTxt([...ALL_KINDS, separator]))!;
    expect(parsed.skipped).toEqual({ noPassword: 0, empty: 0, tooLong: 0 });
    expect(parsed.entries).toEqual([
      { ...ALL_KINDS[0], index: 0, section: 'websites' },
      { ...ALL_KINDS[1], index: 1, section: 'applications' },
      { ...ALL_KINDS[2], index: 2, section: 'applications' },
      { ...ALL_KINDS[3], index: 3, section: 'applications' },
      { ...ALL_KINDS[4], index: 4, section: 'notes' },
      { ...separator, index: 5, section: 'notes' },
    ]);
  });

  it('arquivo do Kaspersky com LF, BOM e Other Accounts; item sem senha e vazio ficam de fora e são contados', () => {
    const text = [
      '\uFEFFWebsites',
      '',
      'Website name: Loja',
      'Website URL: https://loja.exemplo.com/',
      'Login name: ',
      'Login: cliente@exemplo.com',
      'Password: abc123!X',
      'Comment: comprei em 2020',
      'trocar depois',
      '',
      '---',
      '',
      'Website name: Sem senha',
      'Website URL: https://semsenha.exemplo.com/',
      'Login name: ',
      'Login: alguem',
      'Password: ',
      'Comment: ',
      '',
      '---',
      '',
      'Other Accounts',
      '',
      'Account name: Roteador',
      'Login: admin',
      'Password: r0t3ad0r',
      'Comment: ',
      '',
      '---',
      '',
      'Account name: ',
      'Login: ',
      'Password: ',
      'Comment: ',
      '',
      '---',
      '',
      'Notes',
      '',
      'Name: Vazia',
      'Text: ',
      '',
      '---',
      '',
      '',
    ].join('\n');
    const parsed = parseKasperskyTxt(text)!;
    expect(parsed.skipped).toEqual({ noPassword: 1, empty: 2, tooLong: 0 });
    expect(parsed.entries).toEqual([
      {
        ...entry({ name: 'Loja', url: 'https://loja.exemplo.com/', username: 'cliente@exemplo.com', password: 'abc123!X' }),
        fields: [{ label: 'Comentário', value: 'comprei em 2020\ntrocar depois' }],
        index: 0,
        section: 'websites',
      },
      { ...entry({ name: 'Roteador', username: 'admin', password: 'r0t3ad0r' }), index: 1, section: 'other' },
    ]);
  });

  it('PIN fora da regra entra como Senha; nome vazio usa o endereço; o que passa dos limites é contado', () => {
    const text = formatKasperskyTxt([
      entry({ kind: 'pin', name: 'Cofre', password: '12ab' }),
      entry({ name: '', url: 'https://semnome.exemplo.com', username: 'u', password: 'p' }),
      entry({ name: 'Longa', url: 'https://longa.exemplo.com', username: 'u', password: 'x'.repeat(300) }),
    ]);
    const parsed = parseKasperskyTxt(text)!;
    expect(parsed.entries.map((item) => [item.kind, item.name])).toEqual([
      ['login', 'https://semnome.exemplo.com'],
      ['password', 'Cofre'],
    ]);
    expect(parsed.skipped.tooLong).toBe(1);
  });

  it('não é um .txt do Kaspersky: texto antes de qualquer seção', () => {
    expect(parseKasperskyTxt('nome,usuario,senha\nAmazon,dono,123')).toBeNull();
    expect(parseKasperskyTxt('')).toEqual({ entries: [], skipped: { noPassword: 0, empty: 0, tooLong: 0 } });
  });
});
