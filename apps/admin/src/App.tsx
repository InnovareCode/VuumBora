import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { ActivateAccountPage } from './pages/ActivateAccountPage';
import { DriverApplicationsListPage } from './pages/DriverApplicationsListPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { LoadingState } from './components/RequestState';
import { SessionUnavailable } from './components/SessionUnavailable';
import { StandaloneFrame } from './components/layout/StandaloneFrame';
import { homePathForRole } from './nav/adminNav';

/** Tela #5 do padrão de layout (docs/padrao-layout-admin.md §6): mesma casca da Não encontrada/Sessão
 * indisponível, para não "piscar" de layout ao trocar de uma para a outra. */
function CheckingSession() {
  return (
    <StandaloneFrame variant="center">
      <LoadingState label="Verificando sessão…" />
    </StandaloneFrame>
  );
}

// Detalhe é a tela mais pesada (grade de campos + botão de copiar) e não é a
// primeira coisa que o admin vê — lazy load por rota.
const DriverApplicationDetailPage = lazy(() =>
  import('./pages/DriverApplicationDetailPage').then((m) => ({ default: m.DriverApplicationDetailPage })),
);

const SecuritySettingsPage = lazy(() =>
  import('./pages/SecuritySettingsPage').then((m) => ({ default: m.SecuritySettingsPage })),
);

const EmailSettingsPage = lazy(() => import('./pages/EmailSettingsPage').then((m) => ({ default: m.EmailSettingsPage })));

// Gestão de usuários: só o papel `dono` abre, e não é a primeira tela de ninguém — lazy por rota.
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));

// Fila de documentos (D7): só `dono` e `revisor_documentos` abrem — lazy por rota, como as outras áreas restritas.
const DocumentReviewQueuePage = lazy(() =>
  import('./pages/DocumentReviewQueuePage').then((m) => ({ default: m.DocumentReviewQueuePage })),
);
const DocumentReviewDriverPage = lazy(() =>
  import('./pages/DocumentReviewDriverPage').then((m) => ({ default: m.DocumentReviewDriverPage })),
);

// Conferência de selfie (docs/contrato-foto-motorista.md): mesmos papéis da fila de documentos, mesma razão de lazy por rota.
const IdentityChecksQueuePage = lazy(() => import('./pages/IdentityChecksQueuePage').then((m) => ({ default: m.IdentityChecksQueuePage })));
const IdentityCheckDetailPage = lazy(() => import('./pages/IdentityCheckDetailPage').then((m) => ({ default: m.IdentityCheckDetailPage })));

// Operação ao vivo (C15): só `dono`/`operacao` abrem, e não é a primeira tela de ninguém — lazy por rota.
const ActiveTripsPage = lazy(() => import('./pages/ActiveTripsPage').then((m) => ({ default: m.ActiveTripsPage })));
const TripDetailPage = lazy(() => import('./pages/TripDetailPage').then((m) => ({ default: m.TripDetailPage })));

// Quadro ops.sos (§8/C15): mesmo papel, mesma razão de lazy load por rota.
const SafetyAlertsPage = lazy(() => import('./pages/SafetyAlertsPage').then((m) => ({ default: m.SafetyAlertsPage })));

// Configuração operacional (G5/G6): dono/operação, não é a primeira tela de ninguém — lazy por rota.
const DispatchSettingsPage = lazy(() => import('./pages/DispatchSettingsPage').then((m) => ({ default: m.DispatchSettingsPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));

// Integrações (G3/G4): só dono, não é a primeira tela de ninguém — lazy por rota.
const IntegrationsSettingsPage = lazy(() => import('./pages/IntegrationsSettingsPage').then((m) => ({ default: m.IntegrationsSettingsPage })));

// Backup (docs/contrato-admin-backup.md): só dono, não é a primeira tela de ninguém — lazy por rota.
const BackupSettingsPage = lazy(() => import('./pages/BackupSettingsPage').then((m) => ({ default: m.BackupSettingsPage })));

// Pagamento (F3): dono/financeiro leem, só dono escreve; não é a primeira tela de ninguém — lazy por rota.
const PaymentSettingsPage = lazy(() => import('./pages/PaymentSettingsPage').then((m) => ({ default: m.PaymentSettingsPage })));

// Tarifa (G5): só dono, não é a primeira tela de ninguém — lazy por rota.
const FareTablesPage = lazy(() => import('./pages/FareTablesPage').then((m) => ({ default: m.FareTablesPage })));
const PlatformFeesPage = lazy(() => import('./pages/PlatformFeesPage').then((m) => ({ default: m.PlatformFeesPage })));

// Fila LGPD (L0): dono/suporte, não é a primeira tela de ninguém — lazy por rota.
const PrivacyRequestsQueuePage = lazy(() => import('./pages/PrivacyRequestsQueuePage').then((m) => ({ default: m.PrivacyRequestsQueuePage })));
const PrivacyRequestDetailPage = lazy(() => import('./pages/PrivacyRequestDetailPage').then((m) => ({ default: m.PrivacyRequestDetailPage })));

// Casos do antifraude (A2): dono/operação, não é a primeira tela de ninguém — lazy por rota.
const RiskCasesQueuePage = lazy(() => import('./pages/RiskCasesQueuePage').then((m) => ({ default: m.RiskCasesQueuePage })));
const RiskCaseDetailPage = lazy(() => import('./pages/RiskCaseDetailPage').then((m) => ({ default: m.RiskCaseDetailPage })));
// Regras do antifraude (A3): só dono, não é a primeira tela de ninguém — lazy por rota.
const RiskRulesPage = lazy(() => import('./pages/RiskRulesPage').then((m) => ({ default: m.RiskRulesPage })));

/**
 * Rota de layout: decide entre checando/deslogado/logado e, só quando
 * logado, monta `<AppShell/>` (que renderiza `<Outlet/>`). Por ser uma rota
 * de layout (e não um wrapper repetido por página), a casca monta UMA vez
 * por sessão autenticada — o estado do menu e o resumo de pendências não
 * resetam a cada troca de tela.
 */
function RequireAuth() {
  const { status, sessionProblem, retrySession } = useAuth();
  if (status === 'checking') return <CheckingSession />;
  // 429/rede/5xx em `GET /me` NÃO é "sessão caiu": não vai ao login, avisa e deixa tentar de novo.
  if (status === 'unavailable') return <SessionUnavailable problem={sessionProblem} onRetry={retrySession} />;
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  return <AppShell />;
}

export function App() {
  const { status, postLoginPath, admin } = useAuth();
  const homePath = homePathForRole(admin?.role);

  return (
    <Routes>
      <Route path="/login" element={status === 'signedIn' ? <Navigate to={postLoginPath ?? homePath} replace /> : <LoginPage />} />
      {/* Pública, sem cookie (docs/contrato-admin-usuarios.md §6) — mas se a pessoa já está logada, não faz
          sentido oferecer "ativar conta" de novo; manda para a área de sempre, igual `/login` faz. */}
      <Route path="/activate" element={status === 'signedIn' ? <Navigate to="/" replace /> : <ActivateAccountPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/driver-applications" element={<DriverApplicationsListPage />} />
        <Route
          path="/users"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <UsersPage />
            </Suspense>
          }
        />
        <Route
          path="/driver-applications/:id"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <DriverApplicationDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/document-reviews"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <DocumentReviewQueuePage />
            </Suspense>
          }
        />
        <Route
          path="/document-reviews/drivers/:driverId"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <DocumentReviewDriverPage />
            </Suspense>
          }
        />
        <Route
          path="/identity-checks"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <IdentityChecksQueuePage />
            </Suspense>
          }
        />
        <Route
          path="/identity-checks/:checkId"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <IdentityCheckDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/trips"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <ActiveTripsPage />
            </Suspense>
          }
        />
        <Route
          path="/trips/:id"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <TripDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/safety-alerts"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <SafetyAlertsPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/dispatch"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <DispatchSettingsPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/categories"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <CategoriesPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/integrations"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <IntegrationsSettingsPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/backup"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <BackupSettingsPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/payment"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <PaymentSettingsPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/fares"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <FareTablesPage />
            </Suspense>
          }
        />
        <Route
          path="/settings/platform-fees"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <PlatformFeesPage />
            </Suspense>
          }
        />
        <Route
          path="/privacy-requests"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <PrivacyRequestsQueuePage />
            </Suspense>
          }
        />
        <Route
          path="/privacy-requests/:id"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <PrivacyRequestDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/risk-cases"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <RiskCasesQueuePage />
            </Suspense>
          }
        />
        <Route
          path="/risk-cases/:id"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <RiskCaseDetailPage />
            </Suspense>
          }
        />
        <Route
          path="/risk-rules"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <RiskRulesPage />
            </Suspense>
          }
        />
        <Route
          path="/email"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <EmailSettingsPage />
            </Suspense>
          }
        />
        <Route
          path="/security"
          element={
            <Suspense fallback={<LoadingState label="Carregando…" />}>
              <SecuritySettingsPage />
            </Suspense>
          }
        />
      </Route>
      {/* Espera a sessão: o destino depende do papel, e decidir antes (papel ainda nulo) mandaria todo mundo para
          a primeira área sem restrição. */}
      <Route path="/" element={status === 'checking' ? <CheckingSession /> : <Navigate to={homePath} replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
