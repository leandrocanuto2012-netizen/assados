# Política de Segurança — LcA-ERP

O LcA-ERP faz parte do ecossistema LcAdvisory e é validado em operação real
no projeto piloto Assados Nobre. Segurança e isolamento entre empresas são
parte do desenho do produto, não um recurso opcional.

## Versões suportadas

| Versão | Suporte de segurança |
| ------ | -------------------- |
| 1.0.x (produção atual) | Sim |
| Anteriores | Não |

Correções de segurança são aplicadas na versão em produção. Não há suporte
para cópias antigas ou instalações fora do ambiente oficial.

## Como reportar uma vulnerabilidade

Não abra issue pública com detalhes de vulnerabilidade.

Use o reporte privado de segurança do GitHub deste repositório
(aba **Security** → **Report a vulnerability**), quando disponível, ou
contate o mantenedor pelos canais oficiais do LcAdvisory informando:

- o que foi encontrado e onde (tela, rota ou fluxo);
- como reproduzir, sem acessar dados de terceiros;
- impacto percebido e, se houver, sugestão de correção.

Pedimos que o reporte seja feito de boa-fé, sem exfiltrar dados de outras
empresas, sem interromper o serviço e sem divulgar publicamente antes da
correção. Confirmamos o recebimento, investigamos e informamos o andamento
pelo mesmo canal.

## Práticas de segurança do produto

Em alto nível, o LcA-ERP adota:

- **Senhas com hash forte**: senhas de usuários são guardadas somente como
  hash scrypt com salt individual e comparação em tempo constante; senha
  nunca é devolvida nas listagens.
- **Sessões opacas e revogáveis**: token aleatório com expiração, cookie
  `httpOnly` com `SameSite` e `Secure` em HTTPS; logout e desativação
  revogam a sessão.
- **Bloqueio de tentativas de login** após erros repetidos, com destrave
  controlado e auditado.
- **Verificação em duas etapas (2FA)** por aplicativo autenticador (TOTP),
  com códigos de recuperação de uso único guardados como hash e opção de a
  empresa exigir 2FA da equipe.
- **Permissões por perfil conferidas no servidor**: cada rota exige sessão
  e papel compatível; escrita sem regra é restrita ao administrador.
- **Isolamento por empresa**: os dados são filtrados pela empresa da
  sessão no servidor; uma empresa não acessa dados de outra.
- **Confirmação de senha em ações sensíveis** (exclusões, estornos,
  fechamentos, conversões e outras), conferida no servidor.
- **Autorização pontual do administrador** para ação acima da permissão do
  usuário, válida só para aquela ação, sem elevar o perfil, e registrada
  em auditoria.
- **Segredos só no servidor**: chaves e tokens vivem em variáveis de
  ambiente do ambiente de hospedagem e nunca são enviados ao navegador.
- **Integrações servidor-a-servidor autenticadas**, incluindo a ponte com
  o EDRAS 360, que só compartilha dados com autorização expressa e
  revogável da empresa.
- **Proteção contra conteúdo malicioso** nos textos recebidos pela API e
  bloqueio de arquivos sensíveis no conteúdo estático.
- **Auditoria** de exclusões, autorizações, acessos negados e eventos de
  segurança relevantes.
- **HTTPS** no ambiente oficial de hospedagem.
- **LGPD**: aceite de termo versionado registrado por usuário e tratamento
  de dados pessoais conforme a legislação brasileira.

## Fora do escopo

- Engenharia social contra usuários ou administradores.
- Ataques de negação de serviço volumétricos contra a hospedagem.
- Relatos sem impacto de segurança demonstrável (ex.: ausência de um
  cabeçalho isolado, sem exploração possível).

Agradecemos reportes responsáveis — eles ajudam a proteger as empresas que
operam no LcA-ERP todos os dias.
