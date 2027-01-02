import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, StyleSheet, TextInput as RNTextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { LocateFixed, Map as MapIcon } from 'lucide-react-native';
import type { Place } from '@vuumbora/domain';
import type { GeoSearchResult, LatLng } from '@vuumbora/api-client/passenger';
import {
  ListRow,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  PrimaryButton,
  SectionHeader,
  theme,
  useNetworkStatus,
} from '@vuumbora/ui';
import { AddressResults } from '../../src/components/destination/AddressResults';
import { PinPicker } from '../../src/components/destination/PinPicker';
import { PlaceRow } from '../../src/components/destination/PlaceRow';
import { RouteInputCard } from '../../src/components/destination/RouteInputCard';
import { SEARCH_MAX_LENGTH, useAddressSearch } from '../../src/destination/useAddressSearch';
import { useDevGeoParams } from '../../src/dev/devGeo';
import { geoMode } from '../../src/geo/geoClient';
import { CURRENT_LOCATION_LABEL, placeFromSearchResult, placePoint } from '../../src/geo/geoFormat';
import { isLocationPending, type LocationStatus, useCurrentLocationPlace, useLocationStore } from '../../src/location/useLocationStore';
import { isSamePlace, pickRecentPlaces } from '../../src/places/recentPlacesStore';
import { useRecentPlaces } from '../../src/places/useRecentPlaces';
import { useSavedPlaces } from '../../src/places/useSavedPlaces';
import { useSession } from '../../src/session/SessionProvider';
import { useRideRequestStore } from '../../src/store/useRideRequestStore';

type ActiveField = 'origin' | 'destination';
type OriginMode = 'current' | 'custom';

interface PinRequest {
  readonly field: ActiveField;
  readonly initialPoint?: LatLng | undefined;
  readonly startPlace?: Place | undefined;
}

/** Por que a posição não veio, na própria linha "Usar minha localização atual". */
const LOCATION_PROBLEM: Partial<Record<LocationStatus, string>> = {
  denied: 'Libere a localização para o VuumBora nas configurações do celular.',
  error: 'Não achamos sua localização. Toque para tentar de novo.',
};

/**
 * P04 — Para onde vamos? (`docs/fichas-de-tela/P04-origem-e-destino.md`).
 *
 * Fatia G6 (N6 do `docs/plano-m3-m4.md`):
 * - a busca é PELO SERVIDOR (`useAddressSearch` → `geoPort.search`, pontos próprios primeiro);
 * - **todo ponto da busca passa pelo pino** (`PinPicker`): o servidor diz o endereço do ponto (`reverse`) e só esse
 *   endereço confirmado vira origem/destino. Isso muda a regra da ficha §2 ("tocar num resultado vai direto para a P05"):
 *   agora vai para a confirmação do pino, e dela para a P05. Lugares salvos e recentes já foram confirmados e seguem direto;
 * - "Escolher no mapa" existe SEMPRE (inclusive sem resultado e com erro de busca): é o caminho quando a busca não acha;
 * - a origem padrão é a POSIÇÃO DO APARELHO (`src/location`). Sem posição (recusa, erro, aparelho sem o módulo), a origem
 *   abre como campo vazio com o foco nela (ficha §5, "Permissão negada").
 */
export default function DestinationScreen() {
  const { devPino, devBusca } = useLocalSearchParams<{ devPino?: string; devBusca?: string }>();
  useDevGeoParams(devPino ? 'reverse' : 'search');

  const { signOut } = useSession();
  const storeOrigin = useRideRequestStore((state) => state.origin);
  const storeDestination = useRideRequestStore((state) => state.destination);
  const setRoute = useRideRequestStore((state) => state.setRoute);

  const locationStatus = useLocationStore((state) => state.status);
  const position = useLocationStore((state) => state.position);
  const relocate = useLocationStore((state) => state.relocate);
  const ensureLocationStarted = useLocationStore((state) => state.ensureStarted);
  const currentPlace = useCurrentLocationPlace();

  const online = useNetworkStatus();
  const originInputRef = useRef<ComponentRef<typeof RNTextInput>>(null);

  const storeOriginIsCustom = storeOrigin !== undefined && storeOrigin.label !== CURRENT_LOCATION_LABEL;
  const [originMode, setOriginMode] = useState<OriginMode>(() =>
    storeOriginIsCustom || !(locationStatus === 'located' || isLocationPending(locationStatus)) ? 'custom' : 'current',
  );
  const [customOrigin, setCustomOrigin] = useState<Place | undefined>(storeOriginIsCustom ? storeOrigin : undefined);
  const [originQuery, setOriginQuery] = useState(storeOriginIsCustom ? (storeOrigin?.address ?? '') : '');

  const [destinationPlace, setDestinationPlace] = useState<Place | undefined>(storeDestination);
  const [destinationQuery, setDestinationQuery] = useState(() => (__DEV__ && typeof devBusca === 'string' ? devBusca.slice(0, SEARCH_MAX_LENGTH) : (storeDestination?.address ?? '')));

  const [activeField, setActiveField] = useState<ActiveField>('destination');
  /** Confirmados agora nesta tela, ainda sem corrida: vêm antes dos do histórico. */
  const [justConfirmed, setJustConfirmed] = useState<readonly Place[]>([]);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [pin, setPin] = useState<PinRequest | null>(null);

  const originPlace = originMode === 'current' ? currentPlace : customOrigin;

  useEffect(() => {
    ensureLocationStarted();
  }, [ensureLocationStarted]);

  // A posição não veio (recusa, erro, sem módulo, pré-permissão ainda não respondida): a origem vira campo vazio com o
  // foco nela (ficha §5), em vez de ficar presa em "procurando". Vale também ao ABRIR a tela já sem posição.
  const originNeedsTyping = originMode === 'custom' && customOrigin === undefined && originQuery === '';
  useEffect(() => {
    if (originMode === 'current') {
      if (locationStatus === 'located' || isLocationPending(locationStatus)) return;
      setOriginMode('custom');
    } else if (!originNeedsTyping) {
      return;
    }
    setActiveField('origin');
    requestAnimationFrame(() => originInputRef.current?.focus());
    // Só quando a posição muda de estado (ou ao montar): não roubar o foco de quem já está digitando.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationStatus]);

  // Só `__DEV__` (`?devPino=destino|origem`): abre direto no pino, para a captura de tela — uma vez, depois de a
  // leitura da posição terminar (o pino parte da posição, se houver).
  const devPinOpened = useRef(false);
  useEffect(() => {
    if (!__DEV__ || devPinOpened.current || (devPino !== 'destino' && devPino !== 'origem') || isLocationPending(locationStatus)) return;
    devPinOpened.current = true;
    setPin({ field: devPino === 'origem' ? 'origin' : 'destination', initialPoint: position ? { lat: position.lat, lng: position.lng } : undefined });
  }, [devPino, locationStatus, position]);

  // Native só: o web (react-native-web) não dispara keyboardDidShow/Hide.
  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const activeQuery = activeField === 'origin' ? (originMode === 'custom' ? originQuery : '') : destinationQuery;
  const activePlace = activeField === 'origin' ? originPlace : destinationPlace;
  // Reabrir a tela com o lugar JÁ escolhido preenche o campo com o endereço — isso não é uma busca nova.
  const isUnmodifiedSelection = Boolean(activePlace) && activeQuery === activePlace?.address;

  const search = useAddressSearch(activeQuery, {
    enabled: !isUnmodifiedSelection,
    online,
    ...(position ? { nearLat: position.lat, nearLng: position.lng } : {}),
  });
  const showingSaved = activeQuery.trim().length === 0 || isUnmodifiedSelection;

  function handleChangeOriginQuery(text: string) {
    setOriginQuery(text);
    setCustomOrigin(undefined);
  }

  function handleChangeDestinationQuery(text: string) {
    setDestinationQuery(text);
    setDestinationPlace(undefined);
  }

  function handlePressLockedOrigin() {
    setOriginMode('custom');
    setOriginQuery('');
    setCustomOrigin(undefined);
    setActiveField('origin');
  }

  /** Volta a origem para a posição do aparelho, com leitura nova. O destino igual a ela (depois de trocar os dois) sai do campo. */
  function handleUseCurrentLocation() {
    Keyboard.dismiss();
    setOriginMode('current');
    setCustomOrigin(undefined);
    setOriginQuery('');
    if (destinationPlace?.label === CURRENT_LOCATION_LABEL) {
      setDestinationPlace(undefined);
      setDestinationQuery('');
    }
    setActiveField('destination');
    relocate();
  }

  /** Lugar já confirmado (salvo, recente ou saído do pino) no campo ativo. */
  const applyConfirmedPlace = useCallback(
    (field: ActiveField, place: Place) => {
      setJustConfirmed((prev) => [place, ...prev]);
      if (field === 'origin') {
        setOriginMode('custom');
        setCustomOrigin(place);
        setOriginQuery(place.address);
        setActiveField('destination');
        // Origem editada por último: segue pelo "Confirmar" (ficha §2), não direto.
        return;
      }
      setDestinationPlace(place);
      setDestinationQuery(place.address);
      // Ficha §2: com a origem já resolvida, escolher o destino segue direto para a P05 (`push`: o balão de origem da
      // P05 volta para cá).
      if (originPlace) {
        setRoute(originPlace, place);
        router.push('/categoria');
      }
    },
    [originPlace, setRoute],
  );

  function handlePickSaved(place: Place) {
    applyConfirmedPlace(activeField, place);
  }

  function handlePickResult(result: GeoSearchResult) {
    Keyboard.dismiss();
    setPin({ field: activeField, initialPoint: { lat: result.lat, lng: result.lng }, startPlace: placeFromSearchResult(result) });
  }

  function handleChooseOnMap() {
    Keyboard.dismiss();
    const fromField = activePlace ? placePoint(activePlace) : undefined;
    const fromDevice = position ? { lat: position.lat, lng: position.lng } : undefined;
    setPin({ field: activeField, initialPoint: fromField ?? fromDevice });
  }

  function handleSwap() {
    const nextOrigin = destinationPlace;
    const nextOriginQuery = destinationQuery;
    const nextDestination = originPlace;
    setOriginMode('custom');
    setCustomOrigin(nextOrigin);
    setOriginQuery(nextOriginQuery);
    setDestinationPlace(nextDestination);
    setDestinationQuery(nextDestination?.address ?? '');
    setActiveField(nextOrigin ? 'destination' : 'origin');
  }

  const canConfirm = Boolean(originPlace && destinationPlace);

  function handleConfirm() {
    if (!originPlace || !destinationPlace) return;
    setRoute(originPlace, destinationPlace);
    router.push('/categoria');
  }

  const handlePinConfirm = useCallback(
    (place: Place) => {
      const field = pin?.field ?? 'destination';
      setPin(null);
      applyConfirmedPlace(field, place);
    },
    [pin, applyConfirmedPlace],
  );
  const handlePinCancel = useCallback(() => setPin(null), []);

  const { places: savedPlaces } = useSavedPlaces();
  const visited = useRecentPlaces();
  // Fora da lista: o lugar que já está no outro campo (não se vai de um lugar a ele mesmo) e os salvos, que têm linha própria.
  const otherPlace = activeField === 'origin' ? destinationPlace : originPlace;
  const savedToShow = useMemo(
    () => savedPlaces.filter(({ place }) => !otherPlace || !isSamePlace(place, otherPlace)),
    [savedPlaces, otherPlace],
  );
  const recentPlaces = useMemo(
    () => pickRecentPlaces([...justConfirmed, ...visited], [...savedPlaces.map(({ place }) => place), ...(otherPlace ? [otherPlace] : [])]),
    [justConfirmed, visited, savedPlaces, otherPlace],
  );

  if (pin) {
    return (
      <PinPicker
        field={pin.field}
        initialPoint={pin.initialPoint}
        startPlace={pin.startPlace}
        onConfirm={handlePinConfirm}
        onCancel={handlePinCancel}
        onSignIn={() => void signOut()}
      />
    );
  }

  const lockedOriginText = currentPlace ? CURRENT_LOCATION_LABEL : 'Procurando sua localização…';

  return (
    <PanelScreen
      title="Para onde vamos?"
      onBack={() => router.back()}
      compact={keyboardVisible}
      top={
        <>
          <NetworkBanner testID="destination-network-banner" />
          <RouteInputCard
            testID="route-input-card"
            origin={{
              value: originMode === 'custom' ? originQuery : lockedOriginText,
              placeholder: 'De onde você vai sair?',
              onChangeText: handleChangeOriginQuery,
              onFocus: () => setActiveField('origin'),
              editable: originMode === 'custom',
              onPressLocked: handlePressLockedOrigin,
              inputRef: originInputRef,
              maxLength: SEARCH_MAX_LENGTH,
            }}
            destination={{
              value: destinationQuery,
              placeholder: 'Para onde você vai?',
              onChangeText: handleChangeDestinationQuery,
              onFocus: () => setActiveField('destination'),
              maxLength: SEARCH_MAX_LENGTH,
            }}
            onSwap={handleSwap}
          />
        </>
      }
      footer={
        canConfirm && !keyboardVisible ? (
          <PrimaryButton
            flat
            label="Confirmar"
            onPress={handleConfirm}
            accessibilityLabel="Confirmar origem e destino"
            testID="confirm-destination-button"
          />
        ) : undefined
      }
      testID="destination-screen"
    >
        {activeField === 'origin' && originMode === 'custom' && locationStatus !== 'unavailable' ? (
          <ListRow
            bare
            icon={<LocateFixed size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Usar minha localização atual"
            {...(LOCATION_PROBLEM[locationStatus] ? { value: LOCATION_PROBLEM[locationStatus], valueLines: 3 } : {})}
            onPress={handleUseCurrentLocation}
            accessibilityLabel="Usar minha localização atual como origem"
            testID="use-current-location-row"
          />
        ) : null}

        {/* N6: o pino está SEMPRE disponível, inclusive quando a busca não acha ou falha. */}
        <ListRow
          bare
          icon={<MapIcon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Escolher no mapa"
          onPress={handleChooseOnMap}
          accessibilityLabel={`Escolher ${activeField === 'origin' ? 'a origem' : 'o destino'} no mapa`}
          testID="choose-on-map-row"
        />

        {showingSaved ? null : (
          <AddressResults
            search={search}
            purpose={activeField === 'origin' ? 'origem' : 'destino'}
            onPick={handlePickResult}
            onChooseOnMap={handleChooseOnMap}
            onSignIn={() => void signOut()}
          />
        )}

        {/* Ficha §5: com a busca vazia, ou com erro de busca, os lugares salvos e recentes continuam. */}
        {showingSaved || search.status === 'error' || search.status === 'offline' ? (
          <>
            {recentPlaces.length > 0 ? (
              <View style={styles.listSection}>
                <SectionHeader title="Últimos lugares" testID="recent-section-header" />
                <PanelGroup>
                {recentPlaces.map((place) => (
                  <PlaceRow key={`recent-${place.point.latitude},${place.point.longitude}`} recent place={place} onPress={handlePickSaved} testID="recent-place-row" />
                ))}
                </PanelGroup>
              </View>
            ) : null}

            {savedToShow.length > 0 ? (
              <View style={styles.listSection}>
                <SectionHeader title="Lugares salvos" mock={geoMode === 'mock'} mockLabel="endereços de exemplo" testID="saved-section-header" />
                <PanelGroup>
                {savedToShow.map(({ id, kind, place }) => (
                  <PlaceRow key={id} kind={kind} place={place} onPress={handlePickSaved} testID={`saved-place-${place.label}`} />
                ))}
                </PanelGroup>
              </View>
            ) : null}
          </>
        ) : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  listSection: { gap: theme.spacing['1'] },
});
