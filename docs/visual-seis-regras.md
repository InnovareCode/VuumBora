# Visual dos apps: as seis regras

Pedido do dono em 31/12/2026, a partir de um vídeo de referência ("tirar a cara de IA do app"). Vale para passageiro e motorista e
**complementa** `layout-mapa-painel.md`: a moldura, a paleta, os quatro tamanhos de letra e os textos de produto continuam. O que
muda é a hierarquia, o respiro e o vidro.

1. **Um número manda na tela.** Cada tela tem UM dado em destaque, em 48 (tamanho novo, só para isto), com a unidade menor e mais
   apagada ao lado ("4 min"). Uma linha curta em cima diz o que ele é. O resto da tela cala: 16, 14 ou 12.
2. **Grade de 8.** Todo espaço é 8, 16, 24, 32 ou 48. Na dúvida, mais espaço e menos linha divisória.
3. **Quatro tamanhos de letra** (28, 16, 14, 12), mais o 48 do número em destaque. Nada fora disso.
4. **Imagem de ponta a ponta.** Nos apps a imagem é o MAPA, que vai até atrás da barra de status. Sem foto de banco de imagens.
5. **Vidro em camadas.** O cartão grande vira duas ou três peças flutuantes separadas por 8: a principal (número e trajeto) e pastilhas
   menores (preço, carro, código). Borda superior clara de 1 px. Continua sem `expo-blur` no Android.
6. **Luz ambiente.** De dia claro, de noite escuro. O usuário escolhe no perfil dos dois apps: **Escuro** (padrão, fiel à paleta), **Automático** (segue o dia e a
   noite) ou **Claro**, guardado no aparelho (pedido do dono, 31/12/2026). Quem nunca escolheu vê sempre o escuro, mesmo com o celular em modo claro. **Só entra no app depois de o dono aprovar as
   imagens do modo claro**, incluindo a desta escolha no perfil.

Trajeto em uma linha: origem à esquerda, destino à direita e uma barra entre os dois com o carrinho na posição real. Sem posição real, a
barra fica parada e sem carrinho: nunca progresso inventado.

## Identidade própria vem antes da referência

Ordem do dono em 31/12/2026: "temos que ter propriedade, branding, identidade, originalidade". Do vídeo sai só a organização da
tela. Antes de entregar uma tela, conferir:

- **Reconhece-se a VuumBora com o nome tapado?** Azul-noite e amarelo da paleta, os três ícones do mapa e a fonte da marca.
- **Nada copiado de outro app**: nem ícone, nem ilustração, nem frase, nem a composição inteira de uma tela.
- **Nada genérico**: sem emoji como ícone, sem imagem de banco e sem ícone padrão de biblioteca no lugar de um que já é nosso.
- **Voz da marca**: os sons aprovados ("VuumBoraaa"), a Voz 1 e textos curtos, em português do dia a dia.

## O que aprova uma tela

Ordem do dono em 31/12/2026: funcional, intuitiva, robusta, profissional e, **acima de tudo, bonita**. Todas as respostas têm de ser sim:

- **Bonita:** dá vontade de mostrar para alguém? Equilíbrio, respiro, alinhamento e um ponto focal; sem vazio sobrando nem bloco espremido.
- **Funcional:** a tarefa da tela se resolve sem rolar nem procurar.
- **Intuitiva:** em 3 segundos se sabe onde está e qual é o próximo toque.
- **Robusta:** aguenta nome comprido, valor alto, sem internet, carregando, vazio, 320x568 e letra em 200%.
- **Profissional:** nada desalinhado, cortado, repetido ou com cara de rascunho.

Beleza não compra defeito: tela bonita que falha em outra linha também volta.

## Certo em qualquer celular

Ordem do dono em 31/12/2026: os apps têm de ser 100% responsivos e aparecer certos em qualquer celular. Vale para toda tela, nos dois apps.

- **Tamanhos conferidos**: 320x568, 360x640, 360x800, 390x844, 412x915 e 430x932, mais um dobrável aberto (673x841).
- **Letra do aparelho** em 100%, 130% e 200%: nada cortado nem sobreposto; o que não couber rola.
- **Botão principal sempre visível**, sem rolar, inclusive com o teclado aberto.
- **Recorte da câmera e barra de gestos**: nada importante atrás deles, com navegação por gestos e por três botões.
- **Mapa**: origem, destino e carrinho dentro da área visível, descontados o topo, o painel e o tamanho do ícone.
- **Sem medida fixa de tela**: largura, altura e posição saem do espaço disponível. Tela larga ganha largura máxima no painel, não conteúdo esticado.

## Botões na cor da marca

Pedido do dono em 31/12/2026: botões dos apps no amarelo da paleta. Vale sobre a regra antiga de um único botão amarelo por tela.

- **Ação que faz a tela andar** (Navegar, Cheguei, Iniciar, Finalizar, Aceitar, Confirmar): fundo `#FFCC00`, texto `#0C111B`.
- **Duas ações juntas**: a principal cheia; a de apoio com borda e texto `#FFCC00`, sem fundo cinza.
- **Desativado**: o mesmo amarelo apagado, com o texto ainda legível, nunca cinza solto.
- **Cancelar, recusar e excluir**: seguem no vermelho da paleta, para ninguém tocar por engano.
- **Continuar com o Google**: segue neutro, pelas regras de marca do Google.
- Toda cor sai dos tokens. Nenhum tom de amarelo fora da paleta. O amarelo continua fora de texto corrido e de enfeite.

## O número de cada tela

| Passageiro | Destaque | Motorista | Destaque |
|---|---|---|---|
| Escolher o carro, Confirmar | preço | Início online ou offline | ganhos de hoje |
| Buscando | tempo de espera | Oferta | ganho da corrida |
| Motorista a caminho | minutos até chegar | A caminho e em corrida | minutos até o ponto |
| Motorista chegou | código de embarque | Embarque | código digitado |
| Em viagem | minutos até o destino | Finalizada | ganho da corrida |
| Concluída, detalhe | preço | Detalhe do histórico | ganho da corrida |

Telas de formulário, listas e textos legais não têm número: valem as regras 2, 3 e 5.

## O que não pode se perder

**Os três ícones do mapa (ordem do dono, 31/12/2026):** passageiro na origem (a pessoa), motorista (o carrinho com a logo) e destino (a
bandeira de chegada), iguais nos dois apps. Não trocar por ponto, alfinete ou outro desenho. A barra do trajeto usa os mesmos três.

Placa sempre à vista, "Ligar 190" e "Cancelar" a um toque, avisos de tarifa de teste, atribuição do Mapbox, toque mínimo de 44, contraste
4,5:1, letra do sistema em 200%, tela de 320x568 e "reduzir movimento".
