import { memo } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { LinkButton, theme, textStyle } from '@vuumbora/ui';
import { LEGAL_LABELS, LEGAL_ROUTE } from '../../legal/legalDocuments';

/**
 * Aviso de termos da abertura (mesma peça do passageiro). O aceite que vale é o do cadastro (duas caixas, cada uma com
 * o texto): esta linha só informa e leva aos dois documentos.
 */
export const LegalNotice = memo(function LegalNotice() {
  return (
    <View style={styles.root}>
      <Text style={styles.text}>Ao continuar, você concorda com nossos Termos de Uso e Política de Privacidade.</Text>
      <View style={styles.links}>
        <LinkButton
          label={LEGAL_LABELS.terms.title}
          onPress={() => router.push(LEGAL_ROUTE.terms)}
          testID="legal-terms-link"
        />
        <LinkButton
          label={LEGAL_LABELS.privacy.title}
          onPress={() => router.push(LEGAL_ROUTE.privacy)}
          testID="legal-privacy-link"
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { gap: theme.spacing['1'] },
  text: { color: theme.role.textSecondary, ...textStyle('regular', 'small'), textAlign: 'center' },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: theme.spacing['2'] },
});
