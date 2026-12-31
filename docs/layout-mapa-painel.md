# Layout "mapa e painel" dos apps

Aprovado pelo dono em 30/12/2026, a partir de um vídeo de referência que ele trouxe. Desenho aprovado:
[layout-mapa-painel-proposta.jpg](layout-mapa-painel-proposta.jpg). Onde este arquivo divergir de `padrao-premium-telas.md`
ou das fichas de tela na **disposição** dos elementos, vale este. As regras de produto das fichas (o que aparece, textos de
estado, decisões do dono) continuam valendo.

## Regras

1. **Moldura.** O mapa ocupa a tela inteira, atrás de tudo. Controles flutuam no topo (margem 16). Embaixo, um painel único a 8 das
   bordas, raio 36, alça de 36×4, conteúdo com 16 de respiro. O painel tem a altura do conteúdo e rola se não couber; a ação
   principal fica sempre visível.
2. **Hierarquia.** Cada painel tem um título (28), uma linha de apoio (16, `textSecondary`) e ~~no máximo um botão amarelo~~ —
   revogado em 31/12/2026, ver `visual-seis-regras.md` "Botões na cor da marca": agora pode haver um botão cheio em amarelo E um
   contornado em amarelo lado a lado (a ação de apoio, não mais cinza). O que não ajuda a tarefa da tela desce ou sai.
3. **Cor.** Base azul-escura da paleta. Amarelo em botão principal, botão de apoio (contorno), item selecionado e rota — não é
   mais só o principal (`visual-seis-regras.md` "Botões na cor da marca", 31/12/2026). Sem gradiente decorativo e sem brilho; botão
   principal chapado em `ctaBackground`. Só tokens, nenhuma cor nova.
4. **Ícones.** Lucide, traço 1.75, na cor do texto. Sem emoji. Toque mínimo de 44.
5. **Espaços.** 8, 16, 24, 32 e 48; 4 só dentro de um grupo.
6. **Letras.** Plus Jakarta Sans em quatro tamanhos: 28, 16, 14 e 12. Hierarquia por tamanho e cor antes de peso.
7. **Vidro.** Só na camada flutuante, com `glassOnMap` (88%) nos controles e quase opaco no painel. **Sem `expo-blur`** (caro no
   Android, `direcao-de-arte.md` §5) e sem sombra. Contraste mínimo 4,5:1.
8. **Mapa.** Tons da marca (`color.map.*`). Logo e atribuição do Mapbox sempre visíveis, nunca atrás do painel; os pinos são
   enquadrados na área livre entre o topo e o painel.

## Por tela do passageiro

- **Início:** menu, busca e sino no topo; atalhos em chips; painel com saudação, embarque e "Escolher destino".
- **Escolher o carro:** voltar e destino no topo; preço grande, distância, tempo e pagamento em linha; categorias lado a lado;
  "Continuar".
- **Buscando, motorista a caminho e viagem:** a mesma moldura. Com motorista, a placa aparece grande, em bloco claro, e nunca fica
  escondida — só na pastilha do motorista, nunca repetida em outra linha (`visual-seis-regras.md`, 31/12/2026). "Ligar 190" e
  "Cancelar corrida" lado a lado, ~~sem amarelo~~ — "Ligar 190" ganhou contorno amarelo em 31/12/2026 ("Botões na cor da marca").
- Avisos de demonstração (`MockBadge`, tarifa de teste) continuam obrigatórios.

- **Telas sem mapa:** `PanelScreen` de `@vuumbora/ui`: voltar em disco, título 28 (na linha do voltar quando a janela tem menos de
  700 de altura) e um painel que rola por dentro, com a ação principal no pé. Listas usam `PanelGroup` + `ListRow bare`; ação que
  apaga usa `ListRow tone="danger"`. Formulário curto (entrar, código, senha) mantém o botão logo após os campos; formulário longo
  (criar conta) usa o pé fixo.
- **Escolher no mapa:** mesma moldura da corrida, com o mesmo estilo do mapa (`VUUMBORA_MAP_STYLE`), que mostra nomes conforme o zoom.

## Por tela do motorista

`MapFrame` e o estilo do mapa moram em `@vuumbora/ui`: os dois apps usam a mesma moldura. Tela de aba sem mapa usa `PanelScreen` com `tabBar`.

- **Início:** mapa real sempre. Online, mostra a posição do motorista; sem posição, mostra Natal sem pino (nunca um pino inventado).
  A chave e o botão do pé fazem o mesmo gesto. Sem cadastro aprovado, o estado do cadastro ocupa o lugar da chave.
- **Oferta:** sem mapa, porque ela só traz o bairro. O ganho vem primeiro e nunca pode cair atrás do pé, nem em 320x568.
- **A caminho e em corrida:** endereço da vez em vidro no topo, em até duas linhas (o número da rua não pode sumir). Perto do
  embarque, "Cheguei ao embarque" vira o botão principal.
- **Embarque:** sem mapa. O código vem antes dos endereços.
- **Cadastro:** uma linha por etapa, com o estado por extenso; o botão do pé leva à próxima pendência.

## Movimento

`Animated` do React Native, só `transform` e `opacity`, durações e curvas de `theme.motion`, sem quicar. O painel da corrida sobe na
entrada e quando a fase muda; o conteúdo novo aparece em 200 ms (`FadeIn`); botões e linhas encolhem ao toque
(`PressableScale`). Com "reduzir movimento" ligado, nada se desloca. Sem animação em troca de aba, digitação ou linha de lista
virtualizada. Falta conferir em aparelho Android e iOS.

## Ordem

Passageiro e motorista feitos por inteiro.
