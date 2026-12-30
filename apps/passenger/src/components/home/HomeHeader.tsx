import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Bell, Menu } from 'lucide-react-native';
import { theme } from '@vuumbora/ui';
import { GlassIconButton } from '../ride/GlassIconButton';

export interface HomeHeaderProps {
  readonly notificationCount?: number;
  readonly onPressNotifications?: () => void;
  readonly onPressMenu?: () => void;
  /** A busca de destino (`DestinationSearchBar`) — mesma linha, entre os dois ícones (`docs/layout-mapa-painel.md` §"Início"). */
  readonly children: ReactNode;
}

/**
 * Barra flutuante do topo da Home (`docs/layout-mapa-painel.md`, aprovado 30/12/2026): menu ☰ +
 * busca + sino 🔔 numa linha só, sobre o mapa cheio — substitui a versão anterior (menu + logo
 * centralizada + sino, sem busca na mesma linha; a logo saiu desta barra, a referência aprovada não
 * a mostra aqui). Cada ícone tem fundo de vidro (`glassOnMap`, ficha §7) — sem ele, um traço escuro
 * sozinho sobre o mapa real (também escuro) não tem contraste nenhum.
 */
export const HomeHeader = memo(function HomeHeader({ notificationCount = 0, onPressNotifications, onPressMenu, children }: HomeHeaderProps) {
  return (
    <View style={styles.row}>
      <GlassIconButton onPress={onPressMenu} accessibilityLabel="Abrir menu">
        <Menu size={22} color={theme.role.textPrimary} strokeWidth={1.75} />
      </GlassIconButton>
      <View style={styles.middle}>{children}</View>
      <GlassIconButton
        onPress={onPressNotifications}
        accessibilityLabel={notificationCount > 0 ? `Notificações, ${notificationCount} não lidas` : 'Notificações'}
      >
        <Bell size={20} color={theme.role.textPrimary} strokeWidth={1.75} />
        {notificationCount > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{notificationCount > 9 ? '9+' : notificationCount}</Text>
          </View>
        ) : null}
      </GlassIconButton>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'] },
  middle: { flex: 1 },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: theme.role.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: theme.role.textPrimary, fontSize: 10, lineHeight: 12, fontWeight: theme.typography.weight.bold },
});
