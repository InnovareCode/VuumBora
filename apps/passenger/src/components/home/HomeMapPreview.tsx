import { memo, useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { LocateFixed, MapPin, MapPinOff } from 'lucide-react-native';
import { LinkButton, focusRingStyle, theme, textStyle, tokens, useKeyboardFocusRing } from '@vuumbora/ui';
import type { DevicePosition, LocationStatus, PlaceLookupStatus } from '../../location/useLocationStore';
import { RideRouteMap, type RideRoutePoint } from '../ride/RideRouteMap';
import { LocationPermissionCard } from './LocationPermissionCard';

// Mesmo corte do `AppShell` (`layout.screenPaddingCompact` abaixo de 375pt) — o sangramento
// horizontal precisa cancelar EXATAMENTE o padding que o `AppShell` aplicou (G-09).
const COMPACT_WIDTH_BREAKPOINT = 375;
const LOCATE_FOCUS_RING = focusRingStyle('outside', theme.layout.touchTarget / 2);

export interface HomeMapPreviewProps {
  readonly status: LocationStatus;
  readonly placeStatus: PlaceLookupStatus;
  /** Nome que o servidor deu à posição (`geoPort.reverse`). */
  readonly placeLabel?: string | undefined;
  readonly inServiceArea?: boolean | undefined;
  /** Coordenada real do aparelho (`src/location`) — centra o mapa e posiciona o ponto "você está aqui". */
  readonly position?: DevicePosition | undefined;
  readonly onAllowLocation: () => void;
  readonly onRelocate: () => void;
  readonly onTypeAddress: () => void;
  /**
   * Ficha P03 §2: "mapa sangrando até a borda e o pé" — cresce para ocupar a sobra vertical e perde a moldura de baixo.
   */
  readonly bleed?: boolean;
}

/**
 * Mapa real (Mapbox, `RideRouteMap`, A6) da P03. O que é real é a POSIÇÃO do aparelho (`src/location`) e o nome que
 * o servidor deu a ela — o próprio mapa também já é real (03/12/2026), não sobra nada pra rotular de ilustrativo.
 *
 * Estados (ficha P03 §5): procurando; localizado ("você está aqui" + endereço, com aviso se estiver fora da área
 * atendida); erro ("Não achamos sua localização" + "Tentar de novo"); pré-permissão e recusa (cartão no lugar do
 * mapa); indisponível (nativo sem `expo-location`). Sem posição, o mapa cai no "Mapa indisponível" do
 * `RideRouteMap` por trás do cartão/chip — nada é centrado num lugar inventado.
 *
 * Os botões de zoom saíram: não serviam pra nada sobre uma ilustração (G-19); sobre o mapa real continuam de fora
 * porque o próprio SDK já responde a gesto de pinça.
 */
export const HomeMapPreview = memo(function HomeMapPreview({
  status,
  placeStatus,
  placeLabel,
  inServiceArea,
  position,
  onAllowLocation,
  onRelocate,
  onTypeAddress,
  bleed = false,
}: HomeMapPreviewProps) {
  const { width } = useWindowDimensions();
  const bleedMargin = width < COMPACT_WIDTH_BREAKPOINT ? theme.layout.screenPaddingCompact : theme.layout.screenPadding;
  const { focusVisible, focusProps } = useKeyboardFocusRing();

  const needsPermission = status === 'needs_permission' || status === 'denied';
  const located = status === 'located';
  const showLocate = located || status === 'error';

  const mapDescription = located
    ? `Mapa. Você está em ${placeLabel ?? 'um ponto sem nome'}${inServiceArea === false ? ', fora da área atendida' : ''}.`
    : 'Mapa de Natal.';

  const pins = useMemo<readonly RideRoutePoint[]>(() => {
    if (!located || !position) return [];
    return [{ id: 'me', coordinate: { latitude: position.lat, longitude: position.lng }, color: tokens.color.map.userLocation }];
  }, [located, position]);

  return (
    <View
      style={[styles.root, bleed && [styles.rootBleed, { marginHorizontal: -bleedMargin, marginBottom: -bleedMargin }]]}
      testID="home-map"
    >
      {/* Sem posição do aparelho não há o que mostrar, e um mapa do Mapbox SEM ponto nenhum não fica
          "quase vazio": fica o oceano em [0, 0] com a logo por cima — foi o que esta tela passou a
          exibir quando a pessoa NEGA a localização (medido em 03/12/2026, 390x844: canvas de 388x468,
          zero marcadores). Além de feio, é uma carga de mapa cobrada para não mostrar nada. A decisão
          fica AQUI, e não dentro do `RideRouteMap`: lá o mapa também serve a telas que recebem os
          pontos depois do primeiro render (a P05 é assim), e gatear a criação por "tem conteúdo"
          quebra justamente essas — medido, não suposto. */}
      {pins.length > 0 ? (
        <View style={StyleSheet.absoluteFill}>
          <RideRouteMap points={pins} accessibilityLabel={mapDescription} testID="home-map-view" />
        </View>
      ) : null}

      {needsPermission ? (
        <View style={styles.permissionLayer}>
          <LocationPermissionCard
            variant={status === 'denied' ? 'blocked' : 'ask'}
            onAllow={onAllowLocation}
            onTypeAddress={onTypeAddress}
            testID="location-permission-card"
          />
        </View>
      ) : (
        <View style={styles.statusChip} testID="home-location-chip">
          <LocationChipContent
            status={status}
            placeStatus={placeStatus}
            placeLabel={placeLabel}
            inServiceArea={inServiceArea}
            onRelocate={onRelocate}
          />
        </View>
      )}

      {showLocate ? (
        <View style={styles.bottomRow} pointerEvents="box-none">
          <Pressable
            {...focusProps}
            onPress={onRelocate}
            accessibilityRole="button"
            accessibilityLabel="Centralizar no meu local"
            style={[styles.controlButton, focusVisible && LOCATE_FOCUS_RING]}
            testID="home-locate-button"
          >
            <LocateFixed size={18} color={theme.role.textPrimary} strokeWidth={2} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
});

function LocationChipContent({
  status,
  placeStatus,
  placeLabel,
  inServiceArea,
  onRelocate,
}: Pick<HomeMapPreviewProps, 'status' | 'placeStatus' | 'placeLabel' | 'inServiceArea' | 'onRelocate'>) {
  if (status === 'located') {
    const title = placeStatus === 'ready' && placeLabel ? placeLabel : 'Você está aqui';
    return (
      <View style={styles.chipRow} accessibilityLiveRegion="polite">
        <MapPin size={14} color={theme.role.textSecondary} strokeWidth={2} style={styles.chipIcon} />
        <View style={styles.chipTextBlock}>
          <Text style={styles.chipTitle} numberOfLines={2}>
            {title}
          </Text>
          {placeStatus === 'loading' ? <Text style={styles.chipSupport}>Buscando o endereço…</Text> : null}
          {placeStatus === 'ready' && inServiceArea === false ? (
            <Text style={styles.chipWarning} testID="home-outside-area">
              Fora da área atendida. Por enquanto, atendemos só a Grande Natal.
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  if (status === 'error') {
    return (
      <View style={styles.chipColumn} accessibilityLiveRegion="polite">
        <View style={styles.chipRow}>
          <MapPinOff size={14} color={theme.role.textSecondary} strokeWidth={2} style={styles.chipIcon} />
          <Text style={[styles.chipTitle, styles.chipTextBlock]}>Não achamos sua localização.</Text>
        </View>
        <LinkButton label="Tentar de novo" onPress={onRelocate} role="button" align="flex-start" testID="home-location-retry" />
      </View>
    );
  }

  if (status === 'unavailable') {
    return (
      <View style={styles.chipRow}>
        <MapPinOff size={14} color={theme.role.textSecondary} strokeWidth={2} style={styles.chipIcon} />
        <Text style={[styles.chipSupport, styles.chipTextBlock]}>Localização indisponível neste aparelho. Digite o endereço de partida.</Text>
      </View>
    );
  }

  // idle, checking, locating
  return (
    <View style={styles.chipRow} accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color={theme.role.textSecondary} />
      <Text style={[styles.chipSupport, styles.chipTextBlock]}>Procurando sua localização…</Text>
    </View>
  );
}

const MAP_HEIGHT = 260;

const styles = StyleSheet.create({
  root: {
    height: MAP_HEIGHT,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.role.surfaceElevated,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: theme.role.border,
  },
  // Sangramento (ficha P03 §2): some a moldura de baixo e os cantos de baixo, e cresce para ocupar a sobra vertical —
  // mas nunca abaixo de `MAP_HEIGHT` (320×568, onde não há sobra para crescer).
  rootBleed: {
    height: undefined,
    flex: 1,
    minHeight: MAP_HEIGHT,
    borderBottomWidth: 0,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  permissionLayer: {
    position: 'absolute',
    top: theme.spacing['3'],
    left: theme.spacing['3'],
    right: theme.spacing['3'],
  },
  // Chip translúcido sobre o mapa (`glassOnMap`, opaco, sem blur — direção de arte §5).
  statusChip: {
    position: 'absolute',
    top: theme.spacing['3'],
    left: theme.spacing['3'],
    right: theme.spacing['3'],
    backgroundColor: theme.role.glassOnMap,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.role.border,
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: theme.spacing['2'],
  },
  chipRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['2'] },
  chipColumn: { gap: theme.spacing['1'] },
  chipIcon: { marginTop: 2 },
  chipTextBlock: { flex: 1, gap: 2 },
  chipTitle: { color: theme.role.textPrimary, ...textStyle('medium', 'small') },
  chipSupport: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  chipWarning: { color: theme.role.warning, ...textStyle('medium', 'caption') },
  bottomRow: {
    position: 'absolute',
    left: theme.spacing['3'],
    right: theme.spacing['3'],
    bottom: theme.spacing['3'],
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
  },
  controlButton: {
    width: theme.layout.touchTarget,
    height: theme.layout.touchTarget,
    borderRadius: theme.layout.touchTarget / 2,
    backgroundColor: theme.role.glassOnMap,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.role.border,
  },
});
