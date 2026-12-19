// Contratos do cofre de senhas (plano `docs/plano-cofre.md`, passo 1: a chave do cofre), compartilhados entre a API, o core e a web.
//
// O cofre tem uma senha própria, separada do login do Aion (V3). Dela sai, por Argon2id, a chave que abre a chave do cofre; a chave de recuperação (V15) é a
// segunda forma de abrir e aparece uma única vez, na criação, na recuperação e quando o dono gera outra. Destrancar vale para a sessão (aparelho) por
// `lockMinutes`, renovado pelo uso. Cinco falhas seguidas, em qualquer sessão, bloqueiam o cofre inteiro por 15 minutos.
//
// Os schemas só garantem o FORMATO (tamanho e campos permitidos); a força mínima da senha do cofre (10 caracteres e nota Forte) é decidida pelo serviço,
// que é quem conhece o medidor de força.
import { z } from 'zod';

/** Tamanho mínimo da senha do cofre; além dele o serviço exige a nota Forte do medidor. */
export const VAULT_PASSWORD_MIN_CHARS = 10;
/** Teto da senha do cofre: generoso para frases, curto o bastante para o Argon2id não receber um corpo enorme. */
export const VAULT_PASSWORD_MAX_CHARS = 256;
/** Falhas seguidas (em qualquer sessão) que bloqueiam o cofre, e por quanto tempo. */
export const VAULT_MAX_FAILED_ATTEMPTS = 5;
export const VAULT_BLOCK_MINUTES = 15;

/** Escolhas dos ajustes do cofre, as mesmas dos catálogos (`cofre-ajustes`). `null` em "apagar a cópia" é "Nunca". */
export const VAULT_LOCK_MINUTES = [1, 5, 15] as const;
export const VAULT_HIDE_SECONDS = [30, 60, 120] as const;
export const VAULT_CLIPBOARD_SECONDS = [30, 60] as const;

/**
 * Chave de recuperação: 8 grupos de 6 caracteres do alfabeto base32 de Crockford (sem I, L, O e U), 240 bits aleatórios. A entrada aceita minúsculas, espaços
 * e hífens em qualquer lugar; o serviço normaliza e confere o tamanho.
 */
export const VAULT_RECOVERY_KEY_PATTERN = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z\s-]{48,80}$/;

const vaultPassword = z.string().min(1).max(VAULT_PASSWORD_MAX_CHARS);
const recoveryKey = z.string().regex(VAULT_RECOVERY_KEY_PATTERN, 'Chave de recuperação inválida.');

export const vaultSettingsSchema = z.strictObject({
  lockMinutes: z.literal(VAULT_LOCK_MINUTES),
  hideSeconds: z.literal(VAULT_HIDE_SECONDS),
  clipboardSeconds: z.literal(VAULT_CLIPBOARD_SECONDS).nullable(),
  breachCheck: z.boolean(),
});
export type VaultSettings = z.infer<typeof vaultSettingsSchema>;

/** Estado do cofre para a tela: criado ou não, destrancado nesta sessão até quando, bloqueado até quando e os ajustes. */
export const vaultStatusSchema = z.strictObject({
  setUp: z.boolean(),
  unlockedUntil: z.iso.datetime().nullable(),
  blockedUntil: z.iso.datetime().nullable(),
  recoveryCreatedAt: z.iso.datetime().nullable(),
  settings: vaultSettingsSchema,
});
export type VaultStatus = z.infer<typeof vaultStatusSchema>;

export const vaultSetupSchema = z.strictObject({ password: vaultPassword });
export const vaultUnlockSchema = z.strictObject({ password: vaultPassword });
export const vaultRecoverSchema = z.strictObject({ recoveryKey, newPassword: vaultPassword });
export const vaultChangePasswordSchema = z.strictObject({ currentPassword: vaultPassword, newPassword: vaultPassword });
export const vaultNewRecoveryKeySchema = z.strictObject({ password: vaultPassword });
/** Exportar o cofre em `.txt` do Kaspersky (passo 10, V19): a senha do cofre digitada de novo, mesmo com ele destrancado. A resposta é o próprio arquivo. */
export const vaultExportSchema = z.strictObject({ password: vaultPassword });

/**
 * Importar o `.txt` do Kaspersky (passo 11, V20): o arquivo vai em texto duas vezes, na prévia e na importação, e o servidor não o guarda entre elas. Limites:
 * 2 MB (`bytes`, conferido em bytes UTF-8 no servidor) e 2.000 itens lidos (`items`, o mesmo teto do cofre).
 */
export const VAULT_IMPORT_LIMITS = { bytes: 2 * 1024 * 1024, items: 2_000 } as const;
const importText = z.string().min(1).max(VAULT_IMPORT_LIMITS.bytes);
export const vaultImportPreviewSchema = z.strictObject({ text: importText });
/** `includeDuplicates`: índices (da prévia) das duplicatas que o dono ligou para importar mesmo assim, como itens novos; as outras ficam de fora. */
export const vaultImportSchema = z.strictObject({ text: importText, includeDuplicates: z.array(z.int().min(0)).max(VAULT_IMPORT_LIMITS.items) });

/** Contagem do que entra: logins de sites (com endereço), aplicativos (login sem endereço), Senha, PIN e nota. */
const importCountsSchema = z.strictObject({ websites: z.int(), applications: z.int(), password: z.int(), pin: z.int(), note: z.int() });
export const vaultImportPreviewResultSchema = z.strictObject({
  /** Lidos e importáveis, duplicatas incluídas. */
  total: z.int(),
  /** O que entra sem a escolha do dono: tudo menos as duplicatas. */
  counts: importCountsSchema,
  /** Já no cofre (`vault`) ou repetidas no próprio arquivo (`file`): mesmo site e usuário. Ficam de fora até o dono ligar. Usuário só mascarado. */
  duplicates: z.array(z.strictObject({ index: z.int(), name: z.string(), host: z.string().nullable(), username: z.string().nullable(), of: z.enum(['vault', 'file']) })),
  skipped: z.strictObject({ noPassword: z.int(), empty: z.int(), tooLong: z.int() }),
  /** Quantos itens ainda cabem no cofre. */
  room: z.int(),
});
export type VaultImportPreview = z.infer<typeof vaultImportPreviewResultSchema>;
export const vaultImportResultSchema = z.strictObject({ created: z.int(), counts: importCountsSchema });
export type VaultImportResult = z.infer<typeof vaultImportResultSchema>;

/** Medidor da senha do cofre na criação, na troca e na recuperação: a nota (0 a 4) e se ela basta (10 caracteres e Forte). Nada é gravado. */
export const vaultStrengthSchema = z.strictObject({ password: vaultPassword });
export const vaultStrengthResultSchema = z.strictObject({ score: z.int().min(0).max(4), acceptable: z.boolean() });
export type VaultStrengthResult = z.infer<typeof vaultStrengthResultSchema>;

/** Resposta das ações que criam uma chave de recuperação: a chave aparece só aqui, uma vez, e nunca é gravada em claro. */
export const vaultRecoveryKeyResultSchema = z.strictObject({ recoveryKey: z.string(), status: vaultStatusSchema });
export type VaultRecoveryKeyResult = z.infer<typeof vaultRecoveryKeyResultSchema>;

// ════════════════ Itens (passo 2) ════════════════
//
// Tipos (V4): Login (endereço opcional, usuário, senha), Senha, PIN e Nota segura. Todo tipo aceita até 20 campos extras, cada um com "Secreto" (ligado por
// padrão): o valor secreto vai cifrado com a senha; o não secreto fica em claro, e o agente com acesso pode lê-lo (o nome da rede do Wi-Fi, por exemplo).
// A API nunca devolve senha, nota nem valor secreto na leitura: só `POST /items/:id/reveal`, com o cofre destrancado.

export const VAULT_ITEM_KINDS = ['login', 'password', 'pin', 'note'] as const;
export type VaultItemKind = (typeof VAULT_ITEM_KINDS)[number];
export const VAULT_LIMITS = { items: 2_000, nameChars: 120, urlChars: 2_048, labelChars: 40, usernameChars: 256, passwordChars: 256, noteChars: 10_000, fields: 20, fieldLabelChars: 40, fieldValueChars: 1_000, previousPasswords: 10 } as const;
export const VAULT_ROTATION_MONTHS = [3, 6, 12] as const;

/** Selos (V5), do mais grave ao mais leve. A ordem desta lista é a da tela e a do filtro "Situação". */
export const VAULT_STATUSES = ['leaked', 'reused', 'weak', 'fair', 'rotate', 'accepted', 'strong'] as const;
export type VaultItemStatus = (typeof VAULT_STATUSES)[number];

/** O que decide o selo; o servidor monta a partir do item e do grupo de reutilização. */
export interface VaultStatusInput {
  kind: VaultItemKind;
  /** Nota do medidor (0 a 4); `null` sem senha medida (nota segura e PIN). */
  strength: number | null;
  /** Achada em vazamento na última conferência ("ciente" não muda isto, V6). */
  breached: boolean;
  /** Quantos itens têm a mesma senha, contando este (1 = não reutilizada). */
  groupSize: number;
  /** Aceite manual ou automático válido para a senha atual (V8). */
  accepted: boolean;
  /** Tamanho do grupo quando o aceite foi dado: grupo maior reabre o aviso. */
  acceptedGroupSize: number | null;
  /** Troca recorrente ligada e prazo vencido (V7). */
  rotationDue: boolean;
}

/**
 * Selo único do item (V5), função pura e fonte única: a tela, a contagem dos filtros e o agente usam esta. Nota segura não tem selo (`null`). O aceite
 * vale para Fraca, Razoável e Reutilizada (V8); na reutilização só enquanto o grupo não crescer.
 */
export function vaultItemStatus(input: VaultStatusInput): VaultItemStatus | null {
  if (input.kind === 'note') return null;
  if (input.breached) return 'leaked';
  const reused = input.groupSize > 1;
  if (reused && !(input.accepted && (input.acceptedGroupSize ?? 0) >= input.groupSize)) return 'reused';
  const weakish = input.strength !== null && input.strength <= 2;
  if (weakish && !input.accepted) return input.strength! <= 1 ? 'weak' : 'fair';
  if (input.rotationDue) return 'rotate';
  if (input.accepted && (weakish || reused)) return 'accepted';
  return 'strong';
}

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).transform((value) => (value === '' ? null : value)).nullable();

/** Regra do site (V10): o que o site aceita, salva no item; vale para gerar e para "Trocar senha". */
export const vaultSiteRuleSchema = z.strictObject({
  maxLength: z.int().min(4).max(128),
  sets: z.strictObject({ upper: z.boolean(), lower: z.boolean(), digits: z.boolean(), symbols: z.boolean() }),
  symbols: z.string().max(64).regex(/^[\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E]*$/, 'Só símbolos ASCII visíveis.'),
});
export type VaultSiteRule = z.infer<typeof vaultSiteRuleSchema>;

/** Campo extra na entrada: `id` existente para manter, ausente para criar. Secreto sem `value` na edição mantém o valor gravado. */
export const vaultFieldInputSchema = z.strictObject({
  id: z.uuid().optional(),
  label: trimmed(VAULT_LIMITS.fieldLabelChars),
  secret: z.boolean(),
  value: z.string().max(VAULT_LIMITS.fieldValueChars).optional(),
});
export type VaultFieldInput = z.infer<typeof vaultFieldInputSchema>;

export const vaultItemCreateSchema = z.strictObject({
  kind: z.enum(VAULT_ITEM_KINDS),
  name: trimmed(VAULT_LIMITS.nameChars),
  url: optionalText(VAULT_LIMITS.urlChars).optional(),
  label: optionalText(VAULT_LIMITS.labelChars).optional(),
  username: z.string().max(VAULT_LIMITS.usernameChars).optional(),
  password: z.string().max(VAULT_LIMITS.passwordChars).optional(),
  note: z.string().max(VAULT_LIMITS.noteChars).optional(),
  fields: z.array(vaultFieldInputSchema).max(VAULT_LIMITS.fields).optional(),
  rotationMonths: z.literal(VAULT_ROTATION_MONTHS).nullable().optional(),
  siteRule: vaultSiteRuleSchema.nullable().optional(),
  /** Rascunho do agente que deu origem ao item (passo 4): o item fica registrado como preparado por ele e o rascunho é apagado na mesma transação. */
  draftId: z.uuid().optional(),
});
export type VaultItemCreate = z.infer<typeof vaultItemCreateSchema>;

/** Edição parcial com a versão esperada (duas abas não se sobrescrevem, `VAULT_CONFLICT`). `fields`, quando vem, é a lista completa. */
export const vaultItemUpdateSchema = vaultItemCreateSchema.omit({ kind: true, draftId: true }).partial().extend({ expectedVersion: z.int().min(1) });
export type VaultItemUpdate = z.infer<typeof vaultItemUpdateSchema>;

export const vaultItemParamsSchema = z.strictObject({ itemId: z.uuid() });
export const vaultItemDeleteSchema = z.strictObject({ expectedVersion: z.int().min(1) });
export const vaultIdempotencyHeadersSchema = z.object({ 'idempotency-key': z.uuid().optional() });

/** Revelar ou copiar (só com o cofre destrancado; auditado sem o valor). `versionId` é uma senha anterior. */
export const vaultRevealSchema = z.strictObject({
  target: z.enum(['password', 'username', 'note', 'field']),
  fieldId: z.uuid().optional(),
  versionId: z.uuid().optional(),
  purpose: z.enum(['show', 'copy']),
});
export type VaultReveal = z.infer<typeof vaultRevealSchema>;
export const vaultRevealResultSchema = z.strictObject({ value: z.string() });

/** "Aceitar como está" (V8): no item ou no grupo de reutilização inteiro; `accept: false` desfaz. */
export const vaultAcceptSchema = z.strictObject({ accept: z.boolean(), group: z.boolean().default(false) });

export const vaultFieldSchema = z.strictObject({ id: z.uuid(), label: z.string(), secret: z.boolean(), value: z.string().nullable() });
export type VaultField = z.infer<typeof vaultFieldSchema>;

/** Item como a tela e o agente o veem: nunca a senha, a nota nem o valor de um campo secreto. */
export const vaultItemSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(VAULT_ITEM_KINDS),
  name: z.string(),
  url: z.string().nullable(),
  host: z.string().nullable(),
  label: z.string().nullable(),
  usernameMasked: z.string().nullable(),
  hasPassword: z.boolean(),
  hasNote: z.boolean(),
  fields: z.array(vaultFieldSchema),
  status: z.enum(VAULT_STATUSES).nullable(),
  strength: z.int().min(0).max(4).nullable(),
  breach: z.strictObject({ count: z.int().nullable(), checkedAt: z.iso.datetime().nullable(), ackAt: z.iso.datetime().nullable() }),
  accepted: z.strictObject({ active: z.boolean(), auto: z.boolean() }),
  reuse: z.strictObject({ groupKey: z.uuid(), size: z.int() }).nullable(),
  rotationMonths: z.literal(VAULT_ROTATION_MONTHS).nullable(),
  rotationDueAt: z.iso.datetime().nullable(),
  passwordChangedAt: z.iso.datetime().nullable(),
  siteRule: vaultSiteRuleSchema.nullable(),
  createdBy: z.strictObject({ kind: z.enum(['owner', 'bot']), botId: z.uuid().nullable() }),
  previousPasswords: z.array(z.strictObject({ id: z.uuid(), replacedAt: z.iso.datetime() })),
  version: z.int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type VaultItem = z.infer<typeof vaultItemSchema>;

/** Avisos que não impedem salvar: login igual (mesmo endereço e usuário) e tamanho do grupo de reutilização. */
export const vaultWarningsSchema = z.strictObject({
  duplicates: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
  reusedWith: z.int().min(0),
});
export type VaultWarnings = z.infer<typeof vaultWarningsSchema>;
export const vaultItemWriteResultSchema = z.strictObject({ item: vaultItemSchema, warnings: vaultWarningsSchema });
export type VaultItemWriteResult = z.infer<typeof vaultItemWriteResultSchema>;

/** Conferência antes de salvar (formulário e, no passo 4, `vault_check`): duplicata, reutilização e força, sem gravar nada. */
export const vaultCheckSchema = z.strictObject({
  kind: z.enum(VAULT_ITEM_KINDS),
  itemId: z.uuid().optional(),
  name: z.string().max(VAULT_LIMITS.nameChars).optional(),
  url: z.string().max(VAULT_LIMITS.urlChars).optional(),
  username: z.string().max(VAULT_LIMITS.usernameChars).optional(),
  password: z.string().max(VAULT_LIMITS.passwordChars).optional(),
});
export const vaultCheckResultSchema = z.strictObject({
  warnings: vaultWarningsSchema,
  strength: z.int().min(0).max(4).nullable(),
});
export type VaultCheckResult = z.infer<typeof vaultCheckResultSchema>;

export const vaultListQuerySchema = z.strictObject({
  kind: z.enum(VAULT_ITEM_KINDS).optional(),
  status: z.enum(VAULT_STATUSES).optional(),
  q: z.string().trim().max(120).optional(),
});
export const vaultListSchema = z.strictObject({
  items: z.array(vaultItemSchema),
  counts: z.strictObject({
    total: z.int(),
    kind: z.record(z.enum(VAULT_ITEM_KINDS), z.int()),
    status: z.record(z.enum(VAULT_STATUSES), z.int()),
  }),
});
export type VaultList = z.infer<typeof vaultListSchema>;

/** Gerador (V10): aleatória, frase ou só números. Na frase, `length` é o número de palavras. */
export const vaultGenerateSchema = z.strictObject({
  mode: z.enum(['random', 'passphrase', 'digits']),
  length: z.int().min(3).max(128),
  sets: z.strictObject({ upper: z.boolean(), lower: z.boolean(), digits: z.boolean(), symbols: z.boolean() }).default({ upper: true, lower: true, digits: true, symbols: true }),
  symbols: vaultSiteRuleSchema.shape.symbols.default('!#$%&*@?'),
  minDigits: z.int().min(0).max(32).default(0),
  avoidSimilar: z.boolean().default(true),
  startWithLetter: z.boolean().default(false),
});
export type VaultGenerate = z.infer<typeof vaultGenerateSchema>;
export const vaultGenerateResultSchema = z.strictObject({ password: z.string(), strength: z.int().min(0).max(4) });

// ---- Agente (passo 4) ----

/** Agentes com acesso ao cofre (V12): a tela de ajustes mostra os ativos, cada um com a chave ligada ou desligada. Agente novo nasce sem acesso. */
export const vaultAccessSchema = z.strictObject({
  bots: z.array(z.strictObject({ id: z.uuid(), name: z.string(), color: z.string(), allowed: z.boolean() })),
});
export type VaultAccess = z.infer<typeof vaultAccessSchema>;
export const vaultAccessUpdateSchema = z.strictObject({ botId: z.uuid(), allowed: z.boolean() });
export type VaultAccessUpdate = z.infer<typeof vaultAccessUpdateSchema>;

/** Quanto tempo o rascunho preparado pelo agente vale. */
export const VAULT_DRAFT_HOURS = 24;

/** Rascunho do agente (`vault_prepare`), aberto pelo dono para virar item: nunca tem senha, nota nem campo secreto. */
export const vaultDraftSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(VAULT_ITEM_KINDS),
  name: z.string(),
  url: z.string().nullable(),
  label: z.string().nullable(),
  username: z.string().nullable(),
  siteRule: vaultSiteRuleSchema.nullable(),
  bot: z.strictObject({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type VaultDraft = z.infer<typeof vaultDraftSchema>;
export const vaultDraftParamsSchema = z.strictObject({ draftId: z.uuid() });

/**
 * Cartões do cofre na conversa (membros de `systemCardSchema`): guardam só a referência e a tela lê o item ou o rascunho na hora, então o nome, o selo e a
 * senha nunca ficam gravados na conversa. São só do dono: não chegam ao modelo, não acendem bolinha nem geram push (a resposta do agente já avisa).
 */
export const vaultItemCardSchema = z.object({ type: z.literal('vault_item'), itemId: z.uuid() });
export type VaultItemCard = z.infer<typeof vaultItemCardSchema>;
export const vaultDraftCardSchema = z.object({ type: z.literal('vault_draft'), draftId: z.uuid(), kind: z.enum(VAULT_ITEM_KINDS) });
export type VaultDraftCard = z.infer<typeof vaultDraftCardSchema>;

/**
 * Pedido de acesso ao cofre (V18 do plano do cofre): o agente sem acesso, com o cofre criado, pede pela ferramenta `vault_request_access`, e o dono responde no
 * cartão com "Liberar" ou "Agora não". `state` é gravado pelo servidor: `pending` até a resposta, depois `allowed` ou `dismissed`. Só do dono, como os outros.
 */
export const VAULT_ACCESS_REQUEST_STATES = ['pending', 'allowed', 'dismissed'] as const;
export const vaultAccessRequestCardSchema = z.object({ type: z.literal('vault_access_request'), state: z.enum(VAULT_ACCESS_REQUEST_STATES) });
export type VaultAccessRequestCard = z.infer<typeof vaultAccessRequestCardSchema>;
/** Resposta do dono ao pedido: o id é o da MENSAGEM do cartão (texto numérico, como nos cartões de rotina). */
export const vaultAccessRequestParamsSchema = z.strictObject({ messageId: z.string().regex(/^\d{1,18}$/) });
export const vaultAccessDecisionSchema = z.strictObject({ decision: z.enum(['allow', 'dismiss']) });
export type VaultAccessDecision = z.infer<typeof vaultAccessDecisionSchema>;
export const vaultAccessDecisionResultSchema = z.object({ state: z.enum(VAULT_ACCESS_REQUEST_STATES) });
