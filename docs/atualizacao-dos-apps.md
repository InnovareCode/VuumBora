# Atualização dos apps

Decisão do dono em 01/01/2027: os apps se atualizam sozinhos, pelo nosso servidor.

| O que mudou | Como chega | Comando |
|---|---|---|
| Telas, textos, regras, imagens, sons tocados dentro do app | Baixa sozinho e entra na próxima abertura (ou no botão "Atualizar agora" da tela inicial) | `npm run atualizacao -- publicar motorista` |
| Parte nativa: módulo novo, permissão, som de notificação, ícone do app, SDK | Aviso "Versão X disponível" com o botão que baixa o app completo; o Android pede a confirmação | gerar o APK e `npm run atualizacao -- apk motorista <arquivo.apk>` |
| Versão antiga com erro grave | Tela "Atualize para continuar" | `npm run atualizacao -- minima motorista 0.8.0` |

Tudo vai para o ambiente de teste. Oficial: `--ambiente=oficial`, só com o ok do dono.

## Publicar (o dia a dia)

1. Mudança conferida, versão nova (`docs/versoes.md`) e commit feito.
2. `npm run atualizacao -- publicar <app>`. O comando recusa se houver mudança sem commit ou se a parte nativa mudou.
3. Abrir o app duas vezes (a primeira baixa, a segunda usa) e conferir o número no rodapé.

Voltar atrás: publicar de novo a partir do commit anterior, com número de versão novo.

## Quando a parte nativa muda

`apps/<app>/nativo.json` guarda o número da parte nativa (`runtime`) e a impressão digital dela. Atualização silenciosa só
chega a quem tem o mesmo número: código novo sobre parte nativa velha fecharia o app.

1. `npm run atualizacao -- nativo <app> --novo` (sobe o número) e commit.
2. `expo prebuild` e APK novo.
3. `npm run atualizacao -- apk <app> <arquivo.apk>`.

## Segurança

- Cada publicação é assinada nesta máquina. O servidor só guarda o que a assinatura cobre, e o app confere de novo com o
  certificado que leva dentro (`apps/*/certs/certificate.pem`, público). Servidor invadido não entrega código aos celulares.
- A chave privada fica fora do repositório, em `~/.vuumbora/atualizacoes/private-key.pem`. Sem ela não há atualização
  silenciosa: seria preciso gerar outra e instalar APK novo em todo celular. **Guardar uma cópia em lugar seguro.**
- Publicação do teste não vale no oficial (o endereço do servidor está dentro do que é assinado), e uma antiga não
  substitui a nova.
- O link do APK é público: qualquer pessoa com ele baixa o app de teste. Não há segredo dentro do app.

## Regras de quando entra

Nunca no meio de uma corrida nem com o motorista online: reinício automático só na tela inicial, depois de 5 minutos fora do
app. Sem internet, o app abre com o que tem. Se a versão nova falhar ao abrir, o `expo-updates` volta para a anterior.

## Servidor

`APP_UPDATES_DIR` (pasta num volume, para sobreviver ao deploy) e `APP_UPDATES_PUBLIC_URL`. Sem elas fica desligado. Ficam
guardadas a publicação atual e a anterior; o resto é apagado. Código em `apps/api/src/app-updates/`.
