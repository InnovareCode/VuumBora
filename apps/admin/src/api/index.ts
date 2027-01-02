import { createHttpAuthAdapter, createMockAuthAdapter, readMockSessionRole, type AuthPort } from './auth';
import { createHttpTwoFactorAdapter, createMockTwoFactorAdapter, type TwoFactorPort } from './twoFactor';
import { createHttpEmailSettingsAdapter, createMockEmailSettingsAdapter, type EmailSettingsPort } from './emailSettings';
import { createHttpDriverApplicationAdapter, createMockDriverApplicationAdapter, type DriverApplicationPort } from './driverApplications';
import { createHttpAdminUserAdapter, createMockAdminUserAdapter, type AdminUserPort } from './adminUsers';
import { createHttpDocumentReviewAdapter, type DocumentReviewPort } from './documentReview';
import { createMockDocumentReviewAdapter } from './documentReviewMock';
import { createHttpIdentityCheckAdapter, type IdentityCheckPort } from './identityCheck';
import { createMockIdentityCheckAdapter } from './identityCheckMock';
import { createHttpAdminTripAdapter, type AdminTripPort } from './adminTrip';
import { createMockAdminTripHandle } from './adminTripMock';
import { createHttpAdminPassengerAdapter, type AdminPassengerPort } from './adminPassenger';
import { createMockAdminPassengerAdapter } from './adminPassengerMock';
import { createHttpSafetyAlertAdapter, type SafetyAlertPort } from './safetyAlert';
import { createMockSafetyAlertAdapter } from './safetyAlertMock';
import { createHttpDispatchSettingsAdapter, createMockDispatchSettingsAdapter, type DispatchSettingsPort } from './dispatchSettings';
import { createHttpCategoryAdapter, createMockCategoryAdapter, type CategoryPort } from './category';
import { createHttpIntegrationsAdapter, createMockIntegrationsAdapter, type IntegrationsPort } from './integrations';
import { createHttpPaymentAdapter, createMockPaymentAdapter, type PaymentPort } from './payment';
import { createHttpFareAdapter, createMockFareAdapter, type FarePort } from './fare';
import { createHttpPlatformFeeAdapter, createMockPlatformFeeAdapter, type PlatformFeePort } from './platformFee';
import { createHttpPrivacyAdapter, createMockPrivacyAdapter, type PrivacyPort } from './privacy';
import { createHttpRiskAdapter, createMockRiskAdapter, type RiskPort } from './risk';
import { createHttpBackupAdapter, type BackupPort } from './backup';
import { createMockBackupAdapter } from './backupMock';

export type { AuthPort } from './auth';
export type { TwoFactorPort } from './twoFactor';
export type { EmailSettingsPort } from './emailSettings';
export type { DriverApplicationPort } from './driverApplications';
export type { AdminUserPort } from './adminUsers';
export type { DocumentReviewPort } from './documentReview';
export type { IdentityCheckPort } from './identityCheck';
export type { AdminTripPort } from './adminTrip';
export type { AdminPassengerPort } from './adminPassenger';
export type { SafetyAlertPort } from './safetyAlert';
export type { DispatchSettingsPort } from './dispatchSettings';
export type { CategoryPort } from './category';
export type { IntegrationsPort } from './integrations';
export type { PaymentPort } from './payment';
export type { FarePort } from './fare';
export type { PlatformFeePort } from './platformFee';
export type { PrivacyPort } from './privacy';
export type { RiskPort } from './risk';
export type { BackupPort } from './backup';
export * from './fareTypes';
export * from './platformFeeTypes';
export * from './privacyTypes';
export * from './riskTypes';
export * from './backupTypes';
export * from './documentReviewTypes';
export * from './identityCheckTypes';
export * from './adminTripTypes';
export * from './adminPassengerTypes';
export * from './safetyAlertTypes';
export * from './dispatchSettingsTypes';
export * from './categoryTypes';
export * from './integrationsTypes';
export * from './paymentTypes';
export * from './types';
export * from './result';
export { onUnauthorized } from './client';

export interface Api {
  readonly mode: 'http' | 'mock';
  readonly auth: AuthPort;
  readonly twoFactor: TwoFactorPort;
  readonly emailSettings: EmailSettingsPort;
  readonly driverApplications: DriverApplicationPort;
  readonly adminUsers: AdminUserPort;
  readonly documentReview: DocumentReviewPort;
  readonly identityCheck: IdentityCheckPort;
  readonly adminTrip: AdminTripPort;
  readonly adminPassenger: AdminPassengerPort;
  readonly safetyAlert: SafetyAlertPort;
  readonly dispatchSettings: DispatchSettingsPort;
  readonly category: CategoryPort;
  readonly integrations: IntegrationsPort;
  readonly payment: PaymentPort;
  readonly fare: FarePort;
  readonly platformFee: PlatformFeePort;
  readonly privacy: PrivacyPort;
  readonly risk: RiskPort;
  readonly backup: BackupPort;
}

/**
 * Escolha de adaptador é EXPLÍCITA via `VITE_API_MODE`, nunca um fallback
 * automático quando a chamada real falha — isso seria mock silencioso (regra
 * do briefing). Padrão "mock" porque, nesta entrega, `/v1/admin/*` ainda não
 * existe no ar (Vega implementa em paralelo — ver docs/plano-sistema.md fase S2).
 */
export function createApi(): Api {
  const mode = import.meta.env.VITE_API_MODE === 'http' ? 'http' : 'mock';

  if (mode === 'mock') {
    return {
      mode,
      auth: createMockAuthAdapter(),
      twoFactor: createMockTwoFactorAdapter(),
      emailSettings: createMockEmailSettingsAdapter(),
      driverApplications: createMockDriverApplicationAdapter(),
      adminUsers: createMockAdminUserAdapter(),
      // O papel vem da sessão mock a cada chamada: o 403 por papel aparece igual ao do servidor.
      documentReview: createMockDocumentReviewAdapter({ role: readMockSessionRole }),
      identityCheck: createMockIdentityCheckAdapter({ role: readMockSessionRole }),
      ...(() => {
        // `adminTrip` e `adminPassenger` compartilham a MESMA lista de corridas mockada: bloquear um
        // passageiro cancela a corrida dele de verdade nesta tela, não só no servidor real.
        const tripHandle = createMockAdminTripHandle({ role: readMockSessionRole });
        return {
          adminTrip: tripHandle.port,
          adminPassenger: createMockAdminPassengerAdapter({ role: readMockSessionRole, cancelActiveTripForPassenger: tripHandle.cancelActiveTripForPassenger }),
        };
      })(),
      safetyAlert: createMockSafetyAlertAdapter({ role: readMockSessionRole }),
      dispatchSettings: createMockDispatchSettingsAdapter({ role: readMockSessionRole }),
      category: createMockCategoryAdapter({ role: readMockSessionRole }),
      integrations: createMockIntegrationsAdapter({ role: readMockSessionRole }),
      payment: createMockPaymentAdapter({ role: readMockSessionRole }),
      fare: createMockFareAdapter({ role: readMockSessionRole }),
      platformFee: createMockPlatformFeeAdapter({ role: readMockSessionRole }),
      privacy: createMockPrivacyAdapter({ role: readMockSessionRole }),
      risk: createMockRiskAdapter({ role: readMockSessionRole }),
      backup: createMockBackupAdapter({ role: readMockSessionRole }),
    };
  }

  const baseUrl = import.meta.env.VITE_API_BASE_URL;
  if (!baseUrl) {
    throw new Error('VITE_API_MODE=http exige VITE_API_BASE_URL configurado (ver .env.example).');
  }
  return {
    mode,
    auth: createHttpAuthAdapter(baseUrl),
    twoFactor: createHttpTwoFactorAdapter(baseUrl),
    emailSettings: createHttpEmailSettingsAdapter(baseUrl),
    driverApplications: createHttpDriverApplicationAdapter(baseUrl),
    adminUsers: createHttpAdminUserAdapter(baseUrl),
    documentReview: createHttpDocumentReviewAdapter(baseUrl),
    identityCheck: createHttpIdentityCheckAdapter(baseUrl),
    adminTrip: createHttpAdminTripAdapter(baseUrl),
    adminPassenger: createHttpAdminPassengerAdapter(baseUrl),
    safetyAlert: createHttpSafetyAlertAdapter(baseUrl),
    dispatchSettings: createHttpDispatchSettingsAdapter(baseUrl),
    category: createHttpCategoryAdapter(baseUrl),
    integrations: createHttpIntegrationsAdapter(baseUrl),
    payment: createHttpPaymentAdapter(baseUrl),
    fare: createHttpFareAdapter(baseUrl),
    platformFee: createHttpPlatformFeeAdapter(baseUrl),
    privacy: createHttpPrivacyAdapter(baseUrl),
    risk: createHttpRiskAdapter(baseUrl),
    backup: createHttpBackupAdapter(baseUrl),
  };
}
