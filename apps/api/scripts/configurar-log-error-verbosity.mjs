#!/usr/bin/env node
/**
 * Confere (e tenta corrigir) `log_error_verbosity` no Postgres de produção.
 *
 * Por quê: toda violação de restrição em `drivers` (CPF/CNH duplicado, CHECK) grava no log do
 * SERVIDOR Postgres a linha inteira com o dado pessoal ("Failing row contains (...)", "Key
 * (cpf)=(...) already exists") quando `log_error_verbosity` está no padrão (`default`/`verbose`).
 * Com `terse` essa linha não entra no log. O log do contêiner no Easypanel costuma ter controle de
 * acesso e retenção mais frouxos que o banco — é um vazamento lateral do CPF, achado da revisão de
 * segurança M3-D1 do Órion (`docs/privado/revisao-seguranca-m3-d1.md`, I-4).
 *
 * `log_error_verbosity` é PGC_SUSET: qualquer sessão PODE ler (`SHOW`), mas só o SUPERUSUÁRIO do
 * Postgres pode mudar (`ALTER SYSTEM SET` + recarregar). A credencial "dona" usada para migrar
 * (`MIGRATION_DATABASE_URL`) costuma SER esse superusuário em Postgres gerenciado pelo próprio
 * Easypanel — por isso este script tenta a correção com ela. Se vier "permission denied", a conta
 * dona não é superusuário aqui: a mudança tem de ser feita no painel do Easypanel (configuração
 * customizada do serviço de Postgres, ex. um `postgresql.conf` adicional com
 * `log_error_verbosity = terse`) e reiniciar o serviço — ação só o dono consegue fazer.
 *
 * Uso (confere só, sem mudar nada):
 *   DATABASE_URL="<qualquer credencial, até a restrita>" node scripts/configurar-log-error-verbosity.mjs
 *
 * Uso (tenta corrigir, com a credencial DONA):
 *   MIGRATION_DATABASE_URL="postgres://dono:...@host:5432/vuumbora" node scripts/configurar-log-error-verbosity.mjs --aplicar
 */
import 'dotenv/config';
import pg from 'pg';

const { Client } = pg;
const APLICAR = process.argv.includes('--aplicar');

function resolveUrl() {
  if (APLICAR) {
    const owner = process.env.MIGRATION_DATABASE_URL?.trim();
    if (owner) return owner;
    console.error('[log-verbosity] --aplicar exige MIGRATION_DATABASE_URL (a credencial dona/superusuário).');
    process.exit(1);
  }
  const url = process.env.DATABASE_URL?.trim() || process.env.MIGRATION_DATABASE_URL?.trim();
  if (!url) {
    console.error('[log-verbosity] defina DATABASE_URL (ou MIGRATION_DATABASE_URL) para só conferir.');
    process.exit(1);
  }
  return url;
}

async function main() {
  const client = new Client({ connectionString: resolveUrl() });
  await client.connect();
  try {
    if (APLICAR) {
      try {
        await client.query("ALTER SYSTEM SET log_error_verbosity = 'terse'");
        await client.query('SELECT pg_reload_conf()');
        console.log('[log-verbosity] ALTER SYSTEM aplicado e configuração recarregada.');
      } catch (err) {
        if (err?.code === '42501') {
          console.error(
            '[log-verbosity] permission denied: esta credencial não é superusuário do Postgres. ' +
              'Mude no painel do Easypanel (configuração customizada do serviço de Postgres, ' +
              "ex.: postgresql.conf adicional com `log_error_verbosity = terse`) e reinicie o serviço.",
          );
          process.exit(1);
        }
        throw err;
      }
    }

    const { rows } = await client.query('SHOW log_error_verbosity');
    const valor = rows[0]?.log_error_verbosity;
    if (valor === 'terse') {
      console.log(`[log-verbosity] OK — log_error_verbosity = "${valor}".`);
    } else {
      console.log(
        `[log-verbosity] AINDA NÃO — log_error_verbosity = "${valor}" (esperado "terse"). ` +
          'Rode de novo com --aplicar e a credencial dona, ou ajuste no painel do Easypanel.',
      );
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[log-verbosity] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
  process.exit(1);
});
