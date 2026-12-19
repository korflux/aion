// Cofre de senhas (plano `docs/plano-cofre.md`): a chave do cofre, os itens, o gerador, a conferência de vazamento, o medidor de força e o cofre visto pelo agente
// (acesso, busca, conferência e rascunho). As ferramentas do agente ficam em `runs/vault-tools.ts`.
export { VaultService, type VaultServiceOptions } from './service';
export { measurePassword, labelForScore, type PasswordStrength, type StrengthLabel } from './strength';
export { VaultItemService, maskUsername, parseItemUrl, type VaultItemServiceOptions } from './items';
export { createHibpClient, type BreachChecker } from './breaches';
export { formatKasperskyTxt, kasperskySectionOf, parseKasperskyTxt, KASPERSKY_SECTIONS, type KasperskyEntry, type KasperskyImportEntry, type KasperskyParseResult } from './kaspersky';
export { VaultAgentService, VAULT_FIND_LIMIT, type VaultAgentItem, type VaultAgentServiceOptions, type VaultDraftInput } from './agent';
