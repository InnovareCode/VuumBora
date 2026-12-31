import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BadgeCheck, CircleAlert, ClipboardList, Hourglass, Info, ShieldAlert, TriangleAlert } from 'lucide-react-native';
import { LoadingSkeleton, SecondaryButton, theme, textStyle, withAlpha } from '@vuumbora/ui';
import type { SummaryTarget, SummaryTone, VerificationSummary } from '../../onboarding/verificationModel';

const TONE_COLOR: Record<SummaryTone, string> = {
  info: theme.role.info,
  warning: theme.role.warning,
  danger: theme.role.danger,
  success: theme.role.success,
};

function iconFor(key: string) {
  if (key === 'not_started') return Info;
  if (key === 'pending_documents') return ClipboardList;
  if (key === 'under_review') return Hourglass;
  if (key === 'changes_requested') return TriangleAlert;
  if (key === 'suspended') return ShieldAlert;
  if (key === 'approved') return BadgeCheck;
  return CircleAlert;
}

export interface VerificationStatusCardProps {
  readonly summary: VerificationSummary;
  readonly onAction?: (target: SummaryTarget) => void;
  /** Ação em andamento (ex.: abrindo o WhatsApp): spinner no botão. */
  readonly actionLoading?: boolean;
  readonly testID?: string;
}

/**
 * O cartão de status do cadastro (M04 §2): ocupa o lugar do "Você está offline · Ficar online" da Home enquanto o
 * motorista não pode dirigir, e abre a análise. `SurfaceRaised`, ícone 24 em pastilha tingida pelo tom, título
 * `body`, frase `small` e a ação como `SecondaryButton` — o CTA amarelo "Ficar online" só existe no aprovado.
 * Sem `numberOfLines`: título e frase quebram linha (motivo de recusa vem do servidor e pode ser longo).
 */
export const VerificationStatusCard = memo(function VerificationStatusCard({
  summary,
  onAction,
  actionLoading = false,
  testID,
}: VerificationStatusCardProps) {
  const color = TONE_COLOR[summary.tone];
  const Icon = iconFor(summary.key);
  const action = summary.action;
  return (
    <View style={styles.card} testID={testID}>
      <View style={styles.header}>
        <View style={[styles.iconBox, { backgroundColor: withAlpha(color, 0.14) }]}>
          <Icon size={24} color={color} strokeWidth={1.75} />
        </View>
        <Text style={styles.title} accessibilityRole="header" testID={testID ? `${testID}-title` : undefined}>
          {summary.title}
        </Text>
      </View>
      <Text style={styles.message} testID={testID ? `${testID}-message` : undefined}>
        {summary.message}
      </Text>
      {action && onAction ? (
        <SecondaryButton
          flat
          label={action.label}
          onPress={() => onAction(action.target)}
          loading={actionLoading}
          {...(testID ? { testID: `${testID}-action` } : {})}
        />
      ) : null}
    </View>
  );
});

/** Esqueleto do cartão (ficha M05 §5: "nunca mostrar 'Offline' antes de saber"). */
export function VerificationStatusCardSkeleton({ testID }: { readonly testID?: string }) {
  return (
    <View style={styles.card} testID={testID} accessibilityLabel="Carregando o estado do seu cadastro">
      <View style={styles.header}>
        {/* `LoadingSkeleton` embrulha SEMPRE num `View` de `width:'100%'` (do próprio `width`/`height` que
            se passa pro retângulo visível) — lado a lado numa `row`, os dois brigam pela largura inteira
            (o Yoga não encolhe filho com largura explícita por padrão) e o segundo some da viewport.
            Achado real em M05 (`?devCenario=carregando`), ver `bug_loadingskeleton_row_sem_flex_wrap`. */}
        <View style={styles.iconBox}>
          <LoadingSkeleton variant="block" width={44} height={44} />
        </View>
        <View style={styles.titleSkeleton}>
          <LoadingSkeleton variant="line" width={180} />
        </View>
      </View>
      <LoadingSkeleton variant="line" lines={2} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: theme.spacing['3'] },
  header: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['3'] },
  iconBox: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  titleSkeleton: { flex: 1, minWidth: 0 },
  // Era `subtitle` (18, fora da escala de 4 tamanhos — docs/visual-seis-regras.md §3); `body` (16) é o mesmo
  // tamanho que outros títulos de cartão do app (ex. nome do passageiro em `corrida.tsx`).
  title: { flex: 1, minWidth: 0, color: theme.role.textPrimary, ...textStyle('bold', 'body') },
  message: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
