import { memo } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { MoreHorizontal } from 'lucide-react-native';
import { CRAMPED_WINDOW_HEIGHT, GlassIconButton, RouteMarkerIcon, theme, textStyle, tokens } from '@vuumbora/ui';

export interface RideTopBarProps {
  /** Para onde o motorista está indo agora. */
  readonly label: 'Embarque' | 'Destino';
  readonly address: string;
  readonly neighborhood?: string | undefined;
  readonly onMore: () => void;
  readonly testID?: string;
}

/** Topo da corrida sobre o mapa: o endereço da vez em pílula de vidro e "Mais opções" ao lado. */
export const RideTopBar = memo(function RideTopBar({ label, address, neighborhood, onMore, testID }: RideTopBarProps) {
  const { height } = useWindowDimensions();
  // Janela apertada (letra a 200%): o endereço inteiro não cabe na faixa do mapa, então vai para o painel (`RideAddress`).
  if (height < CRAMPED_WINDOW_HEIGHT) {
    return (
      <View style={[styles.row, styles.rowEnd]} testID={testID}>
        <MoreOptionsButton onPress={onMore} />
      </View>
    );
  }
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.pill}>
        <AddressText label={label} address={address} neighborhood={neighborhood} />
      </View>
      <MoreOptionsButton onPress={onMore} />
    </View>
  );
});

type AddressProps = Pick<RideTopBarProps, 'label' | 'address' | 'neighborhood'>;

/** O mesmo endereço dentro do painel, só na janela apertada em que o topo não o mostra. */
export const RideAddress = memo(function RideAddress(props: AddressProps) {
  const { height } = useWindowDimensions();
  if (height >= CRAMPED_WINDOW_HEIGHT) return null;
  return (
    <View style={styles.block} testID="corrida-endereco-painel">
      <AddressText {...props} />
    </View>
  );
});

function AddressText({ label, address, neighborhood }: AddressProps) {
  return (
    <>
        <View style={styles.labelRow}>
          {/* Os mesmos ícones do mapa (docs/visual-seis-regras.md, "o que não pode se perder"), não
              mais um ponto colorido: passageiro no embarque, bandeira no destino. */}
          <RouteMarkerIcon kind={label === 'Embarque' ? 'passenger' : 'destination'} size={16} />
          <Text style={styles.label}>
            {neighborhood ? `${label} · ${neighborhood}` : label}
          </Text>
        </View>
        {/* Sem limite apertado: o NÚMERO da rua, no fim, nunca pode sumir. */}
        <Text style={styles.address} numberOfLines={4}>
          {address}
        </Text>
    </>
  );
}

export const MoreOptionsButton = memo(function MoreOptionsButton({ onPress }: { readonly onPress: () => void }) {
  return (
    <GlassIconButton onPress={onPress} accessibilityLabel="Mais opções" testID="ride-more-options-button">
      <MoreHorizontal size={22} color={theme.role.textPrimary} strokeWidth={1.75} />
    </GlassIconButton>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing['2'] },
  rowEnd: { justifyContent: 'flex-end' },
  block: { gap: 2 },
  pill: {
    flex: 1,
    minHeight: theme.layout.touchTarget,
    justifyContent: 'center',
    borderRadius: theme.radius.xl,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['2'],
    gap: 2,
    backgroundColor: tokens.color.overlay.glassOnMap,
  },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  label: { flex: 1, color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  address: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
});
