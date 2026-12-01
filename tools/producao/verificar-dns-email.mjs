#!/usr/bin/env node
/**
 * Verificação pós-SMTP — SÓ LEITURA, SEM credencial. Confere, por DNS público, se o domínio tem
 * SPF e DMARC publicados (e, se você souber o seletor do seu provedor, o DKIM também). Não liga
 * nem configura nada: é a mesma consulta que qualquer servidor de e-mail do mundo faz antes de
 * aceitar um e-mail "de" @vuumbora.com.br. Sem isto, a caixa do destinatário tende a jogar os
 * e-mails de verificação/redefinição de senha dos apps em spam, ou a recusar de vez.
 *
 * Uso:
 *   node tools/producao/verificar-dns-email.mjs vuumbora.com.br
 *   node tools/producao/verificar-dns-email.mjs vuumbora.com.br <seletor-dkim-do-provedor>
 *
 * O seletor do DKIM é específico de cada provedor de e-mail (ex.: "default", "s1", "mail") — está
 * nas instruções que o provedor mostrou ao configurar o domínio. Sem o seletor, o script avisa e
 * segue sem checar o DKIM (SPF e DMARC não precisam dele).
 */
import { resolveTxt } from 'node:dns/promises';

const dominio = process.argv[2];
const seletorDkim = process.argv[3];

if (!dominio) {
  console.error('Uso: node tools/producao/verificar-dns-email.mjs <dominio> [seletor-dkim]');
  process.exit(1);
}

const relatorio = [];
const ok = (texto) => relatorio.push({ nivel: 'OK', texto });
const aviso = (texto) => relatorio.push({ nivel: 'AVISO', texto });
const falha = (texto) => relatorio.push({ nivel: 'FALHA', texto });

async function lerTxt(nome) {
  try {
    const registros = await resolveTxt(nome);
    return registros.map((partes) => partes.join(''));
  } catch (err) {
    if (err?.code === 'ENODATA' || err?.code === 'ENOTFOUND') return [];
    throw err;
  }
}

async function checarSpf() {
  const linhas = await lerTxt(dominio);
  const spf = linhas.filter((l) => l.startsWith('v=spf1'));
  if (spf.length === 0) {
    falha(`SPF ausente em ${dominio} — nenhum TXT com "v=spf1". Peça ao provedor de e-mail o valor exato (geralmente algo como "v=spf1 include:<provedor> ~all") e publique como registro TXT na raiz do domínio.`);
    return;
  }
  if (spf.length > 1) {
    falha(`SPF DUPLICADO em ${dominio} (${spf.length} registros "v=spf1") — o padrão só permite UM TXT de SPF por domínio; com dois, o resultado é indefinido e provedores de e-mail tendem a recusar. Junte os dois "include:" num só registro.`);
    return;
  }
  ok(`SPF publicado em ${dominio}: ${spf[0]}`);
}

async function checarDmarc() {
  const nome = `_dmarc.${dominio}`;
  const linhas = await lerTxt(nome);
  const dmarc = linhas.filter((l) => l.startsWith('v=DMARC1'));
  if (dmarc.length === 0) {
    falha(`DMARC ausente em ${nome} — nenhum TXT com "v=DMARC1". Publique por exemplo "v=DMARC1; p=quarantine; rua=mailto:seu-email@vuumbora.com.br" (comece em "quarantine", não "reject", até confirmar que SPF/DKIM estão certos).`);
    return;
  }
  ok(`DMARC publicado em ${nome}: ${dmarc[0]}`);
}

async function checarDkim() {
  if (!seletorDkim) {
    aviso('DKIM não conferido: rode de novo passando o seletor do seu provedor de e-mail como segundo argumento (está nas instruções que ele mostrou ao configurar o domínio).');
    return;
  }
  const nome = `${seletorDkim}._domainkey.${dominio}`;
  const linhas = await lerTxt(nome);
  const dkim = linhas.filter((l) => l.includes('p='));
  if (dkim.length === 0) {
    falha(`DKIM ausente em ${nome} — nenhum TXT com "p=" (a chave pública). Confira o seletor e publique o valor exato que o provedor de e-mail mostrou.`);
    return;
  }
  ok(`DKIM publicado em ${nome}.`);
}

async function main() {
  await checarSpf();
  await checarDmarc();
  await checarDkim();

  console.log(`Verificação de DNS de e-mail para ${dominio}:\n`);
  let falhas = 0;
  for (const linha of relatorio) {
    const marca = linha.nivel === 'OK' ? '[OK]   ' : linha.nivel === 'AVISO' ? '[AVISO]' : '[FALHA]';
    console.log(`${marca} ${linha.texto}`);
    if (linha.nivel === 'FALHA') falhas += 1;
  }
  console.log('');
  console.log(falhas === 0 ? 'Nenhuma FALHA.' : `${falhas} FALHA(s) — corrija antes de divulgar o cadastro.`);
  process.exit(falhas === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`[verificar-dns-email] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
  process.exit(1);
});
