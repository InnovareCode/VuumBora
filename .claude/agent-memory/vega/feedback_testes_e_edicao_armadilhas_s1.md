---
name: feedback-testes-e-edicao-armadilhas-s1
description: Armadilhas que custaram tempo na rodada 2 do S1 — arquivos CRLF, heredoc, banco/porta compartilhados, mutação redundante, cliente do pool monkeypatchado, contagem de linhas de tentativa
metadata:
  type: feedback
---

- **Arquivos com CRLF** (`identity-repository.ts`, `identity.test.ts`...) fazem `replace` de trecho MULTILINHA em script falhar ("não achei") sem aviso óbvio.
  Como evitar: normalizar `\r\n`→`\n` antes de casar e reconverter ao gravar, ou usar a ferramenta Edit. Conferir com `grep -c $'\r'`.
- **Heredoc `<<'EOF'` com crases/aspas no Bash** quebra de forma intermitente ("unexpected EOF"). Para script com template literal, gravar com a ferramenta Write e rodar `node arquivo.mjs`.
- **Outra frente roda no mesmo ambiente**: a Íris deixou um SMTP falso segurando as portas 2525 e 587 (e outras sessões usam o Postgres 5434). Não matar processo
  alheio; o teste do e-mail do painel agora escolhe a 1ª porta livre entre 2525/587/25. Se `EADDRINUSE`, ver `netstat -ano` antes de culpar o código.
- **Migração de outra frente pode quebrar o cadastro** (a 0019 exige `birth_date` por gatilho → 503 em todo register até o app enviar a data): se "tudo dá 503" após banco novo,
  ler as migrações novas (`ls migrations`) antes de depurar o app. Erro real aparece com um teste temporário chamando o serviço e imprimindo `err.code/err.message`.
- **Mutação em camada redundante sobrevive**: rate-limit tinha `keyGenerator` global E na rota; mutar um só não falhou. Mutar os dois juntos (runner com `also:[...]`).
  Sempre que uma defesa existe em dois lugares, o teste de mutação tem que remover os dois.
- **Teste que simula falha monkeypatchando o cliente do pg**: o pool REUSA o objeto; restaurar `query` no `release`, senão a falha vaza para os testes seguintes.
- **Nunca reatribua `pool.connect` em si (nem com `.bind()`, nem via `Object.getPrototypeOf(pool).connect.call(pool)`), mesmo restaurando depois**: testado em 22/11/2026 (F07, rodada 3g) — a partir do instante que `pool.connect` ganha qualquer valor próprio na instância, TODA chamada seguinte (inclusive dentro do próprio wrapper, chamando a implementação original por referência direta) resolve com `client === undefined`, sem lançar erro; só aparece depois, num `TypeError: Cannot read properties of undefined` em quem tentar usar o client. Não decifrei a causa exata dentro do `pg-pool` (meio geral: deixar de investigar internals do driver e ir para o nível acima). **O jeito que funciona**: nunca tocar em `pool.connect`; só embrulhar o CLIENT que o `pool.connect()` de verdade devolve (`const client = await pool.connect(); client.query = ...; client.release = () => { client.query = original; return originalRelease(); };`), passando esse client (ou um objeto `{query, connect}` que chama o `pool` real por dentro) como o parâmetro que a função recebe — nunca como substituição do método no objeto `pool` compartilhado.
- **Contar linhas de `login_attempts`**: a tentativa reservada continua gravada como falha mesmo após o sucesso (o sucesso só "zera" por data). Comparar delta antes/depois, não valor absoluto.
- Teste de limite por tempo: não dormir; recuar `attempted_at`/`created_at` por UPDATE (e `expires_at` junto nos códigos, por causa do CHECK `aec_ttl_short`).
- `clock_timestamp()` (não `now()`) quando a ORDEM de duas transações importa para a espera progressiva (now() é o início da transação).
- **Deadlock do pool do pg**: segurar um client dentro de transação e pedir outro ao pool (`pool.query`) no pós-commit trava com N cadastros simultâneos = max do pool (5) → timeouts/503. Liberar o client ANTES do trabalho pós-commit.
- Trabalho pós-commit que referencia a conta (log de e-mail enviado) pode violar FK se outro cadastro substituiu a conta no meio: tolerar 23503 e testar com um MailPort que faz a substituição dentro de `send`.
- Teste de TOTP por relógio é intermitente na virada de 30 s: ler `last_used_step` do banco e gerar o código desse passo (+1).
- **`initdb` novo nesta máquina Windows nasce `Portuguese_Brazil.1252`/WIN1252** (pega o locale do SO), não UTF8 — migração com caractere não-ASCII (ex.: a seta `→` da 0002) quebra com `22P05` só quando o runner faz `CREATE DATABASE` sem opções (herda o encoding do `template1`). Rodar `initdb -A trust -U postgres -E UTF8 --locale=C -D <dir>` desde o início evita (24/11/2026, scripts de ativação do papel restrito). Sintoma confuso: o banco de teste PRINCIPAL pode estar OK (se criado manualmente com `createdb -E UTF8 -T template0 --lc-collate=C --lc-ctype=C`) enquanto só os testes que criam banco PRÓPRIO (`migration-runner.test.ts`, qualquer "banco descartável por cenário") falham — o `template1` errado é a causa raiz, não o SQL da migração.
