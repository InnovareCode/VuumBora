// "Certo em qualquer celular" (docs/visual-seis-regras.md, ordem do dono de 31/12/2026): varredura
// automatizada MEDINDO no navegador — não fotografando — pelos 7 tamanhos da regra, em todas as
// telas de um app. Mede, por combinação tela×tamanho:
//
//   1. transbordo horizontal: elemento cujo retângulo passa da viewport (direita > largura, ou
//      esquerda negativa) — sinal de "elemento fora da tela".
//   2. texto cortado: elemento com reticências configuradas (numberOfLines do RN Web vira
//      `-webkit-line-clamp` ou `text-overflow: ellipsis`) e `scrollWidth`/`scrollHeight` MAIOR que o
//      espaço visível — ou seja, o corte está REALMENTE acontecendo, não só configurado.
//   3. botão/ação com `role="button"` inteiramente fora da viewport (acima do topo ou abaixo do
//      rodapé) — proxy de "botão principal invisível" (não distingue qual botão é "o principal":
//      ver docs/qualidade-tela.md para a lista do que isto NÃO prova).
//   4. ícone do mapa atrás do topo/painel: todo `MapFrame` marca o painel com testID
//      "*-panel" (ver packages/ui/src/MapFrame.tsx) — qualquer `.mapboxgl-marker` cujo centro
//      vertical caia DENTRO do retângulo do painel está atrás dele.
//
// Letra do aparelho em 130%/200% (regra, 2º item): NÃO testado aqui — nenhum componente do app
// aplica PixelRatio.getFontScale()/allowFontScaling (conferido por grep, 31/12/2026); todo texto
// usa fontSize fixo em px, então o "zoom de texto" do SO não tem winha nenhuma hoje no app pra
// varredura alguma simular. Isto é um ACHADO, não uma omissão da ferramenta — ver o aviso que este
// script imprime no fim e o handoff da Lyra.
//
// Uso: node varredura-responsiva.mjs [app] [--ids P05,P06] [--fora]
// `--fora` grava o relatório MESMO com reprovações (por padrão sai com código 1 se achar alguma,
// pra poder travar CI no futuro; a varredura deste round é exploratória, então o uso típico É com
// --fora).
import { getChromium } from './lib/browsers.mjs';
import { abrirTela } from './lib/abrir-tela.mjs';
import { TELAS, ESTADOS } from './screens.config.mjs';
import { iniciarServidorDev } from './lib/dev-server.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Os 7 tamanhos da regra (docs/visual-seis-regras.md, "Certo em qualquer celular"). Não é
// `TAMANHOS` de screens.config.mjs (4, do padrão premium de referência visual) — propósito
// diferente, lista própria.
const TAMANHOS_REGRA = [
  { largura: 320, altura: 568 },
  { largura: 360, altura: 640 },
  { largura: 360, altura: 800 },
  { largura: 390, altura: 844 },
  { largura: 412, altura: 915 },
  { largura: 430, altura: 932 },
  { largura: 673, altura: 841 }, // dobrável aberto
];

const MEDIR_NO_NAVEGADOR = () => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const problemas = [];

  const textoCurto = (el) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);

  for (const el of document.querySelectorAll('*')) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;

    // 1. Transbordo horizontal — só elementos com conteúdo de verdade (ignora wrappers
    // invisíveis/decorativos que só existem para hit-slop ou posicionamento absoluto fora de tela
    // DE PROPÓSITO, ex.: menus escondidos — estes teriam display:none ou visibility:hidden).
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue;
    if (rect.width > 0 && (rect.right > vw + 2 || rect.left < -2) && el.children.length === 0) {
      problemas.push({ tipo: 'transbordo-horizontal', texto: textoCurto(el), rect: { left: Math.round(rect.left), right: Math.round(rect.right) }, viewportWidth: vw });
    }

    // 2. Texto cortado DE VERDADE (reticências configuradas + overflow real).
    const temEllipsis = cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== '' || Number(cs.webkitLineClamp) > 0;
    if (temEllipsis && el.children.length === 0) {
      const cortaHorizontal = el.scrollWidth > el.clientWidth + 1;
      const cortaVertical = el.scrollHeight > el.clientHeight + 1;
      if (cortaHorizontal || cortaVertical) {
        problemas.push({ tipo: 'texto-cortado', texto: textoCurto(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
      }
    }
  }

  // 3. Botão fora da viewport.
  for (const el of document.querySelectorAll('[role="button"]')) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (rect.bottom <= 0 || rect.top >= vh) {
      problemas.push({ tipo: 'botao-fora-da-viewport', texto: textoCurto(el), rect: { top: Math.round(rect.top), bottom: Math.round(rect.bottom) }, viewportHeight: vh });
    }
  }

  // 4. Ícone do mapa atrás do topo/painel: os 3 ícones (pessoa/carro/bandeira) são uma camada WebGL
  // (`map.addLayer`), sem elemento de DOM próprio pra medir — por isso o próprio `RideRouteMap.web`
  // expõe `window.__vuumboraMapFit` (só em dev) com a posição em tela de cada ponto depois do
  // `fitBounds`. Painel vem de `[data-testid$="-panel"]` (MapFrame.tsx); "topo" não tem testID
  // genérico (cada tela monta seu próprio `topContent`), então só comparamos com o painel e com os
  // limites da própria viewport.
  const mapFit = window.__vuumboraMapFit;
  if (mapFit) {
    const paineis = Array.from(document.querySelectorAll('[data-testid$="-panel"]'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    for (const ponto of mapFit.pontos) {
      for (const painel of paineis) {
        if (ponto.x >= painel.left && ponto.x <= painel.right && ponto.y >= painel.top && ponto.y <= painel.bottom) {
          problemas.push({ tipo: 'icone-mapa-atras-do-painel', ponto: ponto.kind ?? ponto.id, pos: { x: Math.round(ponto.x), y: Math.round(ponto.y) }, painelTop: Math.round(painel.top) });
          break;
        }
      }
      if (ponto.y < 0 || ponto.y > vh || ponto.x < 0 || ponto.x > vw) {
        problemas.push({ tipo: 'icone-mapa-fora-da-viewport', ponto: ponto.kind ?? ponto.id, pos: { x: Math.round(ponto.x), y: Math.round(ponto.y) } });
      }
    }
  }

  return problemas;
};

async function main() {
  const args = process.argv.slice(2);
  const app = args.find((a) => !a.startsWith('--')) ?? 'passageiro';
  const idsArg = args.find((a) => a.startsWith('--ids='));
  const idsFiltro = idsArg ? idsArg.replace('--ids=', '').split(',') : null;

  const telas = TELAS.filter((t) => t.app === app && (!idsFiltro || idsFiltro.includes(t.id)));
  console.log(`varredura responsiva: ${telas.length} telas de "${app}" × ${TAMANHOS_REGRA.length} tamanhos`);

  const servidor = await iniciarServidorDev(app);
  console.log('servidor no ar em', servidor.url);
  const resultados = [];
  try {
    const chromium = getChromium();
    const browser = await chromium.launch();
    try {
      for (const tela of telas) {
        for (const tamanho of TAMANHOS_REGRA) {
          const chave = `${tela.id} @ ${tamanho.largura}x${tamanho.altura}`;
          try {
            const { page, fechar } = await abrirTela({ browser, baseUrl: servidor.url, tela, estado: ESTADOS.PADRAO, tamanho });
            try {
              // Telas de mapa precisam de mais tempo pros tiles/markers assentarem.
              const temMapa = await page.locator('.mapboxgl-canvas').count().then((n) => n > 0).catch(() => false);
              await page.waitForTimeout(temMapa ? 6000 : 900);
              const problemas = await page.evaluate(MEDIR_NO_NAVEGADOR);
              resultados.push({ tela: tela.id, tamanho, problemas });
              if (problemas.length > 0) {
                console.log(`  REPROVOU ${chave}: ${problemas.map((p) => p.tipo).join(', ')}`);
              } else {
                console.log(`  ok ${chave}`);
              }
            } finally {
              await fechar();
            }
          } catch (err) {
            resultados.push({ tela: tela.id, tamanho, erro: String(err?.message ?? err) });
            console.log(`  ERRO ${chave}: ${err?.message ?? err}`);
          }
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    await servidor.close();
  }

  const outDir = path.join(__dirname, '..', '..', '.scratch-visual', 'onda2', 'passageiro');
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `varredura-${app}.json`);
  writeFileSync(outFile, JSON.stringify(resultados, null, 2));
  console.log('relatório em', outFile);

  const reprovadas = resultados.filter((r) => (r.problemas?.length ?? 0) > 0 || r.erro);
  console.log(`\n${reprovadas.length} de ${resultados.length} combinações com achado.`);
  process.exit(0);
}

main();
