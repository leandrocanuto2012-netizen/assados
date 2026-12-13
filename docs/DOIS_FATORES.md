# Verificação em 2 etapas (2FA) — LcA-ERP

Login com senha + código, ativado por cada usuário/ADM na própria
conta. Quem não ativou (e não está sob exigência do administrador)
entra exatamente como antes.

## Como ativar (na tela)

1. Entre normalmente e abra **Gestão → Verificação em 2 etapas**.
2. Informe sua senha e clique em **Ativar com app autenticador**.
3. Escaneie o QR com um app autenticador (Google Authenticator,
   Microsoft Authenticator, Authy...) — ou digite a **chave manual**
   no app.
4. Informe o código de 6 dígitos gerado e clique em
   **Confirmar e ativar**.
5. Guarde os **códigos de recuperação** exibidos (aparecem só nessa
   hora; cada um vale uma vez, para entrar se perder o celular).

A partir daí, o login pede matrícula + senha e, em seguida, o código
(app, e-mail quando disponível, ou um código de recuperação).

## Métodos

- **App autenticador (TOTP)** — principal. Código de 6 dígitos que
  muda a cada 30 segundos, com tolerância de ±1 janela para o relógio
  do aparelho. O mesmo código não pode ser reusado.
- **Código por e-mail** — só quando o servidor tem SMTP configurado
  (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`) e o funcionário tem e-mail
  válido no cadastro. Sem SMTP, a opção aparece **indisponível com o
  motivo** na tela de login e na tela de ativação — nada é dado como
  enviado. O código vale 10 minutos, uso único, no máximo 3 envios
  por verificação (1 por minuto).
- **Códigos de recuperação** — 8 códigos mostrados uma vez na
  ativação, guardados só como hash, cada um de uso único. Dá para
  gerar novos (senha + código atual do app); os antigos param de
  valer.

## Regras de segurança do login

- Com 2FA ativa, a **senha correta não cria sessão**: nasce um
  desafio pendente de 5 minutos que não abre nenhuma rota
  autenticada. A sessão só existe depois do código certo.
- Código errado, expirado ou reusado é recusado e conta tentativa:
  **5 erros** destroem o desafio e bloqueiam a 2ª etapa por
  **15 minutos**.
- **Desativar** exige senha + código atual (app ou recuperação).
- **Reset pelo ADM** (funcionário perdeu celular e códigos): na tela
  do ADM, botão Resetar + senha do ADM. A 2ª etapa do funcionário é
  removida, as sessões dele caem e ele ativa de novo. O ADM não
  reseta a si mesmo — desativa com senha + código, ou outro ADM
  reseta.
- O segredo TOTP fica **cifrado** (AES-256-GCM) no banco, nunca em
  texto puro, log ou auditoria. Material da chave: variável
  `DOIS_FATORES_CHAVE` (opcional, dedicada) ou, na falta, a chave do
  Supabase que já é segredo do servidor. Sem material suficiente a
  ativação é recusada com motivo claro. **Não troque a chave depois
  de usuários ativarem** — os segredos cifrados com a chave antiga
  deixam de abrir (o login avisa erro de configuração e o ADM precisa
  resetar quem ativou).
- Auditoria por empresa (tela do ADM; cada usuário vê a sua):
  iniciar/ativar/desativar, códigos recusados, bloqueio temporário,
  uso de recuperação, envio/uso de código de e-mail, exigência
  ligada/desligada e reset.

## Exigência do administrador

Na mesma tela, o ADM pode **exigir** a verificação em 2 etapas de
todos os funcionários da empresa, com **prazo em dias** para ativar
(exige a senha do ADM):

- Dentro do prazo: aviso no login e na tela; o uso segue normal.
- Depois do prazo: quem não ativou entra, mas fica **restrito à tela
  de ativação** até ativar — sempre com caminho, nunca trancado sem
  saída. O ADM também pode desligar a exigência a qualquer momento
  (vale na hora).
- A exigência vale para a empresa do ADM que ligou, inclusive para o
  próprio ADM. Empresa sem exigência ligada: nada muda.

## Limites honestos

- Código por e-mail depende de SMTP configurado no servidor; sem
  isso, só app autenticador e códigos de recuperação.
- A diretoria de grupo (login próprio fora das empresas) ainda não
  tem 2FA — a verificação é da conta de funcionário/ADM da empresa.
- O desafio pendente vive na memória do servidor (5 min): um restart
  no meio da verificação só exige digitar matrícula e senha de novo.
- Estado guardado em `configuracoes_sistema` (chave
  `dois_fatores_estado`, JSON por empresa) — sem migração SQL.
