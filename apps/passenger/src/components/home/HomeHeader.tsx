import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Bell, Menu } from 'lucide-react-native';
import { GlassIconButton, theme, textStyleForSize, tabularNums } from '@vuumbora/ui';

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
    // 18, não 16 (achado do dono, 31/12/2026): com a fonte certa (abaixo) "9+" não cabia mais no
    // raio de 16 sem apertar — e o contador trocava de largura (8/13/18...) conforme o número,
    // "pulando" ao lado do sino. Fixo em 18 pra 1 ou 2 algarismos, sempre a MESMA largura.
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 3,
    backgroundColor: theme.role.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // `textStyleForSize` (não `fontSize`/`fontWeight` soltos): sem isto o número do contador saía na
  // fonte do SISTEMA, não na Plus Jakarta Sans da marca — destoava de todo outro número do app
  // (achado do dono em zoom, 31/12/2026). `tabularNums`: dígitos de largura igual, o mesmo motivo
  // do `minWidth` fixo acima — sem isto "1" e "9" teriam larguras diferentes dentro do badge.
  badgeText: { color: theme.role.textPrimary, ...textStyleForSize('bold', 10), ...tabularNums },
});
