---
name: feedback_espelho_contrato_com_guarda_tsc
description: Como espelhar tipos de um pacote do monorepo num app que NÃO pode depender dele em runtime (admin + Docker) sem deixar divergir — Equals estrito no tsc + teste que passa o mock do pacote pelos validadores, ambos fora do build da imagem.
metadata:
  type: feedback
---

Padrão usado na D7 (27/11/2026), reaproveitável no G5 (tarifa) e em qualquer contrato novo do painel.

1. Tipos espelhados em `src/api/*Types.ts`, comentário dizendo de onde vêm.
2. `apps/admin/contract/*.contract.ts`: só tipos, `import type * as Pkg from '@vuumbora/api-client/admin'`,
   `type Equals<X,Y> = (<T>() => T extends X ? 1 : 2) extends (<T>() => T extends Y ? 1 : 2) ? true : false`
   por tipo, por union, `keyof` da porta, `Parameters<>` e o `data` do `Result` de cada método.
   Compilado por `tsconfig.contract.json` (include `contract` + `test`), chamado no script `typecheck`
   → entra no `npm run check` e no CI. O `npm run build` da imagem só faz `tsc -p .` (src) e não vê.
3. `apps/admin/test/*Contract.test.ts`: roda o MOCK do pacote e passa cada resposta pelos validadores
   fail-closed do painel (`deepEqual` com a entrada) + compara constantes (papéis, mapa code→campo).

**Por quê:** o Equals estrito pega campo opcional novo, `readonly` a menos e estado novo num union
(3 controles negativos: 2, 9 e 2 erros); "atribuível nos dois sentidos" NÃO pegaria o opcional novo.
**Como aplicar:** o pacote é achado pelo link do workspace (`node_modules/@vuumbora/*`), sem declarar
dependência — é dependência só de checagem; diga isso no handoff. `tsx` também vem içado da raiz.
