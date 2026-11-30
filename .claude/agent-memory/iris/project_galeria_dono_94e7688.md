---
name: project-galeria-dono-94e7688
description: captura da galeria das 35 telas para o dono (94e7688, 27/11/2026) — capturarMatriz fotografa P11 e P13 no ESQUELETO de carregamento toda vez (espera fixa de 700 ms curta para rota lazy + carga simulada); o que a galeria mostra de defeito real
metadata:
  type: project
---

Tarefa só de captura, sem veredito: 35 telas do `screens.config.mjs`, estado "padrao", 390x844, cópia limpa por
worktree em 94e7688. Rodei a `capturarMatriz` da própria ferramenta, só filtrando `estados`/`TAMANHOS`, porque a CLI
não tem filtro de largura nem de estado.

**Achado sobre a ferramenta (vale para o portão também):** P11 (`/historico`, carga simulada de 500 ms) e P13
(`/perfil`, `identity.me()` do mock com 350 ms) saem no esqueleto `LoadingSkeleton` em TODA execução, não só às
vezes: reproduzi duas vezes seguidas. A causa está no `auth-bootstrap`: o `innerText > 10` passa na hora, com a
tela ANTERIOR (home pós-login) ainda no DOM, e aí os 700 ms fixos acabam antes de a rota lazy montar e a carga
terminar. Esperando a tela certa montar (`data-testid` da tela) e o esqueleto sumir, ele some em 118 a 230 ms.
Ou seja, nenhuma tela trava; a espera é que é curta. **Consequência:** as capturas oficiais "padrao" da P11/P13
(linha de base, sondas, lado-a-lado) medem o estado de carregamento, não a lista nem o perfil. Vale avisar o
Vulcano (esperar o seletor de carregamento sumir, por tela).

**Defeitos reais que aparecem na galeria (a captura está fiel):** P08b com o código de embarque cortado pelo rodapé
fixo (achado aberto da onda 4 em 048b4dd, ver [[project-portao-onda4-corrida-qa]]); P07c com o "Cancelar pedido"
abaixo da dobra a 390. A P13 mostra "Sonda Qualidade de Tela" / "ST" porque é o nome da conta de prova que o
bootstrap cria, não um dado do app.

Receita do ambiente: [[feedback-caminho-curto-8dot3-react-duplicado]] (o caminho `PERSON~1` deixa tudo em branco).
