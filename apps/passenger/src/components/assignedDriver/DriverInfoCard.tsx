import { memo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Car } from 'lucide-react-native';
import { Avatar, gradientColors, gradientLocations, theme, textStyle, tabularNums, useLargeText } from '@vuumbora/ui';
import type { AssignedDriverInfo } from '../../data/mockDriverAssignment';
import { DriverPhotoViewer } from './DriverPhotoViewer';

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
  /** À direita do nome (o botão da conversa, durante a corrida). */
  readonly action?: ReactNode;
  readonly testID?: string;
}

/**
 * Dados do motorista — SEM cartão em volta (proposta aprovada 30/12/2026: "sem cartão dentro do
 * painel"; o painel de vidro já É a superfície, não precisa de outra por dentro). Foto redonda ao
 * lado do texto (`docs/contrato-foto-motorista.md`, pedido do dono em 01/01/2027): 72pt no `full`,
 * 40pt no `compact` — é a conferência de quem está chegando, não decoração, por isso maior que um
 * avatar comum. Tocar na foto abre em tela cheia (`DriverPhotoViewer`) com nome, carro e placa —
 * útil sobretudo com letra grande, quando a foto pequena encolhe mas a pessoa ainda quer conferir
 * o rosto de perto. Duas linhas de texto: apoio "Nome · nota" (vírgula/ponto, texto — nenhum glifo
 * de estrela amarela) e, embaixo, modelo+cor à esquerda / placa à direita. Reutilizado por P08
 * (full) e P09 (compact) — modelo+cor aparecem nos dois (antes sumiam no `compact`, achado do
 * dono: "onde o modelo sumiu").
 */
export const DriverInfoCard = memo(function DriverInfoCard({ driver, variant = 'full', action, testID }: DriverInfoCardProps) {
  const compact = variant === 'compact';
  const [photoOpen, setPhotoOpen] = useState(false);
  const { large, lines } = useLargeText();

  return (
    <View style={styles.row} testID={testID}>
      <Pressable
        onPress={() => setPhotoOpen(true)}
        disabled={!driver.photoUri}
        accessibilityRole="imagebutton"
        accessibilityLabel={`Ver foto de ${driver.name} em tela cheia`}
        hitSlop={8}
        {...(testID ? { testID: `${testID}-photo-button` } : {})}
      >
        <Avatar name={driver.name} {...(driver.photoUri ? { imageUri: driver.photoUri } : {})} size={compact ? 40 : 72} {...(testID ? { testID: `${testID}-avatar` } : {})} />
      </Pressable>
      <View style={styles.block}>
        <View style={styles.nameRow}>
          <Text style={[styles.support, compact && styles.supportCompact]} numberOfLines={lines(1)}>
            {driver.name}
            {driver.rating !== undefined ? ` · ${driver.rating.toFixed(1).replace('.', ',')}` : ''}
          </Text>
          {action ? <View style={styles.action}>{action}</View> : null}
        </View>
        <View style={[styles.detailRow, large && styles.detailRowLarge]}>
          {/* Modelo e cor em linhas próprias: é por eles e pela placa que o passageiro acha o carro na rua. */}
          <View style={[styles.vehicleBlock, large && styles.vehicleBlockLarge]}>
            <Text style={[styles.vehicle, compact && styles.vehicleCompact]} numberOfLines={lines(1)}>
              {driver.vehicleModel}
            </Text>
            <Text style={styles.vehicleColor} numberOfLines={lines(1)}>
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
      {driver.photoUri ? (
        <DriverPhotoViewer
          visible={photoOpen}
          driver={driver}
          onClose={() => setPhotoOpen(false)}
          {...(testID ? { testID: `${testID}-photo-viewer` } : {})}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  // `flexGrow`: com o botão da conversa, ele encosta na borda do cartão.
  block: { flexGrow: 1, flexShrink: 1, gap: theme.spacing['1'] },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  // O botão (44) sobe para o respiro acima do cartão: se a linha crescesse, em 320 px a placa sairia da tela.
  action: { marginTop: -14, marginBottom: -2 },
  support: { flex: 1, color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  supportCompact: { ...textStyle('regular', 'small') },
  detailRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing['2'] },
  // Com letra grande a placa vai para baixo do modelo: lado a lado, o nome do carro quebrava no meio da palavra.
  detailRowLarge: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start' },
  vehicleBlock: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  vehicleBlockLarge: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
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
