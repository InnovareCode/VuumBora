import type { Place } from '@vuumbora/domain';
import { geoMode } from '../geo/geoClient';
import { MOCK_SAVED_PLACES } from './mockPlaces';

/**
 * Lugares salvos que as telas mostram. Salvar lugar ainda não existe no servidor: com a API real a lista é vazia, para
 * ninguém pedir corrida para uma "Casa" de exemplo.
 */
export const SAVED_PLACES: readonly Place[] = geoMode === 'mock' ? MOCK_SAVED_PLACES : [];
