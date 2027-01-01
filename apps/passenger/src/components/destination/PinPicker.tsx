import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronLeft } from 'lucide-react-native';
import type { Place } from '@vuumbora/domain';
import type { ApiError } from '@vuumbora/api-client';
import type { LatLng, ReverseGeocodeResult } from '@vuumbora/api-client/passenger';
import {
  AppShell,
  GlassIconButton,
  InlineAlert,
  LinkButton,
  MARKER_ANCHOR,
  NetworkBanner,
  PrimaryButton,
  RideMapMarker,
  type RideMarkerKind,
  theme,
  textStyle,
  tokens,
  useNetworkStatus,
  MapFrame,
} from '@vuumbora/ui';
import { PinPickerMap } from './PinPickerMap';
import { geoPort } from '../../geo/geoClient';
import { offsetByMeters, placeFromConfirmedPin } from '../../geo/geoFormat';
import { describeGeoProblem } from '../../geo/geoProblems';

/** Passo de cada seta enquanto o mapa é ilustrativo (sem arrastar o mapa de verdade, C-12). */
const NUDGE_STEP_M = 50;
/** Espera depois do último toque nas setas antes de perguntar o endereço ao servidor. */
const REVERSE_DEBOUNCE_MS = 350;
/** O mapa passa por baixo dos cantos arredondados do painel; o pino fica no centro do que sobra visível. */
const MAP_UNDER_PANEL = tokens.radius.panel;

/** Desloca o ícone, já centralizado, para o ponto que ele marca (o pé) cair no centro do mapa. */
function footAtCenter(kind: RideMarkerKind) {
  const { x, y } = MARKER_ANCHOR[kind];
  return { transform: [{ translateX: `${(0.5 - x) * 100}%` as const }, { translateY: `${(0.5 - y) * 100}%` as const }] };
}

export interface PinPickerProps {
  /** `saved`: o ponto não é de uma corrida, é um lugar salvo. */
  readonly field: 'origin' | 'destination' | 'saved';
  /** Onde o pino começa. Sem ponto, o centro da área atendida (`geoPort.serviceArea`). */
  readonly initialPoint?: LatLng | undefined;
  /** Lugar de onde o pino partiu (resultado da busca): mantém o endereço completo se o servidor reconhecer o mesmo lugar. */
  readonly startPlace?: Place | undefined;
  readonly onConfirm: (place: Place) => void;
  readonly onCancel: () => void;
  /** "Entrar de novo" quando a sessão expirou no meio da confirmação. */
  readonly onSignIn: () => void;
}

const MAP_NAME = { origin: 'ponto de partida', destination: 'destino', saved: 'lugar' } as const;
const QUESTION = { origin: 'Embarque aqui?', destination: 'O destino é aqui?', saved: 'O lugar é aqui?' } as const;

type Lookup =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly result: ReverseGeocodeResult }
  | { readonly status: 'error'; readonly error: ApiError };

/**
 * Confirmação do PONTO no pino (N6 do `docs/plano-m3-m4.md`: pino com confirmação SEMPRE). Todo ponto vindo da busca, e o
 * "Escolher no mapa", passa por aqui: o pino fica no centro do mapa visível, o endereço no painel, o servidor diz o endereço daquele ponto (`geoPort.reverse`) e
 * só esse endereço confirmado vira origem/destino — nunca só a coordenada, nunca o texto da busca sem conferir.
 *
 * Mapa real (Mapbox, A6, 03/12/2026) como fundo: arrastar o mapa move o ponto (`PinPickerMap`).
 * As setas de 50 m continuam — alternativa acessível ao arrasto (WCAG 2.5.7), não um substituto
 * temporário dele.
 *
 * Ponto fora da área atendida (`inServiceArea: false`) não confirma: a pessoa vê o motivo antes de cotar.
 */
export function PinPicker({ field, initialPoint, startPlace, onConfirm, onCancel, onSignIn }: PinPickerProps) {
  const online = useNetworkStatus();
  const [panelHeight, setPanelHeight] = useState(0);

  const [point, setPoint] = useState<LatLng | undefined>(initialPoint);
  const [areaError, setAreaError] = useState<ApiError | undefined>(undefined);
  const [areaAttempt, setAreaAttempt] = useState(0);
  const [lookup, setLookup] = useState<Lookup>({ status: 'loading' });
  const [lookupAttempt, setLookupAttempt] = useState(0);

  // Sem ponto de partida: o centro DECLARADO da área atendida, do servidor (VT-01).
  useEffect(() => {
    if (point) return;
    let cancelled = false;
    setAreaError(undefined);
    geoPort.serviceArea().then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setAreaError(result.error);
        return;
      }
      // O centro DECLARADO da área (coluna `center_lat`/`center_lng`, migração 0045), nunca o meio da
      // caixa (bbox): no polígono real desta área o meio da caixa cai a 8,3 km do centro de Natal, em
      // zona rural, e o centroide do polígono a 7,0 km — medido, VT-01. Nenhum atalho geométrico
      // resolve; quem decide onde o mapa abre é o dono, pelo painel.
      setPoint({ lat: result.data.center.lat, lng: result.data.center.lng });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaAttempt]);

  // O endereço do ponto, sempre do servidor; o último toque nas setas é o que vale. A PRIMEIRA leitura sai na hora (não
  // há o que esperar); só as setas esperam a pessoa parar de tocar.
  const firstLookupDone = useRef(false);
  useEffect(() => {
    if (!point) return;
    let cancelled = false;
    setLookup({ status: 'loading' });
    const delay = firstLookupDone.current ? REVERSE_DEBOUNCE_MS : 0;
    firstLookupDone.current = true;
    const timer = setTimeout(async () => {
      const result = await geoPort.reverse(point);
      if (cancelled) return;
      setLookup(result.ok ? { status: 'ready', result: result.data } : { status: 'error', error: result.error });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [point, lookupAttempt]);

  // Android: o voltar físico sai do pino (volta para a busca), não da tela inteira.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });
    return () => subscription.remove();
  }, [onCancel]);

  function nudge(northM: number, eastM: number) {
    if (!point) return;
    setPoint(offsetByMeters(point, northM, eastM));
  }

  /** A pessoa arrastou o mapa de verdade (A6) — mesmo destino das setas: vira o novo ponto. */
  function handleUserPan(center: { latitude: number; longitude: number }) {
    setPoint({ lat: center.latitude, lng: center.longitude });
  }

  const ready = lookup.status === 'ready' ? lookup.result : undefined;
  const outsideArea = ready !== undefined && !ready.inServiceArea;
  const canConfirm = online && ready !== undefined && ready.inServiceArea;
  const problem = lookup.status === 'error' ? describeGeoProblem(lookup.error, 'pin') : areaError ? describeGeoProblem(areaError, 'pin') : undefined;

  const addressText = !point
    ? areaError
      ? 'Não conseguimos abrir o mapa.'
      : 'Abrindo o mapa…'
    : lookup.status === 'loading'
      ? 'Buscando o endereço deste ponto…'
      : ready
        ? ready.label
        : 'Endereço não encontrado.';

  const disabledReason = !online
    ? 'sem conexão'
    : outsideArea
      ? 'o ponto está fora da área atendida'
      : lookup.status === 'loading'
        ? 'buscando o endereço'
        : 'o endereço não foi encontrado';

  function handleConfirm() {
    if (!canConfirm || !ready) return;
    onConfirm(placeFromConfirmedPin(ready, startPlace));
  }

  function handleProblemAction() {
    if (!problem) return;
    if (problem.action === 'sign_in') {
      onSignIn();
      return;
    }
    if (areaError) setAreaAttempt((value) => value + 1);
    else setLookupAttempt((value) => value + 1);
  }

  const mapLabel = `Mapa com o ${MAP_NAME[field]} marcado no centro. ${addressText}`;

  return (
    <AppShell padded={false} testID="pin-screen">
      <MapFrame
        mapAccessibilityLabel={mapLabel}
        mapBackground={
          // O mapa termina onde o painel começa: assim o centro DELE (o ponto que o servidor lê) é o centro do que se vê.
          <View style={[styles.map, { bottom: Math.max(0, panelHeight - MAP_UNDER_PANEL) }]} testID="pin-map">
            <PinPickerMap
              center={point ? { latitude: point.lat, longitude: point.lng } : undefined}
              onUserPan={handleUserPan}
              coveredBottom={MAP_UNDER_PANEL}
              testID="pin-map-mapbox"
            />
            <View style={styles.markerLayer} pointerEvents="none">
              {/* O pé do ícone fica no centro exato do mapa. */}
              <View style={footAtCenter(field === 'origin' ? 'passenger' : 'destination')}>
                <RideMapMarker kind={field === 'origin' ? 'passenger' : 'destination'} />
              </View>
            </View>
          </View>
        }
        topContent={
          <>
            <View style={styles.bar}>
              <GlassIconButton onPress={onCancel} accessibilityLabel="Voltar" testID="pin-back">
                <ChevronLeft size={22} color={theme.role.textPrimary} strokeWidth={1.75} />
              </GlassIconButton>
            </View>
            <NetworkBanner testID="pin-network-banner" />
          </>
        }
        onPanelHeightChange={setPanelHeight}
        footer={
          <PrimaryButton
            flat
            label="Confirmar este local"
            onPress={handleConfirm}
            disabled={!canConfirm}
            accessibilityLabel={canConfirm ? `Confirmar este local: ${ready?.label ?? ''}` : `Confirmar este local, indisponível: ${disabledReason}`}
            testID="pin-confirm-button"
          />
        }
        testID="pin-frame"
      >
        <View style={styles.heading}>
          <Text style={styles.title} accessibilityRole="header">
            {QUESTION[field]}
          </Text>
          <Text style={styles.address} accessibilityLiveRegion="polite" testID="pin-address">
            {addressText}
          </Text>
        </View>

        {outsideArea ? (
          <InlineAlert
            tone="warning"
            title="Este ponto fica fora da área atendida."
            message="Por enquanto, atendemos só a Grande Natal. Escolha um ponto dentro da cidade."
            testID="pin-outside-area"
          />
        ) : null}

        {problem ? (
          <View style={styles.problem}>
            <InlineAlert tone="danger" title={problem.title} message={problem.description} testID={`pin-problem-${problem.key}`} />
            <LinkButton label={problem.actionLabel} onPress={handleProblemAction} role="button" align="flex-start" testID="pin-problem-action" />
          </View>
        ) : null}

        <View style={styles.nudgeRow}>
          <Text style={styles.hint}>Ajuste fino</Text>
          <NudgeButton label="Mover o ponto para a esquerda" icon={ArrowLeft} onPress={() => nudge(0, -NUDGE_STEP_M)} disabled={!point} testID="pin-nudge-left" />
          <NudgeButton label="Mover o ponto para cima" icon={ArrowUp} onPress={() => nudge(NUDGE_STEP_M, 0)} disabled={!point} testID="pin-nudge-up" />
          <NudgeButton label="Mover o ponto para baixo" icon={ArrowDown} onPress={() => nudge(-NUDGE_STEP_M, 0)} disabled={!point} testID="pin-nudge-down" />
          <NudgeButton label="Mover o ponto para a direita" icon={ArrowRight} onPress={() => nudge(0, NUDGE_STEP_M)} disabled={!point} testID="pin-nudge-right" />
        </View>
      </MapFrame>
    </AppShell>
  );
}

function NudgeButton({
  label,
  icon: Icon,
  onPress,
  disabled,
  testID,
}: {
  readonly label: string;
  readonly icon: typeof ArrowUp;
  readonly onPress: () => void;
  readonly disabled: boolean;
  readonly testID: string;
}) {
  return (
    <GlassIconButton onPress={onPress} accessibilityLabel={label} disabled={disabled} testID={testID}>
      <Icon size={18} color={disabled ? theme.role.textMuted : theme.role.textPrimary} strokeWidth={1.75} />
    </GlassIconButton>
  );
}

const styles = StyleSheet.create({
  map: { position: 'absolute', top: 0, left: 0, right: 0 },
  markerLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  bar: { flexDirection: 'row' },
  heading: { gap: theme.spacing['1'] },
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'heading') },
  address: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  problem: { gap: theme.spacing['1'] },
  nudgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing['1'] },
  hint: { flex: 1, color: theme.role.textMuted, ...textStyle('regular', 'small') },
});
