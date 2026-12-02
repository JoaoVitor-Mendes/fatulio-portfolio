/** Erros públicos fixos: nunca incluir caminhos, dados do PDF ou causas internas. */
const messages = {
  INVALID_INPUT: "Entrada inválida. Confira o arquivo e os campos informados.",
  NOT_FOUND: "Fatura não encontrada.",
  CORRUPT_RECORD: "Registro local inválido ou incompleto. Preserve os arquivos para recuperação.",
  STORAGE_ERROR: "Não foi possível acessar a biblioteca local.",
  PARSE_FAILED: "O layout não pôde ser interpretado. Nenhuma fatura foi salva.",
  FORBIDDEN: "Requisição local não autorizada. Reabra a aplicação pelo endereço informado.",
  TOO_LARGE: "O PDF deve ter no máximo 20 MiB.",
  BUSY: "Uma operação local está em andamento. Aguarde sua conclusão e tente novamente.",
  TOTAL_LIMIT_EXCEEDED: "A seleção excede o limite de cálculo exato. Reduza o conjunto de faturas.",
  INVALID_BACKUP: "Cópia inválida, incompatível ou incompleta. A biblioteca atual foi preservada.",
  BACKUP_LIMIT: "A cópia excede os limites locais de tamanho ou quantidade.",
  AUTH_CONFIG: "Configuração de acesso indisponível ou inválida. Confira a credencial pelo terminal local.",
  UNAUTHORIZED: "Senha incorreta ou sessão encerrada. Entre novamente.",
  RECOVERY_INVALID: "Código de recuperação inválido ou já utilizado.",
  PASSWORD_CONFIRMATION_FAILED: "Senha atual incorreta. Confira a senha e tente novamente.",
  LOGIN_LIMIT: "Limite de tentativas atingido ou entrada em andamento. Aguarde até 15 minutos e tente novamente.",
  AUTH_TOO_LARGE: "A requisição de acesso excede o limite de 4 KiB.",
} as const;
export type LocalErrorCode = keyof typeof messages;
export class LocalError extends Error {
  readonly code: LocalErrorCode;
  constructor(code: LocalErrorCode) { super(messages[code]); this.name = "LocalError"; this.code = code; }
}
