# Chat HUD para Second Life

A mesma página abre a lista de conversas de quem veste a HUD. O script identifica o avatar e libera o acesso quando o nome de usuário consta na lista do administrador. Em **Conversas**, um avatar autorizado pode criar uma conversa com nome e convidar outras pessoas. Os convidados aceitam na própria HUD. Quem criou a conversa gerencia os convites e participantes.

As conversas de duas pessoas já existentes aparecem na mesma lista. Cada participante escolhe português, inglês ou espanhol para ler. O chat envia mensagens por WebRTC, e o Bergamot traduz no navegador embutido.

## Administração

A página `/admin/` funciona no navegador comum. Entre com o e-mail de administrador. No primeiro acesso, use **Definir ou trocar minha senha** para receber o link e escolher uma senha privada.

- **Avatares autorizados** aceita o nome de usuário do Second Life, como `armani.oller`, ou o formato de nome antigo `Armani Oller`. Use o nome de usuário que aparece no perfil.
- **Aparência do chat** controla o título, tema claro ou escuro, cor de destaque e tamanho das mensagens. A prévia muda antes de salvar.
- **Remover** revoga o acesso e troca a chave de conexão para que os avatares autorizados se reconectem à mesma conversa.

## Configuração inicial do Firebase

No plano Spark, habilite o Realtime Database e os provedores **E-mail/senha** e **Anônimo**. Registre um app Web e copie `apiKey`, `projectId` e `databaseURL` para `firebase-config.js`.

Use as regras em `database.rules.json`. Em um banco compartilhado, o nó `privateChatHud` precisa estar sob regras que não concedam leitura ou escrita geral nos caminhos superiores. No console do Firebase, registre o UID do administrador em `privateChatHud/admins/<UID>` e o UID da conta de serviço em `privateChatHud/hudIssuers/<UID>`, ambos com valor booleano `true`. O painel cria a configuração da conversa no primeiro login do administrador.

## Instalação e distribuição da HUD

1. Crie um prim fino e anexe-o à HUD. A mídia usa a face 4, com resolução de 512 × 512. Use um painel quadrado para conservar a proporção da página.
2. Em uma cópia privada de `hud.lsl`, preencha `DATABASE_URL`, `API_KEY`, `HUD_EMAIL` e `HUD_PASSWORD`. Use uma conta de serviço distinta da conta de administração. Cole a cópia privada em um script dentro do prim. Ajuste `MEDIA_FACE` se a página aparecer na face errada.
3. Distribua a HUD inteira e o script com a opção de modificação desmarcada para o próximo proprietário. O script consulta o nome do dono no Second Life, recebe a autorização e abre a página automaticamente. Mantenha a cópia com credenciais fora do repositório público.

Se a mídia ainda não foi criada, o toque do dono no painel também tenta abrir o chat. Depois de criada, a face 4 recebe os cliques pelo navegador do viewer. A barra de controles do Media Prim fica oculta.

### Barra de controle

1. Coloque `hud.drag.lsl` na barrinha e `hud.private.lsl` no painel de mídia. O painel ou a barrinha podem ser o prim raiz.
2. Ligue o cubo de fundo ao conjunto como filho. O script identifica o painel pela mídia na face 4 e usa o cubo restante como fundo. Se a mídia ainda não estiver configurada, pode nomear somente o cubo de fundo como `Fundo HUD` para identificá-lo.
3. O script aplica a textura de `BAR_TEXTURE` à face 4 da barrinha e ativa **Mistura alfa**. A cor do cubo de fundo vem de `BACKDROP_COLOR`, no começo do script. O arquivo `hud-bar.png` contém a arte da barrinha.
4. Vista o conjunto como HUD. Ao iniciar, o script coloca a face 4 na frente, posiciona o painel ao lado vertical da barrinha que tem espaço e põe o fundo atrás dela. Feche a janela de edição para testar os botões. A HUD lê a proporção da janela informada pelo viewer. Nos cantos, ela também confere a largura pelo toque na barrinha.

No editor da barrinha, use **File → Load from file...** para carregar `hud.drag.lsl` inteiro. A última linha do arquivo é `// FIM DO SCRIPT HUD.DRAG.LSL`. O Firestorm mantém o resultado da compilação anterior no rodapé ao carregar o arquivo. Clique em **Save** e aguarde o novo resultado. Se o painel avisar sobre acesso expirado, destaque e vista de novo para renovar a autorização.

Os pontinhos movem a HUD e deixam o fundo da barrinha semitransparente durante o arraste. Ao soltar, o fundo recupera a opacidade e os ícones reaparecem no lugar. O painel abre acima da barra quando falta espaço embaixo. Se os dois lados forem pequenos, ele se ajusta temporariamente ao lado com mais espaço. **−** e **+** redimensionam o conjunto em uma transição. As setas mostram e ocultam o painel. Quando a conversa conectada recebe mensagens ou há convites pendentes, a barra pulsa e depois mantém uma cor de aviso.

O site usa o identificador do viewer e uma credencial gerada pelo script. Quem abre a URL diretamente pelo navegador comum vê uma instrução para vestir a HUD. A conversa é ao vivo, e cada página mantém apenas as mensagens recentes da própria sessão.

## Publicação

O workflow **Publicar HUD** monta a página e seus arquivos estáticos para o GitHub Pages. Para publicar uma cópia, selecione **GitHub Actions** em **Settings → Pages → Source** e execute o workflow na aba **Actions**.

- [Trystero 0.27.0](https://github.com/dmotz/trystero), estratégia Nostr, licença MIT.
- [Bergamot Translator 0.4.9](https://www.npmjs.com/package/@browsermt/bergamot-translator/v/0.4.9) e [modelos do Firefox Translations](https://github.com/mozilla/translations), licença MPL 2.0.
