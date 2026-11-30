/**
 * Guarda automática da correção de rede (ressalva R2 da Íris em c87ac9b): exercita o PRÓPRIO `src/useNetworkStatus.ts`
 * — não só as regras puras de `browserOnline.ts` — com `react-native` e o NetInfo trocados por falsos. Se a metade do
 * navegador sumir do módulo (ou ele voltar a ouvir só o NetInfo), o caso "offline do navegador com o NetInfo dizendo
 * online" morre. A prova no navegador de verdade (Chromium com `setOffline()` puro) continua nos roteiros do handoff.
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type NetState = { readonly isConnected: boolean | null; readonly isInternetReachable: boolean | null };
type NetListener = (state: NetState) => void;
type Listener = () => void;

/** NetInfo falso: `fetch` responde o estado atual; `emit` simula o evento do módulo (nativo ou `connection.change`). */
function createFakeNetInfo() {
  let state: NetState = { isConnected: true, isInternetReachable: true };
  let listeners: NetListener[] = [];
  return {
    fetch: () => Promise.resolve(state),
    addEventListener(listener: NetListener) {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((l) => l !== listener);
      };
    },
    emit(next: NetState) {
      state = next;
      for (const l of listeners) l(next);
    },
    get listenerCount() {
      return listeners.length;
    },
    reset() {
      state = { isConnected: true, isInternetReachable: true };
      listeners = [];
    },
  };
}

/** `window` falso: `navigator.onLine` + os eventos `online`/`offline` (o que o Chromium e o `setOffline()` disparam). */
function createFakeWindow() {
  const navigator = { onLine: true };
  const listeners: Record<'online' | 'offline', Listener[]> = { online: [], offline: [] };
  return {
    navigator,
    addEventListener(type: 'online' | 'offline', listener: Listener) {
      listeners[type].push(listener);
    },
    removeEventListener(type: 'online' | 'offline', listener: Listener) {
      listeners[type] = listeners[type].filter((l) => l !== listener);
    },
    goOffline() {
      navigator.onLine = false;
      for (const l of listeners.offline) l();
    },
    goOnline() {
      navigator.onLine = true;
      for (const l of listeners.online) l();
    },
    get listenerCount() {
      return listeners.online.length + listeners.offline.length;
    },
  };
}

const netInfo = createFakeNetInfo();
const platform = { OS: 'web' as string };

// `react-native` (Flow, não carrega no Node) e o NetInfo viram módulos falsos SÓ para este arquivo de teste. Os ganchos
// valem para os `require`/`import` feitos depois daqui — por isso o módulo testado é carregado no `before`.
// A URL do stub tem que ser um `file://` de um caminho REAL (`pathToFileURL`, não um texto `file:///algo` inventado):
// no Windows `fileURLToPath` exige letra de unidade, e um "caminho" fabricado sem ela estoura
// `ERR_INVALID_FILE_URL_PATH` — quebra 100% local no Windows, mas passa no CI (ubuntu, onde `file:///qualquer/coisa`
// já é absoluto) e por isso o `npm test` verde ali não provava nada aqui (achado da Íris, 30/11/2026).
const STUB_DIR = path.join(os.tmpdir(), '__vuumbora_test_stub__');
const STUB_URL: Record<string, string> = {
  'react-native': pathToFileURL(path.join(STUB_DIR, 'react-native.cjs')).href,
  '@react-native-community/netinfo': pathToFileURL(path.join(STUB_DIR, 'netinfo.cjs')).href,
};
const STUB_SOURCE: Record<string, string> = {
  [STUB_URL['react-native'] as string]: 'module.exports = { Platform: globalThis.__vuumboraUiTestStubs.platform };',
  [STUB_URL['@react-native-community/netinfo'] as string]:
    'module.exports = { __esModule: true, default: globalThis.__vuumboraUiTestStubs.netInfo };',
};
(globalThis as Record<string, unknown>)['__vuumboraUiTestStubs'] = { platform, netInfo };
// Os arquivos têm que existir DE VERDADE no disco: o `tsx` (registrado via `--import tsx` no script de teste) também
// instala um gancho de CJS que lê o conteúdo do ARQUIVO pelo nome (`fs.readFileSync` do `filename`), ignorando a
// `source` devolvida por `load` abaixo — por isso uma URL "virtual" sem arquivo por trás estourava ENOENT mesmo já
// sendo um `file://` válido (com letra de unidade). `resolve` só redireciona o specifier para este caminho real.
fs.mkdirSync(STUB_DIR, { recursive: true });
for (const [url, source] of Object.entries(STUB_SOURCE)) fs.writeFileSync(fileURLToPath(url), source);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = STUB_URL[specifier];
    if (url) return { url, format: 'commonjs', shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const source = STUB_SOURCE[url];
    if (source !== undefined) return { format: 'commonjs', source, shortCircuit: true };
    return nextLoad(url, context);
  },
});

type Module = typeof import('../src/useNetworkStatus');
let subscribeNetworkStatus: Module['subscribeNetworkStatus'];

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('useNetworkStatus (o módulo de verdade, com react-native e NetInfo falsos)', () => {
  let win: ReturnType<typeof createFakeWindow>;

  before(async () => {
    ({ subscribeNetworkStatus } = await import('../src/useNetworkStatus'));
  });

  after(() => {
    hooks.deregister();
    fs.rmSync(STUB_DIR, { recursive: true, force: true });
  });

  beforeEach(() => {
    netInfo.reset();
    platform.OS = 'web';
    win = createFakeWindow();
    (globalThis as Record<string, unknown>)['window'] = win;
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['window'];
  });

  it('web: o offline do NAVEGADOR derruba, mesmo com o NetInfo dizendo online (o caso do Chromium)', async () => {
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    await flush();
    assert.deepEqual(seen, [true]);
    win.goOffline(); // só o `window` — o NetInfo não fica sabendo de nada
    assert.deepEqual(seen, [true, false]);
    win.goOnline();
    assert.deepEqual(seen, [true, false, true]);
    stop();
  });

  it('web: aberto já sem rede no navegador, começa offline', async () => {
    win.navigator.onLine = false;
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    await flush();
    assert.deepEqual(seen, [false]);
    stop();
  });

  it('web: a queda vinda do NetInfo também derruba, e só volta quando as duas fontes concordam', async () => {
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    await flush();
    netInfo.emit({ isConnected: true, isInternetReachable: false });
    win.goOffline();
    netInfo.emit({ isConnected: true, isInternetReachable: true }); // NetInfo voltou, navegador ainda não
    assert.deepEqual(seen, [true, false]);
    win.goOnline();
    assert.deepEqual(seen, [true, false, true]);
    stop();
  });

  it('cancelar tira os ouvintes do navegador E do NetInfo, e nada mais chega depois', async () => {
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    await flush();
    assert.equal(win.listenerCount, 2, 'online + offline do window');
    assert.equal(netInfo.listenerCount, 1);
    stop();
    assert.equal(win.listenerCount, 0);
    assert.equal(netInfo.listenerCount, 0);
    win.goOffline();
    netInfo.emit({ isConnected: false, isInternetReachable: false });
    assert.deepEqual(seen, [true]);
  });

  it('resposta do NetInfo.fetch que chega depois de cancelar não chama ninguém', async () => {
    platform.OS = 'ios'; // sem a entrega imediata do navegador: a 1ª entrega seria a do fetch
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    stop();
    await flush();
    assert.deepEqual(seen, []);
  });

  it('iOS/Android: o window é ignorado (só o NetInfo vale) e nenhum ouvinte é posto nele', async () => {
    platform.OS = 'ios';
    const seen: boolean[] = [];
    const stop = subscribeNetworkStatus((v) => seen.push(v));
    await flush();
    assert.equal(win.listenerCount, 0);
    win.goOffline();
    assert.deepEqual(seen, [true]);
    netInfo.emit({ isConnected: false, isInternetReachable: null });
    assert.deepEqual(seen, [true, false]);
    stop();
  });
});
