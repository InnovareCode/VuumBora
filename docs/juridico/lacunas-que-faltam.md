# Lacunas que faltam: o que decidir antes de publicar

> **RASCUNHO para o dono levar ao advogado.** Nada aqui é parecer jurídico.
> Cada item traz a pergunta, em linguagem direta, e o que trava se não for respondido.
> Os textos continuam rascunho depois desta lista. Não publicar antes da revisão do advogado.
>
> Data: 03/12/2026. Redigido pela Alexandria, a partir de `docs/decisoes-do-dono.md`,
> `PROGRESSO.md` e do código. Itens que só o advogado responde estão no fim.

---

## 1. Preço, taxa e repasse (trava o cadastro de motoristas)

Regra da casa: as regras de taxa e repasse têm de ser publicadas antes de abrir o cadastro de motoristas (compromisso de 18/11/2026).

- **Quais são os cortes da faixa da taxa?** Quantos dias, quantas corridas e qual nota levam a 20%, 25% ou um valor entre eles. Fonte: decisão 3.
  Trava: publicar as regras; `termos-de-uso-motorista.md` 6.2; cadastro de motoristas.
- **De quanto em quanto tempo a faixa é recalculada?** A cada corrida, semanal ou outra cadência.
  Trava: 6.2 do motorista.
- **A faixa pode piorar?** Se a nota cair, a taxa sobe, e com quanto aviso.
  Trava: 6.2 do motorista e a explicação ao motorista (8.3 do passageiro).
- **O motorista recém-aprovado entra em qual faixa?**
  Trava: as mesmas regras acima.
- **Como o valor da corrida é calculado?** Bandeira, quilômetro, minuto, horário de pico, tarifa mínima. Hoje os valores do app são fabricados. Fonte: decisão 7 (aberta). Trava: 5.1 do passageiro e o simulador de tarifa.
- **Quanto a plataforma retém e quanto vai ao motorista, nos casos de Pix e cartão?** Fonte: decisão 7 (aberta). Trava: publicar as regras e o repasse.

## 2. Pagamento, provedor e repasse

- **Qual provedor de pagamento?** Precisa ter split nativo com percentual diferente por transação (decisão 5). Comparação com custo do Pix em corrida de R$ 15 a 30 está pronta para o dono decidir (decisão 3 e 7 da tabela de 22/11). Trava: 6.1 do passageiro, 7.1 do motorista, privacidade seção 5 e 2.5.
- **Pix e cartão: o provedor de pagamento e o modelo de divisão.** Já decidido que o provedor tem split nativo (decisão 5). Falta o nome do provedor. Fonte: D-03 (aberta). Trava: 7.1 do motorista e seção 2.5 da privacidade.
- **Dinheiro: fica fora por enquanto.** O dono chegou a aceitar dinheiro em 03/12/2026 e tirou no mesmo dia (D-03a). Se voltar, a pergunta é como a taxa da plataforma é cobrada do motorista que recebe tudo na mão. Não há regra. Esta pergunta só existe se o dono reabrir a decisão.
- **Quando o passageiro é cobrado?** Na hora da corrida, ao fim ou em outro momento. Trava: 6.1 do passageiro.
- **Prazo de repasse, forma de recebimento, saque e taxa de saque?** Fonte: decisão 6 (aberta). Trava: 6.3 do motorista.

## 3. Carteira e saldo

- **Haverá saldo guardado na conta do passageiro ou do motorista?** A recomendação registrada é não ter. Decisão 4 aberta. Se a resposta for "não", a frase "Não guardamos saldo seu" vira fato. Trava: 6.2 do passageiro.
- **Haverá transferência entre pessoas e indicação com crédito?** Decisões 5 e 12, ambas abertas e com recomendação de não fazer. Não há texto para elas hoje; só entram se o dono decidir ter.

## 4. Cancelamento

- **Até quando o passageiro cancela sem custo, e a partir de quando há cobrança?** Decisão 15 diz "sem taxa no lançamento", mas não diz a janela futura. Trava: 7.1 do passageiro.
- **Há cobrança quando o motorista já está a caminho?** E quanto dela vai ao motorista? Trava: 7.1 do passageiro.
- **O que acontece com penalidades e limites de cancelamento do motorista?** Hoje o código devolve a corrida à busca antes da chegada ao ponto, e encerra depois. Isso está no código e tem de ser confirmado pelo dono como regra. Penalidades e limites não têm decisão. Trava: 8.1 e 8.2 do motorista, e o aviso prévio que o advogado exige (8.3).

## 5. Como a corrida funciona para o motorista

- **Regras de aceitação e prioridade: haverá taxa mínima de aceitação ou prioridade para quem aceita mais?** Efeito conhecido de mostrar o destino (decisão de 18/11). Trava: 5.3 do motorista e 5.2 do passageiro.
- **Navegação: abrir o Waze ou o Google Maps, ou navegação própria?** Recomendação: app externo. Decisão 10 aberta. Trava: 5.4 do motorista.
- **Agendamento de corrida entra no lançamento ou sai do texto?** Decisão 14 aberta, com recomendação de deixar para depois. Trava: 5.4 do passageiro.
- **Categorias Entrega e Pet: entram quando?** Estão ocultas até parecer jurídico (decisões de 22/11). Trava: 5.5 do motorista.

## 6. Verificação de documentos e seguro do motorista (trava o cadastro)

- **Quem analisa os documentos, em quanto tempo, e com quais motivos de recusa?** Decisão 9: revisão humana no painel e motivos numa lista fechada, mas o prazo publicado não tem número. Trava: 3.3 do motorista e a etapa de cadastro real.
- **Qual seguro é obrigatório e quem paga?** Seguro de acidentes para passageiros, seguro do veículo e os exigidos por lei federal e municipal. Decisão D-11: decidir com o advogado e o corretor, e é obrigatório antes do beta. Trava: 11.1 e 11.2 do motorista e a abertura do cadastro.
- **Que documentos a lei de Natal exige, e com que vigência?** A lei municipal (número e data) precisa ser conferida na STTU. Trava: 3.3 do motorista.

## 7. Denúncia, suporte e prazos

- **Qual o canal de denúncia, o prazo de resposta e o efeito?** Para passageiro e para motorista. Trava: 9.2 do motorista e a seção 9 do passageiro.
- **Qual o prazo de resposta do suporte?** O horário já está decidido: todos os dias, 7h às 22h, pelo WhatsApp (84) 3113-2584 (decisões 11 e D-15). O prazo de resposta não tem decisão. Trava: 1, 12 e 14 dos textos e seção 14 da privacidade.
- **Quem atende o suporte, e há contrato com quem atende?** O atendimento é por pessoa de Natal. Confirmar se é só o acordo informal ou se precisa de contrato. Trava: nada no texto, mas afeta o risco do operador.

## 8. Conta, dados e exclusão

- **Qual o prazo de guarda de dados depois que a conta é encerrada?** Hoje não há rotina de exclusão de conta verificada. Os endereços das corridas têm prazo de 5 anos (decisão M5-5, 01/12/2026). O restante do histórico (valor, data, motorista) não tem prazo. Trava: 14.2 e 14.3 do passageiro, 16.2 e 16.3 do motorista, privacidade seção 8.2 e a tabela de retenção.
- **Como funciona a exclusão de conta?** Precisa existir no app, porque as lojas exigem. **Existe** — corrigido em 03/12/2026, a afirmação anterior ("hoje não existe") estava errada: `apps/api/src/routes/auth-route.ts` e `services/identity-service.ts` no servidor, telas `excluir-conta.tsx` nos dois apps. O que **falta** é a regra jurídica: o que é apagado, o que é anonimizado, o que é guardado por obrigação legal e por quanto tempo — e `deleteAccount` ainda **não confere se há corrida em andamento**. Trava: os itens 14.2 e 16.2, não a publicação.
- **Qual o prazo de guarda da candidatura, da lista de espera e da trilha de auditoria do painel?** Hoje não há prazo, e a trilha não pode ser apagada. Trava: tabela de retenção da privacidade.
- **Posição do motorista fora da corrida: guardar ou não?** O código guarda o último ponto enquanto ele está disponível. O texto diz que não deve ser guardado, mas isso não foi decidido. Trava: 10.2 do motorista e 2.5 da privacidade.
- **Prazo da trilha de posição da corrida.** O código guarda 90 dias (migração 0028). Confirmar se é esse o prazo que o dono aceita, e se a rotina que apaga está ativa. Trava: 10.2 do motorista e a tabela de retenção.
- **Localização com o app minimizado: aprovar a redação.** Desde 29/12/2026 o app do motorista lê a posição enquanto ele está online, inclusive com o app minimizado no Android, com notificação fixa e sem a permissão "o tempo todo". Trava: 10.1 do motorista e 2.5 da privacidade. Pergunta ao dono e ao advogado.
- **Prazo do registro de acesso (`access_log`): 90 dias ou 6 meses?** O código tem 90 dias. O plano previa 6 meses. Trava: tabela de retenção da privacidade.
- **Prazo do IP em claro na trilha do painel e nos registros do site.** O dono decidiu manter em claro (21/11). O prazo não foi definido. Trava: 6.3, 6.4 e a tabela de retenção.

## 9. Operadores, servidor e terceiros

- **O servidor do Easypanel e a conta são da Innovare Code ou da pessoa do dono?** Trava: a lista de operadores da seção 5.
- **Nome do provedor de envio de e-mail (SMTP do domínio).** A decisão é usar o SMTP do domínio oficial (21/11 e 22/11), mas o nome do provedor não está registrado. Trava: seção 5 da privacidade.
- **Provedor de pagamento.** Mesma pergunta do item 2. Trava: seção 5 da privacidade.
- **Google Fonts no site: manter com aviso ou hospedar a fonte no próprio site?** Trava: 7.1 da privacidade e a seção 10.1.
- **Mapbox: licença do app do motorista e guarda do resultado de rota.** Decisões M5-9 e M5-10 abertas. A saída mais barata depende de uma conversa comercial e de uma pergunta ao advogado. Trava: seção 10 dos dois termos e a seção 5 da privacidade. Não trava o desenvolvimento, trava o dia de ir ao ar.

## 10. Marketing, encarregado e versões

- **Encarregado (DPO): nome ou função e contato.** Trava: seção 1 e seção 14 da privacidade.
- **Marketing: se algum dia houver mensagem de marketing, pede consentimento separado.** Hoje não há. Só o dono decide se vai ter.
- **Versão de publicação e onde ficam as versões antigas, por quanto tempo.** Trava: campo de versão dos três textos e 13.4 do passageiro.
- **Bloqueio de novas corridas até o aceite dos textos.** Está previsto, mas não ligado no produto. Pergunta de engenharia, não do dono. Trava: 13.3 do passageiro e 15.3 do motorista só podem ser ditos depois de ligado.

## 11. Só o advogado responde

Estes itens são de direito. O dono não decide, mas o advogado precisa ver:

- razão social completa, com LTDA, ME ou outro complemento, e endereço para correspondência (a cidade não é publicada, decisão de 19/11);
- enquadramento da plataforma como intermediária (Lei 12.587/2012, arts. 11-A e 11-B) e natureza da relação com o motorista, incluindo projetos de lei em tramitação;
- obrigações tributárias e previdenciárias, e certidão de antecedentes criminais;
- responsabilidade civil, limitação de responsabilidade, foro (passageiro 16.2; motorista 18.2);
- conteúdo das avaliações, nos termos do Marco Civil;
- base legal do aceite e teste de balanceamento do legítimo interesse;
- transferência internacional (art. 33 da LGPD) e se é preciso avisar a ANPD;
- prazo e conteúdo de comunicação de incidente;
- se o site precisa de aviso de cookies;
- se o passageiro e o motorista precisam de contrato com operadores (servidor, e-mail, pagamento).

---

## Resumo do que trava a publicação

1. Regras de taxa e repasse (itens 1 e 2). Trava o cadastro de motoristas, pelo compromisso público.
2. Seguro e verificação de documentos (item 6). Trava o cadastro de motoristas.
3. Exclusão de conta e prazos de guarda (item 8). Trava a publicação nas lojas.
4. Provedor de pagamento (item 2). Trava cobrar qualquer passageiro.
5. Cancelamento com cobrança e penalidades ao motorista (item 4).

Tudo o resto pode ser publicado com o marcador e a ressalva de que a regra ainda não existe.
