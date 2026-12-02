import { memo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Check, Clock, type LucideIcon } from 'lucide-react-native';
import { radioSpaceKeyProps } from '../../lib/radioSpaceKey';
import { SurfaceRaised, VehicleIllustration, focusRingStyle, theme, textStyle, tabularNums, useKeyboardFocusRing, type VehicleIllustrationVariant } from '@vuumbora/ui';

// Direção de arte §4/§9 item 4: halo do card selecionado. `boxShadow` com cor é a
// única forma de um glow colorido no RN (elevation/shadow* nativo não aceita cor no
// Android) — ver nota de validação em ButtonCore.tsx (mesma pendência de prova em Android).
const SELECTED_GLOW = theme.glow.selected;
/** Anel de foco de teclado (G-22): sem ele o Chromium pintava o `outline: auto` escuro, invisível no fundo escuro. */
const CARD_FOCUS_RING = focusRingStyle('outside', theme.radius.lg);

// São cinco categorias (decisão do dono, 20/11/2026): cinco cards lado a lado não cabem em
// largura nenhuma de celular com o nome legível ("Motorista mulher"), então o card é SEMPRE uma
// linha — ilustração/símbolo à esquerda, nome e tempo ao centro, preço e selo à direita. A
// ilustração do veículo só aparece a partir de 360pt (abaixo disso não cabe com legibilidade,
// docs/direcao-de-arte.md §6) e só nas categorias que são o próprio carro (`vehicleVariant`);
// as demais mostram `icon` numa caixa de 48pt. O espaço à esquerda tem largura fixa por
// breakpoint, para os nomes alinharem em todas as linhas mesmo misturando carro e símbolo.
const VEHICLE_ART_BREAKPOINT = 360;
const VEHICLE_ART_WIDTH = 88;
const ICON_BOX_SIZE = theme.spacing['9'];

export interface RideCategoryCardProps {
  readonly name: string;
  /** Símbolo da categoria: caixa de 48pt abaixo de 360pt, ou quando não há `vehicleVariant`. */
  readonly icon: LucideIcon;
  /** Ilustração do veículo — só categorias que são o próprio carro (VuumBora, Conforto). */
  readonly vehicleVariant?: VehicleIllustrationVariant;
  /**
   * Legenda curta da categoria (ex.: "Carro para o dia a dia."), do servidor (`GET /v1/categories`). Ausente enquanto
   * as categorias não chegaram. O "chega em N min" voltou na C5b — não aqui, ver `etaLabel` abaixo.
   */
  readonly detail?: string | undefined;
  /**
   * Disponibilidade/tempo até o embarque desta categoria (C5b, `categoryEtaLabel`): "chega em 4 a 7 min" ou "sem
   * motorista estimado agora". `undefined` some a linha por completo — nem placeholder, nem "calculando".
   */
  readonly etaLabel?: string | undefined;
  /** Preço FECHADO da cotação (ex.: "R$ 15,37", D-06). */
  readonly priceLabel: string;
  /** Rótulo lido junto do preço: "preço de teste" quando a tarifa é de teste. */
  readonly priceDescription: string;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
}

/** Categoria de corrida (VuumBora, Conforto, Motorista mulher, Entrega, Pet). Específico do passageiro — não é transversal. */
export const RideCategoryCard = memo(function RideCategoryCard({
  name,
  icon: Icon,
  vehicleVariant,
  detail,
  etaLabel,
  priceLabel,
  priceDescription,
  selected,
  onPress,
  testID,
}: RideCategoryCardProps) {
  const { width } = useWindowDimensions();
  const showVehicleArt = width >= VEHICLE_ART_BREAKPOINT;

  // "Selecionado" sai do rótulo: quem anuncia o estado é o `aria-checked` (o leitor diz "marcado").
  const accessibilityLabel = `${name}${detail ? `, ${detail}` : ''}${etaLabel ? `, ${etaLabel}` : ''}, ${priceDescription} ${priceLabel}`;
  const { focusVisible, focusProps } = useKeyboardFocusRing();

  return (
    <Pressable
      {...focusProps}
      {...radioSpaceKeyProps(onPress)}
      onPress={onPress}
      // Opção do `radiogroup` da P05: role `radio` + `aria-checked` DIRETO. O react-native-web 0.21 ignora
      // `accessibilityState` (o DOM saía sem estado e o leitor não sabia qual categoria estava escolhida); o RN 0.88 lê
      // `aria-checked` também no iOS/Android.
      accessibilityRole="radio"
      aria-checked={selected}
      accessibilityLabel={accessibilityLabel}
      style={focusVisible ? CARD_FOCUS_RING : undefined}
      testID={testID}
    >
      <SurfaceRaised style={[styles.card, selected && styles.cardSelected, selected && { boxShadow: SELECTED_GLOW }]}>
        <View style={[styles.artSlot, { width: showVehicleArt ? VEHICLE_ART_WIDTH : ICON_BOX_SIZE }]}>
          {showVehicleArt && vehicleVariant ? (
            <VehicleIllustration variant={vehicleVariant} width={VEHICLE_ART_WIDTH} />
          ) : (
            <View style={styles.iconBox}>
              <Icon size={24} color={selected ? theme.role.ctaBackground : theme.role.textSecondary} strokeWidth={1.75} />
            </View>
          )}
        </View>
        <View style={styles.textBlock}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {detail ? (
            // Até 2 linhas, nunca cortada no meio (legenda do servidor pode ser longa).
            <Text style={styles.detail} numberOfLines={2}>
              {detail}
            </Text>
          ) : null}
          {etaLabel ? (
            // Tom NEUTRO mesmo para "sem motorista estimado agora": a régua do dono proíbe soar como erro ou
            // proibição (o pedido continua aceito nesse caso) — por isso nunca a cor de aviso/perigo aqui.
            <View style={styles.etaRow}>
              <Clock size={12} color={theme.role.textSecondary} strokeWidth={2} style={styles.etaIcon} />
              {/* 2 linhas, igual ao `detail`: "sem motorista estimado agora" não cabe em 1 linha a partir de
                  320pt — cortava no meio (achado medindo esta tela, ver memória de UI do mesmo bug em P05). */}
              <Text style={styles.eta} numberOfLines={2}>
                {etaLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.trailing}>
          <Text style={styles.price} numberOfLines={1}>
            {priceLabel}
          </Text>
          {selected ? (
            <View style={styles.checkBadge}>
              <Check size={13} color={theme.role.ctaText} strokeWidth={3} />
            </View>
          ) : null}
        </View>
      </SurfaceRaised>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.lg,
    borderWidth: 1.5,
    // Borda iluminada de cima (direção de arte §4/§9 item 2).
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    paddingVertical: theme.spacing['2'],
    paddingHorizontal: theme.spacing['3'],
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['3'],
  },
  // Selecionado: borda 2pt amarela (item 4) + halo (`boxShadow`, aplicado inline).
  // Fundo continua `gradient.surface.raised` (SurfaceRaised é opaco; backgroundColor
  // aqui não apareceria por baixo do gradiente).
  cardSelected: {
    borderWidth: 2,
    borderTopColor: theme.role.ctaBackground,
    borderColor: theme.role.ctaBackground,
  },
  // Altura fixa = a da caixa de ícone: a ilustração (88×38) é mais baixa que ela, e sem isto as
  // linhas com carro ficavam ~10pt mais baixas que as com símbolo (medido, 21/11/2026).
  artSlot: { height: ICON_BOX_SIZE, alignItems: 'center', justifyContent: 'center' },
  // Caixa de ícone 48pt (direção de arte §6, "padrão P05"). Raio igual ao do card
  // (`radius.lg`, não `radius.md`) — pedido do dono: a caixa acompanha a curvatura do
  // card em vez de ter um raio menor e destoar dela por dentro.
  iconBox: {
    width: ICON_BOX_SIZE,
    height: ICON_BOX_SIZE,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.role.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: { flex: 1, gap: 2 },
  trailing: { alignItems: 'flex-end', gap: 2 },
  checkBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.role.ctaBackground,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  name: { color: theme.role.textPrimary, ...textStyle('semibold', 'caption') },
  detail: { color: theme.role.textMuted, ...textStyle('regular', 'caption') },
  etaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4, marginTop: 1 },
  // 2pt pra alinhar o topo do ícone com a 1ª linha do texto (a caixa do `Clock` é mais alta que o x-height).
  etaIcon: { marginTop: 2 },
  eta: { flex: 1, color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  price: { color: theme.role.textPrimary, ...textStyle('bold', 'small'), ...tabularNums },
});
