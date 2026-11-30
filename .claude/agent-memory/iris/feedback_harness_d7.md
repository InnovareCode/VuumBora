---
name: feedback-harness-d7
description: Armadilhas e receitas da QA da D7 (admin, 27/11/2026) — não matar processo sem provar que é meu, heredoc+python3 engole a mutação, h-8 = 40 px no admin, box-shadow computado põe inset no fim, page.clock desalinha do servidor, Firefox/WebKit por executablePath, fake API real com __ctl/__log
metadata:
  type: feedback
---

Contexto: [[project-d7-fila-documentos-qa]].

**Nunca mate um processo sem provar que ele é meu.** Vi uma cadeia `npm test → bcrypt-ceiling.test.ts`
rodando e achei que era o meu teste perdido. Era a suíte da API de OUTRO agente. O classificador barrou o
`taskkill` (com razão). **Why:** vários agentes rodam ao mesmo tempo nesta máquina, com os mesmos
comandos. **How to apply:** antes de qualquer kill, conferir o caminho do script/cwd na linha de comando
(`wmic process ... get CommandLine`) e conferir que contém a MINHA pasta (`iris-<sha>`). Na dúvida, não mate.

**Mutação em cópia: use Edit (com Read antes), nunca `python3 - <<EOF || node -e "..."`.** O heredoc com
aspas multilinha engoliu o script e a mutação não foi aplicada, sem erro visível. Confira sempre com
`git diff --stat` na cópia ANTES de rodar os testes, e `git checkout -- <arquivo>` depois.

**No admin, `h-8 w-8` mede 40 px, não 32.** A escala `--spacing-*` é do projeto (tokens). Quem lê a classe
erra o tamanho; a Lyra declarou 32 px para o X do Dialog e o navegador mediu 40×40 nos 3 motores.

**`getComputedStyle().boxShadow` põe `inset` no FIM** ("rgb(...) 4px 0px 0px 0px inset"), depois de quatro
sombras transparentes do Tailwind v4. Checar com `includes('inset')` na string inteira (nunca cortar com
slice) ou, melhor, amostrar o pixel do recorte (screenshot com `clip` decodificado num canvas do próprio
navegador; pngjs não está no node_modules do scratchpad/pw).

**`page.clock.fastForward` desalinha o relógio da página do servidor.** Depois de avançar 5 min, o próximo
`expiresAt` do servidor (tempo real + 60 s) já está "no passado" para a página. Cada cenário de vencimento
precisa de contexto novo. O efeito vale também como cenário real (relógio adiantado), testar com
`page.clock.install({ time: Date.now() + 6*60e3 })`.

**Detalhe com aside sticky:** medir "lado a lado" com `scrollTo(0,0)` antes. O foco no documento pedido
(`?documento=`) rola a página e o topo da coluna de documentos fica negativo.

**Firefox/WebKit:** o playwright-core do `scratchpad/pw` espera firefox-1543, e o instalado é o 1538.
Funciona com `executablePath` apontando para `ms-playwright/firefox-1538/firefox/firefox.exe` e
`webkit-2370/Playwright.exe`. No Firefox, o clique triplo sem latência dá abrir/fechar/abrir = 2 POST
(resposta mais rápida que o intervalo dos cliques). É a semântica certa, não defeito.

**Receita da fronteira de rede (reutilizável no M3/M4):** `scratchpad/pw/iris-d7-servers.mjs` sobe três
servidores HTTP REAIS (API falsa 4199 com `/__ctl` `/__reset` `/__log`, bucket 4198 que registra
Referer, e o bundle http do admin em 4321 com a CSP do nginx replicada sob demanda). Build com
`VITE_API_MODE=http VITE_API_BASE_URL=http://localhost:4199 npm run build -- --outDir dist-http`. Mesmo
site (localhost:porta), então não há problema de cookie de terceiro. Contar pedidos no servidor e cruzar
com `page.on('request')`.

`npm run check` numa worktree nova falha no typecheck do driver/passenger por `mapbox-gl.css`
(`expo-env.d.ts` ausente, ver [[feedback-harness-onda4]]). É ambiente: admin/api/domain/ui passam.

**Revalidação (5ebe919):** quando o dev muda de propósito o texto/lugar de uma mensagem, ajuste o MEU
roteiro e não aceite cópia ajustada por quem escreveu o código (a Lyra deixou `iris-d7-http-lyra-*.mjs`;
não usei). Prova de "403 não mostra dado" = procurar uma LISTA de valores sensíveis (nome, CPF com e sem
máscara, endereço, e-mail, placa, nº da CNH, nascimento) no `body` inteiro, não só em `main`, e checar
diálogo=0, cartões=0, foco fora do body. Sempre incluir a contraprova (500 mantém o dado) e a corrida
(recarga lenta em voo que volta 200 DEPOIS do 403). Matriz de relógio: desvio {+6, +4,5, +2, −6 min} x
cabeçalho Date exposto ou não, com marcas em 5/40/120/290/302 s.

**Limpeza:** o comando de mutação quebrado (heredoc + python3) ficou VIVO em segundo plano por ~3 h, com cwd
dentro da worktree, e o `rmSync` dela deu EPERM. Achei os PIDs pelo texto ÚNICO do meu comando (montando o
padrão em duas variáveis, senão o próprio grep casa consigo mesmo), matei só essa árvore e a remoção passou.
Ao fechar uma passada: derrubar servidores e tarefas de fundo meus ANTES de apagar a worktree.
