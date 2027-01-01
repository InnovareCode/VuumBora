import { useEffect, useMemo, useState } from 'react';
import { Linking } from 'react-native';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { AppShell, BottomTabBar, InlineAlert, MapFrame, MockBadge, NetworkBanner, SecondaryButton, theme, tokens } from '@vuumbora/ui';
import { buildDriverTabs } from '../../src/navigation/driverTabs';
import { DriverHeader } from '../../src/components/home/DriverHeader';
import { OnlineToggle } from '../../src/components/home/OnlineToggle';
import {
  forcedOfflineAction,
  forcedOfflineMessage,
  onlineToggleErrorMessage,
  type OnlineToggleErrorInfo,
} from '../../src/components/home/onlineToggleError';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import { DailySummarySection } from '../../src/components/home/DailySummarySection';
import { useDailySummary } from '../../src/components/home/useDailySummary';
import { VerificationStatusCard, VerificationStatusCardSkeleton } from '../../src/components/onboarding/VerificationStatusCard';
import { useOnboarding } from '../../src/onboarding/useOnboarding';
import { useSummaryAction } from '../../src/onboarding/useSummaryAction';
import { canGoOnline, loadErrorSummary, notStartedSummary, summarizeVerification } from '../../src/onboarding/verificationModel';
import { useDriverName } from '../../src/identity/useDriverName';
import { useSession } from '../../src/session/SessionProvider';
import { onDriverTrackingFailure, setDriverAvailability } from '../../src/ride/driverRideClient';
import { setDriverFix, useDriverPosition } from '../../src/ride/activeRideStore';
import { useDriverForcedOffline, useDriverOnlineStatus } from '../../src/ride/driverOnlineStore';
import { AppUpdate } from '../../src/update/AppUpdate';
import { setHomePanelCollapsed, useHomePanelCollapsed } from '../../src/components/home/homePanelStore';

/** Cidade onde o app opera: é o que o mapa mostra enquanto não há posição (offline, sem permissão), sem pino nenhum. */
const NATAL = { latitude: -5.8127, longitude: -35.2107 };
const NO_POINTS: [] = [];

/**
 * M05 — Painel do motorista (Home), com o cartão de status do cadastro (M04) da fatia D6.
 *
 * O topo da tela é o ESTADO REAL do cadastro de motorista (`GET /v1/driver/verification`, hoje sobre o mock do K0):
 * - carregando: esqueleto (ficha M05 §5: "nunca mostrar 'Offline' antes de saber");
 * - sem cadastro (`not_started`, ou build sem o cadastro): "ainda não aberto" com o fato público;
 * - faltam etapas, em análise (com o prazo que o servidor devolve), correção pedida, suspenso, documento vencido:
 *   o cartão da M04 com a ação de cada um;
 * - aprovado e sem documento vencido: a chave Online/Offline (`OnlineToggle`).
 * Isto resolve o Q5 (`docs/veredito-iris-s1-passada-5.md`): a Home não afirma mais "o cadastro só abre depois..." ao
 * lado de um "Online" ou de um "Cadastro em análise" fixos — cada frase só aparece no estado em que é verdade.
 *
 * Nome da conta de verdade em http (`useDriverName`); o sino só aparece no simulado, porque não há notificações para
 * abrir. A regra de quem PODE ficar online é real
 * (`canGoOnline`, a mesma do servidor) e, em http, `PUT /v1/driver/availability` (F06) manda a posição
 * REAL do GPS (`driverLocationPort`, `../src/location/`); falha (permissão, GPS desligado, sem sinal,
 * recusa do servidor) vira aviso com ação na tela (`onlineToggleError.ts`), nunca `console.warn`.
 *
 * Corrigido em 03/12/2026 (dado falso fora do modo simulado + lacuna 7/D-17,
 * `docs/padrao-premium-telas.md:637`): a grade de métricas tinha "São Paulo - SP", "R$ 247,90", "12", "4,95"
 * e "92%" FIXOS no código, visíveis mesmo em `sessionMode !== 'mock'` — um selo "dados de exemplo" avisava,
 * mas não existe endpoint de ganhos (M11), corridas ou avaliação, então inventar um número (mesmo com selo)
 * não é honesto. Ganhos/corridas/avaliação agora são `PLACEHOLDER` ('—') até existir API real; "Taxa de
 * aceitação" virou "Tempo online hoje" (D-17), contado no servidor (`useDailySummary`);
 * a cidade do mapa ilustrativo segue sem aparecer (ninguém chama `geoPort.reverse` com o ponto do GPS
 * ainda — `driverLocationPort`, F06, só manda o ponto para o despacho) — sem ela, o chip de cidade
 * continua ausente, em vez de uma cidade inventada.
 */
export default function DriverHomeScreen() {
  const { devSimularGps } = useLocalSearchParams<{ devSimularGps?: string }>();
  const { mode: sessionMode } = useSession();
  const driverName = useDriverName();
  const focused = useIsFocused();
  const { view } = useOnboarding();
  const summaryAction = useSummaryAction();
  // Compartilhado (rodada 2 do F06): sobrevive a remontar esta tela/reabrir o app (`driverOnlineStore.ts`,
  // reconciliado com o servidor por `driverRideClient.ts`) — nunca mais um `useState` que nasce `false`
  // toda vez, mesmo com o servidor ainda dizendo que o motorista está online.
  const onlineStatus = useDriverOnlineStatus();
  const forcedOffline = useDriverForcedOffline();
  // "A escolha dura enquanto o app está aberto" (pedido do dono, 30/12/2026) — fica fora desta tela
  // (`homePanelStore.ts`), porque trocar de aba e voltar REMONTA a Home (ver o arquivo do store).
  const panelCollapsed = useHomePanelCollapsed();
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [toggleError, setToggleError] = useState<OnlineToggleErrorInfo | null>(null);
  const [toggleErrorAttempt, setToggleErrorAttempt] = useState(0);
  /** O que se tentava (ligar/desligar) quando falhou — "Tentar de novo" repete a MESMA intenção. */
  const [lastToggleIntent, setLastToggleIntent] = useState(false);

  const photoUri = view.status === 'ready' ? view.verification.photoUrl : undefined;
  const mayGoOnline = view.status === 'ready' && canGoOnline(view.verification);
  const isOnline = mayGoOnline && onlineStatus === 'online';
  const dailySummary = useDailySummary(isOnline);

  // Só para a ferramenta de qualidade-tela fotografar o carrinho com a logomarca no mapa do início —
  // em mock, ficar online nunca liga GPS de verdade (por desenho: `driverLocationPort` só roda em
  // http, F06), então sem isto o mapa fica sempre sem pino nenhum (achado da conferência, 31/12/2026).
  // Mesmo ponto fixo de sempre (`NATAL` + deslocamento pequeno), nunca um GPS real fingido.
  useEffect(() => {
    if (!__DEV__ || devSimularGps !== '1' || !isOnline) return undefined;
    setDriverFix({
      point: { latitude: NATAL.latitude + 0.004, longitude: NATAL.longitude - 0.003 },
      heading: 35,
      speedMps: 0,
      accuracyM: 12,
      at: new Date().toISOString(),
      mocked: true,
    });
    return () => setDriverFix(null);
  }, [devSimularGps, isOnline]);

  const position = useDriverPosition();
  const latitude = isOnline ? position?.latitude : undefined;
  const longitude = isOnline ? position?.longitude : undefined;
  const mapPoints = useMemo(
    () =>
      latitude !== undefined && longitude !== undefined
        ? [{ id: 'driver', coordinate: { latitude, longitude }, color: tokens.color.map.userLocation, kind: 'driver' as const }]
        : NO_POINTS,
    [latitude, longitude],
  );
  const [panelHeight, setPanelHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  const fitPadding = useMemo(
    () => ({ top: topHeight + theme.spacing['4'], bottom: panelHeight + theme.spacing['2'], left: 0, right: 0 }),
    [topHeight, panelHeight],
  );
  const mapDescription = mapPoints.length > 0 ? 'Mapa com a sua posição' : 'Mapa de Natal';

  // A captura pode falhar SOZINHA, no meio de uma corrida (rodada 2, achado 2) — fora do clique do botão.
  // `driverRideClient` já desliga tudo no servidor; aqui só mostra o aviso, do mesmo jeito que o clique.
  useEffect(() => {
    return onDriverTrackingFailure((reason) => {
      setToggleError(onlineToggleErrorMessage({ kind: 'unavailable', retryable: true, code: reason }));
      setToggleErrorAttempt((count) => count + 1);
      setLastToggleIntent(true);
    });
  }, []);

  // Alerta ou erro reabrem o painel recolhido (pedido do dono): com o painel minimizado ninguém via
  // "o servidor te desligou" ou "falhou ao ligar" até reabrir à mão.
  useEffect(() => {
    if (toggleError || forcedOffline) setHomePanelCollapsed(false);
  }, [toggleError, forcedOffline]);

  // C10/F06: `PUT /v1/driver/availability` real (`driverRideClient`) — a chave não muda
  // otimisticamente (MOTORISTA.md): só comita o novo estado depois da confirmação (aqui, síncrona
  // o bastante para precisar do `setTimeout` continuar simulando a latência de rede). `driverRideClient`
  // já atualiza o estado compartilhado (`driverOnlineStore`) sozinho — esta tela só reage ao erro.
  function handleToggleOnline(next: boolean) {
    if (togglingOnline) return;
    setTogglingOnline(true);
    setToggleError(null);
    setLastToggleIntent(next);
    setTimeout(() => {
      void setDriverAvailability(next).then((result) => {
        setTogglingOnline(false);
        // Em pausa por cancelamentos, o aviso fixo da Home já diz até que horas.
        if (result.ok || (result.error.kind === 'conflict' && result.error.reason === 'cancel_pause')) {
          setToggleError(null);
        } else {
          // Permissão negada, GPS desligado, sem sinal ou recusa do servidor (ex.: o estado mudou por
          // fora) viram aviso com ação na tela — nunca mais só `console.warn` (achado real: a pessoa
          // tocava "Ficar online" e nada parecia acontecer).
          setToggleError(onlineToggleErrorMessage(result.error));
          setToggleErrorAttempt((count) => count + 1);
        }
      });
    }, 600);
  }

  function renderStatus() {
    switch (view.status) {
      case 'idle':
      case 'loading':
        return <VerificationStatusCardSkeleton testID="home-cadastro-carregando" />;
      case 'error':
        return <VerificationStatusCard summary={loadErrorSummary(view.error)} onAction={summaryAction.run} testID="home-cadastro" />;
      case 'not_started':
        return (
          <VerificationStatusCard
            summary={notStartedSummary(view.reason)}
            onAction={summaryAction.run}
            actionLoading={summaryAction.busy}
            testID="home-cadastro"
          />
        );
      case 'ready':
        if (mayGoOnline) {
          return <OnlineToggle online={isOnline} loading={togglingOnline} onToggle={handleToggleOnline} />;
        }
        return (
          <VerificationStatusCard
            summary={summarizeVerification(view.verification)}
            onAction={summaryAction.run}
            actionLoading={summaryAction.busy}
            testID="home-cadastro"
          />
        );
    }
  }

  const tabs = buildDriverTabs('inicio');
  // Vai nos dois estados do painel: só um deles está montado por vez, e minimizado não pode esconder a atualização.
  const appUpdate = <AppUpdate visible={focused} canRestart={!isOnline && !togglingOnline} />;

  return (
    <AppShell padded={false} footer={<BottomTabBar flat items={tabs} activeKey="inicio" testID="driver-tab-bar" />}>
      <MapFrame
        mapAccessibilityLabel={mapDescription}
        mapBackground={
          <RideRouteMap
            points={mapPoints}
            follow
            emptyCenter={NATAL}
            accessibilityLabel={mapDescription}
            attributionOffsetBottom={panelHeight + 8}
            fitPadding={fitPadding}
            testID="home-map-view"
          />
        }
        topContent={
          <>
            <NetworkBanner testID="home-network-banner" />
            <DriverHeader driverName={driverName} {...(photoUri ? { photoUri } : {})} notificationCount={sessionMode === 'mock' ? 3 : 0} />
          </>
        }
        onPanelHeightChange={setPanelHeight}
        onTopHeightChange={setTopHeight}
        phaseKey={mayGoOnline ? (isOnline ? 'online' : 'offline') : view.status}
        collapsible
        collapsed={panelCollapsed}
        onCollapsedChange={setHomePanelCollapsed}
        collapsedContent={
          <>
            {renderStatus()}
            {appUpdate}
          </>
        }
        testID="home-frame"
      >
        {renderStatus()}
        {mayGoOnline && toggleError ? (
          <InlineAlert key={toggleErrorAttempt} tone="warning" message={toggleError.message} testID="online-toggle-error">
            {toggleError.action === 'open_settings' ? (
              <SecondaryButton flat label="Abrir configurações" onPress={() => void Linking.openSettings?.()} testID="online-toggle-open-settings" />
            ) : toggleError.action === 'go_photo' ? (
              <SecondaryButton flat label="Tirar minha foto" onPress={() => router.push('/cadastro/foto')} testID="online-toggle-go-photo" />
            ) : toggleError.action === 'go_selfie' ? (
              <SecondaryButton flat label="Confirmar identidade" onPress={() => router.push('/confirmar-identidade')} testID="online-toggle-go-selfie" />
            ) : (
              <SecondaryButton flat label="Tentar de novo" onPress={() => handleToggleOnline(lastToggleIntent)} testID="online-toggle-retry" />
            )}
          </InlineAlert>
        ) : null}
        {forcedOffline && !toggleError ? (
          <InlineAlert tone="warning" message={forcedOfflineMessage(forcedOffline)} testID="forced-offline">
            {forcedOfflineAction(forcedOffline.reason) === 'go_selfie' ? (
              <SecondaryButton flat label="Confirmar identidade" onPress={() => router.push('/confirmar-identidade')} testID="forced-offline-go-selfie" />
            ) : null}
          </InlineAlert>
        ) : null}
        {appUpdate}
        <DailySummarySection {...dailySummary} />
        {sessionMode === 'mock' ? (
          <MockBadge label="acesso simulado, sem autenticação real" testID="simulated-access-badge" />
        ) : null}
      </MapFrame>
    </AppShell>
  );
}
