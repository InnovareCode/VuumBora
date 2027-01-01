import { useEffect, useMemo, useRef, useState } from 'react';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Briefcase, Home as HomeIcon, LocateFixed, Star } from 'lucide-react-native';
import type { Place } from '@vuumbora/domain';
import { GlassIconButton, AppShell, LinkButton, MockBadge, NetworkBanner, PrimaryButton, theme, textStyle, tokens, CRAMPED_WINDOW_HEIGHT, MapFrame } from '@vuumbora/ui';
import { HomeHeader } from '../../src/components/home/HomeHeader';
import { HomeMenuSheet } from '../../src/components/home/HomeMenuSheet';
import { GreetingRow } from '../../src/components/home/GreetingRow';
import { DestinationSearchBar } from '../../src/components/home/DestinationSearchBar';
import { LocationPermissionCard } from '../../src/components/home/LocationPermissionCard';
import { QuickAccessGrid, type QuickAccessItem } from '../../src/components/home/QuickAccessGrid';
import { RideRouteMap, type RideRoutePoint } from '../../src/components/ride/RideRouteMap';
import { useNearbyDrivers } from '../../src/geo/useNearbyDrivers';
import { useDevGeoParams } from '../../src/dev/devGeo';
import { seedResumableTrip } from '../../src/dev/useDevResumeSeed';
import { useAccountSummary } from '../../src/identity/useAccountSummary';
import { useSavedPlaces } from '../../src/places/useSavedPlaces';
import { useCurrentLocationPlace, useLocationStore } from '../../src/location/useLocationStore';
import { hasLiveRide } from '../../src/store/resumeGuard';
import { useRideRequestStore } from '../../src/store/useRideRequestStore';
import { useSession } from '../../src/session/SessionProvider';
import { AppUpdate } from '../../src/update/AppUpdate';

/**
 * P03 — Início do passageiro (`docs/fichas-de-tela/P03-inicio.md`, PP-9/PP-6/PP-2) na moldura
 * "mapa e painel" (`docs/layout-mapa-painel.md`, aprovada pelo dono em 30/12/2026): o mapa ocupa a
 * tela inteira; menu+busca+sino e os atalhos flutuam no topo (`MapFrame`/`HomeHeader`); o painel
 * flutuante embaixo mostra só a saudação, o embarque e "Escolher destino" — a pergunta "Para onde
 * vamos?" saiu do painel porque já é o placeholder da busca flutuante (ver `GreetingRow`).
 *
 * Fatia G6: o mapa mostra a POSIÇÃO DO APARELHO (`src/location`), com o nome que o servidor dá ao
 * ponto (`geoPort.reverse`) e o aviso de fora da área atendida. Sem posição (recusa, erro, aparelho
 * sem o módulo), nada é inventado: a P04 abre com a origem para digitar.
 */
export default function PassengerHomeScreen() {
  useDevGeoParams('reverse');
  const { devResume } = useLocalSearchParams<{ devResume?: string }>();

  const { mode: sessionMode } = useSession();
  const { state: account } = useAccountSummary();
  const passengerName = sessionMode === 'mock' ? 'Juliana' : account.status === 'ready' ? account.account.fullName.trim().split(/\s+/)[0] : undefined;
  const destination = useRideRequestStore((state) => state.destination);
  const setRoute = useRideRequestStore((state) => state.setRoute);
  const setDestination = useRideRequestStore((state) => state.setDestination);
  const resumeActiveTrip = useRideRequestStore((state) => state.resumeActiveTrip);

  const locationStatus = useLocationStore((state) => state.status);
  const placeStatus = useLocationStore((state) => state.placeStatus);
  const placeLabel = useLocationStore((state) => state.placeLabel);
  const inServiceArea = useLocationStore((state) => state.inServiceArea);
  const position = useLocationStore((state) => state.position);
  const ensureLocationStarted = useLocationStore((state) => state.ensureStarted);
  const requestLocationPermission = useLocationStore((state) => state.requestPermission);
  const relocate = useLocationStore((state) => state.relocate);
  const currentPlace = useCurrentLocationPlace();

  const [menuVisible, setMenuVisible] = useState(false);
  const focused = useIsFocused();
  const [panelHeight, setPanelHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);

  useEffect(() => {
    ensureLocationStarted();
  }, [ensureLocationStarted]);

  // `GET /v1/trips/current` (M5 §9) — se o passageiro abre o app (ou volta pra Home) com uma
  // corrida NÃO terminal ainda viva no servidor, reabre direto na tela certa em vez de deixar a
  // pessoa achar que precisa pedir de novo. `hasCheckedResume` garante só UMA consulta por
  // montagem desta tela (não a cada re-render). `?devResume=1` (só `__DEV__`) semeia essa corrida
  // no mock ANTES da consulta — ver `useDevResumeSeed.ts`.
  const hasCheckedResume = useRef(false);
  useEffect(() => {
    if (hasCheckedResume.current) return;
    hasCheckedResume.current = true;
    if (hasLiveRide(useRideRequestStore.getState().phase)) {
      router.replace('/corrida');
      return;
    }
    async function run() {
      if (__DEV__ && devResume === '1') await seedResumableTrip();
      const resumed = await resumeActiveTrip();
      if (resumed) router.replace('/corrida');
    }
    void run();
  }, [devResume, resumeActiveTrip]);

  /**
   * Atalho com lugar salvo: com a posição do aparelho, o trajeto já está completo e vai direto para a P05 (ficha §6).
   * Sem posição, o destino fica escolhido e a P04 abre pedindo só a origem.
   */
  function goToSavedPlace(place: Place) {
    if (currentPlace) {
      setRoute(currentPlace, place);
      router.push('/categoria');
      return;
    }
    setDestination(place);
    router.push('/destino');
  }

  const cramped = useWindowDimensions().height < CRAMPED_WINDOW_HEIGHT;
  const saved = useSavedPlaces();
  const savedPlace = (kind: 'home' | 'work') => saved.places.find((item) => item.kind === kind)?.place;
  /** Com o lugar salvo, pede a corrida; sem ele, salva. Lista que não carregou abre a tela dela, que explica e tenta de novo. */
  function shortcut(kind: 'home' | 'work', label: string) {
    const place = savedPlace(kind);
    if (place) return { label, onPress: () => goToSavedPlace(place) };
    const href = saved.status === 'ready' ? (`/lugares?salvar=${kind}` as const) : ('/lugares' as const);
    return { label, accessibilityLabel: `Salvar o endereço: ${label}`, onPress: () => router.push(href) };
  }

  const quickAccessItems: readonly QuickAccessItem[] = [
    {
      key: 'casa',
      ...shortcut('home', 'Casa'),
      // Ícone na MESMA cor do texto (proposta aprovada 30/12/2026) — o amarelo é só do CTA.
      icon: <HomeIcon size={16} color={theme.role.textPrimary} strokeWidth={1.75} />,
    },
    {
      key: 'trabalho',
      ...shortcut('work', 'Trabalho'),
      icon: <Briefcase size={16} color={theme.role.textPrimary} strokeWidth={1.75} />,
    },
    {
      key: 'favoritos',
      label: 'Favoritos',
      icon: <Star size={16} color={theme.role.textPrimary} strokeWidth={1.75} />,
      // Com favoritos, a escolha é em "Para onde vamos?"; sem nenhum, é hora de salvar o primeiro.
      onPress: () => router.push(saved.places.some((item) => item.kind === 'favorite') ? '/destino' : '/lugares'),
    },
  ];

  const located = locationStatus === 'located';
  const needsPermission = locationStatus === 'needs_permission' || locationStatus === 'denied';
  const showLocate = located || locationStatus === 'error';

  const pins = useMemo<readonly RideRoutePoint[]>(() => {
    if (!located || !position) return [];
    return [{ id: 'me', coordinate: { latitude: position.lat, longitude: position.lng }, color: tokens.color.map.pickup, kind: 'passenger' }];
  }, [located, position]);

  const here = useMemo(() => (located && position ? { latitude: position.lat, longitude: position.lng } : undefined), [located, position]);
  const nearby = useNearbyDrivers(here, inServiceArea !== false);
  // Os carros primeiro: o avatar da pessoa fica por cima.
  const mapPoints = useMemo(() => (pins.length > 0 ? [...nearby, ...pins] : pins), [nearby, pins]);

  // O ponto da pessoa no centro do mapa VISÍVEL (entre os atalhos e o painel), não da tela: em 568 de altura o painel o cobria.
  const fitPadding = useMemo(
    () => ({ top: topHeight + theme.spacing['4'], bottom: panelHeight + theme.spacing['2'], left: 0, right: 0 }),
    [topHeight, panelHeight],
  );

  const mapDescription = located
    ? `Mapa. Você está em ${placeLabel ?? 'um ponto sem nome'}${inServiceArea === false ? ', fora da área atendida' : ''}.${nearby.length > 0 ? ' Há motoristas por perto.' : ''}`
    : 'Mapa de Natal.';

  // Linha de apoio do painel (ficha §2/§"Início"): o embarque, quando dá para saber — nunca um
  // endereço inventado. Sem localização ainda, convida a escolher o destino (é o que resolve).
  const supportLine =
    located && placeStatus === 'ready' && placeLabel
      ? `Embarque em ${placeLabel}`
      : located && placeStatus === 'loading'
        ? 'Buscando seu endereço de embarque…'
        : locationStatus === 'error'
          ? 'Não achamos sua localização. Escolha o destino para começar.'
          : 'Escolha seu destino para começar.';

  return (
    <AppShell padded={false} testID="home-screen">
      <MapFrame
        mapAccessibilityLabel={mapDescription}
        mapBackground={pins.length > 0 ? <RideRouteMap points={mapPoints} accessibilityLabel={mapDescription} testID="home-map-view" attributionOffsetBottom={panelHeight + 8} fitPadding={fitPadding} /> : null}
        onPanelHeightChange={setPanelHeight}
        onTopHeightChange={setTopHeight}
        mapFloatingControls={
          showLocate ? (
            <GlassIconButton onPress={relocate} accessibilityLabel="Centralizar no meu local" testID="home-locate-button">
              <LocateFixed size={18} color={theme.role.textPrimary} strokeWidth={2} />
            </GlassIconButton>
          ) : undefined
        }
        topContent={
          <>
            <HomeHeader onPressMenu={() => setMenuVisible(true)}>
              <DestinationSearchBar onPress={() => router.push('/destino')} destinationAddress={destination?.address} />
            </HomeHeader>
            {/* Com zoom de 200% os atalhos tomariam o lugar do painel; os mesmos lugares estão em "Para onde vamos?". */}
            {!cramped ? <QuickAccessGrid items={quickAccessItems} /> : null}
          </>
        }
        footer={<PrimaryButton flat label="Escolher destino" onPress={() => router.push('/destino')} testID="home-choose-destination-button" />}
        testID="home-frame"
      >
        <NetworkBanner testID="home-network-banner" />
        <AppUpdate visible={focused} canRestart={!menuVisible} />
        {sessionMode === 'mock' ? <MockBadge label="acesso simulado, sem autenticação real" testID="simulated-access-badge" /> : null}
        {locationStatus === 'error' ? (
          <View style={styles.retryRow}>
            <Text style={styles.retryHint}>Não achamos sua localização.</Text>
            <LinkButton label="Tentar de novo" onPress={relocate} role="button" align="flex-start" testID="home-location-retry" />
          </View>
        ) : null}
        <View accessibilityLiveRegion="polite">
          <GreetingRow passengerName={passengerName} example={sessionMode === 'mock'} supportLine={supportLine} />
          {located && placeStatus === 'ready' && inServiceArea === false ? (
            <Text style={styles.outsideArea} testID="home-outside-area">
              Fora da área atendida. Por enquanto, atendemos só a Grande Natal.
            </Text>
          ) : null}
        </View>
        {needsPermission ? (
          <LocationPermissionCard
            variant={locationStatus === 'denied' ? 'blocked' : 'ask'}
            onAllow={requestLocationPermission}
            onTypeAddress={() => router.push('/destino')}
            testID="location-permission-card"
          />
        ) : null}
      </MapFrame>

      <HomeMenuSheet
        visible={menuVisible}
        onClose={() => setMenuVisible(false)}
        onPressTrips={() => router.push('/historico')}
        onPressProfile={() => router.push('/perfil')}
        onPressSettings={() => router.push('/configuracoes')}
        onPressHelp={() => router.push('/ajuda')}
        testID="home-menu"
      />
    </AppShell>
  );
}

const styles = StyleSheet.create({
  retryRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'], flexWrap: 'wrap' },
  retryHint: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  outsideArea: { color: theme.role.warning, ...textStyle('medium', 'caption'), marginTop: theme.spacing['1'] },
});
