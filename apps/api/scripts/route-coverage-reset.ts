#!/usr/bin/env -S node --import tsx
/**
 * Passo 1 do portão de cobertura de integração (ver `scripts/route-coverage-gate.ts`): esvazia o
 * registro de acertos ANTES da suíte inteira rodar — uma vez só (`package.json`: "pretest").
 *
 * Roda com `tsx` (não compilado para `dist/`, diferente de `migrate.mjs`/`create-admin.mjs`): importa
 * `src/lib/route-coverage-log.ts` direto da fonte, do mesmo jeito que os testes importam `src/app.ts` —
 * este script só existe para o pipeline de teste, nunca em produção.
 */
import { defaultRouteCoverageLogPath, resetRouteCoverageLog } from '../src/lib/route-coverage-log.js';

resetRouteCoverageLog(defaultRouteCoverageLogPath());
