// Controle negativo da sonda de foco (probes/foco.mjs) — um por correção do QA do DS (c87ac9b,
// achados da Íris), no mesmo espírito do autoteste-links: página falsa por `page.route`, sem
// Metro, aberta com `deviceScaleFactor: 2` como o abrirTela abre as telas de verdade.
//
// A página tem 12 alvos, nesta ordem de Tab:
//   aba1..aba3    abas com anel, dentro de uma barra COM borda          -> (b) o host antigo era a barra
//   fundo         botão com anel, 6 níveis de div SEM borda             -> (b) o host antigo era o 5º ancestral
//   campo, olho   campo de texto: o anel é a borda do contêiner (mais largo que o <input>) e o
//                 botão de mostrar senha tem anel próprio                -> host ancestral só para campo de texto
//   semanel       botão SEM anel nenhum                                 -> tem que continuar REPROVADO
//   selo, coberto `selo` vem antes no Tab e está posicionado por cima do CENTRO de `coberto`
//                                                                       -> (c) o refoco por elementFromPoint caía no selo
//   navega        o pointerdown navega para outra página (como o Pressable da onda 1)
//                                                                       -> (c) reabrir e refazer o Tab até o mesmo ponto
//   depois1/2     alvos depois das armadilhas                           -> (c) só aparecem se a varredura não parou
//
// Para cada correção, um controle que REPROVA o comportamento antigo:
//   (a) o recorte de `aba1` sem a escala (como era) não acha o anel; com a escala, acha;
//       e a sonda inteira dá o mesmo veredito com deviceScaleFactor 1 e 2;
//   (b) medir `aba1` no retângulo da barra, e `fundo` no do 5º ancestral, reprova; no próprio alvo, aprova;
//   (c) `elementFromPoint` no centro de `coberto` devolve `selo` (a armadilha está armada) e,
//       mesmo assim, a sonda acha os 12 alvos na ordem, com uma reabertura.

import { getChromium } from './browsers.mjs';
import { sondaFoco } from './probes/foco.mjs';
import { recortarElemento, coberturaPorLado, menorLado } from './probes/anel-utils.mjs';

const ORIGEM = 'http://autoteste-foco.local';

const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#0b1020;color:#fff;font:16px sans-serif}
button{background:#1d2a4a;color:#fff;border:0;border-radius:8px;height:44px;padding:0 16px;margin:8px;font:inherit}
.anel:focus{outline:none}
.anel:focus-visible{outline:2px solid #ffd400;outline-offset:2px}
.semanel:focus,.semanel:focus-visible{outline:none}
.barra{display:flex;border:1px solid #33415c;margin:12px;padding:4px}
.barra button{flex:1;margin:4px}
.campo{display:flex;align-items:center;gap:8px;border:1px solid #33415c;border-radius:8px;margin:12px;padding:0 12px;height:52px;width:300px}
.campo:focus-within{border-color:#ffd400;box-shadow:0 0 0 2px #ffd400}
.campo input{flex:1;min-width:0;background:transparent;border:0;color:#fff;height:40px;font:inherit}
.campo input:focus{outline:none}
.campo .olho{width:40px;height:40px;padding:0;margin:0}
.palco{position:relative;height:64px;margin:8px}
</style></head><body><div id="app">
<div class="barra" role="tablist">
  <button role="tab" class="anel" id="aba1">Aba um</button>
  <button role="tab" class="anel" id="aba2">Aba dois</button>
  <button role="tab" class="anel" id="aba3">Aba tres</button>
</div>
<div><div><div><div><div><div><button class="anel" id="fundo">Bem no fundo</button></div></div></div></div></div></div>
<div class="campo"><input id="campo" aria-label="Senha" placeholder="Senha"><button class="anel olho" id="olho" aria-label="Mostrar senha">o</button></div>
<button class="semanel" id="semanel">Sem anel nenhum</button>
<div class="palco">
  <button class="anel" id="selo" style="position:absolute;left:150px;top:16px;width:40px;height:32px;margin:0;z-index:2">i</button>
  <button class="anel" id="coberto" style="position:absolute;left:8px;top:10px;width:330px;height:44px;margin:0">Coberto no meio</button>
</div>
<button class="anel" id="navega">Navega no toque</button>
<button class="anel" id="depois1">Depois um</button>
<button class="anel" id="depois2">Depois dois</button>
</div><script>
document.getElementById('navega').addEventListener('pointerdown', () => { location.href = '/outra'; });
</script></body></html>`;

const ORDEM = ['aba1', 'aba2', 'aba3', 'fundo', 'campo', 'olho', 'semanel', 'selo', 'coberto', 'navega', 'depois1', 'depois2'];

async function abrir(browser, dpr) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.route(`${ORIGEM}/**`, (r) =>
    r.fulfill({ body: r.request().url().includes('/tela') ? HTML : '<p>outra pagina</p>', contentType: 'text/html; charset=utf-8' }),
  );
  await page.goto(`${ORIGEM}/tela`);
  return { page, fechar: () => context.close() };
}

/** Foca `id` pelo teclado (Tab do topo), para valer o :focus-visible, e devolve recortes focado/desfocado de `area`. */
async function recortesDoTeclado(page, id, area) {
  await page.evaluate(() => document.activeElement?.blur?.());
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((id) => document.activeElement?.id === id, id)) break;
  }
  const focado = await recortarElemento(page, area);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(100);
  const desfocado = await recortarElemento(page, area);
  return { focado, desfocado };
}

const retangulo = (page, expr) =>
  page.evaluate((expr) => {
    const r = eval(expr).getBoundingClientRect(); // eslint-disable-line no-eval
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, expr);

export async function autotesteFoco() {
  const browser = await getChromium().launch({ headless: true });
  const erros = [];
  const linhas = [];
  try {
    // ---- a sonda inteira, DPR 2 (como abrirTela) e DPR 1 ----
    const resultados = {};
    for (const dpr of [2, 1]) {
      const { page, fechar } = await abrir(browser, dpr);
      resultados[dpr] = await sondaFoco(page);
      await fechar();
    }
    const r2 = resultados[2];
    const ids = r2.alvos.map((a) => (a.seletor.match(/#([\w-]+)$/) || [])[1]);
    linhas.push(`DPR 2: ${r2.alvos.length} alvos [${ids.join(', ')}], reaberturas=${r2.varredura.reaberturas}, perdeuFio=${r2.varredura.perdeuFio}`);

    // (c) varredura completa e na ordem, com a reabertura
    if (JSON.stringify(ids) !== JSON.stringify(ORDEM)) erros.push(`(c) a varredura deveria achar os ${ORDEM.length} alvos na ordem [${ORDEM}], achou [${ids}]`);
    if (r2.varredura.reaberturas < 1) erros.push('(c) o pointerdown de "navega" deveria ter forçado uma reabertura');
    if (r2.varredura.perdeuFio) erros.push(`(c) a varredura perdeu o fio: ${r2.varredura.perdeuFio}`);

    // vereditos: todos com anel, menos "semanel"
    const porId = Object.fromEntries(r2.alvos.map((a, i) => [ids[i], a]));
    for (const id of ORDEM) {
      const a = porId[id];
      if (!a) continue;
      const esperado = id !== 'semanel';
      if (a.temIndicadorVisivel !== esperado) {
        erros.push(`"${id}" deveria sair com temIndicadorVisivel=${esperado}, saiu ${a.temIndicadorVisivel} (host ${a.host}, cobertura ${JSON.stringify(a.cobertura)})`);
      }
    }
    linhas.push(`vereditos: ${ORDEM.map((id) => `${id}=${porId[id]?.temIndicadorVisivel}`).join(' ')}`);
    if (porId.campo && porId.campo.host === 'alvo') erros.push('(b) o campo de texto deveria ter sido medido no contêiner (ancestral), não no <input>');
    for (const id of ['aba1', 'fundo', 'coberto']) {
      if (porId[id] && porId[id].host !== 'alvo') erros.push(`(b) "${id}" deveria ser medido no próprio alvo, foi em ${porId[id].host}`);
    }
    if (r2.aneisDeMouse.length) erros.push(`nenhum alvo acende o anel com o mouse aqui, mas saíram: ${r2.aneisDeMouse.map((a) => a.seletor)}`);

    // (a) mesmo veredito com DPR 1
    const v = (r) => r.alvos.map((a) => a.temIndicadorVisivel).join(',');
    linhas.push(`DPR 1: ${resultados[1].alvos.length} alvos, vereditos iguais ao DPR 2: ${v(resultados[1]) === v(r2)}`);
    if (v(resultados[1]) !== v(r2)) erros.push(`(a) o veredito mudou com a densidade: DPR 2 [${v(r2)}] contra DPR 1 [${v(resultados[1])}]`);

    // ---- controles negativos pontuais, com os recortes da própria ferramenta (DPR 2) ----
    const { page, fechar } = await abrir(browser, 2);
    try {
      // (a) escala: sem a escala no recorte (como era), o anel de aba1 some
      const rAba = await retangulo(page, "document.getElementById('aba1')");
      const rBarra = await retangulo(page, "document.querySelector('.barra')");
      const area = { x: rBarra.x, y: rBarra.y, width: rBarra.width, height: rBarra.height };
      const { focado, desfocado } = await recortesDoTeclado(page, 'aba1', area);
      const semEscala = (rec) => ({ png: rec.png, x: rec.x, y: rec.y });
      const comEscala = menorLado(coberturaPorLado(desfocado, focado, rAba));
      const comoEra = menorLado(coberturaPorLado(semEscala(desfocado), semEscala(focado), rAba));
      linhas.push(`(a) aba1: escala do recorte=${focado.escala}, menor lado com escala=${comEscala.toFixed(2)}, sem escala (como era)=${comoEra.toFixed(2)}`);
      if (focado.escala !== 2) erros.push(`(a) o recorte deveria registrar escala 2 com deviceScaleFactor 2, registrou ${focado.escala}`);
      if (!(comEscala >= 0.6)) erros.push(`(a) com a escala, o anel de aba1 deveria passar (>= 0.6): ${comEscala}`);
      if (!(comoEra < 0.6)) erros.push(`(a) controle negativo sem efeito: sem a escala o anel de aba1 ainda passou (${comoEra}) — o teste não discrimina o defeito`);

      // (b) host: a barra inteira (1º ancestral com borda) reprova o anel de aba1
      const naBarra = menorLado(coberturaPorLado(desfocado, focado, rBarra));
      linhas.push(`(b) aba1 medida na barra (host antigo)=${naBarra.toFixed(2)}, no próprio alvo=${comEscala.toFixed(2)}`);
      if (!(naBarra < 0.6)) erros.push(`(b) controle negativo sem efeito: medido na barra, o anel de aba1 passou (${naBarra})`);

      // (b) host: o 5º ancestral sem borda reprova o anel de "fundo"
      const rFundo = await retangulo(page, "document.getElementById('fundo')");
      const r5 = await retangulo(page, "document.getElementById('fundo').parentElement.parentElement.parentElement.parentElement.parentElement");
      const areaFundo = { x: Math.min(rFundo.x, r5.x), y: Math.min(rFundo.y, r5.y), width: Math.max(rFundo.x + rFundo.width, r5.x + r5.width) - Math.min(rFundo.x, r5.x), height: Math.max(rFundo.y + rFundo.height, r5.y + r5.height) - Math.min(rFundo.y, r5.y) };
      const recFundo = await recortesDoTeclado(page, 'fundo', areaFundo);
      const fundoNo5 = menorLado(coberturaPorLado(recFundo.desfocado, recFundo.focado, r5));
      const fundoNoAlvo = menorLado(coberturaPorLado(recFundo.desfocado, recFundo.focado, rFundo));
      linhas.push(`(b) fundo medido no 5º ancestral (host antigo)=${fundoNo5.toFixed(2)}, no próprio alvo=${fundoNoAlvo.toFixed(2)}`);
      if (!(fundoNo5 < 0.6)) erros.push(`(b) controle negativo sem efeito: no 5º ancestral o anel de "fundo" passou (${fundoNo5})`);
      if (!(fundoNoAlvo >= 0.6)) erros.push(`(b) no próprio alvo o anel de "fundo" deveria passar: ${fundoNoAlvo}`);

      // (c) a armadilha do elementFromPoint está armada
      const noCentro = await page.evaluate(() => {
        const r = document.getElementById('coberto').getBoundingClientRect();
        const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return (el?.closest?.('[tabindex],button,a,input,textarea,[role=button],[role=link],[role=checkbox],[role=tab]') ?? el)?.id;
      });
      linhas.push(`(c) elementFromPoint no centro de "coberto" devolve "${noCentro}"`);
      if (noCentro !== 'selo') erros.push(`(c) a armadilha não está armada: o centro de "coberto" devolve "${noCentro}", não "selo"`);
    } finally {
      await fechar();
    }
  } finally {
    await browser.close();
  }

  for (const l of linhas) console.log(`[autoteste-foco] ${l}`);
  if (erros.length) {
    for (const e of erros) console.error(`[autoteste-foco] FALHOU: ${e}`);
    return false;
  }
  console.log('[autoteste-foco] OK: escala, host e varredura conferidos, cada um com o controle que reprova o comportamento antigo; o alvo sem anel continua reprovado.');
  return true;
}
