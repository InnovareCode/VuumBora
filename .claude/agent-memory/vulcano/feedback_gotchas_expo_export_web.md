---
name: feedback-gotchas-expo-export-web
description: Armadilhas medidas ao automatizar captura/QA sobre `expo export --platform web` (Playwright headless) — aplica-se a qualquer ferramenta futura que bata em bundle Expo Web estático
metadata:
  type: feedback
---

Três achados medidos construindo `tools/qualidade-tela` (22/11/2026), reaproveitáveis
em qualquer automação futura que sirva um `expo export --platform web` estaticamente
e bata nele com Playwright:

1. **Sem esperar o bundle montar, a captura sai em branco SEM ERRO NENHUM.**
   `waitUntil: 'load'` só garante que o HTML/JS baixaram; o bundle do RN Web (3-4 MB)
   ainda demora bem mais que 150ms para executar e montar a árvore. 40 capturas e uma
   rodada inteira de sondas rodaram "com sucesso" sobre páginas 100% brancas — só
   apareceu ao abrir um PNG a olho. **Por quê isso importa:** um comparador de
   regressão visual comparando branco-com-branco também dá "tudo OK", então nenhum
   sinal automático acusa o problema. **Como aplicar:** sempre
   `page.waitForFunction(() => document.body.innerText.trim().length > 10)` (ou
   equivalente) antes de screenshot ou qualquer sonda de DOM; e SEMPRE abrir pelo
   menos um PNG a olho antes de confiar num relatório "0 reprovadas".

2. **`expo export --platform web` (sem `--dev`) força `NODE_ENV=production` por
   dentro do processo filho, não importa o que se passe no `env` do `execSync`/shell.**
   Testado isolando a variável diretamente no shell (sem nenhum código meu no
   caminho) — o `metro.config.js` do VuumBora recebeu `NODE_ENV=production` mesmo
   com `NODE_ENV=development` explícito no ambiente do comando. Para um export que
   precise se comportar como "development" (ex.: perfil de build customizado que lê
   `NODE_ENV`), o único jeito pela CLI é `--dev`. Mas `--dev` exporta um bundle que
   tenta falar com o WebSocket de Hot Reload do Metro (`ws://.../hot`) e pode fazer
   `require` de módulos por ID numérico esperando o dev-server ao vivo — servir isso
   com um servidor estático simples (sem o middleware do Metro) é instável.

3. **`mouse.down()` sozinho (sem soltar) já pode disparar a ação de um `Pressable`
   do React Native Web** (ex.: navegar de tela) — não necessariamente espera o
   `click`/`mouseup`. Qualquer sonda que simule "pressionar sem soltar" para medir
   algo (ex.: anel de foco por mouse) precisa checar se a URL mudou logo depois do
   `mouse.down()` e se recuperar (voltar à URL original) antes de continuar, em vez
   de assumir que só o `mouseup`/`click` tem efeito.

**Como aplicar:** releia estes três pontos antes de construir qualquer harness de
Playwright sobre export estático de Expo Web — eles não são específicos desta
ferramenta.

4. **"Requiring unknown module NNN" ao navegar um `expo export --dev` servido
   estaticamente não é bug de servidor — é estrutural.** Achado pela Íris (Q9,
   22/11/2026, passada 8), causa raiz confirmada ao consertar: o bundle de um
   export `--dev` carrega com `lazy=true` na própria URL do bundle
   (`entry.bundle?...&lazy=true...`) — o runtime faz `require` de módulos por ID
   NUMÉRICO sob demanda, protocolo que só um Metro VIVO resolve contra o grafo de
   dependências. Um servidor estático (arquivo puro) não tem a quem perguntar "o
   que é o módulo 847". **Não existe fix limpo do lado do servidor** — a única
   saída sem mexer em `metro.config.js`/config do app é trocar o export estático
   por um `expo start --web` de verdade e navegar contra ele. **Como aplicar:**
   qualquer ferramenta que precise "servir um bundle de desenvolvimento do Expo
   Web para automação" deve subir o Metro ao vivo (`expo start --web --port
   <fixa>`, `CI=1` para desligar watch/fast-refresh numa captura única), não
   exportar e servir estático. Implementado em `lib/dev-server.mjs` de
   `tools/qualidade-tela`.

5. **Windows: `spawn()` de um `.cmd` (como `npx`/`npm`) tem duas armadilhas
   diferentes dependendo de como você chama:**
   - `spawn('npx.cmd', [args...])` **sem** `shell: true` → `EINVAL` (arquivos
     `.cmd` são scripts, não executáveis PE; o Node precisa do shell para
     interpretá-los — mesma família do achado antigo sobre `execFileSync` com
     `npm.cmd`, ver [[feedback-deps-sem-tocar-lockfile]]).
   - `spawn('npx', [args...], { shell: true })` **com** array de args não-vazio →
     funciona, mas dispara o aviso de depreciação `DEP0190` do próprio Node
     (concatenação de args sem escapar). **Como aplicar:** com `shell: true`,
     passe o comando inteiro como UMA STRING (`spawn('npx expo start --web --port
     8201', { shell: true, ... })`) em vez de comando + array de args — funciona
     igual e não dispara o aviso (só é seguro fazer isso quando nada na string vem
     de fora sem passar por validação; aqui é tudo literal fixo).

6. **Composição de alpha em sonda de contraste: parar no primeiro ancestral
   translúcido e usar o RGB cru dele é falso positivo de REPROVAÇÃO.** Achado pela
   Lyra (22/11/2026): `InlineAlert`/`StatusBadge` do design system pintam
   `rgba(cor, 0.1)` por cima do fundo real da página ("tingido", não preenchido) —
   qualquer sonda de contraste que trate essa camada como se fosse sólida mede a
   cor DILUÍDA (quase igual ao fundo, contraste baixo) em vez da cor que a pessoa
   realmente vê (a camada translúcida composta sobre o que está atrás, que pode
   ter contraste ótimo). **Como aplicar:** sempre compor os alphas subindo a árvore
   (Porter-Duff "over") até achar uma camada opaca ou esgotar os ancestrais
   (assumir branco — canvas padrão do navegador — como último fundo), nunca parar
   no primeiro `backgroundColor` com alpha > 0. Implementado em
   `lib/probes/contraste.mjs` (`fundoEfetivo`/`compor`) — ver [[project-qualidade-tela-f09]].
