---
name: feedback-harness-passada-6
description: Armadilhas e receitas do meu harness na passada 6 — export de Metro em paralelo envenena o cache, Postgres loga em português, evaluate com 1 argumento, rolar até o alvo antes do clique, Tab que anda por contêiner rolável do Firefox, log UTF-16 da API, mutação no dist
metadata:
  type: feedback
---

Contexto: [[project-s1-passada-6-qa]]. Quase todo "FAIL" desta passada foi roteiro meu; calibrar antes de reprovar (como em [[feedback-harness-passada-5]]).

**Infra**
- **Dois `expo export` ao mesmo tempo (um por app) sobre o mesmo `node_modules/.cache` geram um bundle que abre em tela branca** (`Cannot read properties of null (reading 'useState')`). Exportar UM por vez e, se a tela vier em branco, reexportar com `expo export --clear` (só quando NENHUM dev server está de pé: o `--clear` apaga o cache dele). O código do repositório estava certo.
- O log do Postgres desta máquina é em português: `comando: SELECT 1`, não `statement:`. Contador de consultas por regex em inglês dá 0.
- Log da API subida por PowerShell com redirecionamento (`*>`) é UTF-16LE: decodificar com BOM antes de procurar evento.
- Heredoc em bash com crase, `$` e barra invertida estraga o script (node -e com template string). Escrever por `Write` e, quando for trocar um trecho, por script `.cjs` salvo em arquivo. `\\` e `\$` no Bash tool: o `\$` vira `$` literal e o caminho some; montar caminhos Windows com `cygpath -w` ou `cygpath -m` dentro do script.
- `( cd x && source env && nohup cmd & )` manda o `cd` junto para o segundo plano; o shell de fora fica no diretório antigo. Separar com `;`.
- Import de `.ts` do api-client por `node --import file:///<caminho com C:/...>/tsx/dist/loader.mjs` (caminho `cygpath -m`, não `/c/...`).
- Cliente real e a espera progressiva do par: depois de um login errado esperar 1,6 s antes do certo, senão 429 `too_many_attempts`.

**Playwright**
- `page.evaluate(fn, a, b)` aceita UM argumento: passar objeto.
- Clique de mouse por coordenada em botão fora da janela não faz nada: `scrollIntoView` antes de medir o retângulo (derrubou o "Mostrar senha" do cadastro do motorista).
- Telas anteriores ficam MONTADAS por baixo da pilha: seletor por `aria-label` pega o escondido primeiro; filtrar pelo visível (retângulo > 0).
- Firefox deixa contêiner rolável focável por Tab (`div` sem role e sem tabindex): não é alvo do app; ignorar na matriz de foco.
- Foco por Tab só rola até a borda da janela: o anel de baixo/cima sai da imagem. Centralizar (`scrollIntoView` no ativo) antes do recorte.
- Canário do detector de foco: sobrescrever `Element.prototype.matches` para `:focus-visible` e injetar `outline:none` — todo alvo tem de reprovar; o controle de mouse segue passando.

**Mutação**
- Mutar o JS compilado (`dist/lib/*.js`) e subir a API real a cada mutante é mais rápido que recompilar; restaurar do backup num `finally` e conferir byte a byte. Mutante que sobrevive pode ser EQUIVALENTE dentro da janela de observação (cota por rota 15 min x global 1 min): estender o roteiro (esperar 65 s) em vez de declarar lacuna.
- Mutante do pool do `fetchVerifiedText` que volta a `arrayBuffer()` não falha asserção: trava o teste unitário (20 s). Ler "cancelled", não só "fail".
- Duas execuções de mutação ao mesmo tempo disputam porta e arquivo do `dist`: uma por vez.
