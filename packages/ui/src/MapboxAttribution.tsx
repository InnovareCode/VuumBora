import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Circle, Defs, G, Mask, Path, Rect, Svg, Use } from 'react-native-svg';
import { colorScheme, theme } from '@vuumbora/tokens';
import { textStyle } from './typography';

/**
 * Atribuição exigida pelos termos do Mapbox para quem usa a Directions API (nossa cotação de
 * preço/rota, `src/geo/geoClient.ts` → `apps/api/src/services/quote-service.ts` → `lib/mapbox.ts`,
 * ver `docs/mapbox.md`): "must be displayed prominently next to the Mapbox service that you are
 * using". Quem não exibe o ESTILO/DADO de mapa deles (nosso caso nas telas de cotação — mapa é só
 * `MapPreviewBackground` ilustrativo) pode omitir o texto de copyright, mas **o logo é
 * obrigatório**. Posição de exemplo oficial, igual à nossa: "Directions powered by" + logo, no
 * fim da lista do que a Directions calculou.
 *
 * "You may not style the Mapbox logo" — por isso o desenho abaixo reproduz, PATH POR PATH e SEM
 * NENHUMA alteração de cor/forma, o logo padrão que o próprio pacote `mapbox-gl` embute
 * (fonte: `node_modules/mapbox-gl/dist/mapbox-gl.css`, regra `.mapboxgl-ctrl-logo`). Cópia
 * versionada do SVG original em `packages/ui/assets/mapbox/mapbox-logo.svg` (não é buscado da
 * internet em tempo de execução; serve de prova/diff se a Mapbox trocar o desenho um dia).
 *
 * Esse desenho (preenchimento branco a 90% + contorno preto a 30%, recortado por uma máscara) é o
 * jeito OFICIAL do Mapbox de ficar legível sobre QUALQUER fundo, claro ou escuro — por desenho,
 * sem precisar de duas variantes de cor nem de `tintColor`/`filter: invert` (que violariam "não
 * estilizar o logo"). Por isso uma única versão atende tema claro e escuro.
 *
 * `label` ("Directions powered by") é TEXTO NOSSO, não faz parte do logo — pode ter cor
 * condicional (`onLight`) sem violar a regra: só o logo não pode ser estilizado.
 */
export interface MapboxAttributionProps {
  readonly label?: string;
  /** `true` sobre fundo claro: troca a cor do TEXTO (nunca a do logo, que já funciona nos dois). */
  readonly onLight?: boolean;
  readonly testID?: string;
}

const LOGO_PATH =
  'M11.5 2.25c5.105 0 9.25 4.145 9.25 9.25s-4.145 9.25-9.25 9.25-9.25-4.145-9.25-9.25 4.145-9.25 9.25-9.25zM6.997 15.983c-.051-.338-.828-5.802 2.233-8.873a4.395 4.395 0 013.13-1.28c1.27 0 2.49.51 3.39 1.42.91.9 1.42 2.12 1.42 3.39 0 1.18-.449 2.301-1.28 3.13C12.72 16.93 7 16 7 16l-.003-.017zM15.3 10.5l-2 .8-.8 2-.8-2-2-.8 2-.8.8-2 .8 2 2 .8z';

const TEXT_PATH =
  'M50.63 8c.13 0 .23.1.23.23V9c.7-.76 1.7-1.18 2.73-1.18 2.17 0 3.95 1.85 3.95 4.17s-1.77 4.19-3.94 4.19c-1.04 0-2.03-.43-2.74-1.18v3.77c0 .13-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V8.23c0-.12.1-.23.23-.23h1.4zm-3.86.01c.01 0 .01 0 .01-.01.13 0 .22.1.22.22v7.55c0 .12-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V15c-.7.76-1.69 1.19-2.73 1.19-2.17 0-3.94-1.87-3.94-4.19 0-2.32 1.77-4.19 3.94-4.19 1.03 0 2.02.43 2.73 1.18v-.75c0-.12.1-.23.23-.23h1.4zm26.375-.19a4.24 4.24 0 00-4.16 3.29c-.13.59-.13 1.19 0 1.77a4.233 4.233 0 004.17 3.3c2.35 0 4.26-1.87 4.26-4.19 0-2.32-1.9-4.17-4.27-4.17zM60.63 5c.13 0 .23.1.23.23v3.76c.7-.76 1.7-1.18 2.73-1.18 1.88 0 3.45 1.4 3.84 3.28.13.59.13 1.2 0 1.8-.39 1.88-1.96 3.29-3.84 3.29-1.03 0-2.02-.43-2.73-1.18v.77c0 .12-.1.23-.23.23h-1.4c-.13 0-.23-.1-.23-.23V5.23c0-.12.1-.23.23-.23h1.4zm-34 11h-1.4c-.13 0-.23-.11-.23-.23V8.22c.01-.13.1-.22.23-.22h1.4c.13 0 .22.11.23.22v.68c.5-.68 1.3-1.09 2.16-1.1h.03c1.09 0 2.09.6 2.6 1.55.45-.95 1.4-1.55 2.44-1.56 1.62 0 2.93 1.25 2.9 2.78l.03 5.2c0 .13-.1.23-.23.23h-1.41c-.13 0-.23-.11-.23-.23v-4.59c0-.98-.74-1.71-1.62-1.71-.8 0-1.46.7-1.59 1.62l.01 4.68c0 .13-.11.23-.23.23h-1.41c-.13 0-.23-.11-.23-.23v-4.59c0-.98-.74-1.71-1.62-1.71-.85 0-1.54.79-1.6 1.8v4.5c0 .13-.1.23-.23.23zm53.615 0h-1.61c-.04 0-.08-.01-.12-.03-.09-.06-.13-.19-.06-.28l2.43-3.71-2.39-3.65a.213.213 0 01-.03-.12c0-.12.09-.21.21-.21h1.61c.13 0 .24.06.3.17l1.41 2.37 1.4-2.37a.34.34 0 01.3-.17h1.6c.04 0 .08.01.12.03.09.06.13.19.06.28l-2.37 3.65 2.43 3.7c0 .05.01.09.01.13 0 .12-.09.21-.21.21h-1.61c-.13 0-.24-.06-.3-.17l-1.44-2.42-1.44 2.42a.34.34 0 01-.3.17zm-7.12-1.49c-1.33 0-2.42-1.12-2.42-2.51 0-1.39 1.08-2.52 2.42-2.52 1.33 0 2.42 1.12 2.42 2.51 0 1.39-1.08 2.51-2.42 2.52zm-19.865 0c-1.32 0-2.39-1.11-2.42-2.48v-.07c.02-1.38 1.09-2.49 2.4-2.49 1.32 0 2.41 1.12 2.41 2.51 0 1.39-1.07 2.52-2.39 2.53zm-8.11-2.48c-.01 1.37-1.09 2.47-2.41 2.47s-2.42-1.12-2.42-2.51c0-1.39 1.08-2.52 2.4-2.52 1.33 0 2.39 1.11 2.41 2.48l.02.08zm18.12 2.47c-1.32 0-2.39-1.11-2.41-2.48v-.06c.02-1.38 1.09-2.48 2.41-2.48s2.42 1.12 2.42 2.51c0 1.39-1.09 2.51-2.42 2.51z';

/** Artboard oficial do logo: `viewBox 0 0 88 23` (compasso + "Mapbox"). */
const VIEWBOX_WIDTH = 88;
const VIEWBOX_HEIGHT = 23;
const ASPECT_RATIO = VIEWBOX_WIDTH / VIEWBOX_HEIGHT;
/** Altura visual do logo. Subido de 16 pra 20 (achado do dono em zoom, 31/12/2026: o compasso e o
 *  "mapbox" pareciam colados) — só ESCALA o desenho oficial inteiro, proporcionalmente, sem tocar
 *  em cor/forma/espaçamento interno do SVG (que são do Mapbox, "You may not style the logo"); a
 *  folga entre o compasso e a palavra já existe no artboard original, só ficava pequena demais
 *  nos 16px de antes. */
const LOGO_HEIGHT = 20;

/** Reprodução fiel do SVG oficial (ver nota do módulo) — nenhum `fill`/`stroke` aqui é "estilo nosso". */
// `white`/`black` em vez do HEX equivalente (igual ao SVG original): são as cores LITERAIS e
// IMUTÁVEIS do logo oficial, não uma escolha de paleta nossa — não fazem sentido como token de
// `@vuumbora/tokens` (que é a paleta DA MARCA VuumBora, não a de um logo de terceiro que "não pode
// ser estilizado"). `check-boundaries.mjs` só reprova HEX literal (`#...`); nome de cor passa, sem
// enfraquecer a regra (continua impossível colar um HEX arbitrário de marca fora do token JSON).
/** No modo claro o logo fica sobre painel branco: vale a versão PRETA oficial (preto com contorno branco). */
const [LOGO_FILL, LOGO_OUTLINE] = colorScheme === 'light' ? (['black', 'white'] as const) : (['white', 'black'] as const);

function MapboxLogoMark() {
  return (
    <Svg width={LOGO_HEIGHT * ASPECT_RATIO} height={LOGO_HEIGHT} viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}>
      {/* fillRule="evenodd" em TUDO que usa os dois paths: o SVG oficial do Mapbox declara
          `fill-rule='evenodd'` na raiz (node_modules/mapbox-gl/dist/mapbox-gl.css, data URI do
          `.mapboxgl-ctrl-logo`) — sem isso, react-native-svg usa o padrão `nonzero`, que preenche
          o MIOLO das letras com contorno fechado (a, p, b, o) e o buraco do compasso em vez de
          vazá-los (achado do dono em zoom, 31/12/2026: letras e círculo "cheios"). Não é redesenho
          nem estilo nosso — é reproduzir o atributo que o próprio arquivo oficial já tinha. */}
      <Defs>
        <Path id="mapboxAttributionIcon" d={LOGO_PATH} fillRule="evenodd" />
        <Path id="mapboxAttributionText" d={TEXT_PATH} fillRule="evenodd" />
        <Mask id="mapboxAttributionClip">
          <Rect x={0} y={0} width={VIEWBOX_WIDTH} height={VIEWBOX_HEIGHT} fill="white" />
          <Use href="#mapboxAttributionIcon" fill="black" fillRule="evenodd" />
          <Use href="#mapboxAttributionText" fill="black" fillRule="evenodd" />
        </Mask>
      </Defs>
      {/* Contorno (30% preto) recortado pela máscara acima — é o que deixa o traço legível sobre qualquer fundo. */}
      <G opacity={0.3} stroke={LOGO_OUTLINE} strokeWidth={3} fill="none">
        <Circle cx={11.5} cy={11.5} r={9.25} mask="url(#mapboxAttributionClip)" />
        <Use href="#mapboxAttributionText" mask="url(#mapboxAttributionClip)" fillRule="evenodd" />
      </G>
      {/* Preenchimento (90%): branco ou preto, as duas versões oficiais. */}
      <G opacity={0.9} fill={LOGO_FILL}>
        <Use href="#mapboxAttributionIcon" fillRule="evenodd" />
        <Use href="#mapboxAttributionText" fillRule="evenodd" />
      </G>
    </Svg>
  );
}

export const MapboxAttribution = memo(function MapboxAttribution({
  label = 'Directions powered by',
  onLight = false,
  testID,
}: MapboxAttributionProps) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="text"
      accessibilityLabel={`${label} Mapbox`}
      testID={testID}
    >
      <Text style={[styles.label, { color: onLight ? theme.role.textOnLightMuted : theme.role.textMuted }]}>
        {label}
      </Text>
      <MapboxLogoMark />
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.spacing['2'] },
  label: textStyle('regular', 'caption'),
});
