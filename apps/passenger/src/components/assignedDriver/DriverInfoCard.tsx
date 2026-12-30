import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Car } from 'lucide-react-native';
import { gradientColors, gradientLocations, theme, textStyle, tabularNums } from '@vuumbora/ui';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';

// Mesmo "único elemento claro da tela" da pílula de busca (`gradient.searchLight`, direção de arte
// §4/§9 item 1) — reaproveitado aqui porque é o token de "bloco claro" que já existe no DS, para a
// placa (`docs/layout-mapa-painel.md` §"Buscando...": "a placa aparece grande, em bloco claro, e
// nunca fica escondida"). Texto sempre navy (`textOnLight`) em cima dele, como na busca.
const PLATE_COLORS = gradientColors(theme.gradient.searchLight);
const PLATE_LOCATIONS = gradientLocations(theme.gradient.searchLight);

export interface DriverInfoCardProps {
  readonly driver: AssignedDriverInfo;
  /** `compact` é a versão reduzida usada na corrida em andamento (P09) — só densidade, mesmo conteúdo. */
  readonly variant?: 'full' | 'compact';
  readonly testID?: string;
}

/**
 * Dados do motorista — SEM cartão/avatar/estrelas em volta (proposta aprovada 30/12/2026: "sem
 * cartão dentro do painel"; o painel de vidro já É a superfície, não precisa de outra por dentro).
 * Duas linhas só: apoio "Nome · nota" (vírgula/ponto, texto — nenhum glifo de estrela amarela) e,
 * embaixo, modelo+cor à esquerda / placa à direita. Reutilizado por P08 (full) e P09 (compact) —
 * modelo+cor aparecem nos dois (antes sumiam no `compact`, achado do dono: "onde o modelo sumiu").
 */
export const DriverInfoCard = memo(function DriverInfoCard({ driver, variant = 'full', testID }: DriverInfoCardProps) {
  const compact = variant === 'compact';
  return (
    <View style={styles.block} testID={testID}>
      <Text style={[styles.support, compact && styles.supportCompact]} numberOfLines={1}>
        {driver.name}
        {driver.rating !== undefined ? ` · ${driver.rating.toFixed(1).replace('.', ',')}` : ''}
      </Text>
      <View style={styles.detailRow}>
        {/* Modelo e cor em linhas próprias: é por eles e pela placa que o passageiro acha o carro na rua. */}
        <View style={styles.vehicleBlock}>
          <Text style={[styles.vehicle, compact && styles.vehicleCompact]} numberOfLines={1}>
            {driver.vehicleModel}
          </Text>
          <Text style={styles.vehicleColor} numberOfLines={1}>
            {driver.vehicleColor}
          </Text>
        </View>
        <LinearGradient colors={PLATE_COLORS} locations={PLATE_LOCATIONS} style={[styles.plateBlock, compact && styles.plateBlockCompact]}>
          <Car size={compact ? 14 : 16} color={theme.role.textOnLightMuted} strokeWidth={1.75} />
          <Text style={[styles.plate, compact && styles.plateCompact]} numberOfLines={1}>
            {driver.plate}
          </Text>
        </LinearGradient>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  block: { gap: theme.spacing['1'] },
  support: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  supportCompact: { ...textStyle('regular', 'small') },
  detailRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing['2'] },
  // Com letra de 200% a placa desce de linha em vez de cortar o modelo do carro.
  vehicleBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  vehicle: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  vehicleCompact: { ...textStyle('semibold', 'small') },
  vehicleColor: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  // "Grande, em bloco claro, nunca escondida" — pílula clara (mesmo gradiente da busca).
  plateBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['1'],
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: theme.spacing['2'],
  },
  plateBlockCompact: { paddingHorizontal: theme.spacing['2'], paddingVertical: theme.spacing['1'] },
  // Placa: tabularNums obrigatório (regra do projeto) — dígitos não "dançam" de largura.
  plate: { color: theme.role.textOnLight, ...textStyle('bold', 'body'), ...tabularNums, letterSpacing: 1 },
  plateCompact: { ...textStyle('bold', 'small'), letterSpacing: 1 },
});
