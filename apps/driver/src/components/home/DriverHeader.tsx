import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Bell } from 'lucide-react-native';
import { Avatar, GlassIconButton, theme, textStyle, tokens } from '@vuumbora/ui';

export interface DriverHeaderProps {
  /** Nome da conta; `null` enquanto carrega ou se a leitura falhou (a saudação sai sem nome, nunca com um inventado). */
  readonly driverName: string | null;
  /** Foto aprovada, a mesma que o passageiro vê. Sem ela, ficam as iniciais. */
  readonly photoUri?: string;
  readonly notificationCount?: number;
  readonly onPressNotifications?: () => void;
}

function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Topo da Home sobre o mapa: saudação em pílula de vidro e, só quando há o que avisar, o sino (PP-15). */
export const DriverHeader = memo(function DriverHeader({ driverName, photoUri, notificationCount = 0, onPressNotifications }: DriverHeaderProps) {
  return (
    <View style={styles.row}>
      <View style={styles.pill}>
        <Avatar plain name={driverName ?? 'Motorista'} size={40} {...(photoUri ? { imageUri: photoUri } : {})} testID="home-avatar" />
        <Text style={styles.greeting} numberOfLines={1}>
          {driverName ? `Olá, ${firstNameOf(driverName)}!` : 'Olá!'}
        </Text>
      </View>
      <View style={styles.fill} />
      {onPressNotifications || notificationCount > 0 ? (
        <View>
          <GlassIconButton
            onPress={() => onPressNotifications?.()}
            accessibilityLabel={notificationCount > 0 ? `Notificações, ${notificationCount} não lidas` : 'Notificações'}
          >
            <Bell size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
          </GlassIconButton>
          {notificationCount > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{notificationCount > 9 ? '9+' : notificationCount}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  pill: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['2'],
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.pill,
    paddingVertical: 4,
    paddingLeft: 4,
    paddingRight: theme.spacing['4'],
    backgroundColor: tokens.color.overlay.glassOnMap,
  },
  greeting: { flexShrink: 1, color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  fill: { flex: 1 },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    // Largura MÍNIMA fixa (não largura fixa): "9+" (2 caracteres) precisa da mesma folga que "5" (1), e a letra do
    // sistema a 200% não pode ficar presa numa altura travada — por isso `minHeight`, nunca `height`.
    minWidth: 18,
    minHeight: 18,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing['1'],
    backgroundColor: theme.role.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  // Era `fontSize`/`fontWeight` crus (fonte do SISTEMA, não a da marca) — `textStyle` traz a Plus Jakarta Sans e
  // prende o tamanho em `caption` (12), dentro da escala de 4 tamanhos (docs/visual-seis-regras.md §3).
  badgeText: { color: theme.role.textPrimary, ...textStyle('bold', 'caption') },
});
