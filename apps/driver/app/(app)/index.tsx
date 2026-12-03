import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppShell, BottomTabBar, MockBadge, NetworkBanner, theme } from '@vuumbora/ui';
import { buildDriverTabs } from '../../src/navigation/driverTabs';
import { DriverHeader } from '../../src/components/home/DriverHeader';
import { OnlineToggle } from '../../src/components/home/OnlineToggle';
import { DriverMapPreview } from '../../src/components/home/DriverMapPreview';
import { DailySummarySection } from '../../src/components/home/DailySummarySection';
import { formatOnlineDuration, useOnlineDurationSeconds } from '../../src/components/home/useOnlineDuration';
import { VerificationStatusCard, VerificationStatusCardSkeleton } from '../../src/components/onboarding/VerificationStatusCard';
import { useOnboarding } from '../../src/onboarding/useOnboarding';
import { useSummaryAction } from '../../src/onboarding/useSummaryAction';
import { canGoOnline, loadErrorSummary, notStartedSummary, summarizeVerification } from '../../src/onboarding/verificationModel';
import { useSession } from '../../src/session/SessionProvider';
import { setDriverAvailability } from '../../src/ride/driverRideClient';

/**
 * M05 — Painel do motorista (Home), com o cartão de status do cadastro (M04) da fatia D6.
 *
 * O topo da tela é o ESTADO REAL do cadastro de motorista (`GET /v1/driver/verification`, hoje sobre o mock do K0):
 * - carregando: esqueleto (ficha M05 §5: "nunca mostrar 'Offline' antes de saber");
 * - sem cadastro (`not_started`, ou build sem o cadastro): "ainda não aberto" com o fato público;
 * - faltam etapas, em análise (com o prazo que o servidor devolve), correção pedida, suspenso, documento vencido:
 *   o cartão da M04 com a ação de cada um;
 * - aprovado e sem documento vencido: o "Você está offline · Ficar online" (`OnlineToggle`).
 * Isto resolve o Q5 (`docs/veredito-iris-s1-passada-5.md`): a Home não afirma mais "o cadastro só abre depois..." ao
 * lado de um "Online" ou de um "Cadastro em análise" fixos — cada frase só aparece no estado em que é verdade.
 *
 * Ainda de DEMONSTRAÇÃO: nome e notificações do cabeçalho (a regra de quem PODE ficar online é real —
 * `canGoOnline`, a mesma do servidor —, mas a troca de estado continua simulada: `PUT /v1/driver/availability`
 * pede a posição, que é do M5).
 *
 * Corrigido em 03/12/2026 (dado falso fora do modo simulado + lacuna 7/D-17,
 * `docs/padrao-premium-telas.md:637`): a grade de métricas tinha "São Paulo - SP", "R$ 247,90", "12", "4,95"
 * e "92%" FIXOS no código, visíveis mesmo em `sessionMode !== 'mock'` — um selo "dados de exemplo" avisava,
 * mas não existe endpoint de ganhos (M11), corridas ou avaliação, então inventar um número (mesmo com selo)
 * não é honesto. Ganhos/corridas/avaliação agora são `PLACEHOLDER` ('—') até existir API real; "Taxa de
 * aceitação" virou "Tempo online hoje" (D-17), medido de verdade no dispositivo (`useOnlineDurationSeconds`);
 * a cidade do mapa ilustrativo só aparece com dado real (ainda não há `locationPort` no app de motorista) —
 * sem ele, o chip de cidade some, em vez de uma cidade inventada.
 */
export default function DriverHomeScreen() {
  const { mode: sessionMode } = useSession();
  const { view } = useOnboarding();
  const summaryAction = useSummaryAction();
  const [online, setOnline] = useState(false);
  const [togglingOnline, setTogglingOnline] = useState(false);

  const mayGoOnline = view.status === 'ready' && canGoOnline(view.verification);
  const isOnline = mayGoOnline && online;
  const onlineSeconds = useOnlineDurationSeconds(isOnline);

  // C10: `PUT /v1/driver/availability` real do mock (`driverRideClient`) — a chave e o CTA não mudam
  // otimisticamente (MOTORISTA.md): só comitam o novo estado depois da confirmação (aqui, síncrona
  // o bastante para precisar do `setTimeout` continuar simulando a latência de rede).
  function handleToggleOnline(next: boolean) {
    if (togglingOnline) return;
    setTogglingOnline(true);
    setTimeout(() => {
      void setDriverAvailability(next).then((result) => {
        setTogglingOnline(false);
        if (result.ok) {
          setOnline(next);
        } else {
          // A Home só mostra este cartão quando `mayGoOnline` já é verdade (mesma regra do servidor),
          // então um conflito aqui seria o estado ter mudado por fora — não comita, fica como estava.
          // eslint-disable-next-line no-console -- não há tela de erro própria para este caso raro.
          console.warn('[driver] setAvailability recusado', result.error);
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

  return (
    // `glow` só sem mapa (§4 do padrão: "nunca sobre mapa ou foto"); com o motorista online a
    // faixa de mapa some com o brilho.
    <AppShell scroll glow={!isOnline} footer={<BottomTabBar items={tabs} activeKey="inicio" testID="driver-tab-bar" />}>
      <View style={styles.content}>
        <NetworkBanner testID="home-network-banner" />
        <DriverHeader driverName="Carlos Santos" notificationCount={3} />
        {sessionMode === 'mock' ? (
          <MockBadge label="acesso simulado, sem autenticação real" testID="simulated-access-badge" />
        ) : null}
        {renderStatus()}
        {isOnline ? <DriverMapPreview /> : null}

        <DailySummarySection onlineTimeLabel={formatOnlineDuration(onlineSeconds)} />
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.spacing['5'] },
});
