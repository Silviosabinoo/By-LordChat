BYLORDCHAT — PRIMEIRA VERSÃO
=============================

O que esta versão já faz
- Cadastro e login com e-mail e senha.
- Conversas em grupos.
- Mensagens em tempo real.
- Adicionar participantes cadastrados pelo e-mail.
- Enviar e baixar arquivos de até 25 MB.
- Interface adaptada para computador e celular.

IMPORTANTE SOBRE O QUE AINDA NÃO ESTÁ NESTA VERSÃO
- Compartilhamento de tela remoto e chamadas de áudio/vídeo ainda serão implementados na próxima etapa.
- Esta versão usa Supabase como serviço online. O GitHub Pages sozinho não fornece banco de dados, login ou armazenamento.
- O cadastro pode exigir confirmação por e-mail, conforme a configuração do Supabase.

ETAPA 1 — CRIAR O PROJETO SUPABASE
1. Acesse https://supabase.com e crie uma conta gratuita.
2. Crie um projeto chamado bylordchat.
3. Guarde a senha do banco em local seguro.
4. Abra Project Settings > API (ou Data API / API Keys).
5. Copie a Project URL e a chave pública anon/publishable.
   NUNCA use a chave service_role no navegador.

ETAPA 2 — CRIAR AS TABELAS E REGRAS
1. No painel Supabase, abra SQL Editor.
2. Clique em New query.
3. Abra o arquivo supabase-schema.sql deste projeto.
4. Copie todo o conteúdo e cole no SQL Editor.
5. Clique em Run.
6. Confira se a execução terminou sem erros.

ETAPA 3 — CONECTAR O BYLORDCHAT
1. Abra o site publicado ou abra index.html em um servidor local.
2. Na tela "Conectar o ByLordChat", cole a Project URL e a chave pública.
3. Clique em Conectar.
4. Crie uma conta de teste e entre.

ETAPA 4 — PUBLICAR NO GITHUB PAGES
1. Crie um repositório público no GitHub chamado ByLordChat.
2. Envie os arquivos desta pasta para a raiz do repositório:
   index.html, app.js, styles.css
   (o README e o SQL também podem ficar no repositório).
3. No GitHub, abra Settings > Pages.
4. Em Build and deployment, escolha Deploy from a branch.
5. Escolha a branch main e a pasta /(root), depois Save.
6. Aguarde a publicação. O endereço costuma ser:
   https://SEU-USUARIO.github.io/ByLordChat/

NOTAS
- O Supabase Auth pode começar exigindo confirmação de e-mail. Para testes, ajuste Authentication > Providers > Email no painel.
- Para produção, configure Site URL e Redirect URLs em Authentication > URL Configuration com o endereço do GitHub Pages.
- Não publique senhas, tokens secretos ou a chave service_role.
- GitHub Pages e Supabase possuem limites e condições no plano gratuito; consulte os painéis para acompanhar uso.

PRÓXIMA ETAPA
Depois que login, grupo, mensagens e arquivos estiverem testados, vamos implementar compartilhamento de tela e chamadas com WebRTC e sinalização em tempo real.
