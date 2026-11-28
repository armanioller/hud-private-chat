# Chat HUD para Second Life

A mesma página abre a conversa de quem veste a HUD. O script identifica o nome de usuário do avatar. O acesso é liberado quando esse nome consta na lista do administrador. Cada participante escolhe português, inglês ou espanhol para ler. O chat envia mensagens por WebRTC, e o Bergamot traduz no navegador embutido.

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

1. Use a barrinha existente como raiz, com a face 4 voltada para você. Se ainda estiver montando a HUD, reze uma caixa fina acima do painel e deixe a espessura no eixo X.
2. Crie um cubo chamado `Fundo HUD` e escolha a cor dele. Selecione o cubo e a HUD existente, clicando na barrinha por último, e use **Ctrl+L**. O script ajusta o tamanho do fundo e coloca-o atrás da barrinha.
3. Aplique `hud-bar.png` à face 4 da barrinha com uma repetição por eixo, rotação zero e deslocamento zero. Use **Mistura alfa** para que a cor do prim `Fundo HUD` apareça pelas áreas transparentes. A opção **Local** do Firestorm permite testar a textura no próprio computador.
4. Coloque `hud.drag.lsl` na barrinha e `hud.private.lsl` no painel. Vista o conjunto pelo **Canto superior direito**. A HUD mede a largura da janela pelo primeiro toque ao estar anexada a um canto. Se a largura não estiver disponível, usa uma largura conservadora.

Os pontinhos movem a HUD. **−** e **+** ajustam o tamanho dentro dos limites. As setas recolhem o chat atrás da barrinha e reabrem o painel com a mesma animação invertida.

O site usa o identificador do viewer e uma credencial gerada pelo script. Quem abre a URL diretamente pelo navegador comum vê uma instrução para vestir a HUD. A conversa é ao vivo, e cada página mantém apenas as mensagens recentes da própria sessão.

## Publicação

O workflow **Publicar HUD** monta a página e seus arquivos estáticos para o GitHub Pages. Para publicar uma cópia, selecione **GitHub Actions** em **Settings → Pages → Source** e execute o workflow na aba **Actions**.

- [Trystero 0.27.0](https://github.com/dmotz/trystero), estratégia Nostr, licença MIT.
- [Bergamot Translator 0.4.9](https://www.npmjs.com/package/@browsermt/bergamot-translator/v/0.4.9) e [modelos do Firefox Translations](https://github.com/mozilla/translations), licença MPL 2.0.
