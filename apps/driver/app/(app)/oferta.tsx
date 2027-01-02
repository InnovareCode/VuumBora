import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { BackHandler, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  DangerButton,
  FadeIn,
  formatBRL,
  InlineAlert,
  LoadingSkeleton,
  MARKER_ANCHOR,
  MockBadge,
  MoneyText,
  NetworkBanner,
  PanelScreen,
  PrimaryButton,
  RouteMarkerIcon,
  tabularNums,
  textStyle,
  theme,
  tokens,
  useNetworkStatus,
  useSecondsUntil,
  useLargeText,
} from '@vuumbora/ui';
import { RideRouteMap } from '../../src/components/map/RideRouteMap';
import {
  adoptOffer,
  acceptCurrentOffer,
  declineCurrentOffer,
  expireCurrentOffer,
  forceOfferTakenForDev,
  getPendingOffer,
  getRideMode,
  getServerClockOffsetMs,
  notifyDriverTripPhaseChanged,
  recoverUncertainAccept,
  refreshCurrentOfferFromServer,
  startNewOfferCycle,
  subscribeCurrentOffer,
} from '../../src/ride/driverRideClient';
import { offerScreen } from '../../src/ride/offerScreen';
import { useOfferAlert } from '../../src/ride/useOfferAlert';
import type { RideOffer } from '@vuumbora/domain/driver';
import { OfferCountdown } from '../../src/components/ride/OfferCountdown';
import { formatPickupDistance, formatPickupEta, formatTripDistanceRange, formatTripDurationRange } from '../../src/utils/offerFormat';

const OFFER_TTL_S = 15;
const LOAD_RETRIES = 5;
const LOAD_RETRY_MS = 800;
const SHORT_WINDOW_HEIGHT = 640;
/**
 * Tamanho real dos ícones `passenger`/`destination` (`packages/ui/src/RideMapMarker.tsx`, `PERSON`/
 * `FLAG` — não exportados no barril, só o desenho; copiados aqui, não inventados) — o enquadramento
 * precisa de folga do tamanho do PRÓPRIO ícone, senão ele fica cortado na borda do miolo do mapa
 * (achado da conferência, 31/12/2026). `MARKER_ANCHOR` (esse sim exportado) dá a fração da imagem que fica
 * acima/à esquerda do ponto que ela marca.
 */
const PERSON_SIZE = { width: 34, height: 49 };
const FLAG_SIZE = { width: 26, height: 28 };
const OFFER_MAP_FIT_PADDING = {
  top: Math.ceil(PERSON_SIZE.height * MARKER_ANCHOR.passenger.y) + 8,
  bottom: Math.ceil(Math.max(PERSON_SIZE.height * (1 - MARKER_ANCHOR.passenger.y), FLAG_SIZE.height * (1 - MARKER_ANCHOR.destination.y))) + 16,
  left: Math.ceil(PERSON_SIZE.width * MARKER_ANCHOR.passenger.x) + 8,
  right: Math.ceil(FLAG_SIZE.width * (1 - MARKER_ANCHOR.destination.x)) + 8,
};
/** M06 §5 ("contador em zero"): sem resposta do servidor em 3 s depois de zerar, a tela fecha sozinha. */
const AUTO_EXPIRE_AFTER_ZERO_MS = 3000;
/** M06 §5: qualquer oferta revogada (tomada/expirada/cancelada) volta à M05 sozinha em 2 s. */
const REVOKED_AUTO_CLOSE_MS = 2000;

type DevState = 'aceitando' | 'tomada' | 'expirou' | 'cancelada' | 'zero' | 'erro-rede' | 'sem-rede' | 'texto-longo';

function isDevState(value: string | undefined): value is DevState {
  return (
    value === 'aceitando' ||
    value === 'tomada' ||
    value === 'expirou' ||
    value === 'cancelada' ||
    value === 'zero' ||
    value === 'erro-rede' ||
    value === 'sem-rede' ||
    value === 'texto-longo'
  );
}

/** A oferta que o app já conhece, para a tela abrir com ela na hora. */
function adoptPendingOffer(): RideOffer | null {
  const pending = getPendingOffer();
  return pending && adoptOffer(pending);
}

const REVOKED_MESSAGE: Record<'taken' | 'expired' | 'cancelled', string> = {
  taken: 'Outro motorista aceitou antes.',
  expired: 'A oferta expirou.',
  cancelled: 'O passageiro cancelou o pedido.',
};

/**
 * M06 — Nova corrida (oferta em tela cheia), sobre `docs/fichas-de-tela/M06-nova-corrida.md`.
 *
 * **C10: contra o mock de verdade.** A oferta (bairros, distância, valor, `expiresAt`) vem de
 * `startNewOfferCycle` — `DriverOfferPort.current()`/`control.offer` do mock
 * (`@vuumbora/api-client/driver`), nunca mais um objeto local fabricado. Aceitar chama
 * `offerPort.accept` de verdade; recusar chama `offerPort.decline`; revogação (tomada/expirada)
 * chega pela MESMA assinatura (`subscribeOffers`) que um despacho real usaria — inclusive quando
 * quem a disparou foi um `devEstado` (ver `driverRideClient.ts`, não há atalho que só mude estado
 * local sem o mock saber, a armadilha que reprovou a C9).
 *
 * **O contador nunca é a fonte de verdade** (M06 §0): `expiresAt` é do SERVIDOR (mock); a tela só
 * lê, corrigido pelo desvio entre o relógio do aparelho e o do servidor
 * (`getServerClockOffsetMs`, medido uma vez por `auth.ok` da conexão de tempo real, M5 §4.2) — sem
 * a correção, um aparelho com o relógio errado mostraria um tempo que não bate com a decisão real
 * do servidor sobre quando a oferta morre.
 *
 * `?devEstado=` (`__DEV__`, removido do bundle de produção): força os estados que dependem do
 * servidor para a ferramenta de qualidade-tela fotografar sem esperar por um despacho real.
 * `?devSkewMs=` (`__DEV__`): desvia o relógio do MOCK (não só a conta da tela) para provar a
 * correção com um desvio real de até ±30 s. Os dois são conveniências de MOCK — em `http` (C10) a
 * oferta vem do despacho real: a tela busca a que já está pendente (`refreshCurrentOfferFromServer`)
 * em vez de fabricar uma.
 */
export default function RideOfferScreen() {
  const { devEstado, devSkewMs: devSkewMsParam } = useLocalSearchParams<{ devEstado?: string; devSkewMs?: string }>();
  const forcedState = __DEV__ && isDevState(devEstado) ? devEstado : undefined;
  const devSkewMs = __DEV__ && devSkewMsParam !== undefined ? Number(devSkewMsParam) || 0 : 0;
  const { height: windowHeight } = useWindowDimensions();
  const { large } = useLargeText();
  const compactHeight = windowHeight < SHORT_WINDOW_HEIGHT;
  // Cresce com a janela em vez de ficar numa altura fixa de 150 (correção da conferência, 31/12/2026:
  // "deixe o mapa crescer para ocupar o vazio" — sobrava vão morto acima do rodapé numa tela alta).
  // Em janela baixa fica fixo em 110: medido à mão (31/12/2026) como o menor valor em que
  // `OFFER_MAP_FIT_PADDING` ainda cabe sem cortar o ícone da pessoa/bandeira.
  // Letra grande: o mapa encolhe para embarque e destino aparecerem dentro dos segundos da oferta.
  const mapHeight = compactHeight || large ? 110 : Math.max(150, Math.min(260, Math.round(windowHeight * 0.3)));
  const online = useNetworkStatus();
  const rideMode = getRideMode();

  // mock: um ciclo NOVO = uma oferta REAL nova no mock (síncrono no 1º render, não um `useEffect`,
  // para já valer antes de qualquer toque em "Aceitar"). `ttlMs`/`clockSkewMs`/`longText` só existem
  // para o `devEstado`/`devSkewMs` — fora de DEV, cria a oferta padrão de 15 s.
  // http: não há o que criar aqui — a oferta já existe no servidor (o despacho real a criou); o
  // efeito abaixo busca a que está pendente.
  const [offer, setOffer] = useState<RideOffer | null>(() =>
    rideMode === 'mock'
      ? startNewOfferCycle({
          clockSkewMs: devSkewMs,
          ttlMs: forcedState === 'zero' ? -1 : OFFER_TTL_S * 1000,
          longText: forcedState === 'texto-longo',
        })
      : adoptPendingOffer(),
  );

  // http: normalmente a oferta já veio com o aviso (`adoptPendingOffer`). Sem ela, busca no servidor ao montar — sem nenhuma, não há nada para mostrar
  // (a notificação/deep link que traria o `offerId` direto é F06, ainda não existe). Sem oferta
  // nenhuma (ou erro), volta ao painel: esta tela nunca inventa uma oferta para preencher a UI.
  // `offer === null` cobre os dois momentos sem nada real a mostrar (carregando e o instante antes
  // do `router.replace`) — ver o retorno antecipado mais abaixo.
  useEffect(() => {
    if (rideMode !== 'http' || offer) return undefined;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (triesLeft: number): void => {
      void refreshCurrentOfferFromServer().then((result) => {
        if (!active) return;
        if (result.ok && result.data) setOffer(result.data);
        // Falhar não é "não há oferta": na volta do segundo plano a primeira chamada costuma cair, e desistir perdia a corrida.
        else if (!result.ok && triesLeft > 0) retry = setTimeout(() => load(triesLeft - 1), LOAD_RETRY_MS);
        else router.dismissTo('/');
      });
    };
    load(LOAD_RETRIES);
    return () => {
      active = false;
      clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só roda uma vez, no modo http.
  }, []);

  const offline = forcedState === 'sem-rede' || !online;

  const [accepting, setAccepting] = useState(forcedState === 'aceitando');
  const [declining, setDeclining] = useState(false);
  const [acceptNetworkError, setAcceptNetworkError] = useState(forcedState === 'erro-rede');
  const [revokedReason, setRevokedReason] = useState<'taken' | 'expired' | 'cancelled' | undefined>(
    forcedState === 'cancelada' ? 'cancelled' : undefined,
  );

  // Corrige `expiresAt` pelo desvio medido do relógio do servidor — o MESMO instante que o mock (ou,
  // em http, a conexão de tempo real de verdade) usa para decidir expiração por baixo
  // (`getServerClockOffsetMs`, `driverRideClient.ts`), nunca o `Date.now()` puro do aparelho.
  // `useSecondsUntil` é a MESMA leitura que o `OfferCountdown` usa (por instante) — os dois nunca
  // podem discordar sobre quando zerou. Sem oferta ainda (http carregando), usa "agora" — não é
  // renderizado (ver o retorno antecipado mais abaixo), só precisa não lançar.
  const adjustedExpiresAt = offer ? new Date(Date.parse(offer.expiresAt) - getServerClockOffsetMs()).toISOString() : new Date().toISOString();
  const secondsLeft = useSecondsUntil(Date.parse(adjustedExpiresAt));
  useOfferAlert(offer !== null && secondsLeft > 0 && !revokedReason && !accepting && !declining);

  // Por cima do bloqueio só enquanto esta tela existe: saiu dela, o celular volta a ficar trancado.
  useEffect(() => {
    offerScreen?.hold(true);
    return () => offerScreen?.hold(false);
  }, []);

  // Revogação REAL (tomada por outro motorista, expirada) chega por aqui — a mesma assinatura que o
  // despacho de verdade usaria. `?devEstado=tomada`/`expirou` só disparam o lado do MOCK (efeito
  // abaixo); a tela nunca sabe que foi um atalho de dev que causou isso.
  useEffect(() => {
    if (!offer) return undefined;
    return subscribeCurrentOffer((event) => {
      if (event.type === 'offer.revoked' && event.offerId === offer.offerId) setRevokedReason(event.reason);
    });
  }, [offer]);

  useEffect(() => {
    if (!offer) return;
    if (forcedState === 'tomada') forceOfferTakenForDev();
    else if (forcedState === 'expirou') expireCurrentOffer();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só dispara pelo devEstado forçado no mount, não a cada render.
  }, [forcedState, offer]);

  // M06 §5 ("contador local em zero"): o anel chega a 0 e os botões CONTINUAM ativos (o servidor é
  // quem decide, não o relógio local) — só depois de 3 s sem resposta nenhuma a tela desiste. Em
  // mock, não existe o trabalho `expire_offer` rodando por fora: é o PRÓPRIO APP quem avisa o mock
  // que o tempo acabou (`expireCurrentOffer`), e a revogação chega de volta pela MESMA assinatura de
  // sempre. Em http o servidor já a venceu sozinho; se o aviso dele não chegou, a tela encerra por conta própria.
  useEffect(() => {
    if (!offer || secondsLeft > 0 || revokedReason || accepting || declining) return undefined;
    const timer = setTimeout(() => {
      if (rideMode === 'http') setRevokedReason('expired'); // vencida, o servidor recusaria o aceite: não depende do aviso chegar
      else expireCurrentOffer();
    }, AUTO_EXPIRE_AFTER_ZERO_MS);
    return () => clearTimeout(timer);
  }, [offer, secondsLeft, revokedReason, accepting, declining, rideMode]);

  const navigatedAwayRef = useRef(false);

  function goBackToPanel() {
    if (navigatedAwayRef.current) return;
    navigatedAwayRef.current = true;
    recoverUncertainAccept(); // aceite sem resposta: a corrida pode ser dele mesmo com a oferta fechada
    // `dismissTo`, não `replace`: trocar só a de cima deixava um painel (com mapa) a mais na pilha a cada oferta.
    router.dismissTo('/');
  }

  // M06 §5: QUALQUER oferta revogada (tomada, expirada ou cancelada) volta à M05 sozinha depois de
  // 2 s. Antes disso não sobrava NENHUMA saída: o rodapé sumia (`revokedReason ? undefined :
  // <FooterActions>`) e a rota ficava presa em `/oferta` — achado real da Íris com `m06-saida.mjs`.
  useEffect(() => {
    if (!revokedReason) return undefined;
    const timer = setTimeout(goBackToPanel, REVOKED_AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `goBackToPanel` só lê o ref, não precisa disparar o efeito de novo.
  }, [revokedReason]);

  // Voltar do Android NÃO fecha a oferta enquanto ela está ATIVA (D-34): recusar é uma decisão, não
  // um gesto acidental. Revogada, porém, o voltar passa a ser a MESMA saída do botão visível.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (revokedReason) goBackToPanel();
      return true;
    });
    return () => subscription.remove();
  }, [revokedReason]);

  function handleAccept() {
    if (forcedState || accepting || declining || offline || revokedReason) return;
    setAcceptNetworkError(false);
    setAccepting(true);
    void acceptCurrentOffer().then((result) => {
      // Aceita, segue "aceitando" até a tela trocar: soltar aqui religava o toque por um instante.
      if (!result.ok) setAccepting(false);
      if (result.ok) {
        notifyDriverTripPhaseChanged(true); // M5 §5: a captura de posição passa a 5 s durante a corrida.
        offerScreen?.unlock();
        router.replace('/corrida');
        return;
      }
      if (result.error.kind === 'conflict' && result.error.reason === 'offer_taken') {
        setRevokedReason('taken');
      } else if (result.error.kind === 'conflict' && result.error.reason === 'offer_expired') {
        setRevokedReason('expired');
      } else {
        // `not_found`/`idempotency_key_reused`: não deveriam acontecer por este caminho; melhor
        // esforço, mesmo aviso de "tentando de novo" que o erro de rede já usa.
        setAcceptNetworkError(true);
        if (navigatedAwayRef.current) recoverUncertainAccept(); // a tela já tinha fechado quando a falha chegou
      }
    });
  }

  function handleDecline() {
    if (forcedState || accepting || declining) return;
    setDeclining(true);
    void declineCurrentOffer(); // idempotente: fecha mesmo sem esperar a confirmação do servidor
    setTimeout(goBackToPanel, 500);
  }

  // http: enquanto a oferta pendente não chegou do servidor (ou não existe nenhuma — o efeito acima
  // já mandou de volta ao painel nesse caso), nada real para mostrar. Em mock isto nunca é
  // verdadeiro (a oferta já existe desde o 1º render).
  if (!offer) {
    return (
      <PanelScreen compact title="Nova corrida" testID="oferta-screen">
        <NetworkBanner testID="oferta-network-banner" />
        <View style={styles.body} testID="oferta-carregando">
          <LoadingSkeleton variant="block" height={88} />
          <LoadingSkeleton variant="block" height={88} />
          <LoadingSkeleton variant="block" height={56} />
        </View>
      </PanelScreen>
    );
  }

  return (
    <PanelScreen
      compact
      title="Nova corrida"
      rightSlot={<OfferCountdown expiresAt={adjustedExpiresAt} totalSeconds={OFFER_TTL_S} size={compactHeight ? 48 : 64} testID="oferta-countdown" />}
      footer={
        revokedReason ? (
          // Saída visível nos 2 s antes do fechamento automático (ver efeito acima) — sem isto, a
          // única forma de sair era esperar o `setTimeout`, sem nenhum controle na tela.
          <View testID="oferta-revogada-footer">
            <PrimaryButton flat label="Voltar ao painel" onPress={goBackToPanel} testID="back-to-panel-button" />
          </View>
        ) : (
          <View style={styles.actions} testID="oferta-footer">
            {acceptNetworkError ? <InlineAlert tone="warning" message="Sem conexão. Toque em aceitar de novo." testID="oferta-erro-rede" /> : null}
            <PrimaryButton
              flat
              label="Aceitar corrida"
              onPress={handleAccept}
              loading={accepting}
              disabled={declining || offline}
              accessibilityLabel={offline ? 'Aceitar corrida, indisponível: sem conexão' : 'Aceitar corrida'}
              testID="accept-ride-button"
            />
            {/* "Recusar" é ação destrutiva (perde a oferta) — vermelho da paleta, nunca amarelo
                (docs/visual-seis-regras.md, "Botões na cor da marca", 31/12/2026: "cancelar, recusar
                e excluir seguem no vermelho"). Era `SecondaryButton`, que agora é amarelo por padrão. */}
            <DangerButton
              flat
              label="Recusar"
              onPress={handleDecline}
              loading={declining}
              disabled={accepting}
              size="prominent"
              testID="decline-ride-button"
            />
          </View>
        )
      }
      testID="oferta-screen"
    >
      <NetworkBanner testID="oferta-network-banner" />
      {revokedReason ? <InlineAlert tone="info" message={REVOKED_MESSAGE[revokedReason]} testID="oferta-revogada" /> : null}

      <FadeIn style={[styles.body, compactHeight && styles.bodyCompact, revokedReason && styles.faded]}>
        {/* O ganho vem primeiro E em hero (docs/visual-seis-regras.md §1, pedido do dono: "é a tela que
            mais importa"): era `display`(34, fora da escala) num `Text` cru, virou `MoneyText` hero.
            Valor alto ("robusta" aguenta valor alto, docs/visual-seis-regras.md): "R$ 1.234,56" em 48px
            quebrava em "R$ 1.234,5" + "6" numa linha própria em 320px — não dá pra tocar `MoneyText`
            (packages/ui, de outra Lyra), então cai pra `heading` (28) só quando o texto formatado não
            cabe numa linha em hero; nunca quebra. */}
        <MoneyText
          estimated
          label="Ganho estimado"
          value={offer.estimatedPayout.amountCents / 100}
          size={formatBRL(offer.estimatedPayout.amountCents / 100).length > 9 ? 'heading' : 'hero'}
          testID="oferta-valor"
        />

        {/* O trajeto ocupando o miolo da tela: mapa de verdade com os dois pontos JÁ ARREDONDADOS da
            oferta (`approximatePoint`, PP-12 — nunca o endereço exato, o mesmo ponto que o texto abaixo
            já respeita). Sem rota/posição do motorista aqui: antes do aceite não existe nenhuma das
            duas — só os dois pinos reais. */}
        <View style={[styles.map, { height: mapHeight }]} testID="oferta-mapa">
          <RideRouteMap
            points={[
              { id: 'pickup', coordinate: offer.pickup.approximatePoint, color: tokens.color.map.pickup, kind: 'passenger' },
              { id: 'destination', coordinate: offer.destination.approximatePoint, color: tokens.color.map.destination, kind: 'destination' },
            ]}
            accessibilityLabel={`Mapa aproximado: embarque em ${offer.pickup.neighborhood}, destino em ${offer.destination.neighborhood}`}
            fitPadding={OFFER_MAP_FIT_PADDING}
            maxZoomLevel={15}
            testID="oferta-mapa-mapbox"
          />
        </View>

        <View style={styles.point} testID="oferta-card-eta">
          <View style={styles.marker}>
            <RouteMarkerIcon kind="passenger" size={18} />
          </View>
          <View style={styles.pointText}>
            <Text style={styles.support}>Embarque</Text>
            <Text style={styles.place} numberOfLines={2}>
              {offer.pickup.neighborhood}
            </Text>
            {compactHeight ? null : (
              <Text style={styles.support}>
                {formatPickupEta(offer.pickupEtaS)} · {formatPickupDistance(offer.pickupDistanceM)} até o embarque
              </Text>
            )}
          </View>
        </View>

        <View style={styles.point} testID="oferta-card-rota">
          <View style={styles.marker}>
            <RouteMarkerIcon kind="destination" size={18} />
          </View>
          <View style={styles.pointText}>
            <Text style={styles.support}>Destino</Text>
            <Text style={styles.place} numberOfLines={2}>
              {offer.destination.neighborhood}
            </Text>
            {/* Em janela baixa (320x568 e afins), a linha de km/min some: o nome do destino (conteúdo
                real, "robusta") nunca pode ficar atrás do rodapé — essa linha é só reforço, pode sumir
                (achado da conferência, 31/12/2026: "o texto do destino está cortado pelo botão"). */}
            {compactHeight ? null : (
              <Text style={styles.support}>
                Viagem de {formatTripDistanceRange(offer.tripDistanceM)} · {formatTripDurationRange(offer.tripDurationS)}
              </Text>
            )}
          </View>
        </View>
      </FadeIn>

      {rideMode === 'mock' ? <MockBadge label="oferta de demonstração" testID="oferta-mock-badge" /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.spacing['4'] },
  bodyCompact: { gap: theme.spacing['3'] },
  faded: { opacity: 0.4 },
  actions: { gap: theme.spacing['3'] },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), ...tabularNums },
  // Altura vem de `mapHeight` (computado por janela, ver componente) — só o resto do estilo aqui.
  map: { borderRadius: theme.radius.lg, overflow: 'hidden' },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['3'] },
  marker: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  pointText: { flex: 1, gap: 2 },
  place: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
});
