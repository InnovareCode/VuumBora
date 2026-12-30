import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LocateFixed, LocateOff } from 'lucide-react-native';
import { LinkButton, SecondaryButton, theme, textStyle } from '@vuumbora/ui';

export interface LocationPermissionCardProps {
  /** `ask`: ainda dá para pedir (pré-permissão); `blocked`: a pessoa recusou de vez, só sobra digitar o endereço. */
  readonly variant: 'ask' | 'blocked';
  readonly onAllow: () => void;
  readonly onTypeAddress: () => void;
  readonly testID?: string;
}

/**
 * Pré-permissão da localização (ficha P03 §5, "Permissão negada"; pedido de componente C-06 `PermissionPrompt`, ainda
 * fora do `packages/ui` — local até existir). Explica o porquê ANTES de o sistema perguntar, e sempre oferece o caminho
 * sem localização ("Digitar endereço"): a corrida nunca depende de a pessoa aceitar.
 *
 * Mora DENTRO do painel da Home, que rola: solto sobre o mapa ele ficava atrás do painel com zoom de 200%.
 *
 * "Permitir" é `SecondaryButton`, não o CTA amarelo: na P03 o CTA é a pílula de destino (ficha §3, zero blocos amarelos).
 */
export const LocationPermissionCard = memo(function LocationPermissionCard({ variant, onAllow, onTypeAddress, testID }: LocationPermissionCardProps) {
  const blocked = variant === 'blocked';
  const Icon = blocked ? LocateOff : LocateFixed;
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.header}>
        <View style={styles.disc}>
          <Icon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />
        </View>
        <Text style={styles.text} accessibilityRole="header">
          {blocked
            ? 'A localização está bloqueada para o VuumBora. Para usar, libere nas configurações do navegador ou do aparelho.'
            : 'Para achar você no mapa, permita o acesso à localização enquanto usa o app.'}
        </Text>
      </View>
      {blocked ? null : (
        <SecondaryButton flat label="Permitir" onPress={onAllow} accessibilityLabel="Permitir acesso à localização" {...(testID ? { testID: `${testID}-allow` } : {})} />
      )}
      <LinkButton
        label="Digitar endereço"
        onPress={onTypeAddress}
        align="center"
        role="button"
        accessibilityLabel="Digitar o endereço de partida"
        testID={testID ? `${testID}-type-address` : undefined}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  card: { gap: theme.spacing['3'] },
  disc: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.role.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  text: { flex: 1, color: theme.role.textPrimary, ...textStyle('medium', 'small') },
});
