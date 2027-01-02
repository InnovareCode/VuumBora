/**
 * A conversa da corrida ligada à tela: igual nos dois apps, que só trocam quem fala com o servidor e os textos prontos.
 * `RideChat` fica uma vez no layout do app, por cima de qualquer tela; a tela da corrida diz com quem é a conversa
 * (`useRideChatContext`) e põe o botão onde couber (`RideChatButton`). Assim ela não fecha nem perde o que a pessoa está
 * escrevendo quando a corrida muda de fase.
 */
import { useEffect, useSyncExternalStore, type ReactElement } from 'react';
import { AppState } from 'react-native';
import { ChatButton } from './ChatButton';
import { ChatModal, type ChatEntry } from './ChatModal';
import { useNetworkStatus } from './useNetworkStatus';

export interface RideChatState {
  readonly loaded: boolean;
  readonly open: boolean;
  readonly entries: readonly ChatEntry[];
  readonly unread: number;
}
/** A parte de `ConversationController` (`@vuumbora/api-client/trip`) usada aqui. */
export interface RideChatController {
  getState(): RideChatState;
  subscribe(listener: () => void): () => void;
  send(text: string): void;
  retry(key: string): void;
  setViewing(viewing: boolean): void;
  stop(): void;
}
export interface RideChatOptions<TTripId extends string> {
  readonly start: (tripId: TTripId) => RideChatController;
  readonly withWhom: string;
  readonly quickReplies: readonly string[];
  readonly hint: string;
  readonly maxLength: number;
  /** Tira da barra os avisos de mensagem: a conversa abriu, ou a corrida acabou e ela não existe mais. */
  readonly clearAlerts?: () => void;
  /** Uma chamada por mensagem nova que chega com a conversa fechada. O que já estava lá quando a corrida abriu não conta. */
  readonly onIncoming?: (text: string, messageId: string) => void;
}
export interface RideChatContext<TTripId extends string> {
  readonly tripId: TTripId;
  readonly title: string;
  readonly subtitle?: string | undefined;
}
export interface RideChatParts<TTripId extends string> {
  readonly RideChat: () => ReactElement | null;
  readonly RideChatButton: (props: { readonly testID?: string }) => ReactElement | null;
  /** `null` = sem ninguém do outro lado: a conversa fecha. */
  readonly useRideChatContext: (context: RideChatContext<TTripId> | null) => void;
  /** Toque no aviso: abre agora, ou assim que a tela da corrida estiver pronta. */
  readonly openRideChat: () => void;
  readonly isRideChatOnScreen: () => boolean;
}

interface Snapshot<TTripId extends string> {
  readonly context: RideChatContext<TTripId> | null;
  readonly wanted: boolean;
  readonly chat: RideChatState;
}
/** Toque no aviso sem corrida na tela: se ela não aparecer logo, a próxima corrida não deve abrir a conversa sozinha. */
const OPEN_REQUEST_MS = 10_000;
const EMPTY: RideChatState = { loaded: false, open: true, entries: [], unread: 0 };

export function createRideChat<TTripId extends string>(options: RideChatOptions<TTripId>): RideChatParts<TTripId> {
  const listeners = new Set<() => void>();
  let snapshot: Snapshot<TTripId> = { context: null, wanted: false, chat: EMPTY };
  let controller: RideChatController | null = null;

  let appActive = AppState.currentState === 'active';
  /** Aberta E com o app na frente: atrás de outro app ninguém leu nada, e o aviso precisa tocar. */
  const onScreen = () => appActive && snapshot.wanted && snapshot.context !== null;
  function update(change: Partial<Snapshot<TTripId>>): void {
    const before = onScreen();
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
    settle(before);
  }
  function settle(before: boolean): void {
    if (onScreen() === before) return;
    controller?.setViewing(!before);
    if (!before) options.clearAlerts?.();
  }
  AppState.addEventListener('change', (next) => {
    const before = onScreen();
    appActive = next === 'active';
    settle(before);
  });
  function setContext(context: RideChatContext<TTripId> | null): void {
    const previous = snapshot.context;
    if (previous?.tripId === context?.tripId) {
      if (previous?.title !== context?.title || previous?.subtitle !== context?.subtitle) update({ context });
      return;
    }
    controller?.stop();
    controller = null;
    if (previous) options.clearAlerts?.();
    if (!context) return update({ context: null, wanted: false, chat: EMPTY });
    const started = options.start(context.tripId);
    controller = started;
    started.subscribe(() => {
      const before = snapshot.chat;
      const chat = started.getState();
      update({ chat });
      if (!before.loaded || onScreen()) return;
      const known = new Set(before.entries.map((entry) => entry.key));
      for (const entry of chat.entries) if (!entry.mine && !known.has(entry.key)) options.onIncoming?.(entry.text, entry.key);
    });
    update({ context, chat: started.getState() });
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const useSnapshot = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  const open = () => {
    update({ wanted: true });
    if (snapshot.context) return;
    setTimeout(() => {
      if (!snapshot.context) update({ wanted: false });
    }, OPEN_REQUEST_MS);
  };
  const close = () => update({ wanted: false });
  const send = (text: string) => controller?.send(text);
  const retry = (key: string) => controller?.retry(key);

  return {
    openRideChat: open,
    isRideChatOnScreen: onScreen,
    useRideChatContext(context) {
      const { tripId, title, subtitle } = context ?? {};
      useEffect(() => {
        setContext(tripId !== undefined && title !== undefined ? { tripId, title, subtitle } : null);
      }, [tripId, title, subtitle]);
      useEffect(() => () => setContext(null), []);
    },
    RideChatButton({ testID }) {
      const { context, chat } = useSnapshot();
      return context ? <ChatButton withWhom={options.withWhom} unread={chat.unread} onPress={open} {...(testID ? { testID } : {})} /> : null;
    },
    RideChat() {
      const { context, wanted, chat } = useSnapshot();
      const online = useNetworkStatus();
      return (
        <ChatModal
          visible={wanted && context !== null}
          onClose={close}
          title={context?.title ?? ''}
          {...(context?.subtitle ? { subtitle: context.subtitle } : {})}
          entries={chat.entries}
          loaded={chat.loaded}
          open={chat.open}
          offline={!online}
          quickReplies={options.quickReplies}
          hint={options.hint}
          maxLength={options.maxLength}
          onSend={send}
          onRetry={retry}
          testID="conversa"
        />
      );
    },
  };
}
