---
name: feedback-comentario-sobre-validacao-de-outra-camada-e-falso
description: Um comentário no código que afirma "a camada anterior já validou isto" (regex, schema, rota) é uma alegação verificável — não confiar nela sem grepar o schema real antes de tratar um caso como "nunca vai acontecer" ou "defesa redundante". Checar sempre antes de escrever um catch/fallback silencioso que depende de uma garantia de outra camada.
metadata:
  type: feedback
---

**Causa raiz:** em `admin-operations-settings-service.ts::parseExpectedVersion`, o comentário dizia "a
rota já validou o formato por regex antes de chegar aqui, isto é só defesa a mais" — e por isso o
`catch` de `BigInt(raw)` devolvia `undefined` silenciosamente, que o resto do código (nas 4 rotas:
despacho/categorias/geo/document-storage) trata como "sem versão esperada" ⇒ grava SEM checar
concorrência nenhuma. A alegação era FALSA: o schema em `domain/admin-operations-settings.ts` só tinha
`z.string().min(1).max(40)`, sem regex nenhum — qualquer string de 1-40 caracteres passava (`"abc"`,
`"-1"`, `"1.5"`, espaço). Um `expectedConfigVersion` malformado desarmava a concorrência otimista
inteira sem erro nenhum. Achado pelo Órion em auditoria (03/12/2026, revisão do commit 438c852), não por
mim ao escrever o código.

**Correção:** o schema ganhou `.regex(/^[0-9]+$/)` (único dígito garante `BigInt` nunca falha depois), e
o `catch` do serviço passou de "devolve undefined" para "lança" — se disparar, é sinal de que alguém
pulou o schema, não um caminho silenciosamente aceito. Ver `domain/admin-operations-settings.ts`
(`expectedVersionField`) e `services/admin-operations-settings-service.ts` (`parseExpectedVersion`).

**Como evitar a próxima vez:** antes de escrever (ou aceitar de outra sessão/agente) um comentário do
tipo "X já garante Y, isto é só defesa extra" — especialmente quando ele justifica um `catch`/fallback
que SILENCIA um erro em vez de propagá-lo — grepar o arquivo de X agora mesmo e confirmar a garantia de
verdade. Um comentário correto no dia em que foi escrito pode ficar falso depois (schema mudou, campo
novo chegou sem a mesma regra) sem que ninguém volte para checar, porque o comentário "prova" que está
tudo bem. Tratar esse tipo de comentário como uma alegação a verificar, nunca como fato assumido —
principalmente em concorrência otimista/idempotência, onde o fallback silencioso é "grava sem proteção",
não "ignora um valor".
