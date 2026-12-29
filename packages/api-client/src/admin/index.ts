/**
 * `@vuumbora/api-client/admin` — contrato do PAINEL para o M3 (fila de documentos) e o M4 (tarifa e
 * área), fatia K0 do `docs/plano-m3-m4.md`. Sem DOM e sem React Native.
 *
 *   const { port, control } = createMockDocumentReview({ role: 'revisor_documentos' });
 *   const page = await port.queue();                       // mais antigo primeiro
 *   const link = await port.viewUrl(documentId);            // auditado (N5), vale 300 s
 *   await port.approve(documentId, { expiresOn }, key);     // N4: pode aprovar a conta
 */
export {
  ADMIN_PRIVACY_ERRORS,
  ADMIN_RISK_ERRORS,
  ADMIN_TRIP_ROLES,
  DOCUMENT_REVIEW_ERRORS,
  DOCUMENT_REVIEW_ROLES,
  FARE_ADMIN_ERRORS,
  FARE_ADMIN_ROLES,
  PLATFORM_FEE_ADMIN_ERRORS,
  PRIVACY_QUEUE_ROLES,
  RISK_CASE_ROLES,
  RISK_RULE_CODES,
  ADMIN_TRIP_ERRORS,
  canExecutePrivacyRequest,
  canManageFares,
  canManagePlatformFees,
  canManagePrivacyQueue,
  canManageRiskCases,
  canOperateTrips,
  canReviewDocuments,
} from './types';
export type {
  AdminCancelTripInput,
  AdminDriverCategoriesPort,
  AdminDriverCategoryGrant,
  AdminDriverDetail,
  AdminDriverDocument,
  AdminPrivacyPort,
  AdminPrivacyErrorCode,
  AdminRiskErrorCode,
  AdminRiskPort,
  AdminRole,
  AssignRiskCaseResult,
  AdminSafetyAlertListInput,
  AdminSafetyAlertSummary,
  AdminTripDetail,
  AdminTripErrorCode,
  AdminTripEvent,
  AdminTripListInput,
  AdminTripPort,
  AdminTripSummary,
  ApproveDocumentInput,
  BoundingBox,
  CategoryFareRates,
  CorrectPrivacySubjectInput,
  CorrectPrivacySubjectResult,
  CreatePrivacyRequestInput,
  DocumentDecision,
  DocumentReviewErrorCode,
  DocumentReviewPort,
  DocumentReviewQueueInput,
  DocumentReviewQueueItem,
  DocumentViewUrl,
  DriverReinstatement,
  DriverReinstatementPort,
  DriverSuspension,
  FareAdminErrorCode,
  FareAdminPort,
  FareSimulationInput,
  FareSimulationResult,
  FareSimulationRoute,
  FareSimulationRow,
  FareTableDraft,
  FareTableVersion,
  FulfilPrivacyDeletionInput,
  FulfilPrivacyDeletionResult,
  FulfilPrivacyExportInput,
  FulfilPrivacyExportResult,
  GeoJsonPolygon,
  GrantableDriverCategory,
  LinkRiskCaseInput,
  OpenRiskCaseInput,
  OpenRiskCaseResult,
  PlatformFeeAdminErrorCode,
  PlatformFeeAdminPort,
  PlatformFeeDraft,
  PlatformFeeRates,
  PlatformFeeVersion,
  PrivacyRequestDetail,
  PrivacyRequestDueStatus,
  PrivacyRequestEvent,
  PrivacyRequestQueueInput,
  PrivacyRequestQueueItem,
  PrivacyRequestStatus,
  PrivacyRequestType,
  RejectDocumentInput,
  ReleaseRiskHoldInput,
  ReleaseRiskHoldResult,
  ResolveRiskCaseInput,
  ResolveRiskCaseResult,
  RiskCaseDetail,
  RiskCaseHold,
  RiskCasePriority,
  RiskCaseQueueInput,
  RiskCaseQueueItem,
  RiskCaseResolution,
  RiskCaseSignal,
  RiskCaseStatus,
  RiskCaseSubject,
  RiskRule,
  RiskRuleAction,
  RiskRuleCode,
  RiskRulePatchInput,
  RiskSubjectKind,
  ServiceArea,
  SetDriverCategoryInput,
  StepUpInput,
  SuspendDriverInput,
} from './types';
export type { DocumentRejection, DriverAddress, DriverCnh } from '../documents/types';

export { createDocumentStore, PROVISIONAL_REJECTION_REASONS, PROVISIONAL_REQUIREMENTS } from '../documents/mock-store';
export type { DocumentStore, DocumentStoreOptions, MockAuditEntry } from '../documents/mock-store';
export { createMockDocumentReview } from './document-review-mock-adapter';
export type { MockDocumentReview, MockDocumentReviewControl, MockDocumentReviewOptions } from './document-review-mock-adapter';
export { createMockFareAdmin } from './fare-admin-mock-adapter';
export type { MockFareAdmin, MockFareAdminControl, MockFareAdminOptions } from './fare-admin-mock-adapter';
export { createHttpFareAdmin } from './fare-admin-http-adapter';
export type { FareAdminHttpOptions } from './fare-admin-http-adapter';
export { createMockPlatformFee } from './platform-fee-mock-adapter';
export type { MockPlatformFee, MockPlatformFeeControl, MockPlatformFeeOptions } from './platform-fee-mock-adapter';
export { createHttpPlatformFeeAdmin } from './platform-fee-admin-http-adapter';
export type { PlatformFeeAdminHttpOptions } from './platform-fee-admin-http-adapter';
export { createMockAdminPrivacy } from './privacy-mock-adapter';
export type { MockAdminPrivacy, MockAdminPrivacyControl, MockAdminPrivacyOptions, MockAdminPrivacyRiskCase } from './privacy-mock-adapter';
export { createHttpAdminPrivacy } from './privacy-admin-http-adapter';
export type { PrivacyAdminHttpOptions } from './privacy-admin-http-adapter';
export type { AdminCall, AdminHttpOptions } from './admin-http';
export { createAdminHttpRequester } from './admin-http';
export { createMockAdminTrip } from './trip-mock-adapter';
export type { AdminTripSeed, MockAdminAuditEntry, MockAdminTrip, MockAdminTripControl, MockAdminTripOptions, SafetyAlertSeed } from './trip-mock-adapter';
