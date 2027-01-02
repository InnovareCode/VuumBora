import { memo } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { focusRingStyle, theme, textStyle, useKeyboardFocusRing } from '@vuumbora/ui';

export interface OnlineToggleProps {
  readonly online: boolean;
  /** Entre o toque e a confirmação (sem servidor ainda, ver nota) — giro na bolinha, chave não muda. */
  readonly loading?: boolean;
  readonly onToggle: (next: boolean) => void;
}

const SWITCH_WIDTH = 128;
/** Até onde o texto da chave acompanha a letra do aparelho; a chave cresce junto, senão sairia "Onlin…". */
const MAX_LABEL_SCALE = 1.4;

// Anel de foco de teclado da chave — fora do alvo, raio de pílula (mesma receita do `ButtonCore`/`SegmentedControl`).
const FOCUS_RING = focusRingStyle('outside', theme.radius.pill);

/**
 * Cartão de status da Home do motorista (ficha M05 §2/§4, componente local
 * `DriverStatusCard` da ficha — mantido neste arquivo por ser a mesma peça que já
 * existia, agora reescrita). Duas regras de domínio (MOTORISTA.md) que o código
 * respeita, não só a aparência:
 * 1. "Não permitir online antes de cadastro e documentação aprovados" — a Home só
 *    monta este cartão com o cadastro APROVADO e sem documento vencido (fatia D6:
 *    `canGoOnline`, a mesma regra do servidor); antes disso o lugar é do cartão do
 *    cadastro (`VerificationStatusCard`, M04). O ramo "não aprovado" que morava aqui
 *    ("Cadastro em análise...", fixo, inalcançável) saiu: era o Q5.
 * 2. "Atualizar status com confirmação do backend; não assumir sucesso otimista" —
 *    como não há backend ainda, o pai simula a confirmação (`loading`) antes de
 *    comitar o novo estado; aqui dentro, a chave só reflete `online` quando
 *    `loading` for `false` — nunca otimista, mesmo em demonstração.
 *
 * **Um controle só** (pedido do dono, 31/12/2026): a chave diz o estado por extenso, verde com
 * "Online" ou vermelha com "Offline", texto branco. O botão "Ficar online/offline" do pé saiu.
 */
export const OnlineToggle = memo(function OnlineToggle({ online, loading = false, onToggle }: OnlineToggleProps) {
  const { focusVisible, focusProps } = useKeyboardFocusRing();
  const checked = online;
  const width = Math.round(SWITCH_WIDTH * Math.min(MAX_LABEL_SCALE, Math.max(1, useWindowDimensions().fontScale)));

  // No web, o Pressable só trata a tecla Espaço em role `button`/`menuitem` (react-native-web, `PressResponder`):
  // `role="switch"` só alternaria com Enter, e quem usa teclado espera Espaço (mesma causa raiz do `ConsentCheckbox`).
  const spaceKeyProps =
    Platform.OS === 'web'
      ? ({
          onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key === ' ' && !loading) {
              event.preventDefault(); // não rola a página
              onToggle(!online);
            }
          },
        } as object)
      : {};

  return (
    <View style={styles.root} testID="online-toggle-card">
      <View style={styles.titleRow}>
        <Text style={styles.statusTitle} accessibilityRole="header">
          {checked ? 'Você está online' : 'Você está offline'}
        </Text>
        <Pressable
          {...spaceKeyProps}
          {...focusProps}
          onPress={() => onToggle(!online)}
          disabled={loading}
          accessibilityRole="switch"
          // `aria-checked`/`aria-busy` direto: o react-native-web não traduz `accessibilityState` para `aria-*` (o
          // `disabled` sim, via `disabled` do Pressable acima — achado da Íris em c87ac9b, "role=switch sem aria-checked").
          aria-checked={checked}
          aria-busy={loading}
          accessibilityLabel={checked ? 'Online. Toque para ficar offline' : 'Offline. Toque para ficar online'}
          style={[styles.switchPill, { width }, checked ? styles.switchOn : styles.switchOff, focusVisible && FOCUS_RING]}
        >
          <Text style={styles.switchLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_LABEL_SCALE}>
            {checked ? 'Online' : 'Offline'}
          </Text>
          <View style={styles.thumb}>
            {loading ? <ActivityIndicator size="small" color={checked ? theme.role.successFill : theme.role.dangerFill} /> : null}
          </View>
        </Pressable>
      </View>
      <Text style={styles.apoio}>{checked ? 'Procurando corridas perto de você' : 'Fique online para receber corridas.'}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { gap: theme.spacing['1'] },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing['3'] },
  statusTitle: { flex: 1, color: theme.role.textPrimary, ...textStyle('bold', 'heading'), letterSpacing: -0.4 },
  apoio: { color: theme.role.textSecondary, ...textStyle('regular', 'body') },
  // Largura fixa (`width`): "Online" e "Offline" têm tamanhos diferentes e a chave não pode mudar de largura ao alternar.
  switchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.layout.touchTarget,
    borderRadius: theme.radius.pill,
    padding: 6,
  },
  switchOn: { backgroundColor: theme.role.successFill },
  // A bolinha muda de lado com o estado: desligada à esquerda, ligada à direita.
  switchOff: { flexDirection: 'row-reverse', backgroundColor: theme.role.dangerFill },
  switchLabel: { flex: 1, textAlign: 'center', paddingHorizontal: 6, color: theme.role.onFill, ...textStyle('bold', 'body') },
  thumb: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.role.onFill },
});
