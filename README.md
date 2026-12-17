# LcA-ERP

**Plataforma multinegócios de gestão para comércio, com ou sem filiais.** Produto da **LcAdvisory**, o LcA-ERP funciona como um “condomínio de ERPs”: várias empresas usam a mesma plataforma e o mesmo banco, mas cada uma enxerga somente os próprios dados, usuários, unidades e loja.

A **Casa de Assados / Assados Nobre** é a empresa **piloto** da plataforma (empresa 1). Ela não é o nome do produto.

## Projeto piloto — e a razão dele

O LcA-ERP nasceu dentro de uma operação real: o **Assados Nobre** é o projeto piloto do sistema. A razão do piloto é validar o produto no dia a dia de um comércio de verdade — caixa/PDV, estoque, pedidos da loja, equipe/ponto e financeiro — antes de vender para outras empresas. Em vez de desenhar o sistema no papel, cada regra foi provada (e corrigida) na operação do piloto.

Foi dessa operação que nasceram as regras centrais do LcA-ERP, por exemplo:

- o **caixa sempre recebe** toda transação — o Financeiro emite e o Caixa autentica;
- **estoque por unidade**, sem cair para a matriz quando falta saldo na filial;
- **permissões por cargo/perfil**, para cada função ver só o que precisa.

Com o piloto rodando, o sistema evoluiu para **multinegócio SaaS**: isolamento entre empresas no mesmo banco, cadastro público para **participar do piloto grátis** e **segmentos** diferentes — 17 no total (alimentação, mercado, vestuário, farmácia, Segurança Corporativa, Igrejas e Ministérios, Condomínios, Imobiliária, entre outros), cada um com seus módulos.

Importante, para não confundir: o piloto **não é cliente pagante nem caso de sucesso comercial** — é o **laboratório real do produto**. As empresas de teste criadas na plataforma servem para validar cadastro, login e isolamento sem tocar na operação do piloto.

**Produção:** https://assados.onrender.com

- `/` e `/erp` — site público do LcA-ERP
- `/loja` — loja online da Casa de Assados
- `/loja/<nome>-<id>` — loja online de cada empresa cadastrada
- `/login.html` — acesso ao ERP e à diretoria de grupo, com matrícula e senha
- `/criar-conta.html` — **Participe do piloto grátis**: cadastro público de nova empresa, sem cartão

## Estado em 2026-12-16

- **Participe do piloto grátis (superfícies públicas):** site, login e criar-conta (PT/EN/ES) chamam **“Participe do piloto grátis”** — sem anúncio de prazo e **sem preços** nas superfícies. A regra interna do período de teste/assinatura não muda; o plano continua definido com a equipe, nenhum pré-marcado. Ver “Piloto grátis e planos”.
- **Bot certo — conceito não é pagamento, regra vira comportamento com fonte:** pergunta **conceitual/contábil** (ex.: o que é débito/crédito na contabilidade) consulta primeiro a **base de conhecimento do segmento/empresa** e responde citando a **fonte**; sem item na base, responde o conceito geral correto, sem inventar. Pergunta de **pagamento** (ex.: “aceitam cartão de débito?”) é respondida como pagamento — a regra da base não vence a intenção de pagamento, e a intenção de pagamento não apaga o conceito. Conhecimento que casa forte com a pergunta **vence as respostas prontas**: o bot segue a regra da empresa citando a fonte (conferido com regra de teste **AZUL-42**). A base só é incluída/editada/excluída no console geral/master, com senha, por segmento ou empresa específica — ADM de empresa não inclui nem lista conhecimento.
- **Comandas com item:** adicionar/remover **item direto na comanda** (produto, quantidade e valor) no cartão, na lista e nas mesas; **Enviar ao PDV** carrega os itens da comanda e fechar com itens baixa o estoque e lança no caixa.
- **Permissões, painel padrão e Contabilidade de volta:** painel padronizado com **Permissões organizadas por grupo** (Vendas/PDV, Cadastros, Estoque, Financeiro, RH, Segurança Corporativa, Site/bot e Gestão) em grade alinhada e grade única de formulários. **Contabilidade** restaurada no menu Gestão — **DRE, Plano de contas, Balancete e Balanço Patrimonial** — para ADM/gerente/financeiro e perfil personalizado, e a aba **Segurança Corporativa** de volta ao painel padronizado, sem apagar nada dele.
- **Login sem “voltar para a loja”:** o link **“Voltar para o site/loja”** foi removido do login (ele direcionava para o site dos ERPs cadastrados). Ficam criar conta, esqueci a senha, “Conheça LcA-ERP/EDRAS” e limpar sessão; usuário comum entra direto na própria empresa, sem lista das outras.
- **Carteira de clientes:** leads da loja com origem registrada, conversão em cadastro com confirmação de senha (sem duplicar quem já é cliente), busca por nome/telefone/documento e acompanhamento de retorno — a carteira que a equipe de vendas trabalha no CRM (ver também “Leads da loja viram cadastro com senha”, abaixo).
- **Segurança — 40 mecanismos:** o site apresenta os **protocolos de segurança (40 mecanismos)** em alto nível — senha com hash, verificação em duas etapas, isolamento entre empresas, autorização do administrador na hora, auditoria e LGPD — sem expor vulnerabilidade. Endurecimento do dia: cartão/QR do ADM não autoriza só com a matrícula (QR novo com segredo por crachá guardado em hash, gerar/rotacionar pelo ADM com senha; cartão físico/QR antigo exige senha) e `SECURITY.md` real com reporte responsável privado.
- **Parceiros Pay e Investimentos, com LGPD e sigilo:** tipo de parceiro **Pay** (adquirente/maquininha) ou **Investimentos** (investimentos/previdência/seguro de vida/corretor), usuário criado pelo master e carteira **só de clientes com consentimento LGPD** para ofertas, aberta mediante compra/liberação. **Minimização por tipo, no servidor:** Pay vê só faturamento da empresa liberada e, do cliente da carteira, maquininha atual, ofertas que já tem, interesse, contato e responsável; Investimentos vê só dados de investimento — disponibilidade, saldo/conta, previdência/seguro, perfil de risco/retorno (suitability conservador/moderado/arrojado), saúde da empresa como indicador e planejamento de sucessão patrimonial — **sem funcionário, sem contabilidade e nenhum dado além**. Registro de oferta/indicação e monitoramento pelo master (acessos, último acesso, ofertas/indicações, carteira aberta/fechada); ativar/desativar e carteira pedem senha do master, com auditoria e sessão isolada. **Sigilo:** revogação/trava LGPD **corta o acesso do parceiro na hora**. Sem preços nas superfícies.

- **Primeiro acesso guiado (empresa nova):** no primeiro login, o ADM passa uma única vez por **segmento → módulos → faixa de funcionários** (1–2, 3–5, 6–500 ou mais de 500). Os módulos mostram **“(depende de X)”** quando precisam de outro módulo e marcam a dependência sozinhos, com **Marcar/Desmarcar todos**; a escolha fica gravada no servidor e **filtra de verdade** menu, cartões/KPIs, atalhos e telas do painel (telas-filhas seguem o módulo pai — Produtos segue Estoque, Fornecedores segue Compras, RH segue Funcionários, loja segue Pedidos do Site). Em **Configurações**, o ADM reativa/desativa módulos depois, com as dependências fechadas no servidor. Empresa piloto ou sem seleção não muda nada: continua completa.
- **Login sem lista de empresas:** usuário comum entra direto na própria empresa — o login **nunca lista as outras empresas** da plataforma. Se a mesma matrícula existir em mais de uma empresa, o login pede o **nome da própria empresa** (sem mostrar as demais) e entra só nela. Só o ADM master da empresa 1 escolhe empresa, depois de autenticar (ver abaixo).
- **Isolamento reforçado (Assados só vê Assados):** o Administrador Geral da plataforma não aparece no painel de nenhuma empresa (menu e rota barrados para sessão de empresa, inclusive master); cada empresa enxerga somente os próprios dados, identidade e loja.
- **Autorização do administrador na hora + senha nas ações importantes:** usuário sem permissão clica na tela/ação e o pedido vai ao administrador, que autoriza **passando o cartão/crachá no leitor**, **lendo o QR do crachá** ou digitando **matrícula + senha dele** (conferida no servidor, nunca exibida). A concessão é curta e só para aquilo: **5 minutos** para aquela tela ou **uso único** para aquela ação, sem elevar o perfil de ninguém, registrada em auditoria (quem pediu, quem autorizou, o quê, meio e quando). Ações importantes (estornar, cancelar, fechar caixa/tesouraria, pagar, aprovar, transferir, decidir autorização) pedem a **senha do próprio usuário** no servidor e na tela, mesmo padrão das exclusões.
- **Ponto: administrador não bate ponto + ciclo de 1 hora:** administrador (cargo de confiança) não registra ponto — só de gerente para baixo, com bloqueio no servidor e mensagem na tela. Entre marcações (entrada → intervalo → retorno → saída) vale um **ciclo mínimo de 1 hora**: tentativa antes da hora não grava e a tela diz a partir de que horário pode registrar (horário de São Paulo). Sem completar o ciclo, o ponto fica **em aberto/pendente de acerto** para o dia seguinte, com selo e motivo na tela.
- **Clientes sem conta — Crédito (só ADM, 2026-12-17):** em **Gestão → Clientes sem conta — Crédito**, o ADM cadastra cliente de crédito **sem criar conta/login para ele** (nenhum funcionário, matrícula ou senha) para mapear oportunidades de todos, inclusive quem não tem nem EDRAS nem ERP. Formulário com nome/empresa, CPF/CNPJ, telefone, e-mail, endereço, cidade, segmento, interesse/necessidade de crédito, valor estimado, tem EDRAS/ERP (sim/não/não sei), status da oportunidade, origem e observações; mapa com contadores (total, crédito estimado, sem EDRAS, sem ERP, sem nenhum dos dois), busca e filtros. Salvar exige **senha do ADM** (sem senha ou com senha errada, 403 e nada é gravado; vazio/tipo errado, 400 claro; duplicado por documento/e-mail/telefone na empresa, 409; nível < 6, 403; sem sessão, 401). Sem migração SQL: linha em `clientes` com `origem='sem_conta_credito'` + detalhe em `configuracoes_sistema` (chave `clientes_sem_conta_oportunidades`), **isolado na empresa da sessão**. Rotas: `GET /api/clientes-sem-conta` e `POST /api/clientes-sem-conta/salvar`. O cliente sem conta **não aparece em nenhuma lista comum** (GET `/api/clientes` para qualquer nível, tela Clientes + Fidelidade, fidelidade, busca de corretores, exportação de clientes, contagens de CRM/metas/diagnóstico e carteira Pay/Investimentos) — só na tela/rota própria do ADM; o cadastro comum do balcão segue normal e não colide com o prospect. Filtros de cidade/segmento/origem são **busca parcial sem acento/caixa** (a tela filtra a cada tecla). Se a persistência falhar, a resposta é 503 **com rollback da memória** (criação some, edição volta ao anterior): nada de registro fantasma na lista nem 409 falso ao recadastrar. Teste de mesa em `testes/clientes-sem-conta-api.test.js` (erro, retorno vazio, senha, duplicado, permissão, vazamento nível < 6, filtro parcial, isolamento, restart e rollback pós-503 na criação e na edição).
- **Leads da loja viram cadastro com senha:** cadastro na loja pública gera lead da empresa da loja (sem duplicar por telefone/e-mail); em **CRM — leads**, o ADM converte em cadastro de cliente com **confirmação de senha** (senha errada não converte nem derruba a sessão), reaproveitando cliente existente da mesma empresa sem duplicar. O cliente convertido aparece na busca de Clientes/CRM por nome (sem acento), telefone ou documento.
- **Monitoria de unidades (Segurança Corporativa):** ligar/desligar unidade na monitoria com confirmação de senha, estado gravado no banco por empresa — unidade desligada não aparece como online.
- **Assinatura sem preços no momento:** cartões de plano, plano atual, Pix e selo do ecossistema **sem valores** nas superfícies (plano a definir com a equipe; nenhum plano pré-marcado). A regra de cobrança interna não muda. Ver “Piloto grátis e planos”.
- **Corretores/Terceiros PJ (todos os segmentos):** o ADM cadastra corretor/terceiro PJ (nome, documento, contato, contrato/vigência, unidades vinculadas e login próprio com senha guardada só como hash, nunca exibida) e habilita por corretor a consulta **somente leitura** de clientes e/ou unidades (servidor e menu). Excluir/desativar pede senha do ADM e revoga as sessões. O corretor entra pelo login normal com sessão própria restrita — qualquer outra API é barrada no servidor —, vê só o que foi liberado e registra **frequência uma vez por dia/unidade** com data/horário de America/Sao_Paulo.
- **Segmentos Igrejas, Condomínios e Imobiliária (2026-12-16):** cada um com aba única e módulos próprios no catálogo geral (persistem em Módulos ativos, qualquer segmento pode ativar), cargos sugeridos do segmento e a mesma regra de segurança de tudo que já existe — permissões por cargo/perfil, isolamento entre empresas, senha da sessão para salvar/excluir, exclusão auditada, POLITICA fechada por padrão, consentimento LGPD no cadastro e parceiros Pay/Investimentos só com consentimento de ofertas, sem preços, i18n pt/en/es. Igrejas: membros (batismo, ministérios), dízimos e ofertas com resumo por período, células, agenda de cultos/eventos, escalas de voluntários, patrimônio/instrumentos. Condomínios: unidades/moradores, taxa condominial (gerar, baixar, inadimplência), portaria (visitantes, encomendas, ocorrências), áreas comuns, assembleias/atas, manutenção/chamados, fornecedores/contratos. Imobiliária: imóveis (captação, fotos/descrição, status), proprietários/inquilinos, contratos de locação (vencimento, reajuste), aluguéis (receber, repasse ao proprietário, inadimplência), visitas/agenda, corretores reaproveitando Corretores/Terceiros PJ e comissões. Dados em JSON por empresa no servidor, sem migração.
- **Todos os 17 segmentos no menu do Master (2026-12-17):** o menu lateral do administrador Master mostra os 17 segmentos, cada um com grupo próprio e aba específica fiel ao segmento — Açougue (tipos de cortes de carnes, câmara fria/validade), Mercearia (validade, hortifruti), Padaria (fornadas, encomendas de bolos), Restaurante (cardápio/pratos do dia, reservas), Autopeças (aplicação por veículo, orçamentos da oficina), Papelaria (listas escolares, cópias/impressões), Eletrônicos (série/garantia, assistência técnica), Móveis (entregas/montagem, projetos), Pizzaria (sabores/tamanhos, entregadores), Comércio em Geral (serviços, encomendas), além dos já existentes (Segurança Corporativa, Igrejas, Condomínios, Imobiliária, Hospital, Farmácia, Vestuário). Empresa comum vê só o grupo do segmento dela (ou módulos típicos liberados pelo Master); dados em JSON por empresa em `/api/segmentos-novos/:segmento`, salvar/excluir com senha da sessão e isolamento entre empresas. Teste em `testes/segmentos-master-menu-api.test.js`.
- **Ponte EDRAS com movimentações do dia:** além do diagnóstico agregado, o EDRAS lê a **linha do tempo real do dia** da empresa autorizada (`GET /api/ponte-edras/movimentacoes`), com o mesmo opt-in e segredo. Ver “Ponte autorizada com o EDRAS 360°”.

### Estado em 2026-12-14 (noite)

- **Visual moderno profissional:** menu lateral escuro, tipografia **Inter**, topo coerente com o menu, cartões do dashboard adultos com números tabulares legíveis, foco visível para teclado, contraste acessível e menu recolhível no celular — só visual, sem mudar regra, permissão ou dado.
- **Confirmação por senha confiável:** sessão criada em outra instância (deploy sobreposto) é recuperada do banco pelo token antes de ser declarada inválida — login válido não cai por deploy. Salvar/excluir conferindo a senha: senha certa grava e mantém a sessão; senha errada responde “Senha incorreta — nada foi gravado.” (PT/EN/ES), sem derrubar a sessão e sem contar como tentativa de login.
- **Mensagem de salvamento consistente:** uma mensagem por vez (erro antigo não mascara o sucesso), envio duplicado simultâneo vira uma gravação e uma mensagem, e o sucesso mostra **“Salvo!”** com o item aparecendo na lista na hora, sem recarregar; erro preserva o digitado e mostra o estado real do servidor.
- **Exclusão com modal do sistema:** excluir abre confirmação do próprio sistema com o nome do item e depois a confirmação por senha (sem `confirm()` nativo do navegador, que some em webview/automação); senha certa mostra “Excluído.” e o item some na hora, senha errada avisa e mantém o item. Vale para Segurança Corporativa e demais telas de exclusão (agenda, post-its, OS, meta, unidade, perfil de acesso, integração, regra do bot etc.).
- **Lojas por empresa conferidas ao vivo:** cada empresa cadastrada tem loja com endereço próprio (`/loja/<nome>-<id>`), nome e identidade da própria empresa (nunca de outra) e catálogo vazio limpo até cadastrar produtos marcados para o site.
- **ADM master de todos os ERPs (decisão do Leandro, 2026-12-14):** somente o funcionário `ADM` da empresa 1 é master; após autenticar com a senha atual, escolhe a empresa (nome/segmento/plano/trial) antes do painel, a sessão fica isolada na empresa escolhida, há botão “Master · Trocar de empresa” no topo e auditoria de entrada/troca. Nenhum outro usuário ganha acesso cruzado — usuários comuns e ADM de outra empresa entram direto na própria empresa, sem lista e sem botão Master (conferido ao vivo nas empresas de teste).
- **Master não conta como ERP (decisão do Leandro, 2026-12-17):** o Master é o administrador/loja de todos os ERPs, sem ser um ERP cliente. Indicadores (total, ligadas, descadastradas, online e saldo total), tabela de grupo, Parceiros Pay/Investimentos e Liberar módulos listam/contam só empresas clientes; registro marcado como empresa-plataforma do Master fica fora e a sessão do Master não marca a empresa visitada como online. A Assados Nobre cliente continua listada, contada e acessível pelo Master, sem apagar dado dela; o caixa do Master segue individual, sem vínculo com nenhuma empresa.
- **Horário do cadastro da empresa + “Voltar para o site”:** a data e a hora em que cada empresa se cadastrou (o `criado_em` real do banco, em America/Sao_Paulo; empresa antiga sem o campo mostra “—”, sem data inventada) aparecem no registro da empresa (Administrador Geral, Empresas e Assinaturas, Assinatura e Configurações › Dados da matriz/empresa) e na lista de escolha do ADM master (login e “Master · Trocar de empresa”), com textos PT/EN/ES. O link de voltar do login não chama mais a loja do Assados para todo mundo: sem empresa conhecida neste aparelho ele volta para o site comercial do LcA-ERP (`/erp.html`); com sessão conhecida, volta para a loja da própria empresa — a empresa 1/piloto mantém a dela. O editor da loja também abre sempre a loja da empresa logada, nunca a do Assados para outra empresa.
- **Tela de login com visual do EDRAS:** fundo escuro premium navy/dourado, cartão de vidro, selos LcA-ERP/LGPD Ativo/Grupo LcAdvisory e marca neutra LcA-ERP (sem logo de empresa específica); só visual — matrícula+senha, master, 2FA, limpar sessão, criar conta e PT/EN/ES intactos.
- **Login de conta recém-criada corrigido:** o cadastro grava direto no banco; se a memória da instância ainda não tiver a matrícula (deploy sobreposto), o login relê funcionário/empresa/unidades/cargos no banco e confere a mesma senha, sem resetar senha de ninguém.
- **Site comercial:** o módulo/segmento **Segurança Corporativa** está explicado na grade de módulos, na lista de segmentos e nos destaques (unidades/bases, viaturas/escolta, pânico/contrassenha, rondas, equipamentos/câmeras, suporte em campo, aba única), em PT/EN/ES. Nenhum plano vem pré-marcado no site nem no criar-conta — a escolha é do cliente, com “decidir depois/testar grátis” como opção neutra. O termo de adesão não abre sozinho antes do site ser visto: nas páginas públicas ele só aparece no fluxo de aceite, e dentro do sistema instalado/logado.

## Grupo LcAdvisory

Este ERP é o **LcA-ERP**, produto original da **LcAdvisory** — sistema multinegócio (várias empresas no mesmo sistema, cada uma isolada, com participação no piloto grátis pelo cadastro público em `/criar-conta.html`).

Conheça também o **[EDRAS 360°](https://sistemaedras.onrender.com/site)**, a plataforma de consultoria empresarial da LcAdvisory: diagnóstico 360°, defesa e avaliação de crédito, sucessão patrimonial e planejamento fiscal. ERP e EDRAS 360° são produtos irmãos do Grupo LcAdvisory e se complementam — o ERP cuida da operação do dia a dia; o EDRAS 360°, da visão estratégica e do crédito da empresa.

**Ecossistema LcAdvisory:** o LcA-ERP faz parte de um ecossistema, não é um sistema isolado. Ligado ao EDRAS 360, o resumo da operação da empresa — financeiro, estoque, vendas e clientes, **só com autorização dela** — alimenta a avaliação de crédito. Gestão e crédito conversando: a empresa organiza a casa no ERP e ganha força para vender a prazo e negociar com o banco. E a base disso é o **projeto piloto Assados Nobre** (ver o topo deste README): o sistema nasceu e foi validado no dia a dia de uma operação real — caixa, estoque, pedidos da loja, equipe e financeiro —, com as regras nascendo de vender de verdade, antes de abrir para outras empresas.

> **Importante para compradores:** o painel contém módulos em diferentes estágios de implementação. Algumas telas e integrações podem ser demonstrativas ou depender de configuração e desenvolvimento adicional. Confira a seção [Escopo e integrações](#escopo-e-integrações) antes de contratar ou colocar o sistema em produção.

## Como a plataforma se organiza

### Empresas, matriz e filiais

- Cadastro público cria a empresa, a matriz, os cargos padrão e o usuário administrador, participando do **piloto grátis** (sem cartão).
- Cada empresa tem usuários, produtos, clientes, funcionários, unidades, configurações e loja próprios.
- O isolamento é feito no servidor por `empresa_id`; configurações e controles sensíveis usam chaves compostas por empresa.
- Matriz e administrador total podem ver todas as filiais e o consolidado da própria empresa.
- Funcionário de filial vê somente a própria unidade, salvo liberação expressa de outras filiais pelo administrador.
- Permissões podem ser ajustadas por perfil e por funcionário.
- **CRM para a equipe de vendas:** vendedor, supervisor e gerente enxergam **Clientes — CRM**, **CRM / Contatos** e **CRM — leads** em todos os segmentos (o ADM de cada empresa pode ligar/desligar pelos perfis de permissão); caixa/atendente não veem CRM.
- **Isolamento e identidade:** a identidade exibida (nome, logo, segmento, categorias) é a da empresa da sessão — empresa sem logo própria mostra a marca neutra **LcA-ERP** no topo, login e aba do navegador; o logo de uma empresa nunca aparece em outra. Sessão sem empresa válida não cai nos dados de outra empresa. O login pede **empresa (nome ou código), matrícula e senha** para todo mundo, sem listar, autocompletar nem revelar empresas cadastradas; erro é genérico. Matrícula repetida em empresas diferentes continua permitida e entra só na empresa digitada. O ADM master digita a empresa que quer visitar e pode trocar depois, já autenticado no painel. Diretoria de grupo/parceiros digitam o nome do grupo ou da própria empresa.
- **Cadastro de empresa com confirmação:** ao criar conta, a tela mostra “Conta criada com sucesso!” com empresa, matrícula e período grátis; se a confirmação demorar, ela verifica automaticamente por até 30 segundos antes de qualquer aviso de não confirmado — sucesso real não é reportado como falha.

### Loja online por empresa

- A Casa de Assados permanece em `/loja`.
- Cada nova empresa recebe uma loja em `/loja/<nome>-<id>`.
- Catálogo, pedidos, consulta de pedido, clientes/fidelidade, avaliações e identidade pública são separados por empresa.
- O título e as informações de compartilhamento da vitrine já nascem com o nome da empresa dona da loja.

### Segmentos

O administrador pode escolher e publicar o segmento da empresa, a logo e as categorias-base. O menu passa a destacar os módulos do segmento. Sem segmento publicado, o comportamento atual da empresa é preservado — **regra permanente do produto: o que já funciona para o cliente atual não quebra; o comportamento só muda quando um segmento diferente é escolhido e publicado.**

Estado honesto de cada segmento (verificação ao vivo em 2026-12-12):

- **Restaurante — o mais completo:** comandas por mesa **com itens lançados direto na comanda** (produto, quantidade e valor), pedidos do site, ficha técnica e produção. Lacunas são refinamento (taxa de serviço, tela de cozinha em tempo real).
- **Açougue — funciona com lacunas:** preço por kg e peso manual no PDV. Falta validade dos cortes e rendimento/desossa.
- **Farmácia — funciona com lacunas:** lote, validade, alerta de vencimento e baixa FEFO automática na venda (pula lote vencido; estorno devolve aos lotes).
- **Vestuário — funciona com lacunas:** grade de tamanhos/cores com baixa automática da variação escolhida no PDV (estorno devolve).
- **Mercado/mercearia — funciona com lacunas:** PDV e categorias de gôndola; validade de perecível ainda não liberada para o segmento.
- **Eletrônicos:** garantia por venda, número de série e prazo configurável.
- **Autopeças — pronto para venda:** aplicação veicular por peça (montadora, modelo, ano inicial/final e motor), código do fabricante e códigos alternativos/equivalentes, busca de balcão por código/aplicação/nome/SKU na tela de Produtos e no PDV, garantia por venda com série/lote e prazo de 1 a 60 meses (mesmo módulo de eletrônicos) e OS de mecânica com veículo, placa e cliente. Limites: aplicação é cadastro manual (sem catálogo de montadoras importado) e a garantia é registrada após a venda, na tela de Vendas.

- **Segurança Corporativa — segmento avançado (plano Completo):** selecionável já no cadastro público (`/criar-conta.html`, campo “Segmento da empresa”) e em Configurações → Segmento. Grupo próprio no menu com 19 módulos — unidades ativas, bases, viaturas/motos/escolta, estado das unidades online, acompanhamento online (acionar/desativar unidade), integração por unidade (equipamentos), contrassenha e palavras de pânico, pânicos acionados, e-mail e senhas de clientes (senha só como hash, nunca exibida), itinerários de ronda fixa/temporário/de precauções, reclamações e ordens de serviço de suporte/campo (visita técnica, visita comercial, instalação, troca e recolhimento de equipamento, suporte remoto) — e a aba única **“Segurança Corporativa — tudo em uma aba”**, com os mesmos módulos em 5 seções (Operação; Segurança e pânico; Rondas; Atendimento; Suporte e campo), sem duplicar dados. Cargos do segmento: Vigilante, Líder de posto, Supervisor de segurança e Coordenador operacional. Os dados do segmento ficam gravados no banco (Supabase), isolados por empresa — recarregar ou trocar de aparelho mantém tudo.
  - **Equipamentos por unidade:** cadastro por tipo (central de alarme e sensores, câmera IP/DVR/NVR/câmera corporal, fechadura/biometria/cartão/portão/catraca/interfone, GPS de viatura/moto, bastão de ronda, rádio, nobreak, roteador, cerca elétrica e “Outro”), com unidade vinculada, marca/modelo, endereço de conexão, porta, usuário, status online/offline e última comunicação. São **campos de conexão prontos**: a comunicação de verdade com cada equipamento depende de API/acesso do fabricante.
  - **Ver câmera:** em Câmera IP/DVR, o botão exibe imagem de verdade quando há **URL de visualização** snapshot JPEG (atualiza a cada 2 segundos) ou HLS `.m3u8` (quando o navegador suporta), com exemplos de ajuda Intelbras/Dahua e Hikvision e orientação de usuário somente-leitura, sem senha na URL. Imagem que carrega marca o equipamento online e atualiza a última comunicação; falha mostra erro limpo no idioma escolhido. **Limites honestos:** navegador não toca **RTSP** direto (a tela explica e indica snapshot HTTP ou gateway HLS) e câmeras/centrais de nuvem fechada do fabricante (ex.: Realme/Realme Link, Verisure) não entregam imagem fora do aplicativo — ficam como cadastro/controle, sem fingir conexão.
  - **Tela viva:** as telas do segmento buscam os dados do banco a cada 8 segundos e redesenham quando algo muda — status, última comunicação, pânico e acionamento feitos em outro aparelho aparecem sem F5, sem apagar formulário em digitação. Sem conexão, a tela avisa que os dados podem estar desatualizados, sem afirmar “online” sem confirmação. Status de equipamento sem imagem continua sendo o cadastrado/acionado até existir integração/heartbeat real do fabricante.

## Grupos de empresas e diretoria

Empresas podem formar um grupo econômico sem perder o isolamento operacional:

- O administrador de uma empresa cria o grupo e recebe um código de convite.
- Outra empresa só entra quando o administrador dela informa o código e confirma expressamente a entrada. O opt-in fica registrado.
- A empresa pode sair do grupo; ao sair, a diretoria perde imediatamente a visão sobre ela.
- Cada empresa pode ter uma região dentro do grupo.
- A diretoria tem login próprio, na mesma tela de acesso, com os papéis de **diretor do grupo**, **diretor regional**, **CEO**, **vice-presidente**, **CFO** e **conselheiro**.
- Diretor regional enxerga somente as empresas da própria região. CEO, vice-presidente, CFO, conselheiro e diretor do grupo enxergam o consolidado do grupo.
- A visão da diretoria é **somente leitura**: ela não opera dentro das empresas nem grava dados operacionais.
- O consolidado mostra empresas, regiões, unidades, funcionários, vendas do período, contas abertas, produtos, clientes, comparativo entre empresas e subtotais por região.
- O painel do grupo traz a foto de cada empresa com semáforo financeiro (sem dados, déficit, atenção ou superávit), resultado e margem do período, contas abertas e vencidas, quem está online agora e o **valor da marca estimado** de cada empresa — estimativa interna calculada dos dados reais, com a fórmula exibida no cartão e histórico diário com variação.
- **Prestação de contas mensal:** o administrador de cada empresa envia a prestação do mês com resumo gerado dos dados reais; a diretoria vê as pendentes e registra a vista. Prestação enviada não se edita — só o diretor do grupo pode reabrir, com auditoria.
- A faixa de mercado do painel — dólar, PTAX, Ibovespa e maiores altas e quedas — é visível somente para **CEO e vice-presidente**.
- **Meeting por nível:** o CEO vê e pode chamar qualquer pessoa do grupo (funcionários de todas as empresas e a diretoria); o restante da diretoria conversa somente com a diretoria/gestão do grupo; o funcionário continua vendo apenas a própria empresa e pode receber e responder ao CEO.

## Recursos do sistema

- **Operação e vendas:** dashboard, caixa/PDV, comandas por mesa, pedidos/encomendas, eventos e vendas.
- **Produtos e produção:** catálogo, estoque total e por unidade, insumos, receitas, fichas técnicas, controle de produção e ordens.
- **Financeiro:** contas a pagar e receber, tesouraria e bancos, fluxo de caixa, remessas, relatórios e baixa autenticada pelo caixa.
- **Pessoas e unidades:** funcionários, cargos e salários, permissões, ponto eletrônico, férias, documentos de RH e folha de pagamento com INSS, IRRF e FGTS.
- **Relacionamento:** clientes, fidelidade, CRM, chamados e checklists.
- **Comunicação interna:** meeting com reuniões, mensagens, recados para usuários offline e presença.
- **Administração:** matriz/filiais, auditoria, segurança de acesso, suporte e backups.
- **Recuperação de senha:** solicitação pública por empresa, aprovação pelo administrador da própria empresa, senha temporária de uso único e troca obrigatória no acesso seguinte.
- **Verificação em 2 etapas (2FA):** cada usuário/ADM ativa na própria conta (Gestão → Verificação em 2 etapas) com app autenticador (QR/chave manual), código por e-mail quando há SMTP no servidor (sem SMTP, indisponível com motivo — nunca finge envio) e códigos de recuperação de uso único mostrados uma vez. Com 2FA ativa, a senha correta não cria sessão: a sessão só nasce depois do código certo (5 tentativas, bloqueio temporário de 15 min). O ADM pode exigir dos funcionários com prazo; vencido o prazo, quem não ativou fica restrito à tela de ativação até ativar. Quem não ativou e não está sob exigência entra como sempre. Guia: [docs/DOIS_FATORES.md](docs/DOIS_FATORES.md).

A disponibilidade de cada módulo depende das migrações aplicadas no Supabase e do estágio de implementação da funcionalidade.

### Qualidade e honestidade das telas

- Validação no servidor nos cadastros principais: campo vazio, valor negativo ou absurdo, data impossível, documento inválido e duplicados são recusados com mensagem em português nomeando o campo — nada grava em recusa.
- Idempotência nas criações: clique duplo ou repetição após queda de conexão devolve o registro já criado, sem duplicar. SKU é único por empresa e só existe uma comanda aberta por mesa.
- Nenhuma tela mostra sucesso sem confirmação do servidor. Os itens locais foram retirados do menu em 2026-12-14: só ficam as telas oficiais ligadas ao servidor (folha e auditoria inclusive).
- Nenhuma página exibe número fictício como se fosse real; recurso que ainda não existe avisa em vez de fingir sucesso.

### Operação por voz

Botão de microfone no painel (Web Speech do navegador, com comando digitado como alternativa): abrir telas, achar filial por nome/cidade/código, buscar produto/cliente, ler resumo, ver pontuação e fazer comunicado às filiais com prévia e confirmação. A voz confirma o comando antes de executar (“Confirmado, vou verificar a pontuação”), fala pausadamente e sempre diz de que é e qual é o valor (“o score é 100 de 100”, “289 reais e 90 centavos”), nunca número solto. Áudio não é gravado nem enviado ao nosso servidor.

### Idiomas

Português é o padrão e permanece idêntico. Inglês e espanhol têm seletor PT/EN/ES nas páginas públicas, loja, login, criar-conta e painel, com preferência salva e datas/moeda acompanhando o idioma; o dicionário cobre menu, telas principais e mensagens, e textos internos ainda sem tradução aparecem em português, sem misturar inglês técnico. Erro cru de banco/rede não vaza para a tela: vira mensagem genérica no idioma escolhido (detalhe só no log do servidor), e as mensagens de armazenamento distinguem “Salvo!”, “Confirmando o salvamento...” e “Não foi possível salvar agora...” nos três idiomas, sem afirmar sucesso quando não persistiu. Todas as telas e o seletor PT/EN/ES levam `notranslate`: o tradutor automático do Chrome não retraduz a página por cima do idioma escolhido (era isso que misturava e corrompia os textos); quem manda é o seletor.

## Instalação limpa

Além do cadastro público na plataforma, existe um caminho de implantação de uma cópia vazia para um cliente novo, com estrutura, matriz e administrador inicial — sem produtos, clientes ou senhas de demonstração. O processo tem trava para não rodar sobre a base da Casa de Assados.

- Guia: [docs/INSTALACAO_LIMPA.md](docs/INSTALACAO_LIMPA.md)
- Script: [scripts/instalacao-limpa.js](scripts/instalacao-limpa.js)

## Tecnologias

- Node.js 18 ou superior
- Express
- HTML, CSS e JavaScript
- Supabase como banco de dados em produção
- Arquivo JSON local apenas como alternativa para desenvolvimento e avaliação

## Executar localmente

Na pasta do projeto:

```bash
npm install
npm start
```

O servidor usa a porta definida em `PORT`; se ela não estiver definida, inicia na porta `10000`.

O modo sem Supabase usa armazenamento local e pode criar dados de demonstração. Ele serve apenas para desenvolvimento e avaliação. **Não use credenciais de demonstração em produção**; defina senhas individuais e fortes para cada usuário.

## Configuração do ambiente

Configure as variáveis no ambiente de execução, como o Render, ou em um arquivo `.env` local que não seja versionado.

| Variável | Finalidade |
| --- | --- |
| `SUPABASE_URL` | URL do projeto Supabase |
| `SUPABASE_KEY` | Chave privada usada pelo backend; nunca exponha no navegador |
| `ADMIN_EMAIL` | Endereço para notificações administrativas |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Configuração do envio de e-mail |
| `ADMIN_RECOVERY_TOKEN` | Token para operação administrativa de redefinição de senha |
| `BACKUP_ADMIN_TOKEN` | Token para consultar ou solicitar backups |
| `BACKUP_ENABLED` | Ativa backups automáticos quando definido como `true` |
| `BACKUP_DIR` | Diretório de armazenamento dos backups |
| `BACKUP_STORAGE_PERSISTENT` | Declara que o destino está em armazenamento persistente |
| `BACKUP_INTERVAL_HOURS` | Intervalo entre backups automáticos |
| `BACKUP_RETENTION` | Quantidade de backups mantidos |
| `ASSINATURA_MODO` | Bloqueio por assinatura: `aviso` (padrão, nada bloqueia), `suave` (recusa escrita nova) ou `total` (usuário comum 402, ADM restrito para pagar/exportar) |
| `ASSINATURA_PIX_CHAVE`, `ASSINATURA_PIX_NOME`, `ASSINATURA_PIX_INSTRUCOES` | Chave Pix manual da plataforma mostrada na tela Assinatura |
| `PLATAFORMA_ADMIN_MATRICULAS` | Matrículas (separadas por vírgula) com acesso à tela Empresas e Assinaturas; `ADMIN_EMAIL` também libera |
| `PONTE_EDRAS_SECRET` | Segredo compartilhado da ponte com o EDRAS 360° (o mesmo valor nos dois servidores); sem ele, a ponte responde 503 e nada é lido |
| `DOIS_FATORES_CHAVE` | Opcional: chave dedicada para cifrar os segredos TOTP da verificação em 2 etapas (AES-256-GCM). Sem ela, usa a `SUPABASE_KEY` do servidor. Não troque depois que usuários ativarem |

Use tokens aleatórios, fortes e diferentes para `ADMIN_RECOVERY_TOKEN` e `BACKUP_ADMIN_TOKEN`. Não coloque chaves, senhas ou tokens no código do navegador, no Git ou em documentação pública.

## Supabase e migrações

As migrações ficam na pasta `sql/`, numeradas. Aplique-as no SQL Editor do projeto Supabase correto, em ordem numérica e conforme o ambiente. Migrações de dados de teste devem ficar restritas a ambientes de teste.

1. [sql/01-estrutura-completa.sql](sql/01-estrutura-completa.sql) — estrutura completa inicial do ERP. Executar primeiro em uma base nova.
2. [sql/02-cargos.sql](sql/02-cargos.sql) — cargos e salários.
3. [sql/02-seguranca-backups.sql](sql/02-seguranca-backups.sql) — segurança, backups, loja online, CRM, folha, suporte e LGPD.
4. [sql/03-modulos-gestao.sql](sql/03-modulos-gestao.sql) — contabilidade, EDRAS, jurídico e auditoria.
5. [sql/04-seed-dados-teste.sql](sql/04-seed-dados-teste.sql) — dados fictícios, somente para teste.
6. [sql/06-atendimento-whatsapp.sql](sql/06-atendimento-whatsapp.sql) — atendimento e histórico de WhatsApp.
7. [sql/11-colunas-funcionarios.sql](sql/11-colunas-funcionarios.sql) — colunas complementares de funcionários.
8. [sql/12-campos-funcionario.sql](sql/12-campos-funcionario.sql) — campos cadastrais e benefícios do funcionário.
9. [sql/13-servidor-tabelas.sql](sql/13-servidor-tabelas.sql) — tabelas usadas pelo servidor, sessões e configurações.
10. [sql/14-chamadas-suporte.sql](sql/14-chamadas-suporte.sql) — chamadas de suporte remoto.
11. [sql/15-folha-pagamento.sql](sql/15-folha-pagamento.sql) — folha de pagamento e configuração.
12. [sql/16-telas.sql](sql/16-telas.sql) — chamados, protocolos e colunas das telas.
13. [sql/17-pedido-site.sql](sql/17-pedido-site.sql) — pedidos da loja e consulta pelo cliente.
14. [sql/18-novos-itens.sql](sql/18-novos-itens.sql) — remessas, auditoria, e-Social e campos de nota fiscal.
15. [sql/19-dados-teste-cargos.sql](sql/19-dados-teste-cargos.sql) — dados de teste de cargos, somente para teste.
16. [sql/20-painel-usuario-atalhos.sql](sql/20-painel-usuario-atalhos.sql) — atalhos escolhidos pelo usuário no painel.
17. [sql/21-meeting-ponto.sql](sql/21-meeting-ponto.sql) — meeting, presença, mensagens e ponto.
18. [sql/22-multinegocio-fundacao.sql](sql/22-multinegocio-fundacao.sql) — fundação multinegócios e isolamento por empresa.
19. [sql/23-multinegocio-chaves.sql](sql/23-multinegocio-chaves.sql) — chaves compostas por empresa. **Pendência de produção:** rode este arquivo no SQL Editor do Supabase **do ERP** (idempotente); até rodar, gravação de configuração de empresa diferente da empresa 1 pode responder erro limpo (503) em vez de sobrescrever outra empresa — comportamento seguro intencional.
20. [sql/25-grupos.sql](sql/25-grupos.sql) — grupos de empresas, regiões e diretoria.
21. [sql/26-vice-presidente.sql](sql/26-vice-presidente.sql) — papel de vice-presidente na diretoria.
22. [sql/27-suporte-empresa.sql](sql/27-suporte-empresa.sql) — suporte e descontos de parceiros por empresa.
23. [sql/28-valor-marca-historico.sql](sql/28-valor-marca-historico.sql) — histórico do valor da marca e prestação de contas do grupo.
24. [sql/29-sku-unico-empresa.sql](sql/29-sku-unico-empresa.sql) — SKU único por empresa.
25. [sql/30-configuracoes-id-config.sql](sql/30-configuracoes-id-config.sql) — sequence/default do `id_config` de `configuracoes_sistema` (o código já funciona antes dela).
26. [sql/31-fila-persistencia-uuid-fidelidade.sql](sql/31-fila-persistencia-uuid-fidelidade.sql) — fila de persistência e fidelidade por UUID.
27. [sql/32-colunas-venda-estoque.sql](sql/32-colunas-venda-estoque.sql) — colunas extras de venda/estoque (opcional; o código já funciona antes dela).
28. [sql/33-assinatura.sql](sql/33-assinatura.sql) — cobrança recorrente: colunas `empresas.assinatura_*` e tabela `pagamentos_assinatura` (o código já funciona antes dela, via `configuracoes_sistema`).

### Persistência confirmada e instância única

Desde 2026-12-12 a escrita só responde sucesso depois de confirmada no Supabase (ou erro 503 claro, com retry seguro pela chave de idempotência): o motor em `persistencia.js` grava só os registros alterados, apaga de verdade os excluídos e retenta com backoff sem desistir em silêncio. Ficam assíncronos, com a mesma fila de retry: login/logout, presença, acesso/evento do site, webhook/chat do bot e criação de backup.

**Limite restante: rode UMA instância do servidor.** O estado de trabalho continua sendo a memória de um processo até o redesenho transacional completo. Desde 2026-12-12 as tabelas críticas (caixa, tesouraria, contas, estoque, vendas, comandas, empresas, unidades, produtos, clientes, fornecedores, funcionários e configurações — incluindo grade/lotes, configurações por empresa e camadas do grupo) têm trava contra foto velha: antes de gravar, a fila relê o registro no banco e faz merge em 3 vias; campo alterado pelos dois lados não é sobrescrito — a escrita responde 503 claro e a tela adota a versão atual. Edição simultânea na API responde 409 por `versao_registro` (cadastros, caixa, tesouraria, conta, estoque, configurações) e diretor/prestação do grupo usam CAS por `atualizado_em`. O heartbeat relê o banco a cada 60s: deploy sobreposto só avisa no log; segunda instância por 3+ minutos é confirmada em `GET /api/status` (campos `instancia` e `persistencia.conflitos_foto_velha`) e, com `INSTANCIA_UNICA_ESTRITA=1`, recusa escritas com 503. Detalhes, limites e o desenho/esforço do redesenho completo: [docs/INSTANCIA_UNICA_E_CONFLITOS.md](docs/INSTANCIA_UNICA_E_CONFLITOS.md).

Depois de aplicar a `sql/25-grupos.sql` em um serviço que já estava rodando, reinicie o serviço para o servidor reconhecer as tabelas de grupo. Valide migrações primeiro em ambiente de teste e confirme que está no projeto Supabase correto antes de executar qualquer arquivo.

## Segurança e recuperação de acesso

- Senhas são armazenadas com hash `scrypt`.
- O login tem limite de tentativas e bloqueio temporário.
- Verificação em 2 etapas opcional por usuário (TOTP/e-mail/recuperação), com exigência do ADM por empresa e prazo; segredo TOTP cifrado, códigos de recuperação só como hash, auditoria de ativação/falhas/recuperação/exigência. Detalhes e limites: [docs/DOIS_FATORES.md](docs/DOIS_FATORES.md).
- A recuperação de senha é separada por empresa: o pedido só aparece para o administrador da empresa do funcionário.
- A senha temporária é de uso único e exige troca no acesso seguinte.
- A diretoria de grupo tem sessão própria e acesso somente leitura ao consolidado; APIs operacionais das empresas são bloqueadas para ela.
- Tokens administrativos devem ser usados somente pelo servidor ou por ferramenta administrativa segura, nunca pelo HTML público.

> Antes de uma implantação comercial, faça uma revisão de segurança completa, incluindo autenticação e autorização de todas as rotas, gestão de sessão, permissões, proteção de dados pessoais e adequação à LGPD. A existência de recursos de segurança no código não substitui auditoria ou configuração segura.

## Backups

Quando habilitados, os backups são arquivos compactados `.json.gz`. Para usar armazenamento persistente no Render, crie um Persistent Disk e configure, por exemplo, `BACKUP_DIR=/var/data/backups` e `BACKUP_STORAGE_PERSISTENT=true`.

Rotas administrativas disponíveis:

- `GET /api/admin/backups` — consultar o estado e a lista de backups
- `POST /api/admin/backups/criar` — solicitar um backup manual

As duas rotas exigem o cabeçalho `x-backup-admin-token`. Teste periodicamente a restauração em ambiente separado; criar backups não garante, por si só, que a restauração funcionará.

## Deploy

O projeto roda como serviço Node.js no Render:

1. O código fica no repositório `leandrocanuto2012-netizen/assados`, branch `main`.
2. O serviço web usa o comando de início `npm start`.
3. Configure as variáveis de ambiente no painel do Render.
4. Configure o Supabase e aplique as migrações necessárias.
5. Se habilitar backups locais, configure armazenamento persistente.
6. Valide login, permissões, isolamento entre empresas, operações críticas, e-mail e restauração de backup em ambiente de teste.

Cada push na `main` publica uma nova versão no Render. O modo com JSON local é apenas para desenvolvimento e avaliação, não uma estratégia de produção.

## Piloto grátis e planos

O cadastro público é a participação no **piloto grátis** (sem cartão), ligada ao estado da assinatura — nas superfícies públicas a chamada é **“Participe do piloto grátis”**, sem promessa de prazo no anúncio. Planos por empresa: **Essencial** (empresa única, módulos essenciais e loja online) e **Completo** (filiais, segmentos avançados — vestuário/farmácia/eletrônicos/autopeças — e grupo de empresas/diretoria). **Sem preços nas superfícies públicas no momento** (decisão de 2026-12-15): site, criar-conta, termo e este README não exibem valores de plano/mensalidade — o plano é **definido com a equipe**, nenhum vem pré-marcado e o piloto grátis continua sem cartão. A regra de cobrança interna e os planos cadastrados não mudam com isso. Limites são suaves e só recusam criação nova fora do plano, com mensagem clara; empresa sem plano definido não perde nada.

Pagamento **via Pix manual**: a tela Assinatura (ADM da empresa) mostra valor e chave da plataforma (`ASSINATURA_PIX_*`), a empresa registra o comprovante e a plataforma confirma na tela Empresas e Assinaturas (allowlist `PLATAFORMA_ADMIN_MATRICULAS` e/ou `ADMIN_EMAIL`), estendendo o vencimento por um mês com auditoria. Carência de 7 dias após o vencimento.

O bloqueio é por ambiente e **começa desligado**: `ASSINATURA_MODO=aviso` (padrão — só banner/tela, ninguém bloqueado), `suave` (empresa bloqueada lê, mas escrita nova recebe 402) ou `total` (usuário comum recebe 402 e o ADM entra em sessão restrita para pagar/exportar). A empresa 1 (Casa de Assados) é **sempre isenta**, em qualquer modo.

## Ponte autorizada com o EDRAS 360°

Com autorização explícita do ADM de cada empresa, o EDRAS 360° lê um **resumo agregado** dela para diagnóstico: faturamento (mês atual, mês anterior e 90 dias), resultado/margem de 90 dias (vendas − contas a pagar baixadas), contas a receber/pagar abertas e vencidas (receber + pagar), estoque (itens com saldo, valor a custo e abaixo do mínimo), vendas/ticket médio de 90 dias, quantidade de clientes ativos e o bloco **`pessoas`** (agregados de RH do Recrutamento: vagas publicadas/abertas/não preenchidas, candidatos em processo e por etapa, banco de talentos e contratações — só contagens). **Sem senhas e sem dados pessoais** de clientes, funcionários ou candidatos; campo sem dado é `0` (soma/contagem) ou `null` (margem/ticket sem denominador), nunca inventado.

Como funciona:

- **Opt-in por empresa:** na tela **Assinatura** do painel, cartão “EDRAS 360° — diagnóstico autorizado”, o ADM autoriza/revoga com confirmação do que é compartilhado. Fica registrado quem (matrícula/nome) e quando, com histórico de mudanças; **revogar vale na hora**. Empresa sem opt-in (inclusive a Casa de Assados) não compartilha nada.
- **Leitura do EDRAS:** `GET /api/ponte-edras/diagnostico?empresa_id=<id>` com header `X-Ponte-Secret` igual à variável `PONTE_EDRAS_SECRET` (mesmo valor configurado nos dois servidores; comparação em tempo constante). Sem a variável → `503 Ponte EDRAS não configurada`; segredo errado/ausente → `401`; empresa sem opt-in ou revogado → `403 Empresa não autorizou o EDRAS 360°`; autorizado → `200` com o resumo escopado só naquela empresa.
- **Bloco `pessoas` (RH, só agregados):** `vagas_publicadas_qtd`, `vagas_abertas_qtd` (publicada e prazo não vencido), `vagas_nao_preenchidas_qtd` (abertas sem candidato contratado naquela vaga), `candidatos_em_processo_qtd`, `candidatos_por_etapa` (só em processo, por `etapa_id`), `banco_talentos_qtd` e `contratacoes_qtd` — nenhum nome/e-mail/documento de candidato. `melhor_empresa_para_trabalhar` vai `{ enps: null, respostas_qtd: 0, fonte: null, sem_dados: true }` enquanto não houver pesquisa de clima/eNPS no ERP (índice nunca inventado). Empresa sem recrutamento registrado responde zeros reais; sem fonte de recrutamento no cálculo, `pessoas` é `null`. Sem opt-in, a rota continua `403` sem ler nada. Dentro dele, `pessoas.agp` traz os agregados da **Avaliação de Pessoas (AGP)**: `{ sem_dados, media_geral (1–5 ou null), distribuicao {"1".."5"} por arredondamento da nota geral, avaliados, periodo_inicio, periodo_fim }`, calculados da avaliação mais recente por funcionário no período mais recente — nenhum nome/matrícula/e-mail; sem avaliação, `sem_dados: true`, média `null` e distribuição zerada. Também dentro dele, `pessoas.lideranca` traz os agregados da **avaliação sigilosa de supervisores/líderes**: `{ media (1–5 ou null), avaliados, respostas, periodo: { inicio, fim } ou null }`, do período mais recente — nenhum nome/matrícula/autor/ressalva; sem solicitação, média `null`, contagens zeradas e `periodo: null`.
- **Selo do ecossistema no painel:** no topo de todas as telas do cliente, selo verde **“LcA Dash AI — ecossistema ligado”** quando a empresa logada autorizou a ponte, a assinatura não está vencida/bloqueada e a ponte está configurada no servidor; selo vermelho **“LcA ERP — ecossistema desligado”** sem opt-in, revogado, vencido/bloqueado ou sem segredo da ponte. O estado vem do servidor (`GET /api/ponte-edras/ecossistema`, qualquer usuário logado da empresa: booleanos/motivo + bloco `plano`), atualiza ao autorizar/revogar, ao voltar para a aba e a cada 60s; erro de comunicação esconde o selo em vez de segurar um verde velho. Textos em PT/EN/ES.
- **Plano junto ao selo:** na mesma pílula, ao lado do selo, o plano da empresa logada com situação e expiração reais (bloco `plano` da rota: `nome`, `situacao`, `expira_em`, `dias_restantes` — mapeado do estado da assinatura em `assinatura.js:resumoPlanoSelo`; **sem valores**, como nas demais superfícies no momento). Texto exibido por situação: ativa com vencimento **“Essencial · ativo · vence 12/01/2027”** (idem Completo); trial sem plano escolhido **“Trial · expira 12/01/2027”** e com plano escolhido **“Completo · trial · expira 12/01/2027”**; vencida **“Essencial · vencido · venceu 08/12/2026”**; bloqueada **“Essencial · bloqueado · venceu 01/11/2026”** (trial vencido/bloqueado sem plano: **“Trial · vencido/bloqueado · expirou <data>”**); isenta (empresa 1/Casa de Assados) **“Isenta · sem vencimento”**; sem plano **“Sem plano”**; plano ativo sem vencimento registrado **“Essencial · ativo · sem vencimento”**. Isenta e sem plano vêm sem data — nunca vencimento inventado; nenhum valor de plano aparece no selo nem no `title`/`aria-label` (sem preços no momento). Não existe estado “cancelado” no núcleo de assinatura: carência esgotada é **bloqueado**. No celular o sufixo “— ecossistema ligado/desligado” some e o plano continua legível na pílula.
- **Estado mínimo para o selo do EDRAS:** `GET /api/ponte-edras/estado?empresa_id=<id>` com o mesmo header `X-Ponte-Secret` responde **só** `{ "autorizado": true|false, "autorizado_em": "<ISO|null>" }`, conforme o opt-in (a assinatura de cada lado entra no selo de cada sistema). Sem a variável → `503`; segredo errado/ausente → `401` (conferido antes de olhar a empresa — quem não tem o segredo não confirma existência); `empresa_id` inválido → `400`; empresa inexistente → `404` (só com segredo válido). **Contrato do selo:** verde só com `200` + `autorizado: true` (e assinatura em dia); qualquer erro/`false` é vermelho — nunca verde por falha de comunicação.
- **Movimentações do dia (linha do tempo):** `GET /api/ponte-edras/movimentacoes?empresa_id=<id>&data=AAAA-MM-DD` (sem `data`, hoje em São Paulo) com o mesmo header `X-Ponte-Secret` e o mesmo opt-in: sem a variável → `503`; segredo errado/ausente → `401`; `empresa_id`/`data` inválidos → `400`; sem opt-in ou revogado → `403`; autorizado → `200` com `{ sucesso, empresa: { id, nome }, data, fuso: "America/Sao_Paulo", total, movimentacoes: [{ quando (ISO), hora (HH:MM de São Paulo), pessoa, modulo, acao, descricao, valor (número ou null) }], fontes }`, ordenado por hora, limite de 1000. Monta só de **registros reais daquele dia** daquela empresa — vendas, movimentos e abertura/fechamento de caixa, estoque, contas lançadas/baixadas, marcações de ponto, comandas, ordens de serviço, pedidos da loja, atividades de CRM, exclusões auditadas, checklists, devoluções e remessas (as tabelas vão declaradas em `fontes`). `pessoa` é o funcionário responsável do registro quando ele existe, senão “—”. **Sem senhas e sem documento/contato de cliente**; movimentação sem registro não é inventada.
- **Auditoria:** cada leitura com segredo válido — diagnóstico, movimentações e estado do selo (lida ou recusada) — fica registrada (quando + resultado) e visível ao ADM no cartão; autorizar/revogar grava histórico (quem/quando). Tentativa sem segredo ou com segredo errado não grava.
- **Ativação:** gere um segredo forte, configure `PONTE_EDRAS_SECRET` com o mesmo valor no serviço do LcA-ERP e no do EDRAS 360° (nunca no Git nem no navegador) e reinicie/republique. O estado da autorização vive em `configuracoes_sistema` (chave `ponte_edras_estado`, JSON por empresa) e sobrevive a restart sem migração SQL.
- **Estado em produção (2026-12-13):** ponte provada ponta a ponta com empresa fictícia — opt-in registrado, diagnóstico gerado no EDRAS com os dados reais do ERP, revogação cortando a leitura na hora (403). Teste integrado dos dois sistemas: 60/60 (feliz, vazio, erros e conferência de mesa).

## Conector para IAs e ferramentas

Na tela **Gestão → Integrações / Conector IA** (ADM da empresa e funcionário liberado por ele), o ADM cria **conectores nomeados** com **chave de API própria da empresa** e **escopos somente leitura** para IAs, planilhas, BI e relatórios externos lerem dados **agregados** da própria empresa: `resumo_financeiro` (faturamento, resultado/margem, clientes ativos em quantidade), `vendas` (quantidade, ticket médio, faturamento por período), `estoque` (itens, valor, produtos abaixo do mínimo) e `contas` (abertas, vencidas e a vencer, agregados sem nomes). **Sem senhas, sem dados pessoais, nunca outra empresa** (a empresa vem da chave) e sem nenhuma escrita.

- **Chave mostrada uma vez:** formato `lca_<id>_<segredo>`, exibida só na criação; no banco fica apenas o **hash SHA-256** (comparação em tempo constante), nunca a chave em texto puro nem em log/auditoria. Sem chave global da plataforma e sem variável de ambiente nova: o estado vive em `configuracoes_sistema` (chave `conector_ia_estado`, JSON por empresa), sem migração SQL e sobrevivendo a restart. Empresa sem conector (inclusive a Casa de Assados) não compartilha nada.
- **Lista e revogação:** a tela lista cada conector (nome dado pelo ADM, escopos, criado em/por, último uso, estado) com **Revogar** individual e **Revogar TODOS** — efeito **imediato** (a próxima chamada recebe `401`), inclusive com a assinatura bloqueada. Até 10 conectores ativos por empresa.
- **Acesso por funcionário:** o ADM libera funcionários um a um na mesma tela, escolhendo o que cada um pode fazer — **gerar chaves**, **usar/ler**, **revogar** os conectores dele e/ou **revogar TODOS** — e o **teto de escopos** que ele pode conceder/usar (acima do teto, `403`). Sem liberação, o funcionário não vê o menu nem a tela e recebe `403` nas rotas de gestão; a checagem é no servidor a cada chamada, então liberar/alterar/revogar vale na hora, sessão aberta inclusive. Funcionário liberado vê só os conectores vinculados a ele (o ADM também pode criar chave já vinculada a um funcionário liberado, dentro do teto dele). **Revogar a liberação do funcionário revoga junto todas as chaves vinculadas a ele** (`401` imediato) — chave que ele gerou ou conhecia não sobrevive à saída dele; chaves do ADM e de colegas não são afetadas. Liberar/alterar/revogar funcionário entra na auditoria (quem, quando, sobre quem).
- **API:** `GET /api/conector/v1/quem-sou` (qualquer chave válida), `/resumo`, `/vendas`, `/estoque` e `/contas`, com header `X-Api-Key: SUA_CHAVE` ou `Authorization: Bearer SUA_CHAVE`. Sem chave/inválida/revogada → `401`; chave válida sem o escopo do endpoint → `403`; limite de 120 chamadas/minuto por chave → `429`. Contrato OpenAPI público (sem dados) em `GET /api/conector/v1/openapi.json`; guia completo em [docs/CONECTOR_IA.md](docs/CONECTOR_IA.md).
- **Auditoria visível ao ADM:** criação, revogação (uma/todas, quem e quando) e cada uso da chave (quando, endpoint, escopo, sucesso/recusa) ficam registrados na tela — sem registrar a chave. Chave desconhecida recebe `401` sem gravar (não há empresa a quem atribuir).
- **Estado em produção (2026-12-13):** conector provado ao vivo na empresa fictícia 2 — criar 2 chaves, ler com escopo, `403` sem escopo, `401` sem chave, revogar uma (a outra segue), revogar todos (nenhuma funciona), funcionário sem liberação `403`, liberado gerando/lendo dentro do teto, acima do teto `403`, revogar o funcionário cortando na hora e revogando a chave dele, auditoria conferida e nenhuma chave/liberação ativa ao final. Webhooks provados ao vivo na mesma empresa com destino de teste controlado: SSRF recusado no cadastro (http, localhost, IP privado, metadata), teste entregue com HMAC conferido no receptor (adulterado falha), retry após HTTP 500 entregando na tentativa seguinte, evento real da ponte entregue, revogar cortando as entregas e nenhum webhook ativo ao final. Canários: `/api/status` 95/95 com fila limpa, preços no `/erp`, loja, ponte `401` sem segredo, selo do ecossistema e idiomas.
- **Webhooks de eventos:** na mesma tela, o ADM (ou funcionário com a permissão **gerenciar webhooks**) cadastra nome, **URL HTTPS pública** e eventos assinados — só os que disparam de verdade: `venda_realizada` (caixa concluiu), `novo_pedido_loja`, `assinatura_vencendo`/`assinatura_vencida`, `conta_vencida` e `estoque_minimo` (resumos com dedupe, varredura de 6 em 6 horas + botão verificar), `ponte_edras_autorizada`/`ponte_edras_revogada` e `teste`. Payload mínimo sem dado pessoal, assinado com **HMAC-SHA256** (header `X-LcA-Signature: t=<unix>,v1=<hmac de t.corpo>`); o segredo é mostrado **uma vez** e guardado só **cifrado** (AES-256-GCM com chave do ambiente `CONECTOR_WEBHOOK_CHAVE` ou a `SUPABASE_KEY` do servidor; sem material, cadastro recusado). Entrega **assíncrona persistida** com **retry/backoff** (1m/5m/30m/2h/6h, teto de 5 tentativas), estado de cada entrega na tela e **revogar um/todos** cancelando a fila pendente na hora. **Proteção SSRF:** só HTTPS:443, sem credencial embutida, localhost/IP privado/reservado/link-local/metadata recusados, DNS resolvido e todos os IPs validados a cada entrega, conexão pinada no IP validado com TLS do hostname (anti DNS-rebinding), redirect não seguido, timeout de 5s e resposta limitada a 64KB. Revogar a liberação de um funcionário revoga também os webhooks dele. Detalhes e como conferir a assinatura: [docs/CONECTOR_IA.md](docs/CONECTOR_IA.md).

## Aplicativo instalável no celular (PWA)

O LcA-ERP é um aplicativo instalável (PWA), sem loja de aplicativos:
abra https://assados.onrender.com no celular e toque em **Instalar
aplicativo** (Android/Chrome) ou em Compartilhar → Adicionar à Tela de
Início (iPhone). O ícone é o **escudo LC dourado**; o selo de
autenticidade EDRAS 360° fica no site, no diagnóstico e no termo como
carimbo. O app abre direto no login, com a sessão existente.

- Manifesto em `/manifest.webmanifest`, service worker em `/sw.js` com
  cache só de app shell/estáticos — **API e dados de empresa nunca são
  cacheados**; sem conexão, tela offline clara em português.
- **Termo de adesão na instalação**: na primeira abertura do app
  instalado aparece o termo (versão 1.0) com caixa **"Li e concordo"**
  obrigatória; sem aceite não entra no app. O aceite é registrado
  (quem/quando/versão) quando o usuário está logado, via
  `POST /api/termo-adesao/aceite`; mudança de versão pede novo aceite.
  No navegador comum nada muda para o cliente atual. Termo acessível em
  `/termo-adesao.html`.

## Estrutura do repositório

```text
assados/ (LcA-ERP)
├── server-supabase.js        # servidor principal: Express + Supabase, rotas da API e páginas
├── assinatura.js             # cobrança/trial, planos, bloqueio e liberação Pix auditada
├── atendimento.js            # atendimento e bot de WhatsApp por empresa
├── avaliacao-lideranca.js    # avaliação sigilosa de supervisores/líderes pela equipe
├── avaliacao-pessoas.js      # avaliação de pessoas (AGP) do RH, nota 1–5 por critério
├── bot-vendas.js             # bot de vendas da loja
├── bot-whatsapp.js           # serviço do bot WhatsApp (fila e confirmação de envio)
├── conector-ia.js            # conector para IAs/ferramentas: chaves, escopos, webhooks, auditoria
├── dois-fatores.js           # verificação em 2 etapas no login (TOTP e recuperação)
├── edras-contabilidade-router.js  # rotas de contabilidade ligadas ao EDRAS
├── gestao-router.js          # rotas de gestão (módulos administrativos)
├── impostos-estimador.js     # estimativa de impostos
├── notificacoes.js           # notificações ao ADM: opt-in, canais, eventos e anti-spam
├── permissoes.js             # autenticação, sessões e permissões empresa/unidade/grupo
├── persistencia.js           # escrita confirmada no banco, fila com retry e exclusão real
├── ponte-edras.js            # ponte autorizada com o EDRAS 360°: diagnóstico + movimentações do dia (opt-in/LGPD)
├── pwa-icons.js              # ícones do aplicativo instalável (PWA)
├── recrutamento.js           # vagas, candidatos, testes, banco de talentos e contratação
├── server-login.js           # entrada do servidor de login
├── site.html                 # loja online (vitrine por empresa)
├── visitas.js                # contador privado de visitas às páginas públicas (sem IP/cookie)
├── admin-geral.js            # Administrador Geral da plataforma: metadados das empresas + saúde (sem dado interno)
├── testes-basicos.js         # checagens básicas rápidas
├── package.json              # dependências e scripts Node
├── README.md                 # este documento
├── SECURITY.md               # política de segurança
├── AGENTS.md                 # notas internas do repositório
├── .gitignore                # arquivos fora do versionamento
├── docs/                     # guias: cobrança, conector IA, 2 etapas, instalação limpa,
│                             #   instância única/conflitos e WhatsApp por empresa
├── middleware/
│   └── auth.js               # middleware de autenticação
├── public/                   # telas servidas ao navegador
│   ├── dashboard.html        # painel principal do ERP
│   ├── erp.html              # página comercial do LcA-ERP
│   ├── login.html            # tela de login
│   ├── criar-conta.html      # cadastro público de empresa (trial)
│   ├── vagas.html            # página pública de vagas da empresa
│   ├── candidato.html        # área do candidato
│   ├── teste-candidato.html  # teste/avaliação do candidato por link
│   ├── termo-adesao.html     # termo de adesão do aplicativo
│   ├── offline.html          # tela sem conexão do PWA
│   ├── i18n.js               # dicionário de idiomas PT/EN/ES
│   ├── voz.js                # operação por voz
│   ├── pwa.js / sw.js        # instalação do app e service worker (sem cache de dados)
│   ├── manifest.webmanifest  # manifesto do aplicativo instalável
│   ├── icons/                # ícones e logos usados nas telas
│   └── *.html                # telas contábeis/EDRAS, senhas e módulos de gestão
├── routes/                   # rotas separadas do servidor
│   ├── auditoria.js          # auditoria
│   ├── contabil.js           # contabilidade
│   ├── edras.js              # integração EDRAS
│   └── unidades.js           # matriz/filiais
├── scripts/
│   └── instalacao-limpa.js   # utilitário de instalação limpa para cliente novo
├── sql/                      # migrações numeradas do Supabase (01 a 33, rodar em ordem)
└── testes/                   # testes automatizados unitários e de API por módulo
    └── *.test.js             # assinatura, atendimento, avaliações, conector, 2 etapas,
                              #   duplicidade/vazios, grupo, i18n, notificações,
                              #   persistência, ponte, recrutamento, voz, WhatsApp etc.
```

Segredos e credenciais não ficam no repositório: vivem só nas variáveis de
ambiente do servidor (Render) e no cofre seguro.

- **Recrutamento e Seleção (vagas das empresas):** tela **Gestão → Recrutamento e Seleção** (ADM da empresa e funcionário liberado como RH pelo ADM; revogar corta na hora). O RH cria/edita/publica/despublica vagas (cargo, área, unidade/filial, tipo, salário opcional mostrar/ocultar, descrição, requisitos e prazo) na página pública da empresa `/vagas/<nome>-<id>`, ligada como **Trabalhe conosco** na loja/site da empresa — candidato vê e se candidata sem conta, com consentimento LGPD registrado, currículo em texto/arquivo e documentos (certificados; até 5 de ~500 KB, PDF/TXT/DOC/DOCX/JPG/PNG, acesso só do RH da empresa). A inscrição conclui com **validação em 2 etapas** (código de 6 dígitos ao contato; sem canal configurado — SMTP — nada é fingido: fica aguardando e o RH valida manualmente no painel). O candidato acompanha status e testes na **área do candidato** (link próprio), anexa documentos e configura notificações opt-in de novas vagas e mudança de status (desligar vale na hora; envio real só com transporte configurado, registro honesto). Processo com **etapas configuráveis** (triagem → teste → entrevista → proposta → contratado/reprovado), busca/filtro, notas do RH e histórico auditado; **testes/avaliações configuráveis** (múltipla escolha com gabarito e dissertativa, tempo, embaralhar) aplicados por **link único com prazo**, correção automática da múltipla escolha e respostas visíveis ao RH (anti-cola básico, sem promessa de infalível). **Contratado deixa de ser candidato e vira funcionário** (sai da lista de candidatos); não contratado promissor só vai ao **banco de talentos** da empresa se ele escolher (opt-in na inscrição/área do candidato, revogável por ele — revogar libera), e só fica vinculado/travado na empresa se entrar no banco ou for contratado; sem opt-in, reprovado volta ao início **liberado** para se inscrever em outras vagas. Mover para **Contratado** gera o cadastro do funcionário na mesma empresa reaproveitando os dados autorizados (matrícula `RH-…`, cargo/unidade/salário da vaga, senha temporária mostrada uma vez com troca obrigatória), com auditoria. Nova candidatura avisa o ADM pelo evento **Nova candidatura** das Notificações, quando ligado. Anti-duplicidade e cadastro vazio (2026-12-13): vaga/teste idênticos na mesma empresa são recusados com orientação (mesmo cargo com descrição/turno diferente continua permitido), candidatura repetida na mesma vaga por e-mail ou telefone não duplica, teste já aplicado e aguardando não gera segundo link, responder vazio não consome o link, documento vazio/grande/tipo proibido ou disfarçado (conteúdo conferido, não só a extensão) é recusado, código errado/expirado/reusado explica o que fazer, e ação desconhecida/edição vazia não fingem sucesso; cliente/fornecedor também conferem telefone válido e único por empresa. Estado por empresa em `configuracoes_sistema` (chave `recrutamento`), sem migração; empresa sem publicar vaga fica idêntica, e candidato pode ser excluído a pedido (LGPD).
- **Avaliação de Pessoas (AGP) para RH:** tela **Gestão → Avaliação de Pessoas (AGP)** (ADM da empresa e funcionário liberado como RH — mesma liberação do Recrutamento, revogar corta na hora). O RH configura **critérios com pesos** (padrão: produtividade, qualidade, pontualidade, trabalho em equipe e iniciativa), escolhe **período** e **funcionários** (um, vários, todos de uma unidade ou todos da empresa) e dá **nota de 1 a 5 por critério**; a **nota geral é a média ponderada pelos pesos**, com detalhe por critério. Cada critério pode ter fonte de **dado automático do período** (vendas por operador, ordens de produção concluídas, ponto/presença, tarefas concluídas — checklists/OS/CRM) calculado dos dados reais da empresa e mostrado como evidência ao lado da nota; sem registro no período ou fonte manual, o critério fica só com a nota do avaliador — o sistema nunca inventa dado nem nota. Geração **individual ou em massa**: antes de emitir, a **prévia mostra quem recebe** (nome e nota de cada um) e o **servidor recusa emissão sem confirmação explícita**; após confirmar, o relatório vai para a **área do funcionário** (tela **Minha Avaliação**, onde cada um só vê as próprias e marca como vista) com **notificação interna registrada a cada geração** — e-mail/WhatsApp externo não é fingido sem transporte configurado (registro honesto de não-enviado). **Histórico** por funcionário/período com filtro, **auditoria** de critérios/emissões/exclusões (excluir avaliação emitida por engano é só do ADM, com registro) e **isolamento por empresa**. Estado por empresa em `configuracoes_sistema` (chave `avaliacao_pessoas`), sem migração; empresa sem gerar avaliação fica idêntica. Os agregados alimentam o bloco `pessoas.agp` da ponte EDRAS (ver acima), só com opt-in.
- **Avaliação sigilosa de supervisores/líderes pela equipe:** tela **Gestão → Avaliação de Supervisores (sigilosa)** (ADM da empresa e funcionário liberado como RH — mesma liberação do Recrutamento, revogar corta na hora). O ADM/RH **solicita** a avaliação: escolhe os **supervisores/líderes indicados** (um, vários ou todos com cargo de liderança), o **período** e o **questionário padrão configurável** (perguntas com **nota de 1 a 5** + **ressalva/comentário livre**; padrão: comunicação, apoio, justiça, organização, feedback e respeito). A equipe responde na tela **Termômetro de Liderança** (todos os funcionários, inclusive PDV), **uma resposta por funcionário/supervisor/período** — duplicidade recusada pelo servidor com **409**, inclusive em outra solicitação do mesmo período, e ninguém avalia a si mesmo. **Sigilo:** o supervisor **não sabe quem avaliou nem quem mais foi indicado** (a solicitação em que ele é avaliado nem aparece no termômetro dele); **respostas individuais com autor só o ADM vê** — RH liberado vê só o **consolidado** (nota final, médias por pergunta, ressalvas **sem autor**) e nem isso das solicitações em que ele próprio é avaliado. O consolidado próprio só vai para a **área do avaliado** (tela **Minha Avaliação**, nota final + resumo sem autores) **após confirmação explícita do ADM/RH** — o servidor recusa sem confirmação e, antes dela, nada é enviado; o envio fica registrado com notificação interna e e-mail/WhatsApp externo não é fingido sem transporte. Solicitação pode ser **encerrada/reaberta** pelo ADM/RH e **excluída só pelo ADM** (com as respostas, registro na auditoria); **histórico por período**, **auditoria** sem autor de resposta e **isolamento por empresa**. Estado por empresa em `configuracoes_sistema` (chave `avaliacao_lideranca`), sem migração; empresa sem solicitar avaliação fica idêntica. Os agregados alimentam o bloco `pessoas.lideranca` da ponte EDRAS (ver acima), só com opt-in.

## Limites conhecidos

- **Instância única:** rode um único processo do servidor (ver “Persistência confirmada e instância única” e [docs/INSTANCIA_UNICA_E_CONFLITOS.md](docs/INSTANCIA_UNICA_E_CONFLITOS.md)). A trava contra foto velha impede a perda silenciosa nos registros críticos, mas multi-instância de verdade exige o redesenho transacional (leitura por demanda + transações no banco).
- **WhatsApp por empresa:** a configuração é por empresa e o webhook roteia pelo destino (número/instância desconhecido é recusado, nunca cai na empresa 1); o envio direto depende de cada empresa ter credencial própria no provedor. Sem `WHATSAPP_WEBHOOK_TOKEN` no ambiente, o webhook aceita chamadas sem autenticação (só registra aviso no log) — defina o token no servidor e no provedor para aceitar apenas chamadas autenticadas.
- **Notificações ao ADM (e-mail e celular/WhatsApp):** tela **Notificações** (só ADM da empresa) com opt-in registrado (quem/quando), canais ligáveis separadamente, destino validado (e-mail e celular brasileiro com DDD) e eventos escolhíveis: assinatura vencendo (faixas de 7/3/1 dias), assinatura vencida, conta vencida em aberto e estoque abaixo do mínimo (resumo único por dia, anti-spam) e novo pedido da loja (na hora). Desligar vale imediatamente, inclusive suprimindo o que estava pendente. O registro de cada tentativa é honesto: e-mail só sai com `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` no ambiente; WhatsApp usa o número da própria empresa (Bot no celular) por uma fila que o serviço do bot (`bot-whatsapp.js`) busca e confirma — só vira "enviado" com a confirmação. Sem canal/transporte, fica "não enviado" com o motivo, nunca fingido. O botão **Enviar teste** usa destino fictício interno e só gera o registro. Configuração, registros e auditoria ficam por empresa em `configuracoes_sistema` (chave `notificacoes`), sem migração; empresa que não ativar fica idêntica.
- **Cobrança aguardando configuração:** planos e telas estão no ar em modo aviso; para a tela Assinatura mostrar a chave Pix e a área da plataforma abrir, defina `ASSINATURA_PIX_CHAVE`/`ASSINATURA_PIX_NOME` e `PLATAFORMA_ADMIN_MATRICULAS` e/ou `ADMIN_EMAIL` no ambiente do servidor. Backups automáticos só rodam com `BACKUP_ENABLED=true`.
- **Pendências honestas (2026-12-14 noite):** rodar `sql/23-multinegocio-chaves.sql` no Supabase **do ERP** (ver “Supabase e migrações”); a categoria exibida na loja de uma empresa do segmento Segurança Corporativa ainda pode vir como “Restaurante e Delivery” em vez de seguir o segmento; a aba única de Segurança Corporativa pode mostrar contadores com dados de demonstração em empresa de teste; o conteúdo/limites finais de cada plano comercial ainda estão em definição; e as senhas de clientes da loja (`site_clientes`) ainda estão em texto puro no banco — corrigir para hash antes de vender em escala. A confirmação por senha da exclusão foi corrigida no código (senha enviada nos dois canais ao servidor); a limpeza dos itens de teste e a conferência ao vivo seguem como verificação pendente.
- Catálogo de aplicação veicular de autopeças é manual (sem importação de catálogo de montadoras); a garantia da peça é registrada após a venda, não automaticamente no PDV.

## Roteiro

Entregues e provados ao vivo em 2026-12-12/13: baixa automática na venda (grade de vestuário e lote FEFO de farmácia), autopeças pronto para venda, WhatsApp por empresa, camadas do grupo (projeção, estratégias, análise matinal, compra/venda de marcas e eleição de CEO), cobrança recorrente em modo aviso e a ponte autorizada com o EDRAS 360°.

Próximos passos, **não tratados como prontos**:

- Redesenho transacional para multi-instância de verdade (leitura por demanda + transações no banco).
- Cobrança automática por provedor de pagamento (hoje Pix manual com confirmação auditada).

## Escopo e integrações

- Os envios de e-mail exigem configuração SMTP válida.
- O envio de SMS não está integrado por padrão; requer contratação e configuração de provedor compatível.
- **Integrações com campos prontos (ainda sem comunicação real):** iFood, Uber Eats/Direct, 99Food/Entrega, banco/API Pix e SEFAZ/certificado A1 têm campos de cadastro prontos no painel para a empresa preencher as credenciais do parceiro; isso **não** significa integração ativa. Ordem de ativação prevista: **iFood → Uber/99 → bancos/Pix → SEFAZ**, conforme credenciais/homologação de cada parceiro. Integrações externas, como iFood, serviços fiscais, bancos, WhatsApp ou provedores de IA, podem exigir credenciais, homologação, contrato e implementação adicional. A integração com a API Pix do banco é um passo futuro: hoje a confirmação de Pix, cartão e transferência é visual, e já existem campos para cadastrar as credenciais da API quando ela chegar.
- Não há mais painéis locais no menu (retirados em 2026-12-14); o registro oficial da empresa é o das telas ligadas ao servidor.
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

## Módulos por segmento e liberação do administrador (2026-12-17)

Regra do dono: todas as funcionalidades aparecem no catálogo para selecionar (primeiro acesso e Configurações → Segmento e módulos → Módulos ativos); pré-marcado só o padrão pertinente de cada um dos 17 segmentos (site/loja, bot e IA são padrão universal em todos os 17 segmentos; Segurança Corporativa é padrão do segmento Segurança e aparece no catálogo dos demais). Módulo fora do padrão pode ser inserido, mas quem libera para a empresa é o ADM master (botão **Master · Liberar módulos**, com senha e auditoria); sem liberação ele aparece como "(liberação do administrador)", desabilitado, e não ativa. **Marcar todos** (primeiro acesso e Configurações) marca só módulos habilitados do segmento + universais — nunca os travados; **Desmarcar todos** mantém site/bot/IA; e Concluir/Salvar nunca bloqueia por módulo travado: o servidor descarta o travado da seleção e grava o restante (correção 17/12 do usuário preso no primeiro acesso). O que já estava ativo continua ativo (grandfather). Menu acompanha: liberado/ativo aparece, não liberado não aparece no menu. Site/loja (`pedidos-site`), bot (`bot-config`, `bot-celular`) e IA (`ia-vendas`, `meta-ia`) são universais de verdade: sempre ativos para toda empresa, inclusive empresa existente com seleção salva antiga sem eles — no catálogo vêm marcados como "(padrão universal)" e não desmarcam; salvar módulos não desliga nenhum deles.
## Fiscal — Reforma Tributária IBS/CBS + normativa antiga (ativo)

Duas frentes ativas ao mesmo tempo, nos 17 segmentos: a **normativa antiga**
(ICMS/ISS/PIS/COFINS + estimador por regime) continua ativa e selecionável
para cálculo de período anterior — lançamento/nota antiga mantém os tributos
da época e nunca recalcula com regra nova. A **normativa nova IBS/CBS**
resolve por CNAE principal/secundários da empresa + segmento + regime +
classificação fiscal do produto/serviço (NCM, CFOP, CST/CSOSN, origem,
categoria fiscal, cClassTrib) + competência, com parâmetros versionados por
ano (2026 teste CBS 0,9% + IBS 0,1% destacado sem recolhimento; 2027 CBS
cobrada e PIS/COFINS extintos; Simples NFS-e 01/01/2027 e NF-e/NFC-e
01/03/2027) e categorias com redução previstas em lei marcadas para
confirmar com o contador. A chave por empresa (Automática por competência /
Antiga / Transição / Nova) troca com senha do ADM e auditoria. O XML NF-e/CT-e
gerado inclui o grupo IBSCBS e os totais IBSCBSTot. **Limite declarado:**
assinatura A1 e transmissão/homologação SEFAZ são a Fase 1 — até lá o XML
fica gerado aguardando transmissão, sem fingir autorização. Matriz
automatizada dos 17 segmentos em `testes/fiscal-reforma-matriz.js`.

