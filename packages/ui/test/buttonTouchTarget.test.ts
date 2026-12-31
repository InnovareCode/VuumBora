/**
 * O "Finalizar" que não respondia ao dedo (30/12/2026): apertar troca o gradiente do botão por um fundo liso, e a view sob o
 * dedo era destruída no meio do toque; dentro de um `Modal` no Android o fim do toque se perdia com ela. Regra: tudo o que
 * PODE receber o toque (fora de `pointerEvents="none"`) tem de ser igual solto e apertado.
 * React Native e gradiente são falsos, só para montar a árvore; a prova no aparelho é um toque de 140 ms no diálogo.
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, describe, it } from 'node:test';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const FAKES: Record<string, string> = {
  'react-native': new URL('./helpers/fakeReactNative.mjs', import.meta.url).href,
  'expo-linear-gradient': new URL('./helpers/fakeLinearGradient.mjs', import.meta.url).href,
};

registerHooks({
  resolve(specifier, context, next) {
    const fake = FAKES[specifier];
    return fake ? { url: fake, shortCircuit: true, format: 'module' } : next(specifier, context);
  },
});

let ButtonCore: ComponentType<Record<string, unknown>>;

function markup(props: Record<string, unknown>, pressed: boolean): string {
  (globalThis as Record<string, unknown>)['__pressed'] = pressed;
  return renderToStaticMarkup(createElement(ButtonCore, { label: 'Finalizar', ...props }));
}
/** Só o que o dedo alcança: some o que está dentro de `pointerEvents="none"` (sempre o último bloco do botão). */
const touchable = (html: string) => html.replace(/<div hidden="">.*<\/div>(?=<\/div><\/button>)/, '');

describe('ButtonCore: a view sob o dedo não some ao apertar', () => {
  before(async () => {
    ({ ButtonCore } = (await import('../src/ButtonCore')) as unknown as { ButtonCore: typeof ButtonCore });
  });

  for (const variant of ['primary', 'secondary', 'danger'] as const) {
    for (const flat of [false, true]) {
      it(`${variant}${flat ? ' flat' : ''}`, () => {
        const up = markup({ variant, flat }, false);
        const down = markup({ variant, flat }, true);
        // `secondary` (docs/visual-seis-regras.md, "Botões na cor da marca", 31/12/2026) nunca mais troca de
        // elemento ao apertar — fundo sempre `View` (sem `LinearGradient` de superfície) — então este fake,
        // que só vê a ÁRVORE e não `style`, não tem como marcar diferença nenhuma; é o esperado, não um furo.
        if (variant !== 'danger' && variant !== 'secondary' && !flat) assert.notEqual(up, down, 'o botão deveria trocar o fundo: sem isso o teste não prova nada');
        assert.equal(touchable(up), touchable(down));
        assert.ok(!touchable(up).includes('Finalizar'), 'o rótulo não pode ser o alvo do toque');
      });
    }
  }
});
