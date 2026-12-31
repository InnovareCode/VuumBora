#!/usr/bin/env node
/**
 * Versão e histórico de cada produto (`docs/versoes.md`).
 *
 *   node scripts/versoes.mjs                      confere tudo (`npm run check:versoes`, CI)
 *   node scripts/versoes.mjs motorista correcao   fecha o que está "Em preparação" num número novo
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCTS = { site: 'site', painel: 'admin', passageiro: 'passenger', motorista: 'driver', servidor: 'api' };
/** O que vai para o usuário. Teste, documentação e o próprio histórico não pedem linha nova. */
const SHIPPED = ['src', 'app', 'assets', 'public', 'migrations', 'index.html', 'app.config.ts', 'nginx.conf'];
const PENDING = '## Em preparação';
const HEADING = /^## (\d+)\.(\d+)\.(\d+) \(\d{2}\/\d{2}\/\d{4}\)$/;

const read = (path) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const versionOf = (dir) => JSON.parse(read(`apps/${dir}/package.json`)).version;

/** Falha na primeira incoerência entre número, histórico e código; devolve a lista de problemas. */
export function changelogProblems(changelog, version) {
  const problems = [];
  const headings = changelog.split('\n').filter((line) => line.startsWith('## '));
  if (headings[0] === PENDING) headings.shift();
  const parsed = headings.map((line) => HEADING.exec(line));
  const broken = headings.find((_, i) => !parsed[i]);
  if (broken) return [`título fora do formato "## 1.2.3 (dd/mm/aaaa)": ${broken}`];
  if (parsed.length === 0) return ['histórico sem nenhuma versão'];
  const latest = parsed[0].slice(1, 4).join('.');
  if (latest !== version) problems.push(`package.json diz ${version} e o histórico diz ${latest}`);
  const code = (m) => Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]);
  if (parsed.some((m, i) => i > 0 && code(m) >= code(parsed[i - 1]))) problems.push('versões fora de ordem ou repetidas');
  return problems;
}

/** Código que mudou depois da última linha do histórico (commits e o que ainda não foi gravado). */
function undocumentedChanges(dir) {
  const log = `apps/${dir}/CHANGELOG.md`;
  const paths = SHIPPED.map((p) => `apps/${dir}/${p}`);
  if (git('status', '--porcelain', '--', log)) return []; // sendo escrito agora
  const dirty = git('diff', '--name-only', 'HEAD', '--', ...paths);
  const last = git('log', '-1', '--format=%H', '--', log);
  const committed = last ? git('log', '--format=%h %s', `${last}..HEAD`, '--', ...paths) : '';
  return `${committed}\n${dirty}`.split('\n').filter(Boolean);
}

function check() {
  let failed = false;
  const fail = (name, message) => {
    failed = true;
    console.error(`[versoes] ${name}: ${message}`);
  };
  const shallow = git('rev-parse', '--is-shallow-repository') === 'true';
  if (shallow) fail('git', 'histórico raso: o CI precisa de `fetch-depth: 0` para saber o que mudou');
  const lock = JSON.parse(read('package-lock.json'));
  for (const [name, dir] of Object.entries(PRODUCTS)) {
    const version = versionOf(dir);
    for (const problem of changelogProblems(read(`apps/${dir}/CHANGELOG.md`), version)) fail(name, problem);
    if (lock.packages[`apps/${dir}`]?.version !== version) fail(name, 'package-lock.json com outro número');
    if (shallow) continue;
    const changes = undocumentedChanges(dir);
    if (changes.length > 0) fail(name, `mudou sem linha em apps/${dir}/CHANGELOG.md:\n    ${changes.slice(0, 8).join('\n    ')}`);
  }
  if (failed) process.exit(1);
  console.log(`[versoes] ok: ${Object.entries(PRODUCTS).map(([name, dir]) => `${name} ${versionOf(dir)}`).join(', ')}`);
}

export function nextVersion(version, kind) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (kind === 'grande') return `${major + 1}.0.0`;
  if (kind === 'novidade') return `${major}.${minor + 1}.0`;
  if (kind === 'correcao') return `${major}.${minor}.${patch + 1}`;
  throw new Error('tipo: correcao, novidade ou grande');
}

function release(name, kind) {
  const dir = PRODUCTS[name];
  if (!dir) throw new Error(`produto: ${Object.keys(PRODUCTS).join(', ')}`);
  const logPath = `apps/${dir}/CHANGELOG.md`;
  const log = read(logPath);
  if (!log.includes(`\n${PENDING}\n`)) throw new Error(`nada "Em preparação" em ${logPath}`);
  const current = versionOf(dir);
  const next = nextVersion(current, kind);
  const today = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  writeFileSync(join(ROOT, logPath), log.replace(`\n${PENDING}\n`, `\n## ${next} (${today})\n`));
  const pkgPath = `apps/${dir}/package.json`;
  writeFileSync(join(ROOT, pkgPath), read(pkgPath).replace(`"version": "${current}"`, `"version": "${next}"`));
  const lock = JSON.parse(read('package-lock.json'));
  lock.packages[`apps/${dir}`].version = next;
  writeFileSync(join(ROOT, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`[versoes] ${name}: ${current} -> ${next}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [name, kind] = process.argv.slice(2);
  try {
    if (name) release(name, kind);
    else check();
  } catch (error) {
    console.error(`[versoes] ${error.message}`);
    process.exit(1);
  }
}
