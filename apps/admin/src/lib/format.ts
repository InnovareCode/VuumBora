const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(iso: string): string {
  return dateFormatter.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return dateTimeFormatter.format(new Date(iso));
}

/** Os três campos opcionais do formulário (ver docs/plano-sistema.md) podem vir sem resposta — não é "não", é "não informado". */
export function formatTristate(value: boolean | null): string {
  if (value === null) return 'Não informado';
  return value ? 'Sim' : 'Não';
}

/**
 * UUID encurtado para exibição (ex. tabela de corridas, C15) — o servidor só devolve o ID da conta de
 * passageiro/motorista, sem nome. `CopyButton` continua operando sobre o valor INTEIRO; isto é só o
 * texto visível.
 */
export function formatShortId(id: string): string {
  return id.length <= 8 ? id : `${id.slice(0, 8)}…`;
}
