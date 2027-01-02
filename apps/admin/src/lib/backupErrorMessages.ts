import type { BackupErrorCode } from '../api';

/**
 * Cada `errorCode` de execução/pedido de backup vira uma frase SIMPLES (o que aconteceu) + o que fazer —
 * nunca o código cru na tela (contrato `docs/contrato-admin-backup.md`). Índice por `BackupErrorCode`
 * inteiro: o TypeScript avisa se um código novo entrar no union e faltar aqui.
 */
export interface BackupErrorMessage {
  readonly title: string;
  readonly hint: string;
}

export const BACKUP_ERROR_MESSAGE: Record<BackupErrorCode, BackupErrorMessage> = {
  google_denied: { title: 'Você cancelou a autorização no Google.', hint: 'Clique em "Conectar com Google" para tentar de novo.' },
  google_client_invalid: {
    title: 'O Google recusou o ID ou a chave secreta do cliente.',
    hint: 'Confira os dois campos e se este endereço de retorno está cadastrado no app, no Google Cloud.',
  },
  google_no_refresh_token: {
    title: 'O Google não entregou acesso permanente.',
    hint: 'Remova o acesso do app em myaccount.google.com/permissions e conecte de novo.',
  },
  google_revoked: { title: 'O acesso à conta Google foi revogado.', hint: 'Conecte a conta de novo.' },
  google_quota: { title: 'O Google recusou por limite de uso (cota).', hint: 'Aguarde um pouco e tente de novo.' },
  network: { title: 'Falha de rede ao falar com o Google ou com o banco.', hint: 'Tente de novo em alguns minutos.' },
  dump_failed: { title: 'Não deu para copiar o banco.', hint: 'Tente de novo; se persistir, avise o suporte técnico.' },
  documents_failed: {
    title: 'A pasta de documentos dos motoristas não está acessível ao serviço.',
    hint: 'Confira a pasta no servidor. Enquanto isso, o banco continua sendo copiado, só sem os documentos.',
  },
  key_missing: { title: 'Não há chave de backup salva.', hint: 'Gere uma chave antes de continuar.' },
  key_mismatch: {
    title: 'A chave salva hoje não abre este arquivo.',
    hint: 'Ele foi cifrado com uma chave antiga. Guarde a chave certa para abri-lo, ou gere uma cópia nova com a chave atual.',
  },
  file_corrupt: { title: 'O arquivo baixado não abriu corretamente.', hint: 'Confira de novo; se persistir, esta cópia pode estar corrompida.' },
  no_backup: { title: 'Nenhuma cópia encontrada no destino.', hint: 'Faça um backup antes de conferir.' },
  service_key_changed: {
    title: 'O serviço de backup trocou a própria chave de segurança.',
    hint: 'Gere uma nova chave de backup para continuar — a antiga não serve mais.',
  },
  settings_untrusted: {
    title: 'A configuração do backup não passou na conferência de assinatura.',
    hint: 'Algo alterou as credenciais ou a chave fora do painel. Salve as credenciais do Google de novo ou gere uma nova chave de backup para restabelecer a confiança; se persistir, avise o suporte técnico.',
  },
  busy: { title: 'Já havia uma execução em andamento.', hint: 'Aguarde terminar e tente de novo.' },
  unknown: { title: 'Erro desconhecido.', hint: 'Tente de novo; se persistir, avise o suporte técnico.' },
};

const MISSING_LABEL: Record<string, string> = {
  service: 'o serviço de backup está sem sinal',
  google_credentials: 'o ID e a chave secreta do cliente do Google',
  google_connection: 'conectar uma conta Google',
  key: 'gerar a chave do backup',
};

export function missingLabel(key: string): string {
  return MISSING_LABEL[key] ?? key;
}
