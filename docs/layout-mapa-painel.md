# Layout "mapa e painel" dos apps

Aprovado pelo dono em 30/12/2026, a partir de um vídeo de referência que ele trouxe. Desenho aprovado:
[layout-mapa-painel-proposta.jpg](layout-mapa-painel-proposta.jpg). Onde este arquivo divergir de `padrao-premium-telas.md`
ou das fichas de tela na **disposição** dos elementos, vale este. As regras de produto das fichas (o que aparece, textos de
estado, decisões do dono) continuam valendo.

## Regras

1. **Moldura.** O mapa ocupa a tela inteira, atrás de tudo. Controles flutuam no topo (margem 16). Embaixo, um painel único a 8 das
   bordas, raio 36, alça de 36×4, conteúdo com 16 de respiro. O painel tem a altura do conteúdo e rola se não couber; a ação
   principal fica sempre visível.
2. **Hierarquia.** Cada painel tem um título (28), uma linha de apoio (16, `textSecondary`) e no máximo um botão amarelo. O que
   não ajuda a tarefa da tela desce ou sai.
3. **Cor.** Base azul-escura da paleta. Amarelo só em botão principal, item selecionado e rota. Sem gradiente decorativo e sem
   brilho; botão principal chapado em `ctaBackground`. Só tokens, nenhuma cor nova.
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
  escondida. "Ligar 190" e "Cancelar corrida" lado a lado, sem amarelo.
- Avisos de demonstração (`MockBadge`, tarifa de teste) continuam obrigatórios.

## Ordem

Primeiro as telas de corrida do passageiro. Depois as demais telas dele e o app do motorista, com novo ok do dono.
