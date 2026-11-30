// Sonda de foco (§14.3, G-22): ordem de tabulação + anel de foco visível de
// verdade. A parte do anel é a adaptação do `ring6.mjs`/`ring.mjs` que a Íris
// deixou na passada 6 (ver docs/qualidade-tela.md para o mapeamento completo):
// em vez de só checar `outline-style !== 'none'` no CSS computado (o que não
// prova que o anel É VISÍVEL — podia ter 1px de contraste quase nulo), mede o
// recorte do alvo FOCADO contra DESFOCADO (mesmo scroll) e exige contraste
// >= 3:1 em pelo menos 60% de cada um dos 4 lados — e confere que PRESSIONAR
// COM O MOUSE não desenha o mesmo anel (o anel é de teclado, não de toque).
//
// Diferença para o harness original da Íris: aqui não há testid por tela nem
// fluxo de identidade (login/cadastro reais) — o Tab anda sobre a página já
// carregada pela sonda (`run-sondas.mjs`), então os alvos achados são só os
// que aparecem na tela naquele estado.
//
// TRÊS DEFEITOS CORRIGIDOS (achados da Íris no QA do DS c87ac9b, 27/11/2026 — a sonda
// estava 100% falsa; só (a)+(b) juntos já levavam a 24/25 alvos certos):
//  (a) escala: o recorte vem em densidade 2x e o retângulo em pixels CSS — resolvido em
//      anel-utils.mjs (o recorte guarda a própria escala);
//  (b) host: o laço que subia "até 5 níveis procurando borda" terminava no 5º ancestral
//      quando nenhum tinha borda (o incremento rodava antes do teste) e, com borda, parava
//      no 1º ancestral com borda (nas abas, a barra inteira). Agora o anel é medido no
//      PRÓPRIO alvo; só campo de texto pode usar um ancestral, e só um que o envolva de
//      perto (o anel do campo é desenhado no contêiner com borda, mais largo que o <input>),
//      e só se no próprio campo não houver anel;
//  (c) varredura: o refoco por `elementFromPoint` no centro do alvo pegava outro elemento
//      quando havia algo por cima (e o mouse no centro do "host" errado também), o Tab
//      seguinte voltava a um alvo já visto e a varredura parava em 1 a 3 alvos (existiam de 2
//      a 12). Agora cada alvo é marcado com `data-qt-foco` e o refoco é por essa marca; se o
//      controle de mouse navegar, a tela é reaberta e o Tab é refeito até o mesmo ponto.

import { recortarElemento, coberturaPorLado, menorLado } from './anel-utils.mjs';

const MAX_PASSOS = 40;
const COBERTURA_MINIMA = 0.6; // §14.1 G-22 pede "anel visível"; 60% de cada lado com contraste >=3:1 é o limiar que a Íris mediu e calibrou na passada 6
const COBERTURA_MAXIMA_MOUSE = 0.5; // acima disto em algum lado = o mouse também acendeu o anel (não devia)
const ATRIBUTO = 'data-qt-foco';

/** Instala na página (de novo a cada carga) o que o resto da sonda usa dentro do navegador. */
async function instalarAjudantes(page) {
  await page.evaluate(() => {
    if (window.__qtFoco) return;
    window.__qtFoco = {
      seq: 0,
      // assinatura estável entre cargas da mesma tela: caminho de tags + rótulo
      assinatura(el) {
        const partes = [];
        let n = el;
        while (n && n !== document.body && partes.length < 6) {
          partes.unshift(n.tagName.toLowerCase() + (n.id ? `#${n.id}` : ''));
          n = n.parentElement;
        }
        const rotulo = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        return `${partes.join(' > ')}|${rotulo}`;
      },
    };
  });
}

async function infoDoFoco(page) {
  return page.evaluate((ATRIBUTO) => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return null;
    const r = el.getBoundingClientRect();

    function cssPath(node) {
      const partes = [];
      let n = node;
      while (n && n !== document.body && partes.length < 6) {
        let s = n.tagName.toLowerCase();
        if (n.id) s += `#${n.id}`;
        partes.unshift(s);
        n = n.parentElement;
      }
      return partes.join(' > ');
    }

    // marca o alvo: é por esta marca (e não por coordenada) que o foco volta para ele
    let id = el.getAttribute(ATRIBUTO);
    const novo = !id;
    if (novo) {
      window.__qtFoco.seq += 1;
      id = String(window.__qtFoco.seq);
      el.setAttribute(ATRIBUTO, id);
    }

    const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
    // Campo de texto: o anel costuma ser a borda do contêiner do campo (InputCore), mais largo que o
    // <input> (acessórios, botão de mostrar senha) e quase da mesma altura. Só ancestrais que ENVOLVEM o
    // campo de perto entram como candidatos — nunca a barra/lista/formulário em volta.
    const campoDeTexto = el.matches(
      'textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"], ' +
        'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"])',
    );
    const hosts = [{ nivel: 0, rect }];
    if (campoDeTexto) {
      let a = el.parentElement;
      for (let nivel = 1; nivel <= 3 && a && a !== document.body; nivel += 1, a = a.parentElement) {
        const ra = a.getBoundingClientRect();
        const envolve = ra.left <= r.left + 1 && ra.top <= r.top + 1 && ra.right >= r.right - 1 && ra.bottom >= r.bottom - 1;
        if (!envolve) continue;
        if (ra.height > r.height + 48 || ra.width > r.width + 240) break; // cresceu demais: daqui para cima é o layout
        hosts.push({ nivel, rect: { x: ra.x, y: ra.y, width: ra.width, height: ra.height } });
      }
    }

    return { id, novo, seletor: cssPath(el), assinatura: window.__qtFoco.assinatura(el), rect, hosts, campoDeTexto };
  }, ATRIBUTO);
}

/** Devolve o foco ao alvo marcado, sem rolar. Retorna se de fato ficou nele. */
async function refocar(page, id) {
  return page.evaluate(
    ({ ATRIBUTO, id }) => {
      const el = document.querySelector(`[${ATRIBUTO}="${id}"]`);
      if (!el) return false;
      el.focus({ preventScroll: true });
      return document.activeElement === el;
    },
    { ATRIBUTO, id },
  );
}

/**
 * Depois de uma reabertura (o controle de mouse navegou), refaz o Tab desde o topo até o
 * mesmo ponto, conferindo a assinatura de cada passo e remarcando com os MESMOS ids.
 */
async function reposicionar(page, historico) {
  await instalarAjudantes(page);
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);
  for (const passo of historico) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(60);
    const ok = await page.evaluate(
      ({ ATRIBUTO, passo }) => {
        const el = document.activeElement;
        if (!el || el === document.body) return false;
        if (window.__qtFoco.assinatura(el) !== passo.assinatura) return false;
        el.setAttribute(ATRIBUTO, passo.id);
        return true;
      },
      { ATRIBUTO, passo },
    );
    if (!ok) return false;
  }
  await page.evaluate((n) => {
    window.__qtFoco.seq = n;
  }, historico.length);
  return true;
}

function uniao(rects) {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.width));
  const y2 = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: x2 - x, height: y2 - y };
}

export async function sondaFoco(page) {
  await instalarAjudantes(page);
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(150);

  const alvos = [];
  const historico = []; // um item por Tab dado: { id, assinatura } — é o que permite reposicionar
  const varredura = { tabs: 0, reaberturas: 0, perdeuFio: null };

  for (let passo = 0; passo < MAX_PASSOS; passo++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(90);
    varredura.tabs += 1;
    const info = await infoDoFoco(page);
    if (!info) break;
    if (!info.novo) break; // deu a volta: o Tab chegou de novo num alvo já marcado
    historico.push({ id: info.id, assinatura: info.assinatura });
    if (info.rect.width < 4 || info.rect.height < 4) continue;

    // um recorte só, que cobre o alvo e os candidatos a host (campo de texto), focado e desfocado
    const area = uniao(info.hosts.map((h) => h.rect));
    const focado = await recortarElemento(page, area);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.waitForTimeout(200);
    const desfocado = await recortarElemento(page, area);
    await refocar(page, info.id);
    await page.waitForTimeout(60);

    if (!focado || !desfocado) {
      alvos.push({ seletor: info.seletor, rect: info.rect, temIndicadorVisivel: null, erro: 'fora da área visível' });
      continue;
    }

    // o próprio alvo primeiro; ancestral só se for campo de texto e o alvo não tiver anel
    let escolhido = null;
    const porHost = [];
    for (const h of info.hosts) {
      const cobertura = coberturaPorLado(desfocado, focado, h.rect);
      porHost.push({ nivel: h.nivel, cobertura });
      if (menorLado(cobertura) >= COBERTURA_MINIMA) {
        escolhido = { ...h, cobertura };
        break;
      }
    }
    if (!escolhido) escolhido = { ...info.hosts[0], cobertura: porHost[0].cobertura };
    const cobertura = escolhido.cobertura;
    const temIndicadorVisivel = menorLado(cobertura) >= COBERTURA_MINIMA;

    // controle de mouse: pressionar sem soltar não pode desenhar o mesmo anel.
    // Achado real (22/11/2026): em pelo menos um botão (RN Web `Pressable`), o
    // `mouse.down()` sozinho já disparou a ação (navegação), sem esperar o
    // `mouse.up()`. A guarda abaixo detecta a navegação pela URL, reabre a tela e
    // refaz o Tab até o mesmo ponto antes de continuar.
    // O ponto é o centro do PRÓPRIO alvo (com o host errado, o mouse caía em outro
    // elemento e levava o foco junto — uma das causas da varredura curta).
    const urlAntesDoMouse = page.url();
    let coberturaMouse = null;
    let mouseAcendeAnel = null;
    try {
      const cx = info.rect.x + info.rect.width / 2;
      const cy = info.rect.y + info.rect.height / 2;
      const vp = page.viewportSize();
      if (cx > 0 && cy > 0 && cx < vp.width && cy < vp.height) {
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.waitForTimeout(200);
        if (page.url() === urlAntesDoMouse) {
          const comMouse = await recortarElemento(page, area);
          if (comMouse) {
            coberturaMouse = coberturaPorLado(desfocado, comMouse, escolhido.rect);
            mouseAcendeAnel = menorLado(coberturaMouse) >= COBERTURA_MAXIMA_MOUSE;
          }
        }
        await page.mouse.move(1, 1);
        await page.mouse.up();
        await page.waitForTimeout(100);
      }
    } catch {
      // alvo fora da janela ou não clicável no ponto central: ignora o controle de mouse para este alvo
    }

    if (page.url() !== urlAntesDoMouse) {
      // o próprio mousedown/mouseup ativou o alvo (navegou): volta e refaz o Tab até aqui.
      varredura.reaberturas += 1;
      await page.goto(urlAntesDoMouse, { waitUntil: 'load' }).catch(() => {});
      // (o 2º argumento de waitForFunction é o argumento da função; as opções são o 3º)
      await page.waitForFunction(() => document.body.innerText.trim().length > 10, null, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(300);
      const ok = await reposicionar(page, historico);
      if (!ok) {
        varredura.perdeuFio = `depois da reabertura no alvo ${info.seletor}, o Tab não refez o mesmo caminho`;
        alvos.push(montarAlvo(info, escolhido, porHost, temIndicadorVisivel, mouseAcendeAnel));
        break;
      }
    } else if (!(await refocar(page, info.id))) {
      // o alvo sumiu da página (o mousedown mudou o estado sem navegar): não dá para continuar dali
      varredura.perdeuFio = `o alvo ${info.seletor} sumiu depois do controle de mouse`;
      alvos.push(montarAlvo(info, escolhido, porHost, temIndicadorVisivel, mouseAcendeAnel));
      break;
    }
    await page.waitForTimeout(60);

    alvos.push(montarAlvo(info, escolhido, porHost, temIndicadorVisivel, mouseAcendeAnel));
  }

  const semIndicador = alvos.filter((a) => a.temIndicadorVisivel === false);
  // Campo de texto fica fora: destacar o campo em edição também ao toque é o comportamento
  // esperado (o InputCore acende a borda no onFocus, venha de onde vier). O valor medido fica no alvo.
  const aneisDeMouse = alvos.filter((a) => a.mouseAcendeAnel === true && !a.campoDeTexto);

  // indício de ordem (não veredito — colunas lado a lado também "voltam" no y e são válidas)
  const avisoOrdem = [];
  for (let i = 1; i < alvos.length; i++) {
    if (alvos[i].rect.y < alvos[i - 1].rect.y - 8) {
      avisoOrdem.push({ de: alvos[i - 1].seletor, para: alvos[i].seletor });
    }
  }

  return { alvos, semIndicador, aneisDeMouse, avisoOrdem, varredura };
}

function montarAlvo(info, escolhido, porHost, temIndicadorVisivel, mouseAcendeAnel) {
  return {
    seletor: info.seletor,
    rect: info.rect,
    // onde o anel foi medido: 'alvo' ou 'ancestral-N' (só campo de texto)
    host: escolhido.nivel === 0 ? 'alvo' : `ancestral-${escolhido.nivel}`,
    hostRect: escolhido.rect,
    cobertura: escolhido.cobertura,
    ...(porHost.length > 1 ? { coberturaPorHost: porHost } : {}),
    campoDeTexto: info.campoDeTexto,
    temIndicadorVisivel,
    mouseAcendeAnel,
  };
}
