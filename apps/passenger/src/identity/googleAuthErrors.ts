/**
 * Erro do login com Google (fatia L1, `docs/plano-login-google.md`) -> o que a TELA mostra. Separado de
 * `authErrors.ts` de propósito: os códigos (`invalid_google_token`, `ticket_invalid`, `wrong_password` no contexto
 * do vínculo, `reauth_failed`...) não fazem parte do contrato de login/cadastro por e-mail, e misturá-los no mesmo
 * `switch` exaustivo de `describeAuthError` obrigaria toda tela de e-mail/senha a saber lidar com "ticket do
 * Google" — nenhuma delas precisa disso. As regras continuam as mesmas do resto do app: texto NOSSO, nunca a
 * `message` do servidor; `too_many_attempts`/`rate_limited` fala em espera, nunca em "conta bloqueada".
 */
import type { ApiError } from '@vuumbora/api-client';

export type GoogleErrorField = 'phone' | 'birthDate' | 'consent' | 'password';
export type GoogleErrorTone = 'danger' | 'warning' | 'info';

export interface GoogleErrorView {
  readonly message: string;
  readonly title?: string;
  readonly tone: GoogleErrorTone;
  /** Erro de um campo do formulário (ticket sobrevive: a pessoa corrige e reenvia o MESMO ticket). */
  readonly field?: GoogleErrorField;
  /**
   * O ticket (ou o vínculo) morreu de vez — a tela tem de limpar `useGoogleAuthFlowStore` e mandar a pessoa tocar
   * em "Continuar com o Google" de novo. `false`/ausente: o erro é corrigível na MESMA tela, com o MESMO ticket.
   */
  readonly restart?: boolean;
  /** `409 consent_outdated`: os textos mudaram — a tela troca a cópia e desmarca os aceites, sem reiniciar o ticket. */
  readonly consentOutdated?: boolean;
  readonly retryAfterSeconds?: number;
}

function alert(tone: GoogleErrorTone, message: string, extras: Partial<GoogleErrorView> = {}): GoogleErrorView {
  return { tone, message, ...extras };
}

/** Rede, serviço fora do ar e "algo deu errado" são iguais em qualquer um dos três passos — só o texto muda pouco. */
function genericByKind(error: ApiError, context: 'entrar' | 'criar a conta' | 'vincular a conta'): GoogleErrorView | null {
  switch (error.kind) {
    case 'network':
      return alert('danger', 'Sem conexão com a internet. Confira sua rede e tente de novo.', { title: 'Você está sem conexão' });
    case 'unavailable':
      return alert('danger', `O serviço está indisponível no momento. Tente ${context} de novo em instantes.`, { title: 'Serviço indisponível' });
    case 'rate_limited':
      return alert('warning', 'Por segurança, aguarde um pouco antes de tentar de novo.', {
        title: 'Muitas tentativas seguidas',
        ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      });
    default:
      return null;
  }
}

/** `identity.googleNonce()` / `identity.googleSignIn()` — antes de saber se é conta nova, existente ou para vincular. */
export function describeGoogleSignInError(error: ApiError): GoogleErrorView {
  switch (error.code) {
    case 'invalid_google_token':
      return alert('danger', 'Não foi possível confirmar sua conta Google. Tente de novo.');
    case 'google_email_unverified':
      return alert('warning', 'O e-mail da sua conta Google não está verificado. Verifique o e-mail no Google e tente de novo.', {
        title: 'E-mail do Google não verificado',
      });
    case 'provider_not_enabled':
      return alert('danger', 'O login com Google não está disponível para este tipo de conta.');
    case 'google_unavailable':
      return alert('info', 'O login com Google está indisponível no momento. Tente de novo em instantes.', {
        title: 'Login com Google indisponível',
      });
    case 'invalid_credentials':
      // Conta bloqueada pela operação: mesma resposta do login por senha (§3.5 do plano) — não diz "bloqueada".
      return alert('danger', 'Não foi possível entrar com esta conta.');
    default:
      return genericByKind(error, 'entrar') ?? alert('danger', 'Algo deu errado com o login do Google. Tente de novo.');
  }
}

/** `identity.googleCompleteSignUp()` — tela "Falta pouco". */
export function describeGoogleCompleteError(error: ApiError): GoogleErrorView {
  switch (error.code) {
    case 'invalid_phone':
      return { tone: 'danger', message: 'Celular inválido. Informe DDD + número.', field: 'phone' };
    case 'invalid_birth_date':
      return { tone: 'danger', message: 'Data de nascimento inválida. Use dia/mês/ano, por exemplo 15/05/1990.', field: 'birthDate' };
    case 'underage':
      return { tone: 'danger', message: 'É preciso ter 18 anos ou mais para criar uma conta.', field: 'birthDate' };
    case 'consent_required':
      return { tone: 'danger', message: 'Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.', field: 'consent' };
    case 'consent_outdated':
      return alert('warning', 'Os Termos de Uso ou a Política de Privacidade foram atualizados. Leia os textos novos e aceite de novo para continuar.', {
        title: 'Os textos foram atualizados',
        consentOutdated: true,
      });
    case 'ticket_invalid':
      return alert('danger', 'O vínculo com o Google expirou ou já foi usado. Toque em Continuar com o Google para começar de novo.', {
        title: 'Isso expirou',
        restart: true,
      });
    case 'email_taken':
      return alert(
        'warning',
        'Alguém confirmou uma conta com senha neste e-mail enquanto você preenchia os dados. Toque em Continuar com o Google de novo para vincular as contas.',
        { title: 'Este e-mail já tem conta', restart: true },
      );
    case 'invalid_body':
      return alert('danger', 'Não conseguimos processar os dados enviados. Revise os campos e tente de novo.');
    default:
      return genericByKind(error, 'criar a conta') ?? alert('danger', 'Algo deu errado ao criar a conta. Tente de novo.');
  }
}

/** `identity.googleLinkAccount()` — tela "Você já tem conta". */
export function describeGoogleLinkError(error: ApiError): GoogleErrorView {
  switch (error.code) {
    case 'wrong_password':
      return { tone: 'danger', message: 'Senha incorreta.', field: 'password' };
    case 'ticket_invalid':
      return alert('danger', 'O vínculo com o Google expirou ou já foi usado. Toque em Continuar com o Google para começar de novo.', {
        title: 'Isso expirou',
        restart: true,
      });
    case 'invalid_body':
      return alert('danger', 'Não conseguimos processar os dados enviados. Revise os campos e tente de novo.');
    default:
      return genericByKind(error, 'vincular a conta') ?? alert('danger', 'Algo deu errado ao vincular a conta. Tente de novo.');
  }
}

/** `identity.deleteAccount({ google })` — exclusão de conta pelo Google (§2.3/§3.4 do plano). */
export function describeGoogleReauthError(error: ApiError): string {
  if (error.code === 'reauth_failed') return 'Não foi possível confirmar sua conta Google. Tente de novo.';
  switch (error.kind) {
    case 'network':
      return 'Sem conexão com a internet. Confira sua rede e tente de novo.';
    case 'rate_limited':
      return 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.';
    case 'unavailable':
      return 'O serviço está indisponível no momento. Tente de novo em instantes.';
    default:
      return 'Algo deu errado. Tente de novo.';
  }
}
