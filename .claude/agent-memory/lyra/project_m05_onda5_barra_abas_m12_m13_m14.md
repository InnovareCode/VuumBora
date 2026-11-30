---
name: project_m05_onda5_barra_abas_m12_m13_m14
description: Onda 5 do padrão premium no motorista — barra de abas de verdade (3 abas, sem Ganhos), M12 (histórico), M13 (perfil e documentos) e M14 (suporte). O que foi construído, decisões e o que ficou de fora.
metadata:
  type: project
---

**Escopo (23/11/2026):** `apps/driver/**` + `tools/qualidade-tela/screens.config.mjs`. Fichas
`docs/fichas-de-tela/M12-historico-de-corridas.md`, `M13-perfil-e-documentos.md`,
`M14-suporte-e-seguranca.md`, decisões PP-11/PP-14/PP-15/D-36/D-37 do README. Zona respeitada: não
toquei `packages/ui` nem `apps/passenger` (outra Lyra trabalhava lá na mesma pasta compartilhada —
ver corrida descrita em [[bug_qualidade_tela_saida_compartilhada_entre_agentes]] abaixo).

**Barra de abas "de verdade" — decisão deliberada de NÃO migrar para `Tabs` do expo-router:**
a ficha M12 recomendava um navegador `Tabs` de verdade. Avaliei e RECUEI: `Tabs` com `tabBar`
customizado (suportado, `BottomTabNavigationConfig.tabBar`) exigiria o conteúdo de cada tela
ficar DENTRO da área que o navegador já reserva acima da barra — mas `AppShell` (packages/ui)
decide os `edges` da própria `SafeAreaView` pela presença de `footer` (`EDGES_WITH_FOOTER` vs
`EDGES_DEFAULT`); sem `footer`, ele reservaria a inset de baixo de novo, por cima da área que o
navegador de abas JÁ deixou livre — dobro de respiro vazio antes da barra. Corrigir isso é mudança
de DS (`AppShell` precisaria de um `edges`/`semRodape` novo), fora da zona desta fatia
("Se o DS precisar mudar, pare e avise" — registrado, não implementado).
**O que entrou em vez disso:** `apps/driver/src/navigation/driverTabs.tsx` —
`buildDriverTabs(activeKey)` devolve a MESMA lista de 3 itens (Início/Histórico/Perfil, "Ganhos"
removido pela decisão do Atlas em 22/11/2026 — M11 não existe, PP-15) para qualquer tela chamar,
com navegação REAL (`router.replace`, nunca stub `onPress:()=>{}`) e aba já ativa não navega de
novo. `index.tsx`, `historico.tsx` e `perfil.tsx` passam `footer={<BottomTabBar items={buildDriverTabs(chave)} activeKey={chave} .../>}`
no `AppShell` — é "de verdade" no sentido que importa para o portão (navegação real + estado ativo
real + consistência entre telas), sem o risco de quebrar o contrato de safe-area do `AppShell`.
**Pendência para quem migrar de vez para `Tabs`:** pedir ao dono do `packages/ui` um
`edges`/`semRodape` opcional no `AppShell`.

**M12 (histórico):** `historico.tsx` (lista) + `historico-detalhe.tsx`. Mock tipado com o contrato
REAL (`DriverTripHistoryEntry`/`@vuumbora/api-client/driver`, PP-12) em
`src/components/history/tripHistoryMock.ts` — sem nenhuma chamada de rede (nem o `historyPort` do
`mock-adapter.ts` foi amarrado; ele já existe mas constrói histórico só pelo fluxo completo
aceite→chegada→início→fim, sem um "seed" direto — ligar de verdade é pendência da Vega/quem
primeiro precisar de dados dinâmicos). `DriverTripRow` é um substituto LOCAL do `VehicleIconBox`/
C-11 (pastilha 40, ícone `Car` lucide `textSecondary`) — C-11 nunca foi construído em
`packages/ui` (pedido de componente aberto desde a onda 2/3, `docs/padrao-premium-telas.md`
linha do C-11), e construí-lo é mudança de DS fora da zona. `SegmentedControl` (C-16) teve aqui o
PRIMEIRO uso real fora do catálogo (ver [[feedback_componente_sem_tela_de_prova]]) — com rótulos
curtos abaixo de 375px ("7 dias"/"Tudo" em vez de "Semana"/"Todos", mesmo threshold do `AppShell`),
resolvendo a lacuna que a própria ficha já antecipava ("medir antes"). `MoneyText size="heading"`
(28px, bate exatamente com o "heading 28 bold tabular" da ficha) para o "Ganho da corrida" no
detalhe. Estados simulados por `?devEstado=carregando|vazio|vazio-periodo|sem-aprovacao|erro` na
URL (`__DEV__`, mesmo padrão do `?devAprovado=false` da M05) — sem isso não dava pra fotografar
"carregando"/"erro" sem um backend de verdade.

**M13 (perfil):** reescrita completa, substituindo a M13 PROVISÓRIA da onda 2
([[project_m05_onda2_painel_motorista]]), que o próprio código já mandava descartar. Corrige as 5
lacunas do §11 da ficha: tela deixou de ser andaime; "Sair da conta" virou `DangerButton` no pé
(não mais `ListRow`); as 3 abas (não 4) navegam de verdade; nome/e-mail continuam DEMONSTRAÇÃO
(sem `GET /v1/me`, pendência B2) mas documentado; e o cartão de estado do cadastro (mesmo texto da
M04/`RegistrationNotice`) agora está na tela. PP-15 aplicado: só "Dados pessoais",
"Privacidade e termos" e "Ajuda e suporte" têm linha — Veículo/Documentos (decisão 9), Forma de
recebimento (D-25) e Notificações (D5) NÃO aparecem (não é "aviso de indisponível", é ausência
total, como a ficha pede). `Avatar` ficou em `lg` (64pt) em toda largura, não 88pt da prancha —
`packages/ui` só tem `sm`/`md`/`lg`; pedir `xl` é mudança de DS. Novas rotas: `perfil/dados.tsx`
(só leitura, 4 campos demonstração) e `privacidade-e-termos/{index,termos,privacidade}.tsx`.

**`LegalDocumentScreen` ganhou `backFallback` (prop nova, compatível):** o componente já existia
(`apps/driver/src/components/auth/LegalDocumentScreen.tsx`, usado por `(auth)/termos.tsx` e
`(auth)/privacidade.tsx`) com o "voltar sem histórico" fixo em `/criar-conta` — rota PÚBLICA que
não monta mais com sessão ativa (`Stack.Protected`). Reaproveitei o MESMO componente/texto dentro
de `(app)/privacidade-e-termos/{termos,privacidade}.tsx` passando
`backFallback="/privacidade-e-termos"`. Por que não duplicar as rotas com o MESMO nome
(`(app)/termos.tsx`): colidiria na URL com `(auth)/termos.tsx` (grupos de rota não entram na URL
final) — por isso os caminhos novos moram em `privacidade-e-termos/` (pasta própria), não na raiz.

**"Excluir conta" — CORRIGIDO no mesmo dia, ainda em andamento:** eu tinha construído um
`ConfirmDialog` honesto ("ainda não é possível... fale com o suporte") por achar que não existia
rota de exclusão (README dizia "sem exclusão de conta" para a P13, e tomei isso como "não existe
contrato nenhum"). O Atlas corrigiu: a rota JÁ EXISTE e é genérica —
`POST /v1/auth/delete-account` (`apps/api/src/routes/auth-route.ts:209`), `identity.deleteAccount({
password })` no cliente (`packages/api-client/src/identity/client.ts:107`). Construí
`apps/driver/app/(app)/excluir-conta.tsx` espelhando `apps/passenger/app/(app)/excluir-conta.tsx`
(só leitura, sem copiar): reautenticação por senha, `403 wrong_password` mantém a sessão e mostra
erro no CAMPO (confirmado com script Playwright: senha errada → continua em `/excluir-conta` com
"Senha incorreta."; senha certa → `/entrar`), sem prometer prazo nem inventar o que acontece com
candidatura/documentos de motorista (o contrato não fala disso). `privacidade-e-termos/index.tsx`
agora navega para lá; a porta de WhatsApp (`openSupportChannel.ts`) ficou só para o M14 mesmo.
**Lição:** "a ficha/README diz que não existe" não é o mesmo que "não existe" — para algo tão
sensível quanto exclusão de conta, valia a pena ter perguntado/checado o contrato (`apps/api`)
antes de supor, em vez de construir a versão "honesta mas incompleta" primeiro.

**M14 (suporte):** `apps/driver/src/support/openSupportChannel.ts` — porta LOCAL (não
`packages/ui`, não compartilhada com o passageiro: a ficha pedia "uma porta só" para os dois apps,
mas isso seria mudança de DS ou import cruzado, os dois fora da zona). WhatsApp (84) 3113-2584
(`https://wa.me/5584931132584?text=...`), "Ligar 190" (`tel:190`), `Linking.canOpenURL` com
fallback honesto ("não encontramos o WhatsApp instalado"/"não foi possível iniciar a ligação") —
NENHUM dos dois testado em aparelho real. Mensagem pré-preenchida NUNCA leva dado do passageiro
(PP-14): só código público (`tripPublicCode`, formatado a partir do `tripId`) e data. Dois
contextos de entrada independentes: `tripCode`/`tripRoute`/`tripDate` na URL (vindo de "Relatar um
problema" no detalhe do M12) mostra o cartão da corrida; `?devEmCorrida=1` (dev-only) simula a
entrada durante uma corrida (M07-M09, que não existem ainda) e sobe a seção "Segurança" para o
topo, como a ficha pede.

**Medido de verdade (skill `medir-antes-de-afirmar`):** `npm run typecheck --workspace=apps/driver`
limpo (precisou `CI=1 timeout 60 npx expo start --port 9701 --offline` antes, pra regenerar
`.expo/types/router.d.ts` com as rotas novas —
[[bug_typedroutes_expo_types_velho_quebra_check]], mesmo achado de antes). `check:boundaries` e
`check:docker-context` ok. `tools/qualidade-tela cli.mjs capturar/sondas --telas M12,M12b,M13,M14`:
`ultrapassaViewport`, `alvosPequenos`, `sobreposicoes` e `contrasteReprovado` ZERADOS nas 4
larguras (320 a 430) nas 4 telas. `textoTruncado` zerado em TODAS, EXCETO M12 em 320/360/390 (1
ocorrência) — é a linha de demonstração "Parque das Nações → Cidade da Esperança" que a PRÓPRIA
ficha M12 §5 pede truncada ("texto longo... com reticências no fim"), não um bug.

**`semIndicadorDeFoco` não-zero NÃO é bug — confirmado com Tab real, não só a sonda estática**
(mesmo achado de [[project_p05_p06_onda3_padrao_premium]]): script ad hoc (login por
`window.__vuumboraIdentity`, `register`→`verifyEmail`→`login`, ver payload exato nos campos
`termsAccepted`/`privacyAccepted`/`termsVersion`/`privacyVersion: 'mock-1'` e
`verifyEmail({identifier, code:'123456', password})` — os nomes de campo são `identifier`, não
`email`, em `login`/`verifyEmail`, mas `email` em `register`) + `page.keyboard.press('Tab')` real
em 390px: TODO alvo (linhas do histórico, do perfil, do suporte) mostrou o anel amarelo 2px
(`outline: solid rgb(255,204,0) 2px`) via `getComputedStyle`. Só os itens da `BottomTabBar`
mostram `outlineWidth:0` — esperado, ela desenha o próprio anel numa camada à parte (documentado
no componente). `corForaDoConjunto`/`contagemAmarelo`/`possivelLegado` não-zero: mesmo padrão em
TODAS as telas (inclusive M14, que não tem amarelo nenhum) — ruído estrutural da sonda (cor de
fundo do `#root`, borda uniforme de `Avatar`/`DangerButton` que já existiam antes desta fatia),
não introduzido aqui.

**NÃO verificado:** WebKit, TalkBack/VoiceOver, fonte 200%, aparelho físico (nem o WhatsApp nem a
ligação 190 — os dois só no navegador). Estado "sair da conta com o motorista online" (ficha M13
§5) não dá pra simular sem um store global de disponibilidade compartilhado entre M05 e M13 — não
existe hoje, e criar um sairia do escopo desta fatia; registrado como pendência real.

**Achado novo sobre `tools/qualidade-tela` (refina [[bug_qualidade_tela_saida_compartilhada_entre_agentes]]):**
`cli.mjs capturar --telas <IDs>` NÃO escreve só os PNGs dos IDs pedidos — ele APAGA a pasta inteira
do(s) app(s) envolvidos em `.saida/capturas/<app>/` antes de regravar, mesmo quando `--telas` pede
só um subconjunto do app (ex.: `--telas M12b` sozinho apagou TAMBÉM `M12-*`/`M13-*`/`M14-*`, já
capturados numa chamada anterior). A pasta do OUTRO app sobrevive (confirmado: `passageiro/`
intacto depois de um `capturar --telas M12,M12b,M13,M14`). A mitigação #3 da memória antiga
("`--telas <ID>` sempre reduz o dano, filtra o próprio diretório do app") estava OTIMISTA demais:
filtra por APP, não por tela dentro do app. Prática: ao acrescentar uma tela nova a um conjunto já
capturado, sempre repetir `capturar` com a lista COMPLETA de IDs do mesmo app que você quer provar
no fim (não incrementalmente, um ID de cada vez) — e ler os PNGs na mesma respirada, como sempre.

Relacionado: [[project_m05_onda2_painel_motorista]], [[project_portao_onda2_3_ressalvas]],
[[feedback_bootstrap_sessao_mock_qualidade_tela]], [[feedback_medir_tela_protegida_via_hook_identidade]],
[[feedback_sonda_foco_falso_positivo_e_negativo]] (mesmo achado independente, na onda 5 do
motorista: aqui tabulei a ORDEM INTEIRA de foco de cada tela, não só os itens que a sonda
apontou — cobre também o risco de falso NEGATIVO que aquela memória descreve).
