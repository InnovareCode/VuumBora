/**
 * Texto e ação de cada erro da selfie de conferência (catálogo `DRIVER_IDENTITY_CHECK_ERRORS`, contrato da foto do
 * motorista, 01/01/2027). Mesmo formato de `onboardingErrors.ts` (a tela ramifica pelo `error.kind`/`code`, nunca
 * pela `message` do servidor), simplificado: só três operações (`upload_url`, `upload`, `submit`).
 */
import type { ApiError } from '@vuumbora/api-client';

export type IdentityCheckOperation = 'upload_url' | 'upload' | 'submit';

/**
 * - `retry`: repetir a mesma operação.
 * - `restart_upload`: recomeçar o envio da MESMA selfie do zero (URL nova).
 * - `retake`: tirar outra selfie (a que havia não serve mais).
 * - `go_home`: voltar ao painel (o pedido não existe mais — outra selfie já resolveu, ou nunca houve).
 * - `sign_in`: a sessão acabou.
 * - `none`: só informar.
 */
export type IdentityCheckErrorAction = 'retry' | 'restart_upload' | 'retake' | 'go_home' | 'sign_in' | 'none';

export interface IdentityCheckErrorView {
  readonly key: string;
  readonly message: string;
  readonly action: IdentityCheckErrorAction;
  readonly actionLabel?: string;
}

const ACTION_LABEL: Record<Exclude<IdentityCheckErrorAction, 'none'>, string> = {
  retry: 'Tentar de novo',
  restart_upload: 'Enviar de novo',
  retake: 'Tirar outra selfie',
  go_home: 'Voltar ao painel',
  sign_in: 'Entrar de novo',
};

function view(key: string, message: string, action: IdentityCheckErrorAction): IdentityCheckErrorView {
  return { key, message, action, ...(action !== 'none' ? { actionLabel: ACTION_LABEL[action] } : {}) };
}

export function describeIdentityCheckError(operation: IdentityCheckOperation, error: ApiError): IdentityCheckErrorView {
  switch (error.kind) {
    case 'network':
      return view('network', 'Sem conexão com a internet. Confira e tente de novo.', operation === 'upload' ? 'restart_upload' : 'retry');
    case 'unavailable':
      return view(error.code ?? 'unavailable', 'Serviço indisponível agora. Tente de novo em alguns minutos.', 'retry');
    case 'rate_limited':
      return view(error.code ?? 'rate_limited', 'Muitas tentativas seguidas. Aguarde um pouco e tente de novo.', 'retry');
    case 'unauthorized':
      return view(error.code ?? 'unauthorized', 'Sua sessão expirou. Entre de novo para continuar.', 'sign_in');
    case 'forbidden':
      if (error.code === 'upload_url_expired') return view(error.code, 'O tempo para enviar esta selfie acabou. Envie de novo.', 'restart_upload');
      return view(error.code ?? 'forbidden', 'Esta conta não tem acesso a esta ação.', 'go_home');
    case 'not_found':
      return view(error.code ?? 'not_found', 'Não encontramos este envio. Tire a selfie de novo.', 'retake');
    case 'conflict':
      if (error.code === 'selfie_not_required' || error.reason === 'selfie_not_required') {
        return view('selfie_not_required', 'Não há mais um pedido de confirmação em aberto. Você já pode continuar.', 'go_home');
      }
      if (error.code === 'upload_missing' || error.reason === 'upload_missing') {
        return view('upload_missing', 'O arquivo não chegou completo. Envie de novo.', 'restart_upload');
      }
      return view(error.code ?? error.reason, 'Não foi possível concluir agora. Tente de novo.', 'retry');
    case 'validation':
      if (error.code === 'file_too_large') return view(error.code, 'O arquivo passa de 2 MB.', 'retake');
      return view(error.code ?? 'invalid_body', 'Não conseguimos usar esta foto. Tire outra.', 'retake');
    case 'unknown':
      return view(error.code ?? 'unknown', 'Não foi possível concluir agora. Tente de novo.', 'retry');
  }
}
