# Histórico de versões: servidor (API)

Não tem tela, então não tem rodapé. Regras em `docs/versoes.md`. Mais nova em cima.

## 1.13.2 (02/01/2027)

### Correções
- Backup: a próxima cópia automática aparece no horário certo de Brasília. A cópia já rodava na hora escolhida; só o texto estava 3 horas adiantado.

## 1.13.1 (02/01/2027)

### Correções
- Serviço de cópia: a configuração salva no painel passa a valer em cerca de um segundo, mesmo com uma cópia em andamento.
- A rotina diária anterior passa a mostrar o nome e o tamanho do arquivo no histórico do painel.
- Ajustes internos de proteção na rotina de cópia.

## 1.13.0 (02/01/2027)

### Novidades
- Backup configurado pelo painel: o servidor guarda a configuração trancada e faz os pedidos; quem copia, confere e fala com o Google Drive é o serviço de cópia.
- Aviso por e-mail quando a cópia falha, atrasa, não abre na conferência ou quando a conta do Google é desconectada.

## 1.12.0 (01/01/2027)

### Novidades
- A corrida informa a hora do embarque e a duração prevista da viagem, para o passageiro e o motorista.
- Cada mensagem da conversa gera o seu próprio aviso no celular; antes a nova substituía a anterior.

## 1.11.1 (01/01/2027)

### Correções
- Vários celulares na mesma internet (Wi-Fi de casa ou rede da operadora) não barram mais uns aos outros: nas rotas com login o limite de pedidos é por conta, e por endereço ficou só uma barreira alta contra abuso. Vale para cadastro e disponibilidade do motorista, avaliação, favorito, SOS, compartilhamento, aviso no celular e textos legais.

## 1.11.0 (01/01/2027)

### Novidades
- Lugares salvos do passageiro: casa, trabalho e favoritos, até 20 por conta. Entram na cópia dos dados pessoais e são apagados quando a conta é encerrada.
- Comentário na avaliação da corrida, visível só para a equipe no painel.

## 1.10.0 (01/01/2027)

### Novidades
- Conversa entre passageiro e motorista durante a corrida: enviar, ler e marcar como lida, com aviso em tempo real e no celular.
- A conversa só existe com a corrida em andamento e é apagada quando ela termina ou troca de motorista.

## 1.9.0 (01/01/2027)

### Novidades
- "Cheguei ao embarque" é recusado quando a última posição do motorista não está no local do passageiro (`409 too_far_from_pickup`).

## 1.8.0 (01/01/2027)

### Novidades
- Oferta nova ou encerrada chega na hora ao motorista pela conexão aberta: quando um aceita, os outros param de ser chamados.
- Migração 0066: aplicar antes de publicar.

## 1.7.1 (01/01/2027)

### Novidades
- O motorista recebe o endereço da própria foto aprovada, para o app mostrar no lugar das iniciais.

## 1.7.0 (01/01/2027)

- Foto do motorista: o passageiro da corrida recebe o endereço da foto aprovada junto com nome, carro e placa.
- O aviso de corrida aceita e o de motorista chegou levam nome, carro, placa e foto, mesmo com o app fechado.
- Motorista sem foto aprovada não fica online, e o app recebe o motivo certo (falta a foto ou está em análise).
- Selfie de conferência: pedida a cada 7 dias ou depois de um aviso do passageiro; a equipe compara com a foto no painel.
- "Não é o motorista da foto": avisa o painel e tira o motorista de novas corridas até a selfie.
- Documentos do motorista podem ficar num volume do próprio servidor, cifrados (`DOCUMENT_STORAGE_DRIVER=volume`).
- Migração 0065: aplicar antes de publicar.

## 1.6.0 (01/01/2027)

### Novidades
- Entrega as atualizações dos apps, só com conteúdo assinado pela equipe, e informa a versão mínima aceita.

## 1.5.1 (01/01/2027)

### Correções
- Dois celulares na mesma internet não bloqueiam mais um ao outro: o limite de consultas dos apps passa a ser por conta. Antes, com dois motoristas no mesmo Wi-Fi, a corrida demorava ou não aparecia em um deles.

## 1.5.0 (01/01/2027)

### Novidades
- A corrida é oferecida aos 5 motoristas mais próximos ao mesmo tempo. O primeiro que aceita leva, os outros param de ser chamados na hora; se ninguém aceita, vai aos próximos 5.
- Motorista que aceita e cancela 3 corridas no mesmo dia fica 30 minutos sem receber chamados. Passageiro ausente não conta.
- O aplicativo passa a saber se a oferta expirou, se outro motorista aceitou ou se o passageiro cancelou.

### Correções
- Passageiro que cancela durante a busca libera na hora os motoristas que estavam sendo chamados.

### Banco
- Exige a migração 0064, aplicada antes da publicação.

## 1.4.0 (01/01/2027)

### Novidades
- O trabalhador faz sozinho, todo dia, as limpezas de dados vencidos: cotações, trajetos, endereços antigos, acessos, sessões, códigos de e-mail e contas nunca confirmadas.
- O vencimento dos documentos do motorista é conferido todo dia às 9h, com aviso por e-mail.

### Correções
- A cópia de segurança passa a guardar também as permissões do banco, para o sistema voltar funcionando depois de uma restauração.

## 1.3.0 (31/12/2026)

### Novidades
- O login com Google passa a valer também para contas de motorista.

## 1.2.1 (31/12/2026)

### Correções
- Os e-mails mantêm as cores da marca no Gmail do iPhone com o celular no modo escuro.
- O código do e-mail passa a ser branco, para continuar legível em todo leitor.

## 1.2.0 (31/12/2026)

### Novidades
- Os e-mails para passageiros e motoristas (código de verificação, redefinição de senha, pacote de
  dados, avisos de segurança) agora têm visual próprio da marca, com a logomarca, em vez de texto puro.

## 1.1.0 (31/12/2026)

Só na homologação: ainda não foi publicada em produção.

### Novidades
- Motoristas próximos no mapa e rota do motorista até o embarque.
- Rota com instruções de curva para a navegação do motorista.
- Resumo do dia do motorista.
- Avisos com o app fechado.
- Entrada com Google, desligada até ser configurada.

## 1.0.0 (30/12/2026)

Primeira versão numerada: contas, cadastro do motorista, preço, corridas, painel administrativo, privacidade e análise de risco.
