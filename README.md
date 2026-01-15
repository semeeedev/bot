```markdown
# Discord Menu Bot — mensagem persistente

O bot cria uma mensagem persistente em um canal (configurado) com um select menu que qualquer membro pode usar:
- Opção 1: redireciona para um canal configurado
- Opção 2: mostra o texto do manual configurado

Comandos principais:
- /setup-menu post_channel:<canal> target_channel:<canal> manual_text:<texto>
  - Configura o menu e cria/edita a mensagem persistente no canal `post_channel`.
  - Requer permissão "Gerenciar Servidor".
- /remove-menu
  - Remove a mensagem do menu e limpa a configuração do servidor. Requer "Gerenciar Servidor".
- /set-profile (username/avatar/banner) — apenas OWNER_ID pode usar (mantido do exemplo anterior).

Persistência:
- Configs por guild salvas em `config.json` como:
  {
    "<guildId>": {
      "postChannelId": "...",
      "targetChannelId": "...",
      "manualText": "...",
      "messageId": "..." 
    }
  }

Rodando localmente:
1. Instale Node 18+ e npm.
2. Copie os arquivos para uma pasta.
3. npm install
4. Crie `.env` com BOT_TOKEN, (opcional) GUILD_ID, OWNER_ID e PORT.
5. npm start
6. Convide o bot ao servidor com o scope applications.commands:
   https://discord.com/oauth2/authorize?client_id=CLIENT_ID&permissions=0&scope=bot%20applications.commands
7. Use /setup-menu no servidor (você precisa de Manage Server):
   - Escolha o canal onde a mensagem ficará (post_channel)
   - Escolha o canal de destino da Opção 1 (target_channel)
   - Escreva o manual (manual_text)
8. O bot postará ou editará a mensagem no canal escolhido. Membros poderão usar o select menu diretamente na mensagem.

Observações:
- O bot precisa estar online para que os components (select/buttons) funcionem.
- Para testar rapidamente, defina GUILD_ID no .env para que os comandos sejam registrados no seu servidor de teste imediatamente.
- Se a mensagem for deletada manualmente, /setup-menu reenviará e atualizará messageId.
- O bot só edita mensagens que ele mesmo enviou (ok). Para edição automática, garanta que o bot tenha permissão de enviar mensagens no canal.

Se quiser, eu:
- adiciono um comando /view-menu para mostrar a configuração atual do servidor,
- adiciono suporte para múltiplas mensagens/menus (por exemplo, vários menus por canal),
- adapto para salvar configs em SQLite/MongoDB.
```