// Estado "sem-rede" do §14.2 — cortar a rede DEPOIS de a tela carregar, sem editar código
// do app, e medir se o corte CHEGA à tela.
//
// Histórico:
// - Onda 4 (27/11/2026, Íris): `context.setOffline(true)` sozinho não chegava à tela no
//   Chromium. Ele põe `navigator.onLine=false` e dispara `offline` no `window`, mas o
//   `@react-native-community/netinfo` 12 (web) escuta SÓ o `change` do `navigator.connection`
//   quando essa API existe (Chromium tem), e o Playwright não dispara esse `change`. A
//   ferramenta passou a disparar o `change` à mão logo depois do `setOffline`.
// - DS c87ac9b (27/11/2026): o app passou a ouvir também `offline`/`online` do `window`
//   (`packages/ui/src/browserOnline.ts`), que é o que um navegador de verdade dispara.
//   Disparar o `change` à mão a partir daí "ajudava" o app: se o conserto do DS regredisse,
//   a captura continuaria mostrando o banner e ninguém veria. Por isso agora são DUAS
//   medidas, nesta ordem:
//     1. só `setOffline` (o que o navegador faz sozinho) — registra se o banner apareceu;
//     2. só então o `change` sintético, como segunda medida (Chromium; o WebKit não tem
//        `navigator.connection`).
//   Banner só na 2ª medida = o app só reage ao `change` = ACHADO (`soReageAoChange`), que vai
//   para o manifesto, o resumo das sondas e o console. A captura continua sendo do estado
//   final (depois do `change`), para a tela offline ainda ser fotografada.

/** O `NetworkBanner` (`packages/ui/src/NetworkBanner.tsx`) é `role="status"` com o texto
 * "Sem conexão. Tentando reconectar…". Não procuramos testID: cada tela passa o seu. */
function bannerNaTela() {
  return Array.from(document.querySelectorAll('[role="status"]')).some((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && /sem conex/i.test(el.textContent || '');
  });
}

async function esperarBanner(page, ms) {
  return page
    .waitForFunction(bannerNaTela, null, { timeout: ms, polling: 50 })
    .then(() => true)
    .catch(() => false);
}

/**
 * Corta a rede do contexto e mede, em duas etapas, se o corte chega à tela.
 *
 * @param {import('playwright').BrowserContext} context
 * @param {import('playwright').Page} page
 * @param {{ esperaBannerMs?: number }} [opts] quanto esperar o banner em CADA medida. Telas sem
 *   `NetworkBanner` (P10, P13…) esgotam esse prazo à toa (duas vezes no Chromium), por isso ele é
 *   curto: o banner aparece no render seguinte ao aviso (medido: < 300 ms).
 * @returns {Promise<{onLine:boolean, temConnection:boolean, bannerSoComSetOffline:boolean,
 *   disparouChange:boolean, bannerDepoisDoChange:boolean|null, bannerVisivel:boolean,
 *   soReageAoChange:boolean, achado:string|null, textoSemConexao:boolean}>}
 *   `bannerVisivel` = estado final (o que a captura mostra); `bannerSoComSetOffline` = o que um
 *   navegador de verdade mostraria; `soReageAoChange` = o app depende do `change` sintético.
 */
export async function aplicarSemRede(context, page, { esperaBannerMs = 2000 } = {}) {
  await context.setOffline(true);

  const estado = await page.evaluate(() => {
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return { onLine: navigator.onLine, temConnection: Boolean(c && typeof c.dispatchEvent === 'function') };
  });

  if (estado.onLine) {
    // setOffline não pegou: a captura sairia como "padrao" com nome de "sem-rede".
    throw new Error('[qualidade-tela] context.setOffline(true) não pôs navigator.onLine=false — o estado sem-rede não foi aplicado.');
  }

  // 1ª medida: SÓ o setOffline. Nada de ajuda.
  const bannerSoComSetOffline = await esperarBanner(page, esperaBannerMs);

  // 2ª medida: o `change` sintético do navigator.connection (só onde a API existe).
  let disparouChange = false;
  let bannerDepoisDoChange = null;
  if (estado.temConnection) {
    disparouChange = await page.evaluate(() => {
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      c.dispatchEvent(new Event('change'));
      return true;
    });
    bannerDepoisDoChange = bannerSoComSetOffline ? await page.evaluate(bannerNaTela) : await esperarBanner(page, esperaBannerMs);
  }

  const bannerVisivel = Boolean(bannerDepoisDoChange ?? bannerSoComSetOffline);
  const soReageAoChange = !bannerSoComSetOffline && bannerDepoisDoChange === true;

  // folga para o layout assentar depois do banner empurrar o conteúdo para baixo
  await page.waitForTimeout(bannerVisivel ? 250 : 50);

  const textoSemConexao = await page.evaluate(() => /sem conex/i.test(document.body.innerText));

  return {
    ...estado,
    bannerSoComSetOffline,
    disparouChange,
    bannerDepoisDoChange,
    bannerVisivel,
    soReageAoChange,
    achado: soReageAoChange
      ? 'o banner só apareceu depois do change sintético do navigator.connection: com só o setOffline (o que o navegador faz) a tela não reage — o conserto de rede do DS (c87ac9b) pode ter regredido'
      : null,
    textoSemConexao,
  };
}
