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

/** Tamanho legível (backup): 1024-base, até GB — nenhuma cópia de banco deste porte chega a TB. `null` = ainda não se sabe. */
export function formatBytes(bytes: number | null): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}
