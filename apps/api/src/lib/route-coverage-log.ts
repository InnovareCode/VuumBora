/**
 * Registro, por EFEITO, de toda rota que uma requisição HTTP real alcançou — para o portão
 * `scripts/route-coverage-gate.ts` (a falha que apareceu CINCO vezes em 03/12/2026: regra no plano,
 * tabela no banco, tipo no contrato e a ROTA ausente ou só coberta por teste que fabrica o estado
 * por SQL, nunca pela porta da frente).
 *
 * SÓ liga dentro do `npm test` desta API — e `NODE_ENV === 'test'` NÃO basta para decidir isso.
 * O serviço de HOMOLOGAÇÃO no Easypanel roda com `NODE_ENV=test` por desenho (é a trava de
 * `lib/homologation-flags.ts`; ver `docs/homologacao-easypanel.md`, onde a variável está marcada
 * como "o passo mais fácil de esquecer"). Lá o hook gravaria uma linha em disco a cada resposta,
 * para sempre, num serviço vivo. Por isso `app.ts` exige as DUAS condições: `NODE_ENV === 'test'`
 * (que `test/helpers/setup.ts` fixa em todo teste que monta o app real) e `routeCoverageEnabled()`.
 *
 * O arquivo fica em `os.tmpdir()`, nunca dentro do repositório — não precisa de `.gitignore` e não
 * sobrevive a limpezas de rotina, o que é o comportamento certo (cada `npm test` recomeça do zero).
 * `scripts/route-coverage-reset.ts` apaga o conteúdo ANTES da suíte (uma vez só, antes do primeiro
 * arquivo); cada processo de teste (um por arquivo, `node --test` isola por processo) só ACRESCENTA;
 * `scripts/route-coverage-gate.ts` lê DEPOIS que a suíte inteira terminou. Os três calculam o MESMO
 * caminho de forma independente — por isso não há variável de ambiente para combinar entre eles.
 */
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const FILE_NAME = 'vuumbora-api-route-coverage.ndjson';

export function defaultRouteCoverageLogPath(): string {
  return path.join(tmpdir(), FILE_NAME);
}

/**
 * Estamos dentro do `npm test` desta API?
 *
 * O npm exporta `npm_lifecycle_event` com o nome do script em execução, e TODO processo filho
 * herda o ambiente — inclusive os que `node --test` cria, um por arquivo de teste. O CI chama
 * `npm test --workspace @vuumbora/api`, então vale lá também. Já o servidor de homologação sobe
 * por outro comando (o `CMD` da imagem), onde esta variável não existe: hook desligado.
 *
 * Quem roda `node --import tsx --test test/um-arquivo.test.ts` na mão não registra cobertura — e
 * está certo: o portão só tem sentido depois da suíte INTEIRA, e é o `posttest` que o executa.
 */
export function routeCoverageEnabled(): boolean {
  return process.env['npm_lifecycle_event'] === 'test';
}

/** Uma linha por acerto: `MÉTODO url` — a MESMA chave que `test/helpers/route-inventory.ts` usa para "MÉTODO url". */
export function recordRouteHit(logPath: string, method: string, url: string): void {
  try {
    appendFileSync(logPath, `${method} ${url}\n`);
  } catch {
    // Nunca derruba uma resposta real por falha ao gravar o registro de cobertura (disco cheio, caminho
    // temporário removido no meio da suíte): o pior caso é o portão ver menos cobertura do que houve, nunca
    // uma requisição de teste falhando por um efeito colateral de instrumentação.
  }
}

/** Esvazia (e cria, se preciso) o arquivo — chamado UMA vez, antes da suíte inteira, nunca por um arquivo de teste. */
export function resetRouteCoverageLog(logPath: string): void {
  mkdirSync(path.dirname(logPath), { recursive: true });
  rmSync(logPath, { force: true });
  appendFileSync(logPath, '');
}

/** Conjunto de chaves `MÉTODO url` que tiveram pelo menos um acerto. Arquivo ausente = conjunto vazio (suíte não rodou ainda). */
export function readRouteCoverageHits(logPath: string): ReadonlySet<string> {
  let text = '';
  try {
    text = readFileSync(logPath, 'utf8');
  } catch {
    return new Set();
  }
  return new Set(text.split('\n').map((line) => line.trim()).filter((line) => line.length > 0));
}
