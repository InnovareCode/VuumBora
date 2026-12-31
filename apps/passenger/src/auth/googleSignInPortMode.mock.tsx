/**
 * Modo MOCK da porta do Google (desenvolvimento — ver `./googleSignInPortMode.ts`). Sem Credential Manager
 * instalado (fatia L0 pendente), o "seletor de contas do Android" vira um escolhedor NOSSO
 * (`GoogleSignInPickerHost`, montado uma vez em `app/_layout.tsx`): a pessoa que está testando escolhe um cenário, e
 * esta porta devolve exatamente o `GoogleSignInOutcome` que esse cenário produz.
 *
 * Os `sub`/e-mail de cada cenário são FIXOS de propósito (não aleatórios): usar o MESMO cenário duas vezes reproduz
 * o MESMO `sub` no `idToken` fake, que é o que `createMockIdentityApi` usa para decidir `signed_in` (ver o
 * comentário do topo de `mock-adapter.ts`) — então "Ana" cria conta na 1ª vez e entra direto da 2ª vez em diante,
 * sem precisar editar nada. "Carlos" só vira `link_required` se uma conta normal (senha) com o e-mail dele já
 * existir no mock: cadastre-a primeiro pelo formulário de sempre.
 *
 * Canário de CI (mesma ideia de `VUUMBORA_MOCK_MODE_CANARY` em `src/identity/mode.mock.ts`): este arquivo não pode
 * aparecer no bundle de `preview`/`production` — só entra quando o resolver do `metro.config.js` aponta
 * `./googleSignInPortMode` para cá.
 */
import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { theme } from '@vuumbora/tokens';
import { MockBadge, SecondaryButton, SurfaceRaised, textStyle, withAlpha } from '@vuumbora/ui';
import type { GoogleSignInOutcome, GoogleSignInPort } from './googleSignInPortMode';

export const VUUMBORA_GOOGLE_MOCK_CANARY = 'vuumbora-google-signin-mock-canary-l1';

interface MockAccountScenario {
  readonly key: string;
  readonly label: string;
  readonly caption: string;
  readonly build: (nonce: string) => string;
}

function tokenFor(nonce: string, claims: { sub: string; email: string; name: string; emailVerified: boolean }): string {
  return JSON.stringify({ ...claims, nonce });
}

const SCENARIOS: readonly MockAccountScenario[] = [
  {
    key: 'nova-conta',
    label: 'Ana Oliveira — ana.mock@gmail.com',
    caption: 'Conta nova na 1ª vez (vai para "Falta pouco"); da 2ª em diante entra direto.',
    build: (nonce) => tokenFor(nonce, { sub: 'mock-google-sub-ana', email: 'ana.mock@gmail.com', name: 'Ana Oliveira', emailVerified: true }),
  },
  {
    key: 'vincular',
    label: 'Carlos Souza — carlos.mock@gmail.com',
    caption: 'Só vira "Você já tem conta" se você cadastrar antes, pelo formulário normal, uma conta com este e-mail.',
    build: (nonce) => tokenFor(nonce, { sub: 'mock-google-sub-carlos', email: 'carlos.mock@gmail.com', name: 'Carlos Souza', emailVerified: true }),
  },
  {
    key: 'email-nao-verificado',
    label: 'Conta com e-mail não verificado',
    caption: 'Simula `403 google_email_unverified`.',
    build: (nonce) =>
      tokenFor(nonce, { sub: 'mock-google-sub-nao-verificado', email: 'nao.verificado.mock@gmail.com', name: 'Sem Verificação', emailVerified: false }),
  },
  {
    key: 'token-invalido',
    label: 'Token corrompido (forçar erro)',
    caption: 'Simula `401 invalid_google_token` (resposta malformada do Google).',
    build: () => 'isto-nao-e-um-json-valido',
  },
];

interface PendingRequest {
  readonly nonce: string;
  readonly resolve: (outcome: GoogleSignInOutcome) => void;
}

let pending: PendingRequest | null = null;
let notify: (() => void) | null = null;

export function createGoogleSignInPort(): GoogleSignInPort {
  return {
    signIn(nonce) {
      return new Promise<GoogleSignInOutcome>((resolve) => {
        pending = { nonce, resolve };
        notify?.();
      });
    },
  };
}

function resolvePending(outcome: GoogleSignInOutcome): void {
  const request = pending;
  pending = null;
  notify?.();
  request?.resolve(outcome);
}

/**
 * Montado uma vez em `app/_layout.tsx`. Fica invisível (`pending === null`) até algum botão "Continuar com o
 * Google" chamar `signIn`; aí mostra o escolhedor e, ao escolher, resolve a promessa que a tela está esperando.
 */
export function GoogleSignInPickerHost() {
  const [, forceRender] = useState(0);

  useEffect(() => {
    notify = () => forceRender((count) => count + 1);
    return () => {
      notify = null;
    };
  }, []);

  if (pending === null) return null;
  const nonce = pending.nonce;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => resolvePending({ status: 'cancelled' })} statusBarTranslucent>
      <View style={styles.scrim}>
        <View accessibilityViewIsModal>
          <SurfaceRaised style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              Escolher uma conta (simulação)
            </Text>
            <MockBadge label="sem Credential Manager — a fatia L0 ainda não instalou a biblioteca" testID="google-mock-picker-badge" />
            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              {SCENARIOS.map((scenario) => (
                <SecondaryButton
                  key={scenario.key}
                  label={scenario.label}
                  onPress={() => resolvePending({ status: 'success', idToken: scenario.build(nonce) })}
                  testID={`google-mock-picker-${scenario.key}`}
                />
              ))}
              <Text style={styles.caption}>{SCENARIOS.map((scenario) => `${scenario.label}: ${scenario.caption}`).join('\n')}</Text>
            </ScrollView>
            <View style={styles.footerActions}>
              <SecondaryButton
                label="Nenhuma conta Google neste aparelho"
                onPress={() => resolvePending({ status: 'no_account' })}
                testID="google-mock-picker-no-account"
              />
              <SecondaryButton
                label="Cancelar"
                onPress={() => resolvePending({ status: 'cancelled' })}
                testID="google-mock-picker-cancel"
              />
            </View>
          </SurfaceRaised>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: withAlpha(theme.role.screen, theme.opacity.scrim),
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.layout.screenPadding,
  },
  card: {
    width: '100%',
    maxWidth: theme.layout.contentMaxWidth - theme.layout.screenPadding * 2,
    maxHeight: '85%',
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderTopColor: theme.role.edgeTop,
    borderColor: theme.role.edgeBottom,
    padding: theme.spacing['5'],
    gap: theme.spacing['3'],
  },
  // Escala de 4 tamanhos (docs/visual-seis-regras.md §3) — era 'subtitle' (18, fora da escala nova).
  title: { color: theme.role.textPrimary, ...textStyle('bold', 'body') },
  list: { flexGrow: 0 },
  listContent: { gap: theme.spacing['2'] },
  caption: { color: theme.role.textMuted, ...textStyle('regular', 'small'), marginTop: theme.spacing['1'] },
  footerActions: { gap: theme.spacing['2'] },
});

// Referenciado só para o canário não ser cortado como "export não usado" — sem efeito em runtime.
void VUUMBORA_GOOGLE_MOCK_CANARY;
