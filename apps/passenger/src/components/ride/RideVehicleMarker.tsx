import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Car } from 'lucide-react-native';
import { theme } from '@vuumbora/ui';

/**
 * Carro do motorista sobre o mapa (P08/P09) — decorativo para o leitor de tela (a fase e a
 * previsão estão no painel). Quem ancora o marcador na posição do motorista é o `RideRouteMap`.
 */
export const RideVehicleMarker = memo(function RideVehicleMarker({ color }: { readonly color: string }) {
  return (
    <View style={[styles.root, { backgroundColor: color }]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Car size={18} color={theme.role.textPrimary} strokeWidth={2} />
    </View>
  );
});

const SIZE = 32;

const styles = StyleSheet.create({
  root: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    borderColor: theme.role.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: theme.elevation['2'],
  },
});
