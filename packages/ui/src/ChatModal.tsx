import { memo, useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MessageCircle, RotateCcw, SendHorizontal } from 'lucide-react-native';
import { theme } from '@vuumbora/tokens';
import { EmptyState } from './EmptyState';
import { InlineAlert } from './InlineAlert';
import { LoadingSkeleton } from './LoadingSkeleton';
import { PressableScale } from './PressableScale';
import { ScreenHeader } from './ScreenHeader';
import { textStyle } from './typography';
import { useKeyboardHeight } from './useKeyboardHeight';

/** Mesma forma do controlador de `@vuumbora/api-client/trip`, sem depender dele. */
export interface ChatEntry {
  readonly key: string;
  readonly text: string;
  readonly mine: boolean;
  readonly at: string;
  readonly status: 'sending' | 'failed' | 'sent' | 'read';
}

export interface ChatModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  /** Nome de quem está do outro lado. */
  readonly title: string;
  /** O que ajuda a reconhecer a pessoa: carro e placa, endereço. */
  readonly subtitle?: string;
  readonly entries: readonly ChatEntry[];
  readonly loaded: boolean;
  /** `false` = a corrida terminou: só leitura. */
  readonly open: boolean;
  readonly offline?: boolean;
  readonly quickReplies: readonly string[];
  /** Aviso curto na conversa vazia. */
  readonly hint: string;
  readonly maxLength: number;
  readonly onSend: (text: string) => void;
  readonly onRetry: (key: string) => void;
  readonly testID?: string;
}

const clock = (iso: string): string => {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const STATUS_LABEL: Record<ChatEntry['status'], string> = { sending: 'Enviando', failed: 'Não enviada', sent: 'Enviada', read: 'Lida' };

/** A conversa da corrida, por cima da tela dela: o mapa e a navegação continuam vivos por baixo. */
export const ChatModal = memo(function ChatModal(props: ChatModalProps) {
  const { visible, onClose, testID } = props;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent testID={testID}>
      {/* Montado só enquanto visível: o rascunho e a rolagem começam limpos a cada abertura. */}
      {visible ? <Conversation {...props} /> : null}
    </Modal>
  );
});

function Conversation({ onClose, title, subtitle, entries, loaded, open, offline = false, quickReplies, hint, maxLength, onSend, onRetry, testID }: ChatModalProps) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [draft, setDraft] = useState('');
  const ready = draft.trim().length > 0;

  // Teclado aberto encolhe a lista: sem isto a última mensagem fica atrás dele.
  useEffect(() => {
    const timer = setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50);
    return () => clearTimeout(timer);
  }, [keyboard]);

  function submit() {
    if (!ready) return;
    onSend(draft);
    setDraft('');
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      // `keyboard` vem sem a barra do sistema, que continua embaixo dele.
      style={[styles.screen, { paddingTop: insets.top, paddingBottom: keyboard + insets.bottom }]}
    >
      <View style={styles.column}>
        <View style={styles.header}>
          <ScreenHeader align="left" title={title} {...(subtitle ? { subtitle } : {})} onBack={onClose} {...(testID ? { testID: `${testID}-topo` } : {})} />
        </View>

        <ScrollView
          ref={scroll}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: entries.length > 1 })}
          {...(testID ? { testID: `${testID}-lista` } : {})}
        >
          {!loaded && entries.length === 0 ? (
            <View style={styles.loading}>
              <LoadingSkeleton variant="block" height={44} />
              <LoadingSkeleton variant="block" height={44} />
            </View>
          ) : entries.length === 0 && open ? (
            <EmptyState
              icon={(props) => <MessageCircle {...props} strokeWidth={1.75} />}
              title="Nenhuma mensagem ainda"
              description={hint}
            />
          ) : (
            entries.map((entry) => <Bubble key={entry.key} entry={entry} onRetry={onRetry} />)
          )}
        </ScrollView>

        {open ? (
          <View style={styles.composer}>
            {offline ? <InlineAlert tone="warning" message="Sem conexão. A mensagem só sai quando a internet voltar." /> : null}
            {/* Um toque responde: o motorista está dirigindo, e o passageiro, na rua. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.replies} style={styles.repliesRow}>
              {quickReplies.map((reply) => (
                <PressableScale key={reply} onPress={() => onSend(reply)} accessibilityRole="button" accessibilityLabel={`Enviar: ${reply}`} style={styles.reply}>
                  <Text style={styles.replyText}>{reply}</Text>
                </PressableScale>
              ))}
            </ScrollView>
            <View style={styles.inputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Escreva uma mensagem"
                placeholderTextColor={theme.role.textMuted}
                accessibilityLabel="Mensagem"
                maxLength={maxLength}
                multiline
                submitBehavior="submit"
                returnKeyType="send"
                onSubmitEditing={submit}
                style={styles.input}
                {...(testID ? { testID: `${testID}-campo` } : {})}
              />
              <PressableScale
                onPress={submit}
                disabled={!ready}
                accessibilityRole="button"
                accessibilityLabel="Enviar mensagem"
                accessibilityState={{ disabled: !ready }}
                style={[styles.send, !ready && styles.sendOff]}
                {...(testID ? { testID: `${testID}-enviar` } : {})}
              >
                <SendHorizontal size={20} color={theme.role.ctaText} strokeWidth={2} />
              </PressableScale>
            </View>
          </View>
        ) : (
          <View style={styles.composer}>
            <InlineAlert tone="info" message="A corrida terminou, e a conversa foi encerrada." {...(testID ? { testID: `${testID}-encerrada` } : {})} />
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const Bubble = memo(function Bubble({ entry, onRetry }: { readonly entry: ChatEntry; readonly onRetry: (key: string) => void }) {
  const failed = entry.status === 'failed';
  const body = (
    <>
      <View style={[styles.bubble, entry.mine ? styles.bubbleMine : styles.bubbleTheirs, failed && styles.bubbleFailed]}>
        <Text style={[styles.text, entry.mine && !failed && styles.textMine]}>{entry.text}</Text>
      </View>
      <View style={[styles.meta, entry.mine && styles.metaMine]}>
        {failed ? <RotateCcw size={12} color={theme.role.danger} strokeWidth={2} /> : null}
        <Text style={[styles.metaText, failed && styles.metaFailed]}>
          {failed ? 'Não enviada. Toque para tentar de novo' : entry.mine ? `${clock(entry.at)} · ${STATUS_LABEL[entry.status]}` : clock(entry.at)}
        </Text>
      </View>
    </>
  );
  const align = [styles.entry, entry.mine && styles.entryMine];
  return failed ? (
    <Pressable onPress={() => onRetry(entry.key)} accessibilityRole="button" accessibilityLabel={`Não enviada: ${entry.text}. Tentar de novo`} style={align}>
      {body}
    </Pressable>
  ) : (
    <View style={align} accessible accessibilityLabel={`${entry.mine ? 'Você' : 'Recebida'}, ${clock(entry.at)}: ${entry.text}${entry.mine ? `. ${STATUS_LABEL[entry.status]}` : ''}`}>
      {body}
    </View>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.role.screen },
  column: { flex: 1, width: '100%', maxWidth: theme.layout.contentMaxWidth, alignSelf: 'center' },
  header: { paddingHorizontal: theme.spacing['2'], paddingVertical: theme.spacing['2'], borderBottomWidth: 1, borderBottomColor: theme.role.border },
  list: { flex: 1 },
  // `flexGrow` + `flex-end`: conversa curta fica junto do campo, onde está o dedo.
  listContent: { flexGrow: 1, justifyContent: 'flex-end', padding: theme.spacing['4'], gap: theme.spacing['3'] },
  loading: { gap: theme.spacing['3'] },
  entry: { maxWidth: '84%', alignSelf: 'flex-start', gap: theme.spacing['1'] },
  entryMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubble: { borderRadius: theme.radius.xl, paddingHorizontal: theme.spacing['4'], paddingVertical: theme.spacing['3'] },
  bubbleTheirs: { backgroundColor: theme.role.surfaceElevated, borderBottomLeftRadius: theme.radius.sm },
  bubbleMine: { backgroundColor: theme.role.ctaBackground, borderBottomRightRadius: theme.radius.sm },
  bubbleFailed: { backgroundColor: theme.role.surface, borderWidth: 1, borderColor: theme.role.danger },
  text: { color: theme.role.textPrimary, ...textStyle('regular', 'body') },
  textMine: { color: theme.role.ctaText },
  meta: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing['1'], paddingHorizontal: theme.spacing['1'] },
  metaMine: { justifyContent: 'flex-end' },
  metaText: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  metaFailed: { color: theme.role.danger },
  composer: { gap: theme.spacing['2'], paddingHorizontal: theme.spacing['4'], paddingTop: theme.spacing['2'], paddingBottom: theme.spacing['3'] },
  repliesRow: { flexGrow: 0, marginHorizontal: -theme.spacing['4'] },
  replies: { gap: theme.spacing['2'], paddingHorizontal: theme.spacing['4'] },
  reply: {
    minHeight: theme.layout.touchTarget,
    justifyContent: 'center',
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.role.borderControl,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['2'],
  },
  replyText: { color: theme.role.textPrimary, ...textStyle('medium', 'small') },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.spacing['2'] },
  input: {
    flex: 1,
    minHeight: theme.layout.touchTarget,
    maxHeight: 132,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.role.borderControl,
    backgroundColor: theme.role.input,
    color: theme.role.textPrimary,
    paddingHorizontal: theme.spacing['4'],
    paddingVertical: theme.spacing['2'],
    ...textStyle('regular', 'body'),
  },
  send: {
    width: theme.layout.touchTarget,
    height: theme.layout.touchTarget,
    borderRadius: theme.layout.touchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.role.ctaBackground,
  },
  sendOff: { backgroundColor: theme.role.ctaMuted },
});
