// Controle negativo do corte de rede (sem-rede.mjs): prova que a ferramenta NÃO "ajuda" o app
// a parecer offline. Página falsa por `page.route` (sem Metro), em três versões de "app":
//   1. "conserta": ouve `offline` do window (o que o DS c87ac9b fez) -> banner já na 1ª medida,
//      sem achado;
//   2. "so-change": ouve SÓ o `change` do navigator.connection (o NetInfo antigo, o bug que o DS
//      corrigiu) -> sem banner na 1ª medida, banner na 2ª, e `soReageAoChange` = ACHADO.
//      É o controle negativo: se a ferramenta voltasse a disparar o `change` junto com o
//      setOffline, esta versão passaria como "conserta" e o autoteste reprova;
//   3. "surdo": não ouve nada (tela sem NetworkBanner) -> sem banner nas duas medidas, sem achado.

import { getChromium } from './browsers.mjs';
import { aplicarSemRede } from './sem-rede.mjs';

const ORIGEM = 'http://autoteste-semrede.local';

const pagina = (modo) => `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="app"><h1>Tela de controle (${modo})</h1><div id="slot"></div></div>
<script>
const mostrar = () => {
  document.getElementById('slot').innerHTML = navigator.onLine ? '' : '<div role="status">Sem conexão. Tentando reconectar…</div>';
};
const modo = ${JSON.stringify(modo)};
if (modo === 'conserta') { window.addEventListener('offline', mostrar); window.addEventListener('online', mostrar); }
if (modo === 'so-change') { navigator.connection.addEventListener('change', mostrar); }
</script></body></html>`;

const CASOS = [
  { modo: 'conserta', esperado: { bannerSoComSetOffline: true, bannerVisivel: true, soReageAoChange: false } },
  { modo: 'so-change', esperado: { bannerSoComSetOffline: false, bannerDepoisDoChange: true, bannerVisivel: true, soReageAoChange: true } },
  { modo: 'surdo', esperado: { bannerSoComSetOffline: false, bannerDepoisDoChange: false, bannerVisivel: false, soReageAoChange: false } },
];

export async function autotesteSemRede() {
  const browser = await getChromium().launch({ headless: true });
  const erros = [];
  try {
    for (const caso of CASOS) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        const page = await context.newPage();
        await page.route(`${ORIGEM}/**`, (r) => r.fulfill({ body: pagina(caso.modo), contentType: 'text/html; charset=utf-8' }));
        await page.goto(`${ORIGEM}/tela`);
        const r = await aplicarSemRede(context, page, { esperaBannerMs: 1000 });
        console.log(
          `[autoteste-semrede] ${caso.modo}: só setOffline=${r.bannerSoComSetOffline}, depois do change=${r.bannerDepoisDoChange}, ` +
            `final=${r.bannerVisivel}, soReageAoChange=${r.soReageAoChange}`,
        );
        if (!r.temConnection) erros.push(`${caso.modo}: este Chromium não tem navigator.connection — o controle "so-change" não vale aqui`);
        for (const [k, v] of Object.entries(caso.esperado)) {
          if (r[k] !== v) erros.push(`${caso.modo}: ${k} deveria ser ${v}, foi ${r[k]}`);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  if (erros.length) {
    for (const e of erros) console.error(`[autoteste-semrede] FALHOU: ${e}`);
    return false;
  }
  console.log('[autoteste-semrede] OK: o setOffline é medido sozinho antes do change sintético, e o app que só reage ao change sai como achado.');
  return true;
}
