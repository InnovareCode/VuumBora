import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Car } from 'lucide-react-native';
import { SLOW_DRIVER_SEARCH_SECONDS, type Place } from '@vuumbora/domain';
import type { FareQuote, RideCategory } from '@vuumbora/api-client/passenger';
import { HeroMetric, InlineAlert, LinkButton, MockBadge, MoneyText, PrimaryButton, RouteMarkerIcon, theme, textStyle } from '@vuumbora/ui';
import { RouteSummaryRow } from '../confirmation/RouteSummaryRow';
import { categoryName } from '../../utils/rideQuoteFormatting';
import { formatElapsedClock } from '../../utils/time';
import type { RequestProblemView } from '../../ride/requestProblems';

export type SearchingPanelStatus = 'searching' | 'failed' | 'cancelled';

export interface SearchingPanelProps {
  readonly status: SearchingPanelStatus;
  readonly origin?: Place | undefined;
  readonly destination?: Place | undefined;
  /** A cotação de fato pedida (preço fechado, D-06). */
  readonly quote?: FareQuote | undefined;
  /** Nomes das categorias do servidor (`GET /v1/categories`); vazio → catálogo de exibição local. */
  readonly categoryInfo?: readonly RideCategory[];
  readonly elapsedSeconds: number;
  /** Só com `status: 'failed'`: o servidor recusou o pedido (ausente = faltou motorista). */
  readonly requestProblem?: RequestProblemView | undefined;
  readonly driverCancelledNotice: boolean;
  /** A pessoa recusou os avisos no celular: sem eles, com o app fechado ela não sabe que o motorista aceitou. */
  readonly notificationsOff?: boolean;
  readonly onOpenSettings?: () => void;
  readonly onRetry: () => void;
  readonly onBackHome: () => void;
  /** `passengerRide.mode === 'mock'` (M5/C9) — só então a busca é de demonstração; em `http` é real. */
  readonly simulated: boolean;
  readonly testID?: string;
}

/**
 * Painel da P07 (ficha §2/§5/§7) — busca de motorista, com os 3 desfechos possíveis:
 * `searching` (padrão/demorada), `failed` ("nenhum motorista") e `cancelled` (cancelada por
 * terceiros). O pulso sobre o mapa é desenhado por quem chama (`corrida.tsx`), não aqui —
 * este componente é só o conteúdo do painel (sheet).
 *
 * "Cancelar pedido" NÃO mora aqui no estado `searching` — `corrida.tsx` o renderiza no rodapé
 * fixo (`FooterActions`), igual à P08 (achado da Íris, onda 4: ficava abaixo da dobra em
 * 320px). Nos desfechos `failed`/`cancelled` o CTA continua dentro do painel — são telas
 * curtas, sem o problema.
 */
export const SearchingPanel = memo(function SearchingPanel({
  status,
  origin,
  destination,
  quote,
  categoryInfo = [],
  elapsedSeconds,
  requestProblem,
  driverCancelledNotice,
  notificationsOff = false,
  onOpenSettings,
  onRetry,
  onBackHome,
  simulated,
  testID,
}: SearchingPanelProps) {
  if (status === 'failed' && requestProblem) {
    return (
      <View style={styles.outcome} testID={testID}>
        <Text style={styles.outcomeTitle} accessibilityRole="header" testID="request-problem-title">
          {requestProblem.title}
        </Text>
        <Text style={styles.outcomeSupport}>{requestProblem.description}</Text>
        {requestProblem.retryLabel ? (
          <>
            <PrimaryButton flat label={requestProblem.retryLabel} onPress={onRetry} accessibilityLabel={requestProblem.retryLabel} testID="retry-request-button" />
            <LinkButton label={requestProblem.homeLabel} onPress={onBackHome} testID="back-home-link" />
          </>
        ) : (
          <PrimaryButton flat label={requestProblem.homeLabel} onPress={onBackHome} accessibilityLabel={requestProblem.homeLabel} testID="back-home-button" />
        )}
      </View>
    );
  }

  if (status === 'failed') {
    return (
      <View style={styles.outcome} testID={testID}>
        <Text style={styles.outcomeTitle} accessibilityRole="header">
          Nenhum motorista disponível agora
        </Text>
        <Text style={styles.outcomeSupport}>
          Ninguém aceitou o pedido nessa categoria. Tente outra categoria ou volte a pedir em alguns minutos.
        </Text>
        {/* N15 (`docs/plano-m5.md`): não existe "trocar categoria" na MESMA corrida — isto manda pra P05, que cota e pede
            de novo. Rótulo explícito (não "Tentar de novo") pra deixar claro que é um pedido NOVO. */}
        <PrimaryButton
          flat
          label="Cotar outra categoria"
          onPress={onRetry}
          accessibilityLabel="Cotar outra categoria de corrida"
          testID="retry-request-button"
        />
        <LinkButton label="Voltar ao início" onPress={onBackHome} accessibilityLabel="Voltar para a tela inicial" testID="back-home-link" />
      </View>
    );
  }

  if (status === 'cancelled') {
    return (
      <View style={styles.outcome} testID={testID}>
        <Text style={styles.outcomeTitle} accessibilityRole="header">
          Seu pedido foi cancelado.
        </Text>
        <PrimaryButton flat label="Voltar ao início" onPress={onBackHome} accessibilityLabel="Voltar para a tela inicial" testID="back-home-button" />
      </View>
    );
  }

  const slow = elapsedSeconds >= SLOW_DRIVER_SEARCH_SECONDS;

  return (
    <View style={styles.content} testID={testID}>
      {/* O número que manda na tela (docs/visual-seis-regras.md §1): tempo de espera, em 48. */}
      <HeroMetric label="Procurando motorista" value={formatElapsedClock(elapsedSeconds)} testID="searching-hero" />
      <Text style={styles.support}>
        {slow ? 'Está demorando mais que o normal. Você pode continuar esperando ou cancelar.' : 'Avisamos assim que alguém aceitar.'}
      </Text>

      {driverCancelledNotice ? (
        <InlineAlert tone="info" message="O motorista cancelou. Estamos procurando outro." testID="driver-cancelled-alert" />
      ) : null}

      {notificationsOff && onOpenSettings ? (
        <InlineAlert tone="warning" message="Os avisos do VuumBora estão desligados neste celular." testID="notifications-off-alert">
          <LinkButton label="Ligar avisos" onPress={onOpenSettings} accessibilityLabel="Abrir os ajustes do celular para ligar os avisos" testID="notifications-settings-link" />
        </InlineAlert>
      ) : null}

      <View style={styles.card} testID="searching-summary-card">
        <RouteSummaryRow
          icon={<RouteMarkerIcon kind="passenger" size={18} />}
          label="Origem"
          value={origin?.address ?? 'Sua localização atual'}
          testID="searching-origin"
        />
        <View style={styles.divider} />
        <RouteSummaryRow
          icon={<RouteMarkerIcon kind="destination" size={18} />}
          label="Destino"
          value={destination?.address ?? 'Não definido'}
          testID="searching-destination"
        />
        {quote ? (
          <>
            <View style={styles.divider} />
            <View style={styles.categoryRow}>
              <Car size={20} color={theme.role.textSecondary} strokeWidth={1.75} />
              <Text style={styles.categoryName} numberOfLines={1}>
                {categoryName(quote.categorySlug, categoryInfo)}
              </Text>
              <MoneyText value={quote.priceCents / 100} label="Preço" size="body" testID="searching-price" />
            </View>
          </>
        ) : null}
      </View>
      {simulated ? <MockBadge label="busca de motorista simulada" testID="searching-mock-badge" /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // Grade de 8 (docs/visual-seis-regras.md §2) — era 12.
  content: { gap: theme.spacing['4'] },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  card: { gap: theme.spacing['2'] },
  divider: { height: 1, backgroundColor: theme.role.border },
  categoryRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  categoryName: { flex: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  outcome: { gap: theme.spacing['4'], alignItems: 'stretch' },
  outcomeTitle: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), textAlign: 'center' },
  outcomeSupport: { color: theme.role.textSecondary, ...textStyle('regular', 'body'), textAlign: 'center' },
});
