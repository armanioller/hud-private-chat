# Chat HUD para Second Life

Crie uma sala e mande o link por IM aos seus amigos. Na HUD, eles podem colar o link em **Tenho um convite**. Também dá para abrir o link no navegador.

Cada pessoa escolhe **Ler em** e pode mudar o idioma a qualquer momento. A HUD traduz as mensagens no próprio computador e permite alternar entre tradução e original. A primeira versão oferece português, inglês e espanhol. **Escrever em** indica o idioma do texto que a pessoa está digitando.

## Publicar no GitHub Pages

O repositório inclui o workflow **Publicar HUD**, que monta a página estática, valida os modelos e publica no GitHub Pages. Para publicar uma cópia, abra **Settings → Pages**, selecione **GitHub Actions** em **Source** e execute o workflow na aba **Actions**.

Se você tem uma cópia local com `vendor/` completo, pode publicar também pela branch `main`, pasta `/ (root)`. Inclua `.nojekyll` e deixe a pasta de testes `.work/` fora do repositório.

## Colocar no Second Life

1. Crie um prim fino e anexe-o à HUD. Para acompanhar a proporção da página, use uma face próxima de 8:9.
2. Crie um script LSL na aba **Conteúdo** do prim e cole o conteúdo de `hud.lsl`. O script já vem com a URL deste projeto. Se você publicar uma cópia em outro endereço, atualize `SITE_URL`. Se a página aparecer na face errada, ajuste `MEDIA_FACE`.
3. Salve o script com a mídia ativada no viewer. Clique na HUD, preencha o nome e selecione **Criar sala**. Use **Convidar** para pegar o link.

## O que a sala usa

- Trystero com relays públicos Nostr para encontrar os participantes. O texto da conversa segue ao vivo pelo WebRTC. A sala entrega mensagens aos participantes conectados e mantém o histórico recente durante a sessão da página.
- Bergamot em WebAssembly e quatro modelos da Mozilla, servidos pelo próprio GitHub Pages e baixados quando necessários. Entre português e espanhol, o motor usa o inglês como idioma intermediário. Se uma tradução falhar, a mensagem original continua disponível.
- A página publicada inclui os pacotes JavaScript e WebAssembly em `vendor/`. O workflow prepara esses arquivos durante a publicação.

Compartilhe o convite somente com quem deve entrar. O link contém a credencial da sala. Redes que bloqueiam a ligação direta entre participantes podem precisar de um relay TURN. Esta versão usa as conexões diretas oferecidas pelo WebRTC.

### Bibliotecas

- [Trystero 0.27.0](https://github.com/dmotz/trystero), estratégia Nostr, licença MIT.
- [Bergamot Translator 0.4.9](https://www.npmjs.com/package/@browsermt/bergamot-translator/v/0.4.9) e [modelos do Firefox Translations](https://github.com/mozilla/translations), licença MPL 2.0.
