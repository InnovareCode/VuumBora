import { memo } from 'react';
import { Briefcase, History, Home as HomeIcon, MapPin, Star } from 'lucide-react-native';
import type { Place } from '@vuumbora/domain';
import type { SavedPlaceKind } from '@vuumbora/api-client/passenger';
import { ListRow, theme } from '@vuumbora/ui';

export interface PlaceRowProps {
  readonly place: Place;
  /** Só para lugar salvo: decide o ícone. Sem ele, o pino. */
  readonly kind?: SavedPlaceKind;
  /** Lugar de uma corrida anterior: ícone de relógio. */
  readonly recent?: boolean;
  readonly onPress: (place: Place) => void;
  readonly testID?: string;
}

/**
 * Ícone pelo tipo do lugar salvo; o resto cai no pino genérico.
 * Sempre `textSecondary`: amarelo aqui seria "ícone de linha de lista amarelo", proibido
 * pela regra de economia de amarelo (`docs/padrao-premium-telas.md` §2) — diferente do MESMO
 * ícone no atalho da Home (`QuickAccessGrid`), que é um sinal permitido ("ícone de atalho
 * principal"). Achado nesta fatia: a versão anterior (via `InfoCard`) já pintava estes ícones
 * de amarelo; a troca para `ListRow` foi a oportunidade de corrigir.
 */
function iconFor(kind: SavedPlaceKind | undefined, recent: boolean) {
  if (recent) return <History size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
  if (kind === 'home') return <HomeIcon size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
  if (kind === 'work') return <Briefcase size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
  if (kind === 'favorite') return <Star size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
  return <MapPin size={20} color={theme.role.textSecondary} strokeWidth={1.75} />;
}

/**
 * Linha de endereço reutilizada por "lugares salvos", "recentes" e resultados de busca (P04).
 * `ListRow` (C-08, `docs/padrao-premium-telas.md` §15/§18.1 item 2) — era `InfoCard` antes
 * desta fatia; a ficha P04 §4/§12 pede explicitamente o componente transversal de linha.
 */
export const PlaceRow = memo(function PlaceRow({ place, kind, recent = false, onPress, testID }: PlaceRowProps) {
  // No histórico o nome costuma ser o próprio endereço: a segunda linha só repetiria a primeira.
  const sameText = place.address === place.label;
  return (
    <ListRow
      bare
      icon={iconFor(kind, recent)}
      label={place.label}
      {...(sameText ? {} : { value: place.address })}
      // Até 3 linhas: o endereço de exemplo mais longo ("Av. Engenheiro Roberto Freire, 3000 — Capim Macio, Natal - RN")
      // precisava de 3 em 320pt e era cortado com reticências em 2 (sonda `textoTruncado`, achado antigo da P04).
      valueLines={3}
      onPress={() => onPress(place)}
      accessibilityLabel={sameText ? place.label : `${place.label}, ${place.address}`}
      {...(testID !== undefined ? { testID } : {})}
    />
  );
});
