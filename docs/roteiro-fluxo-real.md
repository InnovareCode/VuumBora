# Roteiro do fluxo real: do pedido da corrida ao saque

Pedido do dono em 02/01/2027: testar **tudo, com todos os detalhes do uso real**, com pagamento simulado.
Roda na homologação com os dois apps, o servidor e o painel de verdade. O único item simulado é o Mercado
Pago (provedor `FAKE`, `docs/contrato-pagamento.md` §14). Nenhum dinheiro se move.

**Como provar cada passo:** tela nos dois apps (imagem), linha no banco, lançamento no livro-caixa e o
mesmo valor em todas as telas. Um passo só fica "provado" com a data e quem provou. Quem escreveu o código
não é quem prova.

## 1. Caminho principal

| # | Passo | O que precisa acontecer | Provado |
|---|---|---|---|
| 1 | Passageiro define origem e destino | Endereço, rota no mapa, distância e tempo | |
| 2 | Vê as categorias e o valor | Valor calculado pelo servidor e travado no pedido | |
| 3 | Escolhe Pix ou cartão e toca em "Pagar e pedir" | Corrida fica esperando o pagamento; **nenhum motorista é chamado** | |
| 4 | Pix: vê o QR, o copia e cola e a contagem de 10 min | Aviso "Pagamento de teste" visível; o código não é pagável num banco | |
| 5 | Paga no simulador | O aviso de pagamento chega pelo webhook assinado, como no real; a tela muda sozinha | |
| 6 | Corrida paga chama os motoristas | Oferta sai só agora; tela acende, som e vibração, com o app fechado também | |
| 7 | Motorista vê a oferta | Líquido em destaque, valor da corrida, comissão em reais, distância e bairro | |
| 8 | Motorista aceita | Passageiro vê nome, foto, carro, placa e o carro andando no mapa | |
| 9 | Caminho até o embarque | Rota pelas ruas, tempo pelo trânsito, recálculo ao sair da rota, aviso de "perto" | |
| 10 | "Cheguei" e código da corrida | Só no local; código errado recusado | |
| 11 | Trajeto até o destino | Navegação com voz, mapa seguindo o carro, passageiro acompanhando | |
| 12 | Conclusão | Recibo ao passageiro com a forma de pagamento; líquido ao motorista com a data de liberação | |
| 13 | Avaliações | Dos dois lados; a nota entra no critério do nível | |
| 14 | Carteira do motorista | A liberar, disponível, em saque e sacado; **cada corrida diz se foi Pix ou cartão**, com totais por forma | |
| 15 | Liberação | Saldo passa a disponível no prazo do nível | |
| 16 | Chave Pix | CPF do próprio motorista, senha e código por e-mail | |
| 17 | Pede o saque | Mínimo, um por dia, confirmação, situação na tela e e-mail | |
| 18 | Saque pago | Saldo baixa uma vez só; aparece em "já sacado" | |
| 19 | Painel | Pagamento, carteira, saque e auditoria com os mesmos valores | |
| 20 | Conciliação | Tudo fecha ao centavo | |

## 2. O que também acontece na vida real

| # | Situação | Resultado esperado | Provado |
|---|---|---|---|
| P1 | Pix não pago em 10 min | Pedido cancelado; nenhum motorista chamado | |
| P2 | Passageiro desiste antes de pagar | Cancelado sem cobrança | |
| P3 | Pix pago depois do prazo | Estorno total automático; ninguém é chamado | |
| P4 | Cartão recusado e sem saldo | Mensagem clara e outra forma de pagar, sem refazer o pedido | |
| P5 | Cartão em análise | Espera; só chama o motorista se aprovar | |
| P6 | App fechado ou sem internet durante o pagamento | Ao voltar, mostra a situação certa | |
| P7 | Aviso de pagamento repetido, atrasado ou falso | Um lançamento só; o falso é recusado | |
| P8 | Dois toques em "Pagar e pedir" | Uma corrida e uma cobrança | |
| C1 | Nenhum motorista aceita | Estorno total e aviso | |
| C2 | Passageiro cancela antes do embarque | Estorno total | |
| C3 | Motorista recusa ou deixa passar | Vai ao próximo | |
| C4 | Motorista desiste depois de aceitar | Procura outro sem cobrar de novo; comissão é a do novo motorista | |
| C5 | Dois motoristas aceitam juntos | Só um fica com a corrida | |
| C6 | Motorista sem internet ou GPS no trajeto | A corrida continua e se recupera | |
| C7 | Painel cancela corrida em andamento | Vai para a fila "Revisar" | |
| E1 | Estorno parcial e total depois da conclusão | Divide entre comissão e motorista, certo ao centavo | |
| E2 | Estorno depois do saque | Saldo devedor; desconta das próximas corridas | |
| E3 | Contestação de cartão | Saque travado e nível revisto | |
| S1 | Saque abaixo do mínimo, acima do saldo ou segundo do dia | Recusado com explicação | |
| S2 | Dois toques em "Sacar" | Um saque só | |
| S3 | Saque falha | Valor volta à carteira e o motorista é avisado | |
| S4 | Provedor não responde | Nunca envia duas vezes | |
| S5 | Troca da chave Pix | Saque bloqueado por 48 h e e-mail de aviso | |
| S6 | Conta excluída com saldo | Segue o §8.5 do contrato | |
| N1 | Novo, Confiável e Premium | Cada um libera no seu prazo; subir ou descer não mexe no que já estava marcado | |
| N2 | Corrida no domingo 23:59 e na segunda 00:00 | Semanas diferentes para o Novo | |

## 3. Ferramentas só da homologação

Todas recusadas em produção, com teste próprio:

- **Pagar o Pix simulado:** botão "Simular pagamento" na tela do Pix, só quando o provedor é o simulado.
  Também simula recusa e pagamento atrasado. O botão chama o provedor simulado, que avisa pelo webhook; ele
  nunca muda a corrida direto.
- **Adiantar a liberação** de uma corrida, para não esperar 2 dias ou uma semana. O cálculo da data continua
  testado à parte, com relógio controlado.
- **Motoristas simulados** que seguem as ruas, para provar oferta a vários e troca de motorista.

## 4. Três provas

1. **Automática:** cada linha acima vira teste no servidor, rodado a cada mudança.
2. **Equipe:** Íris faz o roteiro inteiro nos dois apps, com imagens; Órion revisa a segurança do dinheiro.
3. **Dono:** uma corrida completa nos celulares dele, do pedido ao saque.

Depois disso, 200 corridas simuladas misturando os casos precisam fechar ao centavo (contrato, §15).
