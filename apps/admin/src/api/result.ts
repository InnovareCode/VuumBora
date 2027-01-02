/**
 * Mesmo padrão de `@vuumbora/api-client` (portas & adaptadores, `Result<T>`
 * com origem explícita) — reimplementado aqui, não importado, porque aquele
 * pacote é a porta dos apps RN (passageiro/motorista) e o admin é um
 * consumidor novo, fora daquele perfil. Ver também §5 de docs/plano-sistema.md
 * (envelope e famílias de erro — os `kind` abaixo espelham a tabela de lá).
 */

export type DataOrigin = 'mock' | 'real';

export interface SmtpFailureDetails {
  /** `smtp` | `unresolvable_host` | `password_unreadable` | `blocked_host` — outros valores podem surgir; trate como `smtp`. */
  readonly kind: string;
  readonly serverMessage: string;
  readonly smtpCode?: string;
  readonly responseCode?: number;
  readonly command?: string;
}

export type ApiError =
  | { readonly kind: 'network'; readonly retryable: true }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'forbidden' }
  /**
   * 403 específico (`error.code === 'csrf_token_invalid'`) — sessão sem
   * token de CSRF válido (ex.: sessão criada antes da migração 0009, ver
   * `apps/api/src/routes/admin-auth-route.ts`). Diferente de `forbidden`
   * porque a saída é outra: nenhum retry resolve, só logar de novo.
   */
  | { readonly kind: 'csrf_invalid' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'conflict'; readonly reason: string }
  | { readonly kind: 'validation'; readonly fields: Readonly<Record<string, string>> }
  | { readonly kind: 'rate_limited'; readonly retryAfterSeconds?: number }
  /** 401 `invalid_second_factor`: código errado/já usado. NÃO é sessão expirada — nunca dispara o logout global. */
  | { readonly kind: 'invalid_second_factor' }
  /** 401 `challenge_invalid`: desafio de login expirou (10 min), já foi usado ou é de outro tipo. Saída: voltar ao e-mail/senha. */
  | { readonly kind: 'challenge_invalid' }
  /** 429 `two_factor_locked`: 5 códigos errados seguidos, bloqueio de 15 min do CÓDIGO (por admin). Continua sendo bloqueio. */
  | { readonly kind: 'two_factor_locked'; readonly retryAfterSeconds: number }
  /**
   * 429 `account_locked`: ESPERA CURTA por par (e-mail + IP) depois de uma senha errada — 1 s, 2 s, 4 s… até 15 min
   * (login OU reautenticação; contrato `docs/contrato-admin-2fa.md`, I-6). NÃO é conta bloqueada: quem erra de outro IP
   * não atrapalha o dono. A tela mostra contagem regressiva e só trava o envio até ela acabar.
   */
  | { readonly kind: 'account_locked'; readonly retryAfterSeconds: number }
  /** 403 `password_invalid`: senha atual errada ao ligar/desligar/regenerar o 2FA. NÃO é sessão expirada. */
  | { readonly kind: 'password_invalid' }
  /** 409 `two_factor_not_enrolled` (step-up de tarifa/comissão, F4): o dono ainda não ativou o 2FA — step-up exige TOTP e não há o que verificar. Saída: ativar em "Segurança" antes de publicar. */
  | { readonly kind: 'two_factor_not_enrolled' }
  /** 403 `own_registration` (bloqueio de passageiro, A-BLOQ): o admin é a mesma pessoa do cadastro-alvo. Ninguém decide sobre o próprio cadastro. */
  | { readonly kind: 'own_registration' }
  /**
   * 403 `driver_suspend_role_required` (resolver caso do antifraude como `suspended`, §A6): o gatilho
   * `drivers_suspender_role` do banco só aceita `suspended_by` de `dono`/`revisor_documentos` —
   * `operacao` tem acesso à ROTA, mas nunca consegue suspender motorista por aqui.
   */
  | { readonly kind: 'driver_suspend_role_required' }
  /** 403 `enrollment_token_invalid`: código de ativação ausente, errado, vencido, já usado ou de outro admin. */
  | { readonly kind: 'enrollment_token_invalid' }
  /** 503 `two_factor_unavailable`: servidor sem chave de cifra — falha fechada de propósito. */
  | { readonly kind: 'two_factor_unavailable' }
  /**
   * 400 `activation_token_invalid` (`POST /auth/activate`): e-mail inexistente, admin desativado, ou token
   * ausente/errado/vencido/já usado — SEMPRE a mesma resposta das quatro causas (sem oráculo de quais e-mails
   * de admin existem, revisão S1 rodada 3g). Nada no formulário indica qual delas foi; a tela só pode pedir
   * para conferir e-mail/token de novo ou pedir um novo convite.
   */
  | { readonly kind: 'activation_token_invalid' }
  /** 422 `smtp_host_blocked`: o host aponta para rede interna/reservada (trava de SSRF no servidor). */
  | { readonly kind: 'smtp_host_blocked' }
  /** 503 `encryption_unavailable`: servidor sem chave de cifra, não dá para guardar a senha no painel. */
  | { readonly kind: 'encryption_unavailable' }
  /** 422 `geo_cache_locked` (`POST /settings/geo`): a licença do Mapbox (§2.10.1) proíbe guardar resultado de rota — travado em 0, com ou sem step-up. */
  | { readonly kind: 'geo_cache_locked' }
  /**
   * 400 `invalid_code` (confirmar identidade da fila LGPD, §B5): código de 6 dígitos errado — `attemptsLeft`
   * é quem decide se a tela deixa tentar de novo ou só pedir um código novo (0 = a próxima tentativa trava).
   */
  | { readonly kind: 'privacy_identity_invalid_code'; readonly attemptsLeft: number }
  /** 400 `code_expired`: código vencido ou nunca existiu. Peça outro em "Enviar código". */
  | { readonly kind: 'privacy_identity_code_expired' }
  /** 429 `code_locked`: tentativas esgotadas — o servidor já marcou `identityStatus: 'failed'`. */
  | { readonly kind: 'privacy_identity_code_locked' }
  /** 404 `subject_not_found` (vincular sujeito, §B6): o id apontado não existe mais na lista escolhida — busque de novo. */
  | { readonly kind: 'privacy_subject_not_found' }
  /** 404 `risk_case_not_found` (ligar o pedido ao caso do antifraude, L7): o código informado não é de nenhum caso. */
  | { readonly kind: 'privacy_risk_case_not_found' }
  /**
   * 409 `geo_not_configured`/`document_storage_not_configured` (`POST .../test`): faltam credenciais salvas
   * para testar a conexão — `missing` nomeia o CAMPO ausente, nunca o valor.
   */
  | { readonly kind: 'settings_not_configured'; readonly scope: 'geo' | 'document_storage'; readonly missing: readonly string[] }
  /**
   * 422/503 do teste de conexão (`POST .../test`): credencial recusada (422) ou falha de rede/serviço (503).
   * `reason` é o motivo seguro mandado pelo servidor (nunca URL assinada nem token) — ver
   * `testGeoConnection`/`testDocumentStorageConnection` em `admin-operations-settings-service.ts` para o
   * que o teste PROVA e o que NÃO prova.
   */
  | { readonly kind: 'settings_test_failed'; readonly scope: 'geo' | 'document_storage'; readonly credential: boolean; readonly reason: string }
  /** 409 `email_not_configured`: faltam campos para enviar (`host`, `port`, `from`, `password`). */
  | { readonly kind: 'email_not_configured'; readonly missing: readonly string[] }
  /** 503 `smtp_delivery_failed`: o servidor recusou ou não conectou; `serverMessage` é o texto EXATO dele. */
  | { readonly kind: 'smtp_delivery_failed'; readonly details: SmtpFailureDetails }
  /** 403 `two_factor_required_for_role`: dono/financeiro tentando desligar. */
  | { readonly kind: 'two_factor_required_for_role' }
  /** 404 `provider_unknown` (pagamento, F3): nenhum adaptador registrado no código para este provedor. */
  | { readonly kind: 'payment_provider_unknown' }
  /** 422 `production_not_allowed_here`: esta instância não é de produção e não pode selecionar `PRODUCTION` (FC6). */
  | { readonly kind: 'payment_production_not_allowed' }
  /** 409 `payment_gateway_not_configured` (`POST .../test`): falta credencial salva para testar — `missing` nomeia o CAMPO, nunca o valor. */
  | { readonly kind: 'payment_not_configured'; readonly missing: readonly string[] }
  /** 422/503 do teste de conexão do gateway: credencial recusada (422) ou falha de rede/serviço (503). `reason` é o motivo seguro do servidor. */
  | { readonly kind: 'payment_test_failed'; readonly credential: boolean; readonly reason: string }
  /** 409 `provider_not_ready` (roteamento): o provedor escolhido para a família não está pronto para cobrar. */
  | { readonly kind: 'payment_provider_not_ready'; readonly family: 'pix' | 'card'; readonly provider: string; readonly missing: readonly string[] }
  /** 409 `backup_incomplete` (ligar o automático, copiar, testar a conexão ou atualizar a lista do Drive faltando algo, `docs/contrato-admin-backup.md`). `missing` nomeia o que falta. */
  | { readonly kind: 'backup_incomplete'; readonly missing: readonly string[] }
  /** 409 `backup_busy`: já existe uma execução deste tipo (cópia ou conferência) em andamento. */
  | { readonly kind: 'backup_busy' }
  /** 409 `backup_key_exists`: já existe uma chave de backup e o pedido não confirmou a troca (`replace`). */
  | { readonly kind: 'backup_key_exists' }
  /** 503 `backup_service_offline`: o serviço de backup está sem sinal — nenhum pedido pode ser aceito agora. */
  | { readonly kind: 'backup_service_offline' }
  /** 400 `google_state_invalid`: o retorno do Google chegou com `state` vencido, já usado ou de outra sessão. */
  | { readonly kind: 'google_state_invalid' }
  | { readonly kind: 'unavailable'; readonly retryable: true }
  /**
   * A API respondeu 200, mas num formato que este painel não conhece (campo obrigatório ausente, `status` de login que
   * não é um dos três do contrato, papel desconhecido). Quase sempre é painel e API publicados em versões diferentes.
   * FALHA FECHADA: nunca vale como login nem como sessão, e retry não resolve — só atualizar um dos dois lados.
   */
  | { readonly kind: 'contract_mismatch' }
  | { readonly kind: 'unknown'; readonly message: string };

export type Result<T> =
  | { readonly ok: true; readonly data: T; readonly origin: DataOrigin }
  | { readonly ok: false; readonly error: ApiError };

/** Mensagem curta e sem jargão, para mostrar na tela — nunca o `kind` cru. */
export function errorMessage(error: ApiError): string {
  switch (error.kind) {
    case 'network':
      return 'Não foi possível conectar à API. Verifique sua conexão e tente de novo.';
    case 'unauthorized':
      return 'Sua sessão expirou. Entre novamente.';
    case 'forbidden':
      return 'Seu usuário não tem permissão para ver isto.';
    case 'csrf_invalid':
      return 'Sua sessão não pôde confirmar esta ação por segurança. Saia e entre novamente para continuar.';
    case 'not_found':
      return 'Não encontramos esse registro.';
    case 'conflict':
      return 'Não foi possível concluir: a informação mudou enquanto você olhava.';
    case 'validation':
      return 'Verifique os campos marcados e tente novamente.';
    case 'rate_limited':
      return 'Muitas tentativas em pouco tempo. Aguarde um instante e tente de novo.';
    case 'unavailable':
      return 'A API está indisponível no momento. Tente novamente em alguns minutos.';
    case 'invalid_second_factor':
      return 'Código inválido ou já usado. Confira o código digitado e tente de novo.';
    case 'challenge_invalid':
      return 'O tempo para confirmar o acesso acabou. Informe e-mail e senha novamente.';
    case 'two_factor_locked':
      return 'Muitas tentativas com código errado. O acesso a esta conta está bloqueado temporariamente.';
    case 'account_locked':
      // Espera por par (e-mail + IP), não bloqueio da conta. Texto igual para e-mail inexistente (o servidor também
      // não distingue), então não revela se a conta existe.
      return 'Aguarde antes de tentar de novo: é uma pausa curta de segurança depois de uma senha incorreta. A conta não está bloqueada.';
    case 'password_invalid':
      return 'Senha incorreta. Digite a senha atual da sua conta.';
    case 'two_factor_not_enrolled':
      return 'Ative a verificação em duas etapas (em "Segurança") antes de publicar esta configuração.';
    case 'own_registration':
      return 'Ninguém decide sobre o próprio cadastro.';
    case 'driver_suspend_role_required':
      return 'Só o dono suspende motorista por esta tela — quem é da operação decide os demais casos, mas não este efeito.';
    case 'enrollment_token_invalid':
      return 'Código de ativação inválido ou vencido. Peça um novo ao responsável técnico.';
    case 'two_factor_unavailable':
      return 'A verificação em duas etapas está indisponível. Contate o responsável técnico.';
    case 'activation_token_invalid':
      return 'Link de ativação inválido, vencido ou já usado. Confira o e-mail e o código, ou peça um novo convite a quem administra o painel.';
    case 'two_factor_required_for_role':
      return 'Seu papel exige a verificação em duas etapas; ela não pode ser desativada.';
    case 'payment_provider_unknown':
      return 'Não há adaptador no código para este provedor de pagamento.';
    case 'payment_production_not_allowed':
      return 'Esta instância não é de produção e não pode usar o ambiente PRODUCTION.';
    case 'payment_not_configured':
      return 'Salve a credencial deste provedor antes de testar a conexão.';
    case 'payment_test_failed':
      return error.credential ? 'A credencial salva foi recusada.' : 'Não foi possível conectar — tente de novo em alguns instantes.';
    case 'payment_provider_not_ready':
      return 'O provedor escolhido não está pronto para atender esta família de pagamento ainda.';
    case 'smtp_host_blocked':
      return 'Este servidor aponta para uma rede interna ou endereço reservado e não é permitido.';
    case 'encryption_unavailable':
      return 'O servidor não tem a chave de cifra configurada, então a senha não pode ser guardada no painel. Use a variável de ambiente SMTP_PASS.';
    case 'geo_cache_locked':
      return 'O cache de rota do Mapbox está travado em zero: os termos de uso proíbem guardar o resultado da rota. Não é possível ligar o cache.';
    case 'privacy_identity_invalid_code':
      return error.attemptsLeft > 0
        ? `Código incorreto. Restam ${error.attemptsLeft} tentativa${error.attemptsLeft === 1 ? '' : 's'}.`
        : 'Código incorreto. Sem mais tentativas — peça um novo código.';
    case 'privacy_identity_code_expired':
      return 'Código expirado ou inexistente. Peça um novo código.';
    case 'privacy_identity_code_locked':
      return 'Muitas tentativas com este código. Peça um novo código.';
    case 'privacy_subject_not_found':
      return 'Este sujeito não existe mais. Busque de novo e escolha outro.';
    case 'privacy_risk_case_not_found':
      return 'Nenhum caso com este código. Confira o código na tela do caso e tente de novo.';
    case 'settings_not_configured':
      return error.scope === 'geo' ? 'Salve o token do Mapbox antes de testar a conexão.' : 'Salve servidor, região, bucket e credenciais antes de testar a conexão.';
    case 'settings_test_failed':
      return error.credential ? 'A credencial salva foi recusada.' : 'Não foi possível conectar — tente de novo em alguns instantes.';
    case 'email_not_configured':
      return 'Configure servidor, porta e remetente antes de testar.';
    case 'smtp_delivery_failed':
      return 'O envio de teste falhou.';
    case 'backup_incomplete':
      return 'Falta completar a configuração do backup antes disso.';
    case 'backup_busy':
      return 'Já existe uma execução em andamento. Aguarde terminar para pedir outra.';
    case 'backup_key_exists':
      return 'Já existe uma chave de backup. Confirme a troca para gerar outra.';
    case 'backup_service_offline':
      return 'O serviço de backup está sem sinal no momento. Tente de novo em alguns minutos.';
    case 'google_state_invalid':
      return 'O link de conexão com o Google expirou ou já foi usado. Clique em "Conectar com Google" de novo.';
    case 'contract_mismatch':
      return 'Este painel e a API estão em versões diferentes. Não foi possível entrar. Avise o suporte técnico.';
    case 'unknown':
      return error.message || 'Algo deu errado. Tente novamente.';
  }
}
