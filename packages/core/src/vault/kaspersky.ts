// Arquivo `.txt` do Kaspersky Password Manager ("Exportar para arquivo de texto"): exportar o cofre (plano do cofre, passo 10, V19) e ler o mesmo arquivo para
// importar (passo 11, V20). Funções puras: recebem e devolvem texto e itens em claro; quem decifra, confere a senha do cofre, acha duplicatas e audita é
// `VaultItemService`.
//
// Formato, conferido num arquivo exportado pelo próprio Kaspersky (amostra do dono, 2026-12-19): seções com o título numa linha própria, na ordem "Websites",
// "Applications", "Other Accounts" e "Notes", só as que têm itens; depois do título, uma linha em branco; cada item é um bloco de linhas `Rótulo: valor`
// (valor vazio fica `Rótulo: `), seguido de uma linha em branco e de uma linha `---`; blocos e seções separados por uma linha em branco; o arquivo termina em
// `---` e duas quebras de linha. CRLF e UTF-8 sem BOM. Os rótulos são os do Kaspersky em inglês, como ele exporta.
//
// Mapeamento:
// - Login com endereço ↔ Websites: Website name (nome), Website URL, Login name (rótulo), Login (usuário), Password, Comment.
// - Login sem endereço, Senha e PIN → Applications: Application (nome), Login name, Login, Password, Comment. Senha e PIN levam "Tipo: Senha" ou "Tipo: PIN"
//   na primeira linha do comentário, e a leitura devolve o tipo do Aion por essa marca. Na leitura, Applications e Other Accounts (Account name) sem a marca
//   viram login sem endereço.
// - Nota segura ↔ Notes: Name e Text (a nota).
// - Campos extras (secretos ou não) vão para o comentário (ou para o texto da nota), um por linha, como `rótulo: valor`. Na leitura, um comentário em que toda
//   linha tem essa forma volta como campos extras secretos (o Kaspersky não marca o que é secreto, e o cofre trata campo extra como secreto por padrão); outro
//   comentário vira um campo "Comentário".
// - Valor de uma linha (nome, endereço, usuário, senha) com quebra de linha tem a quebra trocada por espaço; no comentário e no texto as linhas seguem, e a
//   linha que começaria com `---` ganha um espaço na frente para não fechar o bloco (a leitura tira esse espaço).
//
// A leitura aceita também LF e BOM, ignora seção ausente e deixa de fora, contando, o item sem senha (o cofre exige senha em login, Senha e PIN), o vazio e
// o que passa dos limites do cofre. Endereço que o cofre não aceitaria é conferido pelo serviço, que tem a regra de endereço.
import { VAULT_LIMITS, type VaultItemKind } from '@aion/shared';

/** Um item do cofre aberto: na exportação, só existe na memória da API durante a montagem do arquivo; na importação, entre a leitura e a gravação. */
export interface KasperskyEntry {
  kind: VaultItemKind;
  name: string;
  url: string | null;
  label: string | null;
  username: string | null;
  password: string | null;
  note: string | null;
  fields: { label: string; value: string }[];
}

export const KASPERSKY_SECTIONS = { websites: 'Websites', applications: 'Applications', other: 'Other Accounts', notes: 'Notes' } as const;
export type KasperskySection = keyof typeof KASPERSKY_SECTIONS;
/** Marca do tipo do Aion na primeira linha do comentário, para Senha e PIN voltarem ao tipo certo na importação. */
export const KASPERSKY_KIND_MARK: Partial<Record<VaultItemKind, string>> = { password: 'Tipo: Senha', pin: 'Tipo: PIN' };
const NL = '\r\n';
const SEPARATOR = '---';
const COMMENT_FIELD = 'Comentário';

// ---- Exportar ----

const oneLine = (value: string | null | undefined): string => (value ?? '').replace(/\r\n|\r|\n/g, ' ');

/** Valor de várias linhas (comentário, texto da nota): a linha que começaria com `---` ganharia o poder de fechar o bloco, então recebe um espaço na frente. */
function multiLine(lines: string[]): string {
  return lines
    .flatMap((line) => line.split(/\r\n|\r|\n/))
    .map((line) => (line.startsWith(SEPARATOR) ? ` ${line}` : line))
    .join(NL);
}

const fieldLines = (entry: KasperskyEntry): string[] => entry.fields.map((field) => `${oneLine(field.label)}: ${field.value}`);

function block(rows: [string, string][]): string {
  return rows.map(([label, value]) => `${label}: ${value}`).join(NL) + NL + NL + SEPARATOR;
}

function websiteBlock(entry: KasperskyEntry): string {
  return block([
    ['Website name', oneLine(entry.name)],
    ['Website URL', oneLine(entry.url)],
    ['Login name', oneLine(entry.label)],
    ['Login', oneLine(entry.username)],
    ['Password', oneLine(entry.password)],
    ['Comment', multiLine(fieldLines(entry))],
  ]);
}

function applicationBlock(entry: KasperskyEntry): string {
  const mark = KASPERSKY_KIND_MARK[entry.kind];
  return block([
    ['Application', oneLine(entry.name)],
    ['Login name', oneLine(entry.label)],
    ['Login', oneLine(entry.username)],
    ['Password', oneLine(entry.password)],
    ['Comment', multiLine([...(mark ? [mark] : []), ...fieldLines(entry)])],
  ]);
}

function noteBlock(entry: KasperskyEntry): string {
  return block([
    ['Name', oneLine(entry.name)],
    ['Text', multiLine([...(entry.note ? [entry.note] : []), ...fieldLines(entry)])],
  ]);
}

/** Seção do arquivo de cada item (ver o mapeamento no cabeçalho). */
export function kasperskySectionOf(entry: Pick<KasperskyEntry, 'kind' | 'url'>): KasperskySection {
  if (entry.kind === 'note') return 'notes';
  return entry.kind === 'login' && entry.url ? 'websites' : 'applications';
}

/** O arquivo inteiro, como o Kaspersky exporta: só as seções com itens, na ordem dele, com os itens na ordem recebida; cofre vazio dá arquivo vazio. */
export function formatKasperskyTxt(entries: readonly KasperskyEntry[]): string {
  const bySection: Record<KasperskySection, string[]> = { websites: [], applications: [], other: [], notes: [] };
  for (const entry of entries) {
    const section = kasperskySectionOf(entry);
    bySection[section].push(section === 'websites' ? websiteBlock(entry) : section === 'notes' ? noteBlock(entry) : applicationBlock(entry));
  }
  const sections = (Object.keys(KASPERSKY_SECTIONS) as KasperskySection[])
    .filter((section) => bySection[section].length > 0)
    .map((section) => [KASPERSKY_SECTIONS[section], ...bySection[section]].join(NL + NL));
  return sections.length === 0 ? '' : sections.join(NL + NL) + NL + NL;
}

// ---- Ler ----

/** Item lido do arquivo, pronto para virar um item do cofre; `section` é de onde veio (a prévia separa logins de sites e de aplicativos). */
export interface KasperskyImportEntry extends KasperskyEntry {
  index: number;
  section: KasperskySection;
}

export interface KasperskyParseResult {
  entries: KasperskyImportEntry[];
  /** Deixados de fora: sem senha (login, Senha ou PIN), vazios (sem nome, usuário nem senha, ou nota sem texto) e acima dos limites do cofre. */
  skipped: { noPassword: number; empty: number; tooLong: number };
}

const LABELS: Record<KasperskySection, readonly string[]> = {
  websites: ['Website name', 'Website URL', 'Login name', 'Login', 'Password', 'Comment'],
  applications: ['Application', 'Login name', 'Login', 'Password', 'Comment'],
  other: ['Account name', 'Login', 'Password', 'Comment'],
  notes: ['Name', 'Text'],
};
/** Rótulos cujo valor pode ter várias linhas: depois deles, toda linha até o `---` é do valor, mesmo que pareça outro rótulo. */
const MULTI_LINE = new Set(['Comment', 'Text']);
const SECTION_OF = new Map(Object.entries(KASPERSKY_SECTIONS).map(([key, title]) => [title as string, key as KasperskySection]));
const FIELD_LINE = /^([^:\r\n]{1,40}): (.*)$/;

/**
 * Lê o arquivo; `null` quando há texto antes de qualquer seção do Kaspersky (não é um `.txt` dele). Não lança: o bloco que não vira um item do cofre entra na
 * contagem de `skipped`.
 */
export function parseKasperskyTxt(text: string): KasperskyParseResult | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const result: KasperskyParseResult = { entries: [], skipped: { noPassword: 0, empty: 0, tooLong: 0 } };
  let section: KasperskySection | null = null;
  let values = new Map<string, string[]>();
  let last: string | null = null;

  const finish = () => {
    if (section && values.size > 0) collect(result, section, values);
    values = new Map();
    last = null;
  };
  for (const line of lines) {
    const heading = SECTION_OF.get(line.trim());
    if (heading && values.size === 0) {
      section = heading;
      continue;
    }
    if (line === SEPARATOR) {
      finish();
      continue;
    }
    if (!section) {
      if (line.trim() === '') continue;
      return null;
    }
    const match = /^([A-Za-z ]+): ?(.*)$/.exec(line);
    const label = match?.[1];
    if (match && label && LABELS[section].includes(label) && !(last && MULTI_LINE.has(last)) && !values.has(label)) {
      last = label;
      values.set(label, [match[2] ?? '']);
    } else if (last) {
      values.get(last)!.push(line);
    }
  }
  finish();
  return result;
}

function trimBlankEnd(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1]!.trim() === '') end -= 1;
  return lines.slice(0, end);
}

/** Valor de uma linha: as linhas extras (raras, de um arquivo editado à mão) viram espaço; as linhas em branco do fim do bloco saem. */
const single = (values: Map<string, string[]>, label: string): string => trimBlankEnd(values.get(label) ?? []).join(' ');
/** Valor de várias linhas, sem as linhas em branco do fim e sem o espaço que a exportação pôs antes de `---`. */
const multi = (values: Map<string, string[]>, label: string): string[] =>
  trimBlankEnd(values.get(label) ?? []).map((line) => (line.startsWith(` ${SEPARATOR}`) ? line.slice(1) : line));

/** Comentário → campos extras: todas as linhas como `rótulo: valor` viram um campo cada; senão, o comentário inteiro num campo "Comentário". */
function commentFields(lines: string[]): { label: string; value: string }[] {
  if (lines.length === 0) return [];
  const parsed = lines.map((line) => FIELD_LINE.exec(line));
  if (lines.length <= VAULT_LIMITS.fields && parsed.every((match) => match && match[1]!.trim() !== '')) {
    return parsed.map((match) => ({ label: match![1]!.trim(), value: match![2]! }));
  }
  return [{ label: COMMENT_FIELD, value: lines.join('\n') }];
}

const clip = (text: string, max: number): string => [...text].slice(0, max).join('');

/** Segredo, usuário ou endereço acima do limite do cofre deixa o item de fora: cortar perderia o valor sem aviso. Nome e rótulo são cortados. */
function fitsLimits(entry: KasperskyEntry): boolean {
  return (
    (entry.url ?? '').length <= VAULT_LIMITS.urlChars &&
    (entry.username ?? '').length <= VAULT_LIMITS.usernameChars &&
    (entry.password ?? '').length <= VAULT_LIMITS.passwordChars &&
    (entry.note ?? '').length <= VAULT_LIMITS.noteChars &&
    entry.fields.length <= VAULT_LIMITS.fields &&
    entry.fields.every((field) => field.value.length <= VAULT_LIMITS.fieldValueChars && field.label.length <= VAULT_LIMITS.fieldLabelChars)
  );
}

function collect(result: KasperskyParseResult, section: KasperskySection, values: Map<string, string[]>): void {
  const push = (entry: KasperskyEntry) => {
    if (!fitsLimits(entry)) result.skipped.tooLong += 1;
    else result.entries.push({ ...entry, index: result.entries.length, section });
  };
  if (section === 'notes') {
    const note = multi(values, 'Text').join('\n');
    if (note.trim() === '') {
      result.skipped.empty += 1;
      return;
    }
    const name = single(values, 'Name').trim() || 'Nota importada';
    push({ kind: 'note', name: clip(name, VAULT_LIMITS.nameChars), url: null, label: null, username: null, password: null, note, fields: [] });
    return;
  }

  const title = single(values, section === 'websites' ? 'Website name' : section === 'applications' ? 'Application' : 'Account name').trim();
  const url = section === 'websites' ? single(values, 'Website URL').trim() || null : null;
  const username = single(values, 'Login').trim() || null;
  const label = single(values, 'Login name').trim() || null;
  const password = single(values, 'Password');
  let comment = multi(values, 'Comment');
  let kind: VaultItemKind = 'login';
  if (section === 'applications' && !username) {
    const mark = (Object.entries(KASPERSKY_KIND_MARK) as [VaultItemKind, string][]).find(([, text]) => comment[0]?.trim() === text);
    if (mark) {
      // PIN fora da regra do cofre (3 a 12 números, de um arquivo editado à mão) entra como Senha, sem perder o valor.
      kind = mark[0] === 'pin' && !/^\d{3,12}$/.test(password) ? 'password' : mark[0];
      comment = comment.slice(1);
    }
  }
  if (password === '') {
    if (!title && !username && !url) result.skipped.empty += 1;
    else result.skipped.noPassword += 1;
    return;
  }
  const name = title || url || username || 'Item importado';
  push({
    kind,
    name: clip(name, VAULT_LIMITS.nameChars),
    url,
    label: label && clip(label, VAULT_LIMITS.labelChars),
    username,
    password,
    note: null,
    fields: commentFields(comment),
  });
}
