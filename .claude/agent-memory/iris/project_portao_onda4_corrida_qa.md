---
name: project-portao-onda4-corrida-qa
description: QA da onda 4 (corrida: P07-P10, M06-M10, PIN D-12) em 1a4d4f1 — REPROVADO porque a M08 inicia a corrida sem código; passageiro e contrato aprovados com prova ao vivo e mutação
metadata:
  type: project
---

Candidata `1a4d4f1` (branch `fatia/f09-onda4`), cópia limpa por `git worktree add --detach`, 27/11/2026.

## Veredito: REPROVADO (bloqueio só na M08 do motorista)

**Bloqueante:** `apps/driver/app/(app)/corrida.tsx` mostra o `CodeInput` só com `?devEstado=codigo|codigo-errado|bloqueado`
(`showCode`). No fluxo normal (oferta → aceitar → cheguei) a M08 não tem campo de código e "Iniciar corrida" inicia
sem PIN; com `devEstado=codigo`, qualquer 4 algarismos (1234) iniciam — nada confere o código, o "código errado" só
existe como estado forçado. A tela não chama `DriverTripPort.start` (o contrato existe e está certo). A D-12 diz
"PIN em todas as categorias" e a própria ficha M08 foi atualizada no commit ("leia 'sempre'").

**Por que passou batido:** a entrada M08 do `screens.config.mjs` fotografa o estado padrão (sem código) e o
portão não tem item de interação; só o roteiro de clique ao vivo pegou. Ver [[feedback-harness-onda4]].

## O que ficou provado (aprovado)
- Contrato D-12: suíte oficial verde (domain 48, api-client 333) + sonda minha com 92 checagens (tabela do
  `start` linha a linha, idempotência, código estável na troca de motorista, nada do motorista nem histórico).
  Mutação real: M1 (malformado conta tentativa), M2 (código no snapshot do motorista) e M3 (visível em
  in_progress) morrem nas duas; **M4 (429 antes do 400 de formato) sobrevive à suíte oficial**, só minha sonda pega.
- Passageiro ao vivo: fluxo real de clique, PIN só em "chegou", some na P09, tudo em `/corrida`; tel:190 provado
  por CDP; "Cancelar não tem custo." nos dois diálogos; P09 sem Cancelar.
- `controleInvalido` da P07b/P10 é limitação da sonda (router.replace + estado zerado, goBack não volta): provei
  Enter/Espaço/Alt+Enter/segurar/clique em página nova por tecla.

## Ressalvas registradas (não bloqueiam sozinhas)
M06 sem fechar aos 0 s + 3 s; aviso de dev "transform-origin" (`OfferCountdown.tsx:52`, `origin` do
react-native-svg) cobre o "Recusar" em todas as capturas da M06; P07/P08 Cancelar não desabilita sem rede e fica
abaixo da dobra (320; P08 chegou até 390) em vez de `FooterActions`; P10 sem `NetworkBanner`; P10 usa nome
completo; prazos 200 m/500 m não existem no código.

## Revalidação em `048b4dd` (main, 27/11/2026; sem branches daqui em diante, commits direto na main)

Corrigido e provado ao vivo: M08 com PIN real do mock (`driverRideClient.ts`, código fixo "0000"): campo sempre,
Iniciar só com 4 algarismos, errado → aviso + campo limpo + foco, certo depois do errado inicia (chave nova por
tentativa), 5 erros → a 6ª (mesmo certa) bloqueia; M06 sem aviso de transform-origin e "A oferta expirou." 3,0 s
depois de zerar; P08 190/Cancelar no rodapé fixo; Cancelar desabilita sem rede (P07/P08); textos; banner na P10;
mutante M4 agora morre na suíte (334/334).

**Ainda REPROVADO, dois achados NOVOS causados pela correção:**
1. M06 expirada (e tomada/cancelada) vira beco sem saída: some o rodapé, fica em `/oferta`, zero alvo visível,
   Escape não faz nada, Android tem o voltar bloqueado (ficha: "volta à M05 em 2 s").
2. P08 "chegou": o rodapé fixo cobre o bloco do código em repouso a 320, 360 e 390 (só 430 mostra inteiro); rolando
   aparece. A captura oficial P08b-390 mostra os dígitos cortados. Regressão do que estava aprovado em 1a4d4f1.

**APROVADO em `73bcffc` (27/11/2026):** M06 volta à M05 em ~2 s com "Voltar ao painel" visível; PIN da P08 acima do
rodapé de 320 a 430; Cancelar fixo na P07/P07c; P09 "{hh:mm} · em N min"; 2ª corrida na sessão inicia; ferramenta
com sem-rede real (banner em 36/36). Sobrou só: 190 da P09 abaixo da dobra a 320 sem rede; contêiner de rolagem
focável sem anel (Chromium). Capturas 390 copiadas para `scratchpad\galeria`. Rodar a ferramenta pelo caminho
LONGO ("Personal Computer"): o curto PERSON~1 duplica o React no Metro (aviso do Atlas).

**Lição:** correção de "botão abaixo da dobra" com rodapé fixo precisa medir o que o rodapé passa a cobrir; e
meu check de "existe saída" contou botões da M05 escondidos atrás do modal — só vale alvo visível no topo
(`elementFromPoint`).

Ver também [[feedback-netinfo-web-semrede-nao-chega]], [[project-portao-onda5-contas-e-historico-qa]].
