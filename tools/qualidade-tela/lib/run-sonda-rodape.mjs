// Roda a sonda `rodape-fixo.mjs` (conteúdo nomeado atrás do rodapé fixo, em repouso) contra a
// lista `tela.estadosDev` de cada tela, nos 4 tamanhos padrão — é a "rede permanente" pedida pelo
// Atlas depois do 2º ciclo de correção da M06 (01/12/2026): o defeito já voltou duas vezes por
// causas DIFERENTES (bairro longo empurrando o bloco de cartões, depois o próprio rodapé crescendo
// com o alerta de erro de rede), então a prova manual de hoje vira checagem repetível, não um
// 3º round de medição manual na próxima regressão.
//
// `tela.estadosDev` é uma lista de valores de `?devEstado=` (ou `'padrao'`, sem query nenhuma) —
// campo PRÓPRIO desta sonda, separado de `tela.estados` (que são só `padrao`/`sem-rede`, o par que
// `capturar`/`sondas`/`comparar` usam). Telas sem `estadosDev` em `screens.config.mjs` são puladas
// (a sonda ainda não foi estendida a elas — ver `screens.config.mjs`, entrada M06, para o primeiro
// caso real).

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getChromium } from './browsers.mjs';
import { iniciarServidorDev } from './dev-server.mjs';
import { garantirSessaoEDestino } from './auth-bootstrap.mjs';
import { sondaConteudoAtrasDeRodapeFixo } from './probes/rodape-fixo.mjs';

async function abrirEMedir({ browser, baseUrl, tela, estadoDev, tamanho }) {
  const context = await browser.newContext({ viewport: { width: tamanho.largura, height: tamanho.altura } });
  try {
    const page = await context.newPage();
    const query = estadoDev === 'padrao' ? '' : `?devEstado=${estadoDev}`;
    await page.goto(baseUrl + tela.rota + query, { waitUntil: 'load', timeout: 60000 });
    await page.evaluate(() => (document.fonts ? document.fonts.ready : null));
    await page.waitForFunction(() => document.body.innerText.trim().length > 10, null, { timeout: 30000 });
    await garantirSessaoEDestino(page, { app: tela.app, rotaDestino: tela.rota + query });
    await page.waitForTimeout(400); // folga pro efeito do devEstado (ex.: `erro-rede` já parte com o alerta montado)
    return await sondaConteudoAtrasDeRodapeFixo(page);
  } finally {
    await context.close();
  }
}

export async function rodarSondaRodapeNaMatriz({ telas, tamanhos, saidaDir }) {
  mkdirSync(saidaDir, { recursive: true });
  const relevantes = telas.filter((t) => Array.isArray(t.estadosDev) && t.estadosDev.length > 0);

  const chromium = getChromium();
  const browser = await chromium.launch({ headless: true });
  const servidoresPorApp = new Map();
  const resumo = [];

  try {
    for (const tela of relevantes) {
      if (!servidoresPorApp.has(tela.app)) {
        servidoresPorApp.set(tela.app, await iniciarServidorDev(tela.app));
      }
      const { url: baseUrl } = servidoresPorApp.get(tela.app);

      for (const estadoDev of tela.estadosDev) {
        for (const tamanho of tamanhos) {
          const resultado = await abrirEMedir({ browser, baseUrl, tela, estadoDev, tamanho });
          resumo.push({ app: tela.app, id: tela.id, estadoDev, tamanho, achados: resultado.achados });
        }
      }
    }
  } finally {
    await browser.close();
    for (const { close } of servidoresPorApp.values()) await close();
  }

  writeFileSync(path.join(saidaDir, 'resumo-sonda-rodape.json'), JSON.stringify({ geradoEm: new Date().toISOString(), resumo }, null, 2));
  return resumo;
}
