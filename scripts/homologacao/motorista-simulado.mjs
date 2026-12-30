/**
 * Motorista SIMULADO do servidor de homologação: fica online, aceita a corrida, vai até o embarque, espera o
 * código do passageiro, leva ao destino e conclui. Conta criada por `semear-motorista.mjs`.
 *
 *   node scripts/homologacao/motorista-simulado.mjs <pasta-de-trabalho> [lat] [lng]
 *
 * Com `MAPBOX_TOKEN` no ambiente ele segue as ruas; sem ele, linha reta.
 *
 * A pasta (fora do repositório) guarda `motorista.json` ({ email, password }) e recebe `codigo.txt`, onde se escreve
 * o código de 4 números que o passageiro vê. Parar: Ctrl+C, ou criar `parar.txt` na pasta (fica offline ao sair).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://hml.vuumbora.com.br';
const TICK_MS = 4000;
const SPEED_MPS = 14; // ~50 km/h
const dir = process.argv[2];
if (!dir) throw new Error('informe a pasta de trabalho');
let position = { latitude: Number(process.argv[3] ?? -5.8113), longitude: Number(process.argv[4] ?? -35.2063) };
const { email, password } = JSON.parse(readFileSync(join(dir, 'motorista.json'), 'utf8'));

const log = (...args) => console.log(new Date().toLocaleTimeString('pt-BR'), ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let session = null;

async function raw(method, path, body, headers = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login() {
  const res = await raw('POST', '/v1/auth/login', { accountType: 'driver', identifier: email, password });
  if (res.status !== 200) throw new Error(`login: ${res.status} ${res.body?.error?.code}`);
  session = res.body.data;
}

async function call(method, path, body, key) {
  const send = () => raw(method, path, body, { authorization: `Bearer ${session.accessToken}`, ...(key ? { 'idempotency-key': key } : {}) });
  let res = await send();
  if (res.status === 401) {
    await login();
    res = await send();
  }
  if (res.status !== 200) {
    const error = new Error(`${method} ${path}: ${res.status} ${res.body?.error?.code}`);
    error.code = res.body?.error?.code;
    throw error;
  }
  return res.body.data;
}

function metersBetween(a, b) {
  const rad = Math.PI / 180;
  const x = (b.longitude - a.longitude) * rad * Math.cos(((a.latitude + b.latitude) / 2) * rad);
  return Math.hypot(x, (b.latitude - a.latitude) * rad) * 6_371_000;
}

/** Caminho pelas ruas até o alvo. Sem `MAPBOX_TOKEN` no ambiente (token público do app), ou se falhar, vai em linha reta. */
async function planPath(target) {
  const token = process.env.MAPBOX_TOKEN;
  if (token) {
    const pair = (p) => `${p.longitude},${p.latitude}`;
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${pair(position)};${pair(target)}?geometries=geojson&overview=full&access_token=${token}`;
    const body = await fetch(url, { signal: AbortSignal.timeout(10_000) }).then((res) => res.json()).catch(() => null);
    const line = body?.routes?.[0]?.geometry?.coordinates;
    if (line) return [...line.map(([longitude, latitude]) => ({ latitude, longitude })), target];
    log('AVISO sem rota, indo em linha reta');
  }
  return [target];
}

let path = [];
let pathTarget = '';
/** Anda um passo pelo caminho até o alvo; devolve true quando chega. */
async function moveTowards(target) {
  const key = `${target.latitude},${target.longitude}`;
  if (key !== pathTarget) {
    path = await planPath(target);
    pathTarget = key;
  }
  let step = (SPEED_MPS * TICK_MS) / 1000;
  while (path.length > 0) {
    const next = path[0];
    const distance = metersBetween(position, next);
    if (distance > step) {
      const f = step / distance;
      position = {
        latitude: position.latitude + (next.latitude - position.latitude) * f,
        longitude: position.longitude + (next.longitude - position.longitude) * f,
      };
      return false;
    }
    step -= distance;
    position = { ...next };
    path.shift();
  }
  pathTarget = '';
  return true;
}

const codeFile = join(dir, 'codigo.txt');
let lastCodeAt = 0;
function newCode() {
  if (!existsSync(codeFile)) return null;
  const at = statSync(codeFile).mtimeMs;
  const code = readFileSync(codeFile, 'utf8').trim();
  if (at === lastCodeAt || !/^\d{4}$/.test(code)) return null;
  lastCodeAt = at;
  return code;
}

async function goOnline() {
  const legal = (await raw('GET', '/v1/legal/current?audience=driver')).body.data;
  await call('POST', '/v1/auth/consents', { termsVersion: legal.terms.version, privacyVersion: legal.privacy.version });
  await call('PUT', '/v1/driver/availability', { online: true, point: position });
  log('ONLINE, esperando corrida');
}

let lastStatus = '';
async function tick() {
  await call('POST', '/v1/driver/locations', { fixes: [{ point: position, accuracyM: 8, at: new Date().toISOString(), mocked: false }] });
  const trip = await call('GET', '/v1/driver/trips/current');
  if (!trip) {
    if (lastStatus) log('CORRIDA ENCERRADA, esperando outra');
    lastStatus = '';
    const offer = await call('GET', '/v1/driver/offers/current');
    if (offer) {
      log('OFERTA RECEBIDA', offer.pickup?.neighborhood, '->', offer.destination?.neighborhood);
      await call('POST', `/v1/driver/offers/${offer.offerId}/accept`, {}, randomUUID());
      log('ACEITA');
    }
    return;
  }
  if (trip.status !== lastStatus) {
    lastStatus = trip.status;
    log('STATUS', trip.status);
    // Código escrito antes da chegada é de outra corrida: ignora.
    if (trip.status === 'driver_arrived') newCode();
  }
  const act = (action, body = {}) => call('POST', `/v1/driver/trips/${trip.tripId}/${action}`, body, randomUUID());
  if (trip.status === 'driver_en_route' && (await moveTowards(trip.pickup.point))) await act('arrived');
  else if (trip.status === 'driver_arrived') {
    const pickupCode = newCode();
    if (pickupCode) await act('start', { pickupCode });
  } else if (trip.status === 'in_progress' && (await moveTowards(trip.destination.point))) await act('complete');
}

let stop = false;
process.on('SIGINT', () => { stop = true; });
process.on('SIGTERM', () => { stop = true; });

await login();
newCode();
await goOnline();
while (!stop && !existsSync(join(dir, 'parar.txt'))) {
  try {
    await tick();
  } catch (err) {
    log('AVISO', err.message);
  }
  await sleep(TICK_MS);
}
await call('PUT', '/v1/driver/availability', { online: false }).catch((err) => log('AVISO', err.message));
log('OFFLINE');
