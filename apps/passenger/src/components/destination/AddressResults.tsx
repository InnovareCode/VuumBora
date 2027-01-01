import { StyleSheet, Text, View } from 'react-native';
import { MapPin, SearchX } from 'lucide-react-native';
import type { GeoSearchResult } from '@vuumbora/api-client/passenger';
import { EmptyState, FadeIn, InlineAlert, LinkButton, ListRow, LoadingSkeleton, PanelGroup, SectionHeader, theme, textStyle } from '@vuumbora/ui';
import type { AddressSearchState } from '../../destination/useAddressSearch';
import { describeGeoProblem } from '../../geo/geoProblems';

export interface AddressResultsProps {
  readonly search: AddressSearchState & { retry(): void };
  /** "origem", "destino" ou "endereço": completa o texto do leitor de tela. */
  readonly purpose: string;
  readonly onPick: (result: GeoSearchResult) => void;
  readonly onChooseOnMap: () => void;
  /** "Entrar de novo" quando a sessão expirou no meio da busca. */
  readonly onSignIn: () => void;
}

/** Resultados da busca de endereço, com todos os estados dela. Usado em "Para onde vamos?" e em "Lugares salvos". */
export function AddressResults({ search, purpose, onPick, onChooseOnMap, onSignIn }: AddressResultsProps) {
  const problem = search.error ? describeGeoProblem(search.error, 'search') : undefined;
  return (
    <View style={styles.section}>
      <SectionHeader title="Resultados" mock={search.fromMock} mockLabel="endereços de exemplo" testID="results-section-header" />

      {search.status === 'loading' || search.status === 'idle' ? (
        <LoadingSkeleton variant="block" height={56} lines={3} testID="destination-search-loading" />
      ) : search.status === 'offline' ? (
        <Text style={styles.supportText} testID="destination-search-offline">
          Sem conexão para buscar endereços novos.
        </Text>
      ) : search.status === 'error' && problem ? (
        <View style={styles.section} testID="destination-search-error">
          <InlineAlert tone="danger" title={problem.title} message={problem.description} testID={`destination-search-problem-${problem.key}`} />
          <LinkButton label={problem.actionLabel} onPress={problem.action === 'sign_in' ? onSignIn : search.retry} role="button" align="flex-start" testID="destination-search-problem-action" />
        </View>
      ) : search.status === 'empty' ? (
        <EmptyState
          title="Nenhum endereço encontrado"
          description="Tente outro nome de rua, bairro ou ponto de referência, ou marque o ponto no mapa."
          icon={({ size, color }) => <SearchX size={size} color={color} strokeWidth={1.75} />}
          action={<LinkButton label="Escolher no mapa" onPress={onChooseOnMap} role="button" align="center" testID="empty-choose-on-map" />}
          testID="destination-empty-state"
        />
      ) : (
        <FadeIn>
          <Text style={styles.supportText} accessibilityLiveRegion="polite" testID="destination-results-count">
            {search.results.length === 1 ? '1 resultado' : `${search.results.length} resultados`}
          </Text>
          <PanelGroup>
            {search.results.map((result) => (
              <ListRow
                key={result.id}
                bare
                icon={<MapPin size={20} color={theme.role.textSecondary} strokeWidth={1.75} />}
                label={result.label}
                value={result.sublabel}
                valueLines={3}
                onPress={() => onPick(result)}
                accessibilityLabel={`${result.label}, ${result.sublabel}. Tocar para conferir no mapa e escolher como ${purpose}`}
                testID={`search-result-${result.id}`}
              />
            ))}
          </PanelGroup>
        </FadeIn>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: theme.spacing['1'] },
  supportText: { color: theme.role.textSecondary, ...textStyle('regular', 'small') },
});
