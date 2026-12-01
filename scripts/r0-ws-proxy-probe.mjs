#!/usr/bin/env node
/**
 * Ferramenta da fatia R0 (`docs/plano-m5.md` §12) — mede o proxy REAL (Traefik
 * do Easypanel e, se a URL passada já estiver atrás da Cloudflare, ela também),
 * contra a rota descartável `GET /v1/_r0/echo-ws`
 * (`apps/api/src/routes/realtime-echo-route.ts`, só existe com
 * ENABLE_R0_WS_ECHO=true e fora de produção).
 *
 * Uso:
 *   node scripts/r0-ws-proxy-probe.mjs idle       <wss://host/v1/_r0/echo-ws> [segundosMax]
 *   node scripts/r0-ws-proxy-probe.mjs heartbeat  <wss://host/v1/_r0/echo-ws> [minutos]
 *   node scripts/r0-ws-proxy-probe.mjs reconnect  <wss://host/v1/_r0/echo-ws> [tentativas]
 *
 *   idle        não responde a NADA depois do upgrade (nem ao ping do servidor) — mede quanto
 *               tempo o proxy deixa a conexão ABERTA sem nenhum quadro do cliente. É o pior
 *               caso que N13 quer evitar (por isso o app manda o batimento).
 *   heartbeat   fica recebendo os `ping` do servidor (a cada ~20s, R0_HEARTBEAT_SECONDS) pelo
 *               tempo pedido (padrão 30 min, o aceite de R0) e confirma que a conexão nunca cai.
 *   reconnect   conecta, espera o primeiro ping, fecha a conexão por fora (código do cliente,
 *               não timeout) e abre outra em seguida — confirma que o mesmo host aceita uma
 *               reconexão imediata (sem bloqueio de IP/conexão duplicada no Traefik/Cloudflare).
 *
 * Imprime cada evento com o segundo decorrido; ao final, um resumo de uma linha (para colar no
 * handoff). Não depende de nada do monorepo — só o `WebSocket` nativo do Node >= 22.
 */

const [, , mode, url, arg] = process.argv;

function usageAndExit() {
  console.error('uso: node scripts/r0-ws-proxy-probe.mjs <idle|heartbeat|reconnect> <wss://...> [arg]');
  process.exit(2);
}

if (!mode || !url || !['idle', 'heartbeat', 'reconnect'].includes(mode)) usageAndExit();

const t0 = Date.now();
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(2);
const log = (...args) => console.log(`[${elapsed()}s]`, ...args);

function openSocket(label) {
  const ws = new WebSocket(url);
  ws.addEventListener('open', () => log(`${label}: OPEN (upgrade ok)`));
  ws.addEventListener('error', (ev) => log(`${label}: ERROR`, ev.message ?? ev.type));
  return ws;
}

if (mode === 'idle') {
  const maxSeconds = Number(arg ?? 180);
  const ws = openSocket('idle');
  let openedAt = null;
  ws.addEventListener('open', () => { openedAt = Date.now(); });
  // Propositalmente NUNCA envia nada — é o caso "sem batimento" do critério de aceite de R0.
  ws.addEventListener('close', (ev) => {
    const idleFor = openedAt ? ((Date.now() - openedAt) / 1000).toFixed(2) : 'n/a';
    log(`idle: CLOSE code=${ev.code} reason="${ev.reason}" — ociosa por ${idleFor}s antes do corte`);
    console.log(`RESUMO: corte de ociosidade medido = ${idleFor}s (code ${ev.code})`);
    process.exit(0);
  });
  setTimeout(() => {
    log(`idle: ${maxSeconds}s sem corte — proxy aguenta pelo menos isso`);
    console.log(`RESUMO: sem corte em ${maxSeconds}s`);
    ws.close();
    process.exit(0);
  }, maxSeconds * 1000);
}

if (mode === 'heartbeat') {
  const minutes = Number(arg ?? 30);
  const ws = openSocket('heartbeat');
  let pings = 0;
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'ping') { pings += 1; log(`heartbeat: ping #${msg.seq} recebido (servidor)`); }
    } catch { /* ignora quadro que não é JSON do eco */ }
  });
  ws.addEventListener('close', (ev) => {
    log(`heartbeat: CLOSE INESPERADO code=${ev.code} reason="${ev.reason}" depois de ${pings} ping(s)`);
    console.log(`RESUMO: caiu antes do fim — ${pings} ping(s) recebidos em ${elapsed()}s`);
    process.exit(1);
  });
  setTimeout(() => {
    log(`heartbeat: ${minutes} min concluídos, conexão viva, ${pings} ping(s) recebidos`);
    console.log(`RESUMO: conexão viva por ${minutes} min com batimento — ${pings} ping(s), sem queda`);
    ws.close();
    process.exit(0);
  }, minutes * 60_000);
}

if (mode === 'reconnect') {
  const attempts = Number(arg ?? 3);
  let done = 0;
  let failures = 0;

  function attempt(n) {
    const ws = openSocket(`reconnect #${n}`);
    const timer = setTimeout(() => {
      log(`reconnect #${n}: não abriu em 10s`);
      failures += 1;
      next();
    }, 10_000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      log(`reconnect #${n}: abriu, fechando por fora em 1s`);
      setTimeout(() => ws.close(1000, 'r0-probe'), 1_000);
    });
    ws.addEventListener('close', (ev) => {
      log(`reconnect #${n}: fechou code=${ev.code}`);
      next();
    });
    ws.addEventListener('error', () => { clearTimeout(timer); failures += 1; });
  }
  function next() {
    done += 1;
    if (done >= attempts) {
      console.log(`RESUMO: ${attempts - failures}/${attempts} reconexões ok`);
      process.exit(failures > 0 ? 1 : 0);
    } else {
      setTimeout(() => attempt(done + 1), 500);
    }
  }
  attempt(1);
}
