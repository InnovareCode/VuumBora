import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme, tokens, textStyle, tabularNums, InlineAlert, type InlineAlertTone } from '@vuumbora/ui';
import type { Instruction } from '../../navigation/guidance';
import { ManeuverIcon } from './ManeuverIcon';
import { MoreOptionsButton } from '../ride/RideTopBar';
import { formatRemainingDistance } from '../../utils/offerFormat';

export interface NavigationTopBarState {
  readonly tone: InlineAlertTone;
  readonly message: string;
}

export interface NavigationTopBarProps {
  /** `null`: ainda sem rota — a faixa mostra só o aviso de `state` (ex. "sem rota calculada"). */
  readonly current: (Instruction & { readonly distanceToManeuverM: number }) | null;
  readonly next: Instruction | null;
  /** Um único aviso por vez — sem rota > sem rede > sem GPS (nunca empilha: "estado claro", seção 3 do plano). */
  readonly state: NavigationTopBarState | null;
  readonly onMore: () => void;
  readonly testID?: string;
}

/**
 * Faixa de instrução do modo navegação (F4, `docs/plano-navegacao-no-app.md` §3): seta + distância até a
 * manobra + nome da rua (`banner.primary`), a manobra SEGUINTE quando já perto, e o aviso de sinalização da
 * via (F6) — sempre visível, não só na primeira vez (simplificação desta fatia; `docs/plano-navegacao-no-app.md`
 * §3 fala em "primeira navegação e nos termos", o resto fica para F5/F6).
 */
export const NavigationTopBar = memo(function NavigationTopBar({ current, next, state, onMore, testID }: NavigationTopBarProps) {
  return (
    <View style={styles.column} testID={testID}>
      <View style={styles.pill}>
        {current ? (
          <View style={styles.mainRow}>
            <ManeuverIcon maneuver={current.maneuver} color={theme.role.textPrimary} {...(testID ? { testID: `${testID}-icone` } : {})} />
            <View style={styles.texts}>
              <Text style={[styles.distance, tabularNums]} testID={testID ? `${testID}-distancia` : undefined}>
                {formatRemainingDistance(current.distanceToManeuverM)}
              </Text>
              <Text style={styles.street} numberOfLines={2}>
                {current.bannerPrimary}
              </Text>
            </View>
            <MoreOptionsButton onPress={onMore} />
          </View>
        ) : (
          <View style={styles.mainRow}>
            {/* `state` já diz "sem rota" quando é esse o motivo — nunca as duas mensagens juntas ("calculando" + "sem rota"). */}
            {state ? <View style={styles.texts} /> : <Text style={[styles.street, styles.texts]}>Calculando a rota…</Text>}
            <MoreOptionsButton onPress={onMore} />
          </View>
        )}
        {next ? (
          <View style={styles.nextRow} testID={testID ? `${testID}-proxima` : undefined}>
            <ManeuverIcon maneuver={next.maneuver} size={18} color={theme.role.textSecondary} />
            <Text style={styles.nextText} numberOfLines={1}>
              Depois, {next.bannerPrimary}
            </Text>
          </View>
        ) : null}
      </View>
      {state ? (
        <View style={styles.alert}>
          <InlineAlert tone={state.tone} message={state.message} testID={testID ? `${testID}-aviso` : undefined} />
        </View>
      ) : null}
      <Text style={styles.disclaimer}>A sinalização da via vale mais do que estas instruções.</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  column: { gap: theme.spacing['2'] },
  pill: {
    borderRadius: theme.radius.xl,
    backgroundColor: tokens.color.overlay.glassOnMap,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['3'],
    gap: theme.spacing['2'],
  },
  // O fundo do aviso é translúcido: sem base cheia, os nomes de rua do mapa passavam por baixo do texto.
  alert: { borderRadius: theme.radius.md, overflow: 'hidden', backgroundColor: theme.role.surface },
  mainRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  texts: { flex: 1, gap: 2 },
  // Era `title` (22, fora da escala de 4 tamanhos — docs/visual-seis-regras.md §3); `heading` (28) casa com o
  // relógio do rodapé de navegação (`NavigationFooter.etaClock`).
  distance: { color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.3 },
  street: { color: theme.role.textPrimary, ...textStyle('semibold', 'body') },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['2'], paddingTop: theme.spacing['1'], borderTopWidth: 1, borderTopColor: theme.role.border },
  nextText: { flex: 1, color: theme.role.textSecondary, ...textStyle('regular', 'small') },
  disclaimer: {
    alignSelf: 'center',
    maxWidth: '100%',
    paddingHorizontal: theme.spacing['3'],
    paddingVertical: theme.spacing['1'],
    borderRadius: theme.radius.lg,
    backgroundColor: tokens.color.overlay.glassOnMap,
    color: theme.role.textMuted,
    ...textStyle('regular', 'caption'),
    textAlign: 'center',
  },
});
