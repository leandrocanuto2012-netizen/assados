# Assados Nobre ERP

**Gestão integrada para operações de alimentação**, com painel web e backend em Node.js. O projeto reúne recursos para vendas, caixa, estoque, produção, financeiro, unidades, RH, atendimento e acompanhamento operacional.

**Site no ar:** https://assados.onrender.com — acesso interno em `/login.html`, com matrícula e senha. O Render publica automaticamente a cada push na branch `main`.

## Grupo LcAdvisory

Este ERP é o **LcA-ERP**, produto original da **LcAdvisory** — sistema multinegócio (várias empresas no mesmo sistema, cada uma isolada, com 30 dias grátis pelo cadastro público em `/criar-conta.html`).

Conheça também o **[EDRAS 360°](https://sistemaedras.onrender.com/site)**, a plataforma de consultoria empresarial da LcAdvisory: diagnóstico 360°, defesa e avaliação de crédito, sucessão patrimonial e planejamento fiscal. ERP e EDRAS 360° são produtos irmãos do Grupo LcAdvisory e se complementam — o ERP cuida da operação do dia a dia; o EDRAS 360°, da visão estratégica e do crédito da empresa.

> **Importante para compradores:** o painel contém módulos em diferentes estágios de implementação. Algumas telas e integrações podem ser demonstrativas ou depender de configuração e desenvolvimento adicional. Confira a seção [Escopo e integrações](#escopo-e-integrações) antes de contratar ou colocar o sistema em produção.

## Recursos do sistema

O painel apresenta áreas para:

- **Operação e vendas:** dashboard, caixa/PDV, comandas (7 mesas), pedidos, eventos e vendas
- **Produtos e produção:** catálogo, estoque (total e por unidade), insumos, receitas, fichas técnicas e ordens de serviço
- **Gestão financeira:** tesouraria, contas, fluxo de caixa, remessas e relatórios — todo valor passa pelo caixa; o fechamento do caixa credita a tesouraria e o fechamento da tesouraria gera o relatório diário e a posição contábil
- **Pessoas e unidades:** funcionários, cargos e salários, permissões por perfil (com checkboxes), ponto, férias e documentos de RH
- **Folha de pagamento (RH):** emitir e configurar a folha, com INSS e IRRF progressivos, FGTS como custo da empresa, descontos, horas extras e faltas
- **Relacionamento e suporte:** clientes, fidelidade, CRM com atividades e timeline por vendedor, chamados e checklists
- **Administração:** controle de matriz/filiais, auditoria, segurança de acesso, acesso remoto (AnyDesk, por chamada de suporte) e backups

A disponibilidade operacional de cada módulo depende das migrações do Supabase aplicadas e do estágio de implementação da respectiva funcionalidade.

## Tecnologias

- Node.js 18 ou superior
- Express
- HTML, CSS e JavaScript
- Supabase como banco de dados (obrigatório para uso em produção; os dados ficam no servidor, não no navegador)
- Arquivo JSON local apenas como alternativa para desenvolvimento

## Requisitos

- Node.js 18+
- npm
- Projeto Supabase configurado

## Executar localmente

Na pasta do projeto:

```bash
npm install
npm start
```

O servidor usa a porta definida em `PORT`; se não estiver definida, inicia na porta `10000`. Abra `http://localhost:10000/` ou `http://localhost:10000/dashboard.html`.

Para modo local, sem Supabase, o backend usa `data.json`. A aplicação cria dados de demonstração quando não há dados locais. Esse modo é só para desenvolvimento e avaliação.

### Credenciais de demonstração

O código inclui usuários e senhas iniciais de demonstração para desenvolvimento. **Não publique nem use essas credenciais em produção.** Troque a senha do ADM em Configurações e defina senhas individuais e fortes antes de disponibilizar o sistema.

## Configuração do ambiente

Configure as variáveis no ambiente de execução, como Render, ou em um arquivo `.env` local que não seja versionado.

Variáveis principais:

| Variável                                           | Finalidade                                                   |
| -------------------------------------------------- | ------------------------------------------------------------ |
| `SUPABASE_URL`                                     | URL do projeto Supabase                                      |
| `SUPABASE_KEY`                                     | Chave privada usada pelo backend; nunca exponha no navegador |
| `ADMIN_EMAIL`                                      | Endereço para receber notificações administrativas           |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Configuração do envio de e-mail                              |
| `ADMIN_RECOVERY_TOKEN`                             | Token para operação administrativa de redefinição de senha   |
| `BACKUP_ADMIN_TOKEN`                               | Token para consultar ou solicitar backups                    |
| `BACKUP_ENABLED`                                   | Ativa backups automáticos quando definido como `true`        |
| `BACKUP_DIR`                                       | Diretório de armazenamento dos backups                       |
| `BACKUP_STORAGE_PERSISTENT`                        | Declara que o destino está em armazenamento persistente      |
| `BACKUP_INTERVAL_HOURS`                            | Intervalo entre backups automáticos                          |
| `BACKUP_RETENTION`                                 | Quantidade de backups mantidos                               |

Use tokens aleatórios fortes e diferentes para `ADMIN_RECOVERY_TOKEN` e `BACKUP_ADMIN_TOKEN`. Não coloque chaves, senhas ou tokens no código do navegador, no Git ou em documentação pública.

## Supabase

Para conectar o backend ao Supabase, configure `SUPABASE_URL` e `SUPABASE_KEY` no ambiente do servidor. Aplique as migrações no projeto Supabase, **nesta ordem**:

1. [sql/01-estrutura-completa.sql](sql/01-estrutura-completa.sql) — esquema completo do ERP (cadastros, caixa/PDV, produção, financeiro, RH, bot, metas, módulos do painel). Executar **primeiro**.
2. [sql/02-cargos.sql](sql/02-cargos.sql) — tabela de cargos e salários.
3. [sql/02-seguranca-backups.sql](sql/02-seguranca-backups.sql) — segurança e backups (`login_security`, `support_tickets`) e estruturas da loja online (`site_clientes`, `site_pedidos`, `site_acessos`), CRM de leads, folha de pagamento, viagens, suporte técnico e LGPD, incluindo a função `clientes_por_data` usada pelas estatísticas do site.
4. [sql/03-modulos-gestao.sql](sql/03-modulos-gestao.sql) — módulos de gestão: Contabilidade, EDRAS, Jurídico e auditoria (`gestao_lancamentos_contabeis`, `edras_movimentos`, `juridico_processos`, `juridico_prazos`, `juridico_documentos`, `gestao_auditoria`).
5. [sql/04-seed-dados-teste.sql](sql/04-seed-dados-teste.sql) — dados fictícios de teste (unidades, funcionários, produtos e clientes de exemplo — só para ambiente de teste).
6. [sql/06-atendimento-whatsapp.sql](sql/06-atendimento-whatsapp.sql) — atendimento WhatsApp: conversas, mensagens, registros e histórico (`bot_instancias`, `atendimento_conversas`, `atendimento_mensagens`, `atendimento_registros`, `atendimento_historico`).
7. [sql/11-colunas-funcionarios.sql](sql/11-colunas-funcionarios.sql) — colunas que faltavam em `funcionarios`.
8. [sql/12-campos-funcionario.sql](sql/12-campos-funcionario.sql) — campos do cadastro de funcionário (PIS, título, dependentes, VT, VA, saúde, banco).
9. [sql/13-servidor-tabelas.sql](sql/13-servidor-tabelas.sql) — tabelas do servidor (CRM, devoluções, extrato, lançamentos contábeis, relatórios diários, pedidos do financeiro, sessões, configurações).
10. [sql/14-chamadas-suporte.sql](sql/14-chamadas-suporte.sql) — chamadas de suporte remoto (AnyDesk).
11. [sql/15-folha-pagamento.sql](sql/15-folha-pagamento.sql) — folha de pagamento e sua configuração.
12. [sql/16-telas.sql](sql/16-telas.sql) — chamados e protocolos de entrega e as colunas das telas corrigidas.
13. [sql/17-pedido-site.sql](sql/17-pedido-site.sql) — pedido do site com NR e consulta pelo cliente (`site_pedidos`, `pedidos_financeiro`, `vendas`).
14. [sql/18-novos-itens.sql](sql/18-novos-itens.sql) — remessa para filial, auditoria de exclusões, eventos do e-Social e campos da NF (`remessas`, `auditoria_exclusoes`, `esocial_eventos`, `notas_fiscais`).
15. [sql/20-painel-usuario-atalhos.sql](sql/20-painel-usuario-atalhos.sql) — atalhos escolhidos pelo usuário no próprio painel ("Montar meu painel") — coluna `atalhos_visiveis` em `usuario_painel_prefs`.

As migrações são idempotentes (podem ser executadas mais de uma vez). Os arquivos no repositório já são as versões corrigidas, com SQL simples (sem bloco `DO ... FOREACH`). Revise e aplique no projeto Supabase correto antes de ativar os recursos relacionados; faça primeiro a validação em um ambiente de teste.

## Segurança e recuperação de acesso

O backend implementa funcionalidades de proteção de login e recuperação administrativa, incluindo limite de tentativas, bloqueio temporário, registro de chamados de suporte e armazenamento de senha com `scrypt`. O fluxo de notificação por e-mail depende da configuração SMTP.

O reset administrativo usa `ADMIN_RECOVERY_TOKEN`. As rotas administrativas de backup usam `BACKUP_ADMIN_TOKEN`. Esses tokens devem ser enviados somente pelo servidor ou por ferramenta administrativa segura — nunca pelo HTML público.

> Antes de uma implantação comercial, faça uma revisão de segurança completa, incluindo autenticação e autorização de todas as rotas, gestão de sessão, permissões, proteção de dados pessoais e adequação à LGPD. A existência de recursos de segurança no código não substitui auditoria ou configuração segura.

## Backups

Quando habilitados, os backups são arquivos compactados `.json.gz`. Para usar armazenamento persistente no Render, crie um Persistent Disk e configure, por exemplo, `BACKUP_DIR=/var/data/backups` e `BACKUP_STORAGE_PERSISTENT=true`.

Rotas administrativas disponíveis:

- `GET /api/admin/backups` — consultar o estado e a lista de backups
- `POST /api/admin/backups/criar` — solicitar um backup manual

As duas rotas exigem o cabeçalho `x-backup-admin-token`. A retenção automática remove arquivos antigos conforme `BACKUP_RETENTION`. Teste periodicamente a restauração em ambiente separado; criar backups não garante, por si só, que a restauração funcionará.

## Deploy

O projeto roda em um serviço Node.js no Render:

1. O código está no repositório `leandrocanuto2012-netizen/assados`, branch `main`.
2. O serviço web Node.js usa o comando de início `npm start`.
3. Configure as variáveis de ambiente no painel do Render.
4. Configure o Supabase e aplique as migrações na ordem da seção [Supabase](#supabase).
5. Se habilitar backups locais, configure armazenamento persistente.
6. Valide login, permissões, operações críticas, e-mail e restauração de backup em ambiente de teste.

Cada push na `main` publica uma nova versão no Render. O sistema também pode iniciar sem Supabase, usando armazenamento JSON local. Esse modo é destinado a desenvolvimento e avaliação, não substitui uma estratégia de banco de dados e alta disponibilidade para produção.

## Escopo e integrações

- Os envios de e-mail exigem configuração SMTP válida.
- O envio de SMS não está integrado por padrão; requer contratação e configuração de provedor compatível.
- Integrações externas, como iFood, serviços fiscais, bancos, WhatsApp ou provedores de IA, podem exigir credenciais, homologação, contrato e implementação adicional. A integração com a API Pix do banco é um passo futuro: hoje a confirmação de Pix, cartão e transferência é visual, e já existem campos para cadastrar as credenciais da API quando ela chegar.
- Algumas telas do painel contêm dados de exemplo, ações simuladas ou recursos que precisam ser conectados ao backend.
- O sistema não substitui validação contábil, fiscal, trabalhista ou jurídica. Confirme cálculos e obrigações legais com profissionais responsáveis antes do uso.

## Licenciamento comercial

O modelo de contrato é uma minuta para preencher e revisar juridicamente antes de assinar ou entregar o código. (O arquivo do contrato não está neste repositório.)

### Termos propostos para a licença do comprador

Este texto é um resumo informativo e deve ser incorporado a um contrato de licença assinado para produzir efeitos entre as partes. Salvo disposição diferente no contrato:

- **Posse e uso:** o comprador recebe uma cópia do código e o direito de mantê-la e utilizá-la sem limite de prazo, usuários ou instalações, para suas próprias operações.
- **Alterações:** o comprador pode estudar e modificar o código para uso próprio, sem precisar de autorização prévia. A titularidade do código original e dos direitos autorais não é transferida. O contrato deve definir expressamente os direitos sobre as alterações feitas pelo comprador.
- **Sem revenda ou distribuição:** não é permitido vender, sublicenciar, publicar, disponibilizar a terceiros, distribuir ou transferir o código-fonte, o sistema ou versões modificadas, no todo ou em parte, salvo autorização escrita do titular.
- **Aviso de alterações:** cada alteração feita pelo comprador deve ser comunicada ao titular por escrito, com data e resumo do que mudou. O aviso não exige enviar, publicar ou distribuir o código alterado e não depende de autorização prévia.
- **Registro de versões:** recomenda-se manter o repositório Git privado, com histórico de commits, datas, identificação dos responsáveis e cópias de segurança. O histórico ajuda a documentar versões, mas, sozinho, não comprova autoria ou impede alteração/exclusão; para prova mais robusta, considere commits assinados, tags assinadas e armazenamento independente.
- **Multas contratuais propostas:** em caso de distribuição ou revenda não autorizada, propõe-se multa de **100 (cem) vezes o valor da licença**. Para alteração não comunicada, propõe-se multa de **50 (cinquenta) vezes o valor da licença**. O contrato deve definir o valor-base, a forma de apuração, o procedimento de notificação e eventual prazo de correção. A validade e proporcionalidade dessas multas dependem da legislação aplicável e de análise jurídica; penalidades excessivas podem ser contestadas ou reduzidas.

As condições acima não substituem o contrato. Antes de vender ou entregar o código, identifique claramente o titular, o comprador, o preço-base da licença, a duração, os direitos concedidos, as restrições, o canal e o prazo para comunicar alterações, as consequências de descumprimento e os direitos sobre customizações. Componentes de terceiros continuam sujeitos às licenças próprias e podem não permitir as mesmas restrições.

## Suporte e personalização

Escopo de implantação, integrações, treinamento, manutenção e suporte devem ser definidos separadamente na proposta comercial ou no contrato de venda.
