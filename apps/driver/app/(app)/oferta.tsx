import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { BackHandler, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Car, MapPin } from 'lucide-react-native';
import {
  AppShell,
  FooterActions,
  InlineAlert,
  LoadingSkeleton,
  MockBadge,
  MoneyText,
  NetworkBanner,
  PrimaryButton,
  ScreenHeader,
  SecondaryButton,
  SurfaceRaised,
  tabularNums,
  textStyle,
  theme,
  tokens,
  useNetworkStatus,
  useSecondsUntil,
} from '@vuumbora/ui';
import {
  acceptCurrentOffer,
  declineCurrentOffer,
  expireCurrentOffer,
  forceOfferTakenForDev,
  getRideMode,
  getServerClockOffsetMs,
  notifyDriverTripPhaseChanged,
  recoverUncertainAccept,
  refreshCurrentOfferFromServer,
  startNewOfferCycle,
  subscribeCurrentOffer,
} from '../../src/ride/driverRideClient';
import type { RideOffer } from '@vuumbora/domain/driver';
import { OfferCountdown } from '../../src/components/ride/OfferCountdown';
import { formatPickupDistance, formatPickupEta, formatTripDistanceRange, formatTripDurationRange } from '../../src/utils/offerFormat';

const OFFER_TTL_S = 15;
const SHORT_WINDOW_HEIGHT = 640;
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
  const compactHeight = windowHeight < SHORT_WINDOW_HEIGHT;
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
      : null,
  );

  // http: busca a oferta pendente no servidor UMA vez, ao montar — sem ela, não há nada para mostrar
  // (a notificação/deep link que traria o `offerId` direto é F06, ainda não existe). Sem oferta
  // nenhuma (ou erro), volta ao painel: esta tela nunca inventa uma oferta para preencher a UI.
  // `offer === null` cobre os dois momentos sem nada real a mostrar (carregando e o instante antes
  // do `router.replace`) — ver o retorno antecipado mais abaixo.
  useEffect(() => {
    if (rideMode !== 'http') return undefined;
    let active = true;
    void refreshCurrentOfferFromServer().then((result) => {
      if (!active) return;
      if (result.ok && result.data) {
        setOffer(result.data);
      } else {
        router.replace('/');
      }
    });
    return () => {
      active = false;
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

  // Achado da Íris (2º ciclo, mesma M06): o aperto do `compactHeight` sozinho resolvia o bairro
  // longo, mas não o RODAPÉ ficando mais alto — `acceptNetworkError` insere o `InlineAlert` DENTRO
  // do `FooterActions` (não é um atalho só de dev: é o caminho real de "aceitar falhou por rede
  // instável", o momento em que o motorista MAIS precisa ver o ganho antes de decidir de novo).
  // `tallFooter` reage à CAUSA (a presença do alerta no rodapé), não a uma altura medida — hoje é a
  // única coisa que engorda o rodapé nesta tela; se isso mudar no futuro, a sonda nova
  // (`probes/ofertaValorAcimaDoRodape.mjs`) pega antes de virar reprovação de novo.
  const tallFooter = compactHeight && acceptNetworkError;

  // Corrige `expiresAt` pelo desvio medido do relógio do servidor — o MESMO instante que o mock (ou,
  // em http, a conexão de tempo real de verdade) usa para decidir expiração por baixo
  // (`getServerClockOffsetMs`, `driverRideClient.ts`), nunca o `Date.now()` puro do aparelho.
  // `useSecondsUntil` é a MESMA leitura que o `OfferCountdown` usa (por instante) — os dois nunca
  // podem discordar sobre quando zerou. Sem oferta ainda (http carregando), usa "agora" — não é
  // renderizado (ver o retorno antecipado mais abaixo), só precisa não lançar.
  const adjustedExpiresAt = offer ? new Date(Date.parse(offer.expiresAt) - getServerClockOffsetMs()).toISOString() : new Date().toISOString();
  const secondsLeft = useSecondsUntil(Date.parse(adjustedExpiresAt));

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
  // sempre — nunca um estado local paralelo. Em http, `expireCurrentOffer` é no-op (o despacho real
  // expira sozinho): o `setTimeout` é inofensivo.
  useEffect(() => {
    if (!offer || secondsLeft > 0 || revokedReason || accepting || declining) return undefined;
    const timer = setTimeout(expireCurrentOffer, AUTO_EXPIRE_AFTER_ZERO_MS);
    return () => clearTimeout(timer);
  }, [offer, secondsLeft, revokedReason, accepting, declining]);

  const navigatedAwayRef = useRef(false);

  function goBackToPanel() {
    if (navigatedAwayRef.current) return;
    navigatedAwayRef.current = true;
    recoverUncertainAccept(); // aceite sem resposta: a corrida pode ser dele mesmo com a oferta fechada
    router.replace('/');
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
      setAccepting(false);
      if (result.ok) {
        notifyDriverTripPhaseChanged(true); // M5 §5: a captura de posição passa a 5 s durante a corrida.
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
      <AppShell scroll testID="oferta-screen">
        <View style={styles.content}>
          <NetworkBanner testID="oferta-network-banner" />
          <ScreenHeader title="Nova corrida" testID="oferta-header" />
          <View style={styles.cardsBlock} testID="oferta-carregando">
            <LoadingSkeleton variant="block" height={88} />
            <LoadingSkeleton variant="block" height={88} />
            <LoadingSkeleton variant="block" height={56} />
          </View>
        </View>
      </AppShell>
    );
  }

  return (
    <AppShell
      scroll
      footer={
        revokedReason ? (
          // Saída visível nos 2 s antes do fechamento automático (ver efeito acima) — sem isto, a
          // única forma de sair era esperar o `setTimeout`, sem nenhum controle na tela.
          <FooterActions elevated={false} testID="oferta-revogada-footer">
            <PrimaryButton label="Voltar ao painel" onPress={goBackToPanel} testID="back-to-panel-button" />
          </FooterActions>
        ) : (
          <FooterActions elevated={false} testID="oferta-footer">
            {acceptNetworkError ? <InlineAlert tone="warning" message="Sem conexão. Toque em aceitar de novo." testID="oferta-erro-rede" /> : null}
            <PrimaryButton
              label="Aceitar corrida"
              onPress={handleAccept}
              loading={accepting}
              disabled={declining || offline}
              accessibilityLabel={offline ? 'Aceitar corrida, indisponível: sem conexão' : 'Aceitar corrida'}
              testID="accept-ride-button"
            />
            <SecondaryButton
              label="Recusar"
              onPress={handleDecline}
              loading={declining}
              disabled={accepting}
              size="prominent"
              testID="decline-ride-button"
            />
          </FooterActions>
        )
      }
      testID="oferta-screen"
    >
      <View style={styles.content}>
        <NetworkBanner testID="oferta-network-banner" />
        <ScreenHeader
          title="Nova corrida"
          rightSlot={<OfferCountdown expiresAt={adjustedExpiresAt} totalSeconds={OFFER_TTL_S} testID="oferta-countdown" />}
          testID="oferta-header"
        />

        <View
          style={[
            styles.cardsBlock,
            compactHeight && styles.cardsBlockCompact,
            tallFooter && styles.cardsBlockTallFooter,
            revokedReason && styles.cardsFaded,
          ]}
        >
          <SurfaceRaised style={[styles.card, tallFooter && styles.cardTallFooter]} testID="oferta-card-eta">
            <View style={styles.etaRow}>
              <View style={styles.vehicleIcon}>
                <Car size={24} color={theme.role.textSecondary} strokeWidth={1.75} />
              </View>
              <View style={styles.etaTextBlock}>
                <Text style={styles.etaTitle} numberOfLines={2}>
                  {formatPickupEta(offer.pickupEtaS)} · {formatPickupDistance(offer.pickupDistanceM)} até o embarque
                </Text>
                <Text style={styles.etaSubtitle}>VuumBora</Text>
              </View>
            </View>
          </SurfaceRaised>

          <SurfaceRaised style={[styles.card, tallFooter && styles.cardTallFooter]} testID="oferta-card-rota">
            <View style={styles.routeRow}>
              <View style={[styles.dot, { backgroundColor: tokens.color.map.pickup }]} />
              <View style={styles.routeTextBlock}>
                <Text style={styles.routeLabel}>Embarque</Text>
                <Text style={styles.routeValue} numberOfLines={2}>
                  {offer.pickup.neighborhood}
                </Text>
              </View>
            </View>
            <View style={styles.routeRow}>
              <MapPin size={16} color={tokens.color.map.destination} strokeWidth={2} />
              <View style={styles.routeTextBlock}>
                <Text style={styles.routeLabel}>Destino</Text>
                <Text style={styles.routeValue} numberOfLines={2}>
                  {offer.destination.neighborhood}
                </Text>
              </View>
            </View>
            <Text style={styles.tripRange} numberOfLines={1}>
              Viagem de {formatTripDistanceRange(offer.tripDistanceM)} · {formatTripDurationRange(offer.tripDurationS)}
            </Text>
          </SurfaceRaised>

          <SurfaceRaised
            style={[styles.card, styles.valueCard, compactHeight && styles.valueCardCompact, tallFooter && styles.valueCardTallFooter]}
            testID="oferta-card-valor"
          >
            <MoneyText
              value={offer.estimatedPayout.amountCents / 100}
              label="Ganho estimado"
              size={tallFooter ? 'subtitle' : compactHeight ? 'title' : 'display'}
              testID="oferta-valor"
            />
          </SurfaceRaised>
        </View>

        {revokedReason ? <InlineAlert tone="info" message={REVOKED_MESSAGE[revokedReason]} testID="oferta-revogada" /> : null}

        {rideMode === 'mock' ? <MockBadge label="oferta de demonstração" testID="oferta-mock-badge" /> : null}
      </View>
    </AppShell>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.spacing['4'] },
  cardsBlock: { gap: theme.spacing['2'] },
  // Achado da Íris (M06, 320×568 com bairro longo): o cartão "Ganho estimado" ficava
  // atrás do rodapé fixo em repouso — 37px de sobreposição, medidos. `compactHeight`
  // (altura < 640, só bate em 320×568 na matriz de dispositivos) aperta o vão entre os
  // 3 cartões para sobrar altura antes do rodapé; o padding/tamanho do PRÓPRIO cartão
  // de valor aperta ainda mais (ver `valueCardCompact`), sem tocar nos cartões de
  // ETA/rota (não fazem parte do defeito, e têm o próprio texto a 2 linhas para caber).
  cardsBlockCompact: { gap: theme.spacing['1'] },
  // 2º achado da Íris: o `compactHeight` sozinho não bastava quando o RODAPÉ também cresce
  // (`InlineAlert` de erro de rede dentro do `FooterActions`, ver `tallFooter`) — aperta mais um
  // degrau: zero vão entre os 3 cartões, e o padding vertical dos 3 (não só o de valor) também cede,
  // já que o vão do `cardsBlockCompact` sozinho não sobra o bastante pra compensar o rodapé maior.
  cardsBlockTallFooter: { gap: 0 },
  cardsFaded: { opacity: 0.4 },
  card: {
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['4'],
    gap: theme.spacing['2'],
  },
  cardTallFooter: { paddingTop: theme.spacing['2'], paddingBottom: theme.spacing['2'] },
  etaRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  vehicleIcon: {
    width: 48,
    height: 48,
    borderRadius: theme.radius.md,
    backgroundColor: theme.role.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  etaTextBlock: { flex: 1, gap: 2 },
  etaTitle: { color: theme.role.textPrimary, ...textStyle('bold', 'subtitle'), ...tabularNums },
  etaSubtitle: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['2'] },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  routeTextBlock: { flex: 1, gap: 2 },
  routeLabel: { color: theme.role.textMuted, ...textStyle('medium', 'caption') },
  routeValue: { color: theme.role.textPrimary, ...textStyle('semibold', 'subtitle') },
  tripRange: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), marginTop: theme.spacing['1'] },
  valueCard: { alignItems: 'center' },
  // Padding vertical menor (só neste cartão — `card` continua igual para ETA/rota) +
  // `MoneyText size="title"` (ver JSX) é o que fecha a conta de altura em 320×568.
  valueCardCompact: { paddingTop: theme.spacing['1'], paddingBottom: theme.spacing['1'], marginTop: -theme.spacing['1'] },
  // `tallFooter`: zero padding vertical (o `cardTallFooter` acima já reduziu, este some de vez só
  // no cartão de valor) + sem o `marginTop` da compacta normal (o vão já é 0 por `cardsBlockTallFooter`).
  valueCardTallFooter: { paddingTop: 0, paddingBottom: 0, marginTop: 0 },
});
