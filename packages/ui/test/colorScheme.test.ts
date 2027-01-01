import assert from 'node:assert/strict';
import { test } from 'node:test';
import { colorScheme, theme, tokens } from '@vuumbora/tokens';
import { resolveScheme, toPreference, withOverrides } from '../../tokens/src/schemeModel';
import dark from '../../../VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json';
import light from '../../../VuumBora_Claude_Design_System/tokens/vuumbora.tokens.light.json';

test('escuro é o padrão: sem escolha guardada, o celular no claro não muda nada', () => {
  for (const stored of [null, '', 'dark', 'qualquer']) assert.equal(resolveScheme(toPreference(stored), 'light'), 'dark', String(stored));
  assert.equal(resolveScheme(toPreference('light'), 'dark'), 'light');
  assert.equal(resolveScheme(toPreference('auto'), 'light'), 'light');
  assert.equal(resolveScheme(toPreference('auto'), 'dark'), 'dark');
  assert.equal(colorScheme, 'dark');
  assert.equal(theme.role.screen, dark.color.background.base.$value);
  assert.equal(theme.role.accentText, tokens.color.brand.yellow);
});

const merged = withOverrides(dark, light);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

test('modo claro: todo texto lê bem em todo fundo (4,5:1) e o contorno de campo aparece (3:1)', () => {
  const { background, text, semantic, border, brand } = merged.color;
  const backgrounds = Object.values(background).map((token) => token.$value);
  const words = [text.primary, text.secondary, text.muted, semantic.success, semantic.danger, semantic.warning, semantic.info];
  for (const back of backgrounds) {
    for (const word of words) assert.ok(contrast(word.$value, back) >= 4.5, `${word.$value} em ${back}: ${contrast(word.$value, back).toFixed(2)}`);
    assert.ok(contrast(border.strong.$value, back) >= 3, `contorno em ${back}: ${contrast(border.strong.$value, back).toFixed(2)}`);
  }
  assert.ok(contrast(text.onYellow.$value, brand.yellow.$value) >= 4.5);
});

test('modo claro não inventa cor: chave que não existe no escuro falha, e o amarelo da marca é o mesmo', () => {
  assert.throws(() => withOverrides(dark, { color: { text: { primario: 'qualquer' } } }), /color\.text\.primario/);
  assert.equal(merged.color.brand.yellow.$value, dark.color.brand.yellow.$value);
});
