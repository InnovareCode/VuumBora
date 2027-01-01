import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Keyboard, Platform, StyleSheet, Text, TextInput as RNTextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { uuid } from 'expo';
import { Briefcase, Home as HomeIcon, Map as MapIcon, MapPin, Star, Trash2 } from 'lucide-react-native';
import type { Place } from '@vuumbora/domain';
import type { ApiError } from '@vuumbora/api-client';
import { SAVED_PLACE_NAME_MAX_LENGTH, SAVED_PLACES_MAX, type GeoSearchResult, type LatLng, type SavedPlace, type SavedPlaceKind } from '@vuumbora/api-client/passenger';
import {
  ConfirmDialog,
  InlineAlert,
  LinkButton,
  ListRow,
  LoadingSkeleton,
  NetworkBanner,
  PanelGroup,
  PanelScreen,
  PrimaryButton,
  SectionHeader,
  TextInput,
  Toast,
  theme,
  textStyle,
  useNetworkStatus,
} from '@vuumbora/ui';
import { AddressResults } from '../../src/components/destination/AddressResults';
import { PinPicker } from '../../src/components/destination/PinPicker';
import { SEARCH_MAX_LENGTH, useAddressSearch } from '../../src/destination/useAddressSearch';
import { placeFromSearchResult, placePoint } from '../../src/geo/geoFormat';
import { useLocationStore } from '../../src/location/useLocationStore';
import { useSavedPlaces } from '../../src/places/useSavedPlaces';
import { useSession } from '../../src/session/SessionProvider';

const TEXT: Readonly<Record<SavedPlaceKind, { readonly name: string; readonly title: string; readonly empty: string }>> = {
  home: { name: 'Casa', title: 'Endereço de casa', empty: 'Adicionar o endereço de casa' },
  work: { name: 'Trabalho', title: 'Endereço do trabalho', empty: 'Adicionar o endereço do trabalho' },
  favorite: { name: '', title: 'Novo lugar', empty: '' },
};

const ICON = { home: HomeIcon, work: Briefcase, favorite: Star } as const;
const rowIcon = (kind: SavedPlaceKind) => {
  const Icon = ICON[kind];
  return <Icon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
};

/** O que está sendo salvo. Sem `place`, a pessoa ainda escolhe o endereço. */
interface Draft {
  readonly id: string;
  readonly kind: SavedPlaceKind;
  readonly name: string;
  readonly place?: Place;
  /** Já existe no servidor: dá para apagar. */
  readonly existing: boolean;
}

const newDraft = (kind: SavedPlaceKind): Draft => ({ id: uuid.v4(), kind, name: TEXT[kind].name, existing: false });

function problemText(error: ApiError): string {
  if (error.kind === 'conflict') return `Você já salvou ${SAVED_PLACES_MAX} lugares. Apague um para salvar outro.`;
  if (error.kind === 'network') return 'Sem conexão. Confira a internet e tente de novo.';
  return 'Não foi possível salvar agora. Tente de novo.';
}

/**
 * Lugares salvos: casa, trabalho e favoritos. A lista, a busca do endereço (a mesma de "Para onde vamos?", com o ponto
 * sempre confirmado no mapa) e a edição vivem nesta rota. `?salvar=home|work` abre direto na busca (atalhos do início) e,
 * salvo, volta para de onde veio.
 */
export default function SavedPlacesScreen() {
  const { salvar } = useLocalSearchParams<{ salvar?: string }>();
  const direct = salvar === 'home' || salvar === 'work' ? salvar : undefined;
  const { signOut } = useSession();
  const { status, places, load, save, remove } = useSavedPlaces();
  const online = useNetworkStatus();
  const position = useLocationStore((state) => state.position);

  const [draft, setDraft] = useState<Draft | null>(() => (direct ? newDraft(direct) : null));
  const [picking, setPicking] = useState(direct !== undefined);
  const [query, setQuery] = useState('');
  const [pin, setPin] = useState<{ readonly initialPoint?: LatLng | undefined; readonly startPlace?: Place | undefined } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // O teclado já vem aberto na busca: ela é o único motivo desta etapa.
  const searchInput = useRef<ComponentRef<typeof RNTextInput>>(null);
  const searching = picking && pin === null;
  useEffect(() => {
    if (searching) requestAnimationFrame(() => searchInput.current?.focus());
  }, [searching]);

  const search = useAddressSearch(query, { enabled: picking, online, ...(position ? { nearLat: position.lat, nearLng: position.lng } : {}) });

  function open(next: Draft) {
    setDraft(next);
    setQuery('');
    setProblem(null);
    setPicking(next.place === undefined);
  }

  const handleBack = useCallback(() => {
    setProblem(null);
    if (picking && draft?.place) return setPicking(false);
    if (draft && !direct) {
      setPicking(false);
      return setDraft(null);
    }
    router.back();
  }, [picking, draft, direct]);

  // Android: o voltar do aparelho anda um passo dentro da rota, como a seta. No mapa quem trata é o próprio `PinPicker`.
  useEffect(() => {
    if (Platform.OS !== 'android' || !draft || pin) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => subscription.remove();
  }, [draft, pin, handleBack]);

  async function submit(target: Draft, place: Place) {
    const name = target.name.trim();
    if (busy || !name) return;
    setBusy(true);
    setProblem(null);
    const result = await save({ id: target.id, kind: target.kind, place: { ...place, label: name } });
    setBusy(false);
    if (!result.ok) return setProblem(problemText(result.error));
    if (direct) return router.back();
    setDraft(null);
    setToast(`${name} salvo.`);
  }

  function handlePinConfirm(place: Place) {
    if (!draft) return;
    const next = { ...draft, place };
    setPin(null);
    setPicking(false);
    setDraft(next);
    // Casa e trabalho já têm nome: confirmou no mapa, está salvo. Favorito ainda pede o nome.
    if (draft.kind !== 'favorite') void submit(next, place);
  }

  async function handleDelete() {
    if (!draft || busy) return;
    setBusy(true);
    const result = await remove(draft.id);
    setBusy(false);
    setConfirmDelete(false);
    if (!result.ok) return setProblem('Não foi possível apagar agora. Tente de novo.');
    setToast(`${draft.name} apagado.`);
    setDraft(null);
  }

  function handleChooseOnMap() {
    Keyboard.dismiss();
    setPin({ initialPoint: draft?.place ? placePoint(draft.place) : position ? { lat: position.lat, lng: position.lng } : undefined });
  }

  function handlePickResult(result: GeoSearchResult) {
    Keyboard.dismiss();
    setPin({ initialPoint: { lat: result.lat, lng: result.lng }, startPlace: placeFromSearchResult(result) });
  }

  if (draft && pin) {
    return <PinPicker field="saved" initialPoint={pin.initialPoint} startPlace={pin.startPlace} onConfirm={handlePinConfirm} onCancel={() => setPin(null)} onSignIn={() => void signOut()} />;
  }

  if (draft && picking) {
    return (
      <PanelScreen
        title={TEXT[draft.kind].title}
        onBack={handleBack}
        top={
          <>
            <NetworkBanner testID="saved-places-network-banner" />
            <TextInput
              label="Endereço"
              value={query}
              onChangeText={setQuery}
              placeholder="Rua, número ou lugar"
              maxLength={SEARCH_MAX_LENGTH}
              inputRef={searchInput}
              testID="saved-place-search-input"
            />
          </>
        }
        testID="saved-place-search-screen"
      >
        <ListRow
          bare
          icon={<MapIcon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label="Escolher no mapa"
          onPress={handleChooseOnMap}
          testID="saved-place-choose-on-map"
        />
        {query.trim() ? <AddressResults search={search} purpose="endereço" onPick={handlePickResult} onChooseOnMap={handleChooseOnMap} onSignIn={() => void signOut()} /> : null}
      </PanelScreen>
    );
  }

  if (draft?.place) {
    const place = draft.place;
    const named = draft.kind !== 'favorite';
    return (
      <>
        <PanelScreen
          title={draft.existing || named ? draft.name.trim() || 'Lugar salvo' : TEXT.favorite.title}
          onBack={handleBack}
          footer={
            <PrimaryButton
              flat
              label="Salvar"
              onPress={() => void submit(draft, place)}
              loading={busy && !confirmDelete}
              disabled={busy || !draft.name.trim()}
              accessibilityLabel={draft.name.trim() ? 'Salvar este lugar' : 'Salvar, indisponível: dê um nome ao lugar'}
              testID="saved-place-save-button"
            />
          }
          testID="saved-place-edit-screen"
        >
          {problem ? <InlineAlert tone="danger" message={problem} testID="saved-place-problem" /> : null}
          {named ? null : (
            <TextInput
              label="Nome do lugar"
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
              placeholder="Academia, casa da mãe"
              maxLength={SAVED_PLACE_NAME_MAX_LENGTH}
              testID="saved-place-name-input"
            />
          )}
          <PanelGroup>
            <ListRow
              bare
              icon={<MapPin size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
              label="Trocar o endereço"
              value={place.address}
              valueLines={3}
              onPress={() => {
                setQuery('');
                setPicking(true);
              }}
              testID="saved-place-change-address"
            />
            {draft.existing ? (
              <ListRow
                bare
                tone="danger"
                icon={<Trash2 size={20} color={theme.role.danger} strokeWidth={1.75} />}
                label="Apagar este lugar"
                onPress={() => setConfirmDelete(true)}
                testID="saved-place-delete"
              />
            ) : null}
          </PanelGroup>
        </PanelScreen>
        <ConfirmDialog
          visible={confirmDelete}
          destructive
          title={`Apagar ${draft.name.trim() || 'este lugar'}?`}
          description="Ele sai dos seus atalhos. Dá para salvar de novo quando quiser."
          confirmLabel="Apagar"
          cancelLabel="Voltar"
          loading={busy}
          onConfirm={() => void handleDelete()}
          onCancel={() => setConfirmDelete(false)}
          testID="saved-place-delete-dialog"
        />
      </>
    );
  }

  const edit = (saved: SavedPlace) => open({ id: saved.id, kind: saved.kind, name: saved.place.label, place: saved.place, existing: true });
  const favorites = places.filter((saved) => saved.kind === 'favorite');
  const full = places.length >= SAVED_PLACES_MAX;

  return (
    <PanelScreen
      title="Lugares salvos"
      onBack={() => router.back()}
      top={<NetworkBanner testID="saved-places-network-banner" />}
      {...(status === 'ready' ? { footer: <PrimaryButton flat label="Adicionar lugar" onPress={() => open(newDraft('favorite'))} disabled={full} testID="saved-place-add-button" /> } : {})}
      overlay={<Toast message={toast ?? ''} visible={toast !== null} onDismiss={() => setToast(null)} testID="saved-places-toast" />}
      testID="saved-places-screen"
    >
      {status === 'error' ? (
        <View style={styles.section}>
          <InlineAlert tone="danger" message="Não foi possível carregar seus lugares." testID="saved-places-error" />
          <LinkButton label="Tentar de novo" onPress={() => void load()} role="button" align="flex-start" testID="saved-places-retry" />
        </View>
      ) : status !== 'ready' ? (
        <LoadingSkeleton variant="block" height={56} lines={3} testID="saved-places-loading" />
      ) : (
        <>
          <PanelGroup>
            {(['home', 'work'] as const).map((kind) => {
              const saved = places.find((item) => item.kind === kind);
              return (
                <ListRow
                  key={kind}
                  bare
                  icon={rowIcon(kind)}
                  label={TEXT[kind].name}
                  value={saved?.place.address ?? TEXT[kind].empty}
                  valueLines={3}
                  onPress={() => (saved ? edit(saved) : open(newDraft(kind)))}
                  testID={`saved-place-${kind}`}
                />
              );
            })}
          </PanelGroup>
          <View style={styles.section}>
            <SectionHeader title="Favoritos" testID="saved-favorites-header" />
            {favorites.length > 0 ? (
              <PanelGroup>
                {favorites.map((saved) => (
                  <ListRow key={saved.id} bare icon={rowIcon('favorite')} label={saved.place.label} value={saved.place.address} valueLines={3} onPress={() => edit(saved)} testID="saved-place-favorite" />
                ))}
              </PanelGroup>
            ) : (
              <Text style={styles.support}>Salve os lugares aonde você vai sempre, como a academia ou a casa da família.</Text>
            )}
            {full ? <Text style={styles.support}>Você chegou a {SAVED_PLACES_MAX} lugares. Apague um para salvar outro.</Text> : null}
          </View>
        </>
      )}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  section: { gap: theme.spacing['1'] },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
