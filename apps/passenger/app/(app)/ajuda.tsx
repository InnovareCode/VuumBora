import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Mail, MessageCircle, Phone } from 'lucide-react-native';
import { InlineAlert, LinkButton, ListRow, PanelGroup, PanelScreen, SectionHeader, Toast, theme, textStyle } from '@vuumbora/ui';
import { clipboardPort } from '../../src/support/clipboardPort';
import {
  EMERGENCY_PHONE,
  WHATSAPP_DISPLAY,
  buildHelpMessage,
  openEmergencyDialer,
  openSupportEmail,
  openWhatsApp,
} from '../../src/support/supportChannels';

type ChannelFailure = 'whatsapp' | 'phone' | null;

/**
 * P14 — Ajuda e segurança (`docs/fichas-de-tela/P14-ajuda-e-seguranca.md`), onda 5 do padrão
 * premium. Tela nova — não existia. Canal decidido pelo dono nesta missão: WhatsApp
 * (84) 3113-2584 (o mesmo do site). "Ligar 190" sem dar a entender que a VuumBora é avisada
 * (ficha §2, PP-11): o texto diz só "Polícia Militar, em emergência", nunca algo como "avisamos
 * a VuumBora".
 *
 * Mesma regra da P13 (PP-15): entra só linha com destino real. "Central de Ajuda" (dúvidas
 * frequentes) e "Reportar um problema" como item próprio NÃO entram (ficha §2: central vazia é
 * botão de mentira; reportar é a mesma conversa do WhatsApp, com a corrida no texto).
 */
export default function HelpScreen() {
  const { tripDestino, tripData } = useLocalSearchParams<{ tripDestino?: string; tripData?: string }>();
  const [failure, setFailure] = useState<ChannelFailure>(null);
  const [copied, setCopied] = useState(false);

  async function handleWhatsApp() {
    setFailure(null);
    const ok = await openWhatsApp(buildHelpMessage(tripData));
    if (!ok) setFailure('whatsapp');
  }

  async function handleEmergencyCall() {
    setFailure(null);
    const ok = await openEmergencyDialer();
    if (!ok) setFailure('phone');
  }

  async function handleCopyWhatsAppNumber() {
    const ok = await clipboardPort.copyText(WHATSAPP_DISPLAY);
    if (ok) setCopied(true);
  }

  return (
    <PanelScreen
      title="Como podemos ajudar?"
      onBack={() => router.back()}
      overlay={<Toast message="Número copiado" visible={copied} onDismiss={() => setCopied(false)} testID="help-whatsapp-copied-toast" />}
      testID="help-screen"
    >
        {tripDestino ? (
          <View style={styles.tripCard} testID="help-trip-card">
            <View style={styles.tripText}>
              <Text style={styles.tripLabel}>Corrida em questão</Text>
              <Text style={styles.tripValue} numberOfLines={2}>
                {tripDestino}
                {tripData ? ` · ${tripData}` : ''}
              </Text>
            </View>
            <LinkButton label="Trocar" onPress={() => router.push('/historico')} testID="help-trip-change" />
          </View>
        ) : null}

        <PanelGroup>
          <ListRow
            bare
            icon={<MessageCircle size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Falar no WhatsApp"
            value="Atendimento por pessoas de Natal"
            valueLines={2}
            onPress={() => void handleWhatsApp()}
            accessibilityLabel="Falar no WhatsApp, abre o WhatsApp"
            testID="help-whatsapp-row"
          />
          <ListRow
            bare
            icon={<Mail size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
            label="Seus dados pessoais"
            value="Pedidos sobre os seus dados (LGPD)"
            valueLines={2}
            onPress={() => void openSupportEmail()}
            accessibilityLabel="Seus dados pessoais, abre o e-mail"
            testID="help-privacy-request-row"
          />
        </PanelGroup>

        {failure === 'whatsapp' ? (
          <InlineAlert tone="warning" title="Não foi possível abrir o WhatsApp" message={`Nosso número é ${WHATSAPP_DISPLAY}.`} testID="help-whatsapp-failure">
            <LinkButton role="button" label="Copiar número" onPress={() => void handleCopyWhatsAppNumber()} testID="help-whatsapp-copy" />
          </InlineAlert>
        ) : null}

        <SectionHeader title="Segurança" testID="help-security-section" />
        <ListRow
            bare
          icon={<Phone size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
          label={`Ligar ${EMERGENCY_PHONE}`}
          value="Polícia Militar, em emergência."
          valueLines={2}
          onPress={() => void handleEmergencyCall()}
          accessibilityLabel={`Ligar ${EMERGENCY_PHONE}, abre o discador`}
          testID="help-emergency-row"
        />
        {failure === 'phone' ? (
          <InlineAlert tone="warning" message="Este aparelho não faz ligações." testID="help-phone-failure" />
        ) : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  tripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['3'],
    borderRadius: theme.radius.xxl,
    backgroundColor: theme.role.surfaceElevated,
    padding: theme.spacing['4'],
  },
  tripText: { flex: 1, gap: 2 },
  tripLabel: { color: theme.role.textSecondary, ...textStyle('regular', 'caption') },
  tripValue: { color: theme.role.textPrimary, ...textStyle('medium', 'small') },
});
