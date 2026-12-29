# LcA-ERP

**Plataforma multinegócios de gestão para comércio, com ou sem filiais.** Produto da **LcAdvisory**, o LcA-ERP funciona como um “condomínio de ERPs”: várias empresas usam a mesma plataforma e o mesmo banco, mas cada uma enxerga somente os próprios dados, usuários, unidades e loja.

A **Casa de Assados / Assados Nobre** é a empresa **piloto** da plataforma (empresa 1). Ela não é o nome do produto.

## Projeto piloto — e a razão dele

O LcA-ERP nasceu dentro de uma operação real: o **Assados Nobre** é o projeto piloto do sistema. A razão do piloto é validar o produto no dia a dia de um comércio de verdade — caixa/PDV, estoque, pedidos da loja, equipe/ponto e financeiro — antes de vender para outras empresas. Em vez de desenhar o sistema no papel, cada regra foi provada (e corrigida) na operação do piloto.

Foi dessa operação que nasceram as regras centrais do LcA-ERP, por exemplo:

- o **caixa sempre recebe** toda transação — o Financeiro emite e o Caixa autentica;
- **estoque por unidade**, sem cair para a matriz quando falta saldo na filial;
- **permissões por cargo/perfil**, para cada função ver só o que precisa.

Com o piloto rodando, o sistema evoluiu para **multinegócio SaaS**: isolamento entre empresas no mesmo banco, cadastro público para **participar do piloto grátis** e **segmentos** diferentes — 37 no catálogo (alimentação, mercado, vestuário, farmácia, Educação, Veterinária, Resort, Motel, Academia, Barbearia, Salão de beleza, entre outros), cada um com seus módulos, site e usuários por função.

Importante, para não confundir: o piloto **não é cliente pagante nem caso de sucesso comercial** — é o **laboratório real do produto**. As empresas de teste criadas na plataforma servem para validar cadastro, login e isolamento sem tocar na operação do piloto.

**Produção:** https://assados.onrender.com

- `/` e `/erp` — site público do LcA-ERP
- `/loja` — loja online da Casa de Assados
- `/loja/<nome>-<id>` — loja online de cada empresa cadastrada
- `/login.html` — acesso ao ERP e à diretoria de grupo, com matrícula e senha
- `/criar-conta.html` — **Participe do piloto grátis**: cadastro público de nova empresa, sem cartão

## Índice

- [Projeto piloto](#projeto-piloto--e-a-razão-dele) · [Estado em 2026-12-28](#estado-em-2026-12-28--dezembro-resumido) · [Grupo LcAdvisory](#grupo-lcadvisory) · [Como a plataforma se organiza](#como-a-plataforma-se-organiza) · [Grupos de empresas e diretoria](#grupos-de-empresas-e-diretoria)
- [Recursos do sistema](#recursos-do-sistema) · [Instalação limpa](#instalação-limpa) · [Tecnologias](#tecnologias) · [Executar localmente](#executar-localmente) · [Testes](#testes) · [Configuração do ambiente](#configuração-do-ambiente)
- [Supabase e migrações](#supabase-e-migrações) · [Segurança](#segurança-e-recuperação-de-acesso) · [Backups](#backups) · [Deploy](#deploy) · [Piloto grátis e planos](#piloto-grátis-e-planos)
- [Ponte autorizada com o EDRAS 360°](#ponte-autorizada-com-o-edras-360) · [Conector para IAs](#conector-para-ias-e-ferramentas) · [PWA](#aplicativo-instalável-no-celular-pwa) · [Estrutura do repositório](#estrutura-do-repositório)
- [Limites conhecidos](#limites-conhecidos) · [Roteiro](#roteiro) · [Escopo e integrações](#escopo-e-integrações) · [Licenciamento comercial](#licenciamento-comercial) · [Módulos por segmento](#módulos-por-segmento-e-liberação-do-administrador-2026-12-17) · [Fiscal IBS/CBS](#fiscal--reforma-tributária-ibscbs--normativa-antiga-ativo)

## Estado em 2026-12-28 — dezembro, resumido

Feitos de dezembro de 2026, sem detalhe (o detalhe técnico continua nas seções próprias e no histórico de commits):

- **37 segmentos** no catálogo, todos com empresa de teste provada ao vivo: os 17 originais + Educação, Veterinária, Locadora, Vendedora, Crédito Imobiliário (simuladores e parceiro Franq manual), Loja de Departamentos, Lava Car, Mecânica, Resort, Estacionamento, Fast Food drive-thru, Motel, Academia, Posto, Petshop, Sorveteria, Borracharia, Sacolão, Barbearia (sorteios/figurinhas/álbum) e Salão de beleza.
- **Menu e site por segmento** no padrão da escola: lista branca do segmento, área do cliente/aluno/responsável só com os dados dele, lead só com consentimento LGPD.
- **Usuários pré-cadastrados por função** em todos os segmentos: nascem pré-cadastro, ADM valida, cada função só as suas telas, extra só com liberação do ADM.
- **Porte da empresa** (MEI 1–2, Micro, Pequena até 20, Grande, acima de 500 funcionários) com **módulos automáticos segmento × porte**; matriz/filial por unidades.
- **Integração**: dado genérico conversa com o segmento, módulo novo integrado aos existentes com dado real do banco, dependência libera junto ou não libera; Gestão Inteligente (ABC, giro, cobrança, alçada).
- **Espelho para o EDRAS 360°**: interruptor verde/vermelho com LGPD + APIE, resumo agregado exibido e descartado no EDRAS (inclusive a operação do segmento), sem vínculo manual e sem gravar cópia lá.
- **Reforma Tributária IBS/CBS** com normativa antiga ativa para período anterior; A1/SEFAZ só campo, transmissão depois da homologação.
- **Carteira LcA** com checkout InfinitePay real (usuário cadastra sozinho pela tela guiada; baixa só após confirmação de pagamento).
- **Grupo/CEO**: CEO dentro de empresa do grupo só consulta (tudo cinza, servidor recusa escrita); no grupo administra normal.
- **Comercial sem preços**: "Sem preços no momento" e "Participe do piloto grátis".
- Eficiência medida por segmento com régua aberta: média ~72% em 28/12, meta mínima de 85% — abaixo disso é piloto acompanhado, não venda aberta. Visual do dono fecha cada lote.

## Estado em 2026-12-23 (histórico)

Estado consolidado da plataforma em produção (https://assados.onrender.com), substituindo os registros de estado de dias anteriores. O detalhe técnico de cada área continua nas seções próprias deste README.

- **Base limpa para o piloto (2026-12-22):** a limpeza total da plataforma foi executada pelo dono e conferida ao vivo — a **Casa de Assados (empresa nº 1) preservada** e as empresas de teste antigas removidas, sem tocar em login, dados e módulos do cliente atual. A próxima empresa real do piloto (panificadora conhecida) entra por cadastro limpo, com questionário técnico de visita já preparado; esse cadastro também prova a gravação de configuração/ponte de empresa nova depois da `sql/23`.
- **`sql/23` rodada em produção (2026-12-22):** a migração de chaves compostas por empresa (`sql/23-multinegocio-chaves.sql`, idempotente) foi executada de novo no Supabase do ERP pelo dono; o sistema seguiu saudável com a Assados nº 1 intacta. Rodar a migração não prova sozinho o cadastro limpo da próxima empresa — isso fecha na implantação do piloto.
- **Financeiro — Banco / BACEN / IRPF / Livro / LGPD (2026-12-22):** o menu Financeiro ganhou a área com 7 abas — Conector Banco, BACEN/SCR & Registrato, IRPF & Carteira, Recebíveis, Livro Eletrônico, Termo & Auditoria LGPD e Conector IA & Ferramentas — reaproveitando Carteira LcA, Contas a Receber, Notas/Contabilidade e o Conector IA, sem duplicar função. Sem consentimento LGPD nada sensível grava, arquivo sensível não sobe (só nome/resumo) e nenhum valor/status é inventado sem conta conectada. Falta a conferência visual logada do dono.
- **Tesouraria/Livro Diário sem duplicar (2026-12-23, todos os segmentos):** relatório diário fecha a conta (saldo inicial total + entradas − saídas = saldo final total; saldo em dinheiro separado), entrada manual do mesmo fato da baixa da conta conta uma vez só, forma placeholder `A_RECEBER` não vira meio OUTRO/banco e baixa repetida não gera segundo movimento. **Livro Diário automático por fato** (venda, recebimento, pagamento, caixa, faturamento, CMV): um lançamento por fato, idempotente por referência, débito = crédito, com histórico/origem/autor; manual só ADM/financeiro/gerente com senha, validação de contas/valor/histórico e duplicidade por referência recusada; estorno é lançamento inverso ligado ao original, sem apagar histórico. Impressão do relatório da tesouraria e do livro no mesmo padrão ABNT do faturamento (A4 3/3/2/2 cm, selo, marca d'água, Compacto/Normal/Grande, leiaute inspirado na NBR 14724, sem certificação inventada). **Guia Relatórios no menu (2026-12-23, todos os segmentos):** item próprio "Relatórios — tipo, período e formato", sem substituir nenhum relatório existente (tesouraria, livro diário e faturamento continuam nas telas deles, com atalho na Tesouraria). Fluxo: escolher o tipo (catálogo gerencial agrupado por área — Financeiro, Vendas/PDV/Caixa, Estoque, Compras, Produção, Loja/Pedidos, Logística, RH, Clientes/CRM), o período (hoje/ontem/7/30 dias/mês/livre) e o formato (consultar na tela ou imprimir ABNT Compacto/Normal/Grande). Cada segmento só vê os tipos pertinentes (iFood/produção só alimentação; WMS/faturamento/cobranças só logística) e a permissão por tipo é a da tela de origem, barrada no servidor; sem dado no período, vazio honesto. DRE apurado dos lançamentos reais do livro (receitas 4.x, custos/despesas 5.x).
- **Atalho EDRAS no menu do ADM (2026-12-23, todos os segmentos):** no topo do menu lateral, acima do Dashboard, item **EDRAS 360°** com estado real **Desconectado** (vermelho) ou **Conectado** (verde) e interruptor ao lado, visível só para o ADM da própria empresa (gerente, operacional, master e diretoria não veem nem ligam por ninguém). Clicar para ligar abre direto o modal LGPD da ponte existente **com o questionário da APIE — Análise do Perfil do Investidor Empresário junto** (objetivo, horizonte, risco/perda, liquidez, conhecimento, endividamento, dependência do negócio, crescimento/alavancagem e sucessão; validade de 2 anos); **Aceitar, responder APIE e ligar** autoriza no servidor, fica verde na hora e o resultado da APIE é calculado/gravado no EDRAS entrando no diagnóstico; ligar sem completar deixa o diagnóstico incompleto aguardando APIE, sem resultado inventado; recusar/fechar não grava nada; desligar pede confirmação e revoga cortando na hora. É a mesma autorização do cartão em Assinatura — sem consentimento paralelo — e menu, cartão e selo do topo mostram o mesmo estado vindo do servidor, nunca de cache. Verde só com autorização real confirmada; ponte não configurada mostra estado âmbar honesto, sem fingir conectado. Regra geral definida pelo dono e automatizada dos dois lados: independente do segmento, deu verde tem que mostrar no EDRAS e desligou o verde parou de mostrar, sem passo manual extra de vínculo — empresa autorizada aparece automaticamente no radar do Console ADM do EDRAS e o Abrir 360° abre o diagnóstico da ponte com os agregados do segmento; revogou, some e corta na hora.
- **Usuário do cliente no EDRAS com a mesma matrícula/senha (2026-12-23):** ligou o verde e aceitou o LGPD, o ERP avisa o EDRAS servidor-a-servidor e cria/habilita o usuário do ADM que ligou, vinculado só à empresa dele; ele entra no EDRAS por **“Entrar com matrícula do LcA-ERP”** com código da empresa + mesma matrícula + mesma senha. A senha nunca é guardada no EDRAS: o login valida contra o ERP (verde ligado + ADM da empresa + senha conferida no banco do ERP), então troca de senha no ERP reflete na hora. Desligou/revogou o verde, o usuário fica **desabilitado na hora**, sem apagar histórico; religou, reabilita o mesmo usuário sem duplicar. Empresa que já estava verde antes dessa função é provisionada automaticamente pela sincronização/lista de autorizadas, sem precisar desligar e religar. Só o ADM que ligou ganha esse acesso; demais usuários do ERP, não. No EDRAS, o administrador/master só puxa o **relatório 360°** pelo Console ADM; quem tem a **visão 360°** é o próprio cliente — **Minha visão 360°** com cards, gráficos e itens do segmento, e **Relatório 360° / Imprimir** como botão dentro da visão.
- **Sem entrada forçada — teste só em teste (auditoria de 2026-12-23):** nenhum usuário, empresa, matrícula, senha ou condição de teste em código de produção; autorização, login e espelhamento puxam tudo do banco/API, genérico para qualquer empresa/segmento. Identificador de teste vive só em arquivo de teste/mock, com trava automática contra hardcode na tela do usuário e na ponte.
- **Montar meu painel por usuário (2026-12-23, todos os segmentos):** gerente e demais usuários configuram o próprio dashboard escolhendo quais botões aparecem — botão **Montar meu painel** no dashboard e em Configurações, com salvar, restaurar padrão do cargo/segmento e cancelar; escolha salva no servidor por empresa+matrícula, servidor descarta atalho sem permissão e duplicado, painel sem atalho mostra vazio honesto. Só o ADM fica sempre no dashboard padrão da casa.
- **iFood sandbox real conectado e provado (2026-12-23):** conta de desenvolvedor iFood do dono criada e verificada (perfil Pessoal/Estudante, só sandbox — sem app de produção nem homologação), loja de teste **Teste-lcadvisory** (Restaurante) e app de teste centralizado (Client Credentials) vinculados no Portal do Desenvolvedor. Na empresa fictícia de alimentação nº 5, **Testar comunicação** aprovou com resposta real do iFood (lista de merchants do token, status da loja OK) e a integração ficou **Conectada (Sandbox)**; credenciais por empresa cifradas/mascaradas, nunca devolvidas. Polling de eventos no formato oficial atual (`GET /events/v1.0/events:polling` com header `x-polling-merchants` no app centralizado, 204 = sem eventos) e acknowledgment com array de ids; webhook assinado HMAC continua disponível. Pedido de teste gerado no portal chegou no ERP; o evento de cancelamento que duplicava o pedido foi corrigido (identidade do pedido guardada também no histórico que persiste, deduplicação empresa + ID do pedido em polling/webhook, duplicado antigo consolidado sem apagar histórico, status final prevalece sem regredir, confirmar pedido cancelado recusa com motivo em vez de silêncio) e a `sql/40-ifood-pedido-identidade.sql` (colunas + índice único empresa+pedido) foi rodada pelo dono no Supabase na noite de 23/12 — o código não depende dela. Na repetição, o segundo pedido de teste foi confirmado → preparo → pronto → **despachado** no sandbox, sem concluir com código de entrega inventado. Produção continua exigindo app de produção, homologação do iFood e acesso ao merchant real. **Cadeia financeira/estoque do pedido confirmado:** vira venda origem iFood + conta a receber do repasse pelo valor bruto (taxa/comissão não vem na consulta do pedido e nunca é estimada — conferir no repasse) + movimento do dia meio IFOOD separado de dinheiro/banco + livro diário debitando Clientes a receber (1.1.03), com baixa de estoque do item ligado por SKU ou dos insumos da receita em gramas, tudo uma única vez mesmo com reprocesso de polling/webhook; item ligado sem estoque bloqueia o confirmar antes de chamar o iFood, com sugestão de solicitar cancelamento por falta de item; cancelado não entra em venda/caixa/valor do dia e cancelado depois de confirmado estorna venda/conta/movimento e devolve o estoque. Não há sincronização de disponibilidade/catálogo com o iFood: a trava de estoque é no aceite/confirmação no ERP.
- **Integrações externas teste → cliente e matriz por segmento (2026-12-23):** integrações com ambiente de teste oficial ficam prontas e testadas no teste, só esperando o ID/credencial do cliente: campo de credencial cifrado/mascarado, **Testar comunicação** antes de efetivar e status honesto (aguardando preenchimento/teste nunca vira conectado). Entraram Uber Direct (todos os segmentos, como transporte/entrega), iFood e 99 só alimentação, WhatsApp Meta, Google Maps, Correios, Asaas sandbox oficial, Cora mTLS Stage e SMTP com verificação — cada um efetiva só com a credencial/contrato/homologação do cliente ou parceiro. **Matriz de menu por segmento:** iFood não aparece em vestuário nem em logística, só alimentação; Uber aparece para todos; PDV também existe na logística como ponto de venda de serviço. Integração pronta no núcleo, menu só onde faz sentido.
- **Master fora dos ERPs (2026-12-22):** o menu do Master fora das empresas ganhou **Contratos de adesão** (EDRAS) e **Outlook**; **Meeting do Master só aparece/habilita dentro de ERP autorizado** — fora de empresa, nem aparece.
- **Ponte conferida dos dois lados (2026-12-22):** visão de grupos e base de conhecimento do bot abriram no admin do EDRAS sem erro de segredo, depois do ajuste que corta espaço/quebra nas pontas do segredo da ponte nos dois sistemas. Sem autorização da empresa, continua sem compartilhar nada.
- **Administrador Master com identidade própria:** o Master é uma identidade da plataforma, fora de qualquer empresa — não é o ADM da Assados Nobre nem de outra empresa cliente, que são empresas comuns com acesso só ao próprio ERP. Fora das empresas, o painel do Master é um **dashboard próprio**: empresas cadastradas (número, nome, segmento, online/última atividade, plano e se o suporte está liberado), grupos, busca, acessos ao site e conversão, além de cadastrar empresa nova e editar/excluir empresa e grupo. Não há menu operacional nem cadastros (cliente, fornecedor, funcionário) fora de uma empresa: clicando numa empresa, o Master entra no painel dela, com as abas daquela empresa, e o botão **Voltar ao dashboard master** sai do contexto e retorna ao dashboard geral.
- **Liberação da empresa obrigatória para o Master (LGPD/suporte):** sem liberação ativa do ADM da empresa, o Master **não entra, não lê, não grava e não exclui** empresa/grupo — recusa no servidor, enxergando só os metadados do dashboard. O Master pede a liberação por comunicado interno no painel da empresa (e-mail só é marcado como enviado com SMTP configurado; sem SMTP fica registrado como não enviado, sem fingir); a empresa libera/revoga em Configurações e revogar corta o acesso na hora. Cada gravação do Master dentro de uma empresa pede a senha dele e grava auditoria de quem, onde e quando. Ao sair da empresa, o log do que o Master fez é enviado ao ADM dela por comunicado interno (“administrador entrou e fez isso”) e a **liberação é revogada automaticamente**.
- **Segmento travado para todos, inclusive o Master:** a primeira seleção do segmento é livre; depois de definido, não muda mais — nem pelo ADM da empresa, nem pelo Master. Quem precisar de outro segmento abre outra conta. A trava vale no servidor (Configurações, primeiro acesso e módulos, inclusive limpar o campo) e o campo aparece desabilitado na tela, com a explicação. O **menu é recalculado pelo segmento vigente** no servidor: seleção antiga ou permissão antiga não ressuscita módulo de outro segmento (padaria não mostra papelaria).
- **Empresa individual; grupo só pelo Master:** cada empresa cadastra o próprio ERP individual, sem grupo. **Formar grupo e vincular/tirar empresas de grupo é só do Administrador Master** — ADM de empresa, CEO/diretoria e demais papéis são recusados no servidor e não veem o formulário na tela, só o aviso para pedir ao Master. Grupo já formado e papéis de diretoria/CEO seguem como estão, cada CEO enxergando só o próprio grupo.
- **Cartão de identidade da empresa e login por número:** ao cadastrar, a empresa recebe um cartão de identidade LcA (arquivo baixável e compartilhável, reemitível em Configurações) com o **número da empresa em destaque**, nome, matrícula do ADM e link de acesso — **sem senha no cartão**. No login, o funcionário digita o número da empresa, clica em **Confirmar empresa**, confere o nome que aparece e só então libera matrícula/senha; nome errado ou número inexistente não entra, sem vazar dados. Login pelo nome continua funcionando.
- **Carteira LcA (Cora, Asaas e InfinitePay):** em Financeiro → **Carteira LcA**, no visual do sistema, cartões visuais deslizáveis estilo carteira de banco (cartão LcA da empresa, Cora, Asaas e InfinitePay), saldo, entradas/saídas, extrato e ações Pix/Boleto/Cobrar. Cada provedor tem **campos de chave de API** para o ADM conectar a conta da empresa: campo mascarado, chave guardada cifrada e nunca devolvida inteira (só máscara), teste de conexão honesto e apagar a chave desligando a conexão. Sem conta conectada, saldo mostra “—” e extrato vazio com “conecte sua conta” — nenhum valor inventado. Só o ADM da empresa e o financeiro com permissão veem a carteira, com isolamento por empresa. Vendas da maquininha/link InfinitePay entram por webhook autenticado e aparecem no extrato da empresa dona, sem duplicar.
- **Porta e painel do agente:** agente externo (tipo JIM) consulta o ambiente da empresa por chamada autenticada com chave do Conector IA e escopos somente leitura — ambiente, agenda, tarefas, vencimentos, pedidos, clientes e funcionários agregados, sem dado pessoal desnecessário e sem escrita; catálogo público da loja em JSON e `llms.txt`, só vitrine, sem custo/estoque interno. Dentro do painel, o botão **Agente** abre um painel embutido nas margens do dashboard, sem aba/janela nova, com conversa só leitura sobre dados reais da empresa logada ou “sem dados” honesto. Quem usa e controla é o **ADM e o pessoal do financeiro com permissão**; o interruptor do agente fica em Financeiro → Carteira LcA, padrão desligado — desligado, a chave não lê nada — com auditoria de quem ligou/desligou e quando.
- **Piloto de 90 dias:** proposta oficial para as primeiras empresas conhecidas (panificadora, mercearia e restaurante) — **90 dias grátis** com implantação assistida; depois, **R$ 149,90/mês por empresa** no preço de fundador, travado por 12 meses e com hospedagem incluída, suporte com 4 eventos/mês (evento extra R$ 49,90; erro do sistema não conta como evento). Ver “Piloto grátis e planos”.

- **Logística e Armazéns (22/12/2026):** segmento novo com armazém seco, frio sensível/câmara fria, checklist Anvisa/Vigilância Sanitária (licença, AFE/AE quando aplicável, responsável técnico, temperatura/umidade, calibração/qualificação/mapeamento, POPs, lote/validade/rastreabilidade, segregação, inventário e excursão/desvio), checklist Detran/ANTT (RNTRC TAC/ETC/CTC, veículo/placa/Renavam/licenciamento/tacógrafo, motorista CNH/EAR/toxicológico/MOPP, seguros RCTR-C/RC-DC/RC-V, CT-e/MDF-e/CIOT, ordem e protocolo), simuladores de custo de armazenamento e de frete com valores informados (sem tarifa inventada) e tipos de cobrança por movimentação ligados a Contas a Receber só na confirmação, NF da cobrança em Notas Fiscais e recebimento pelo caixa geral até a tesouraria/fluxo de caixa, sem duplicar e com estorno cancelando a conta aberta. Cadastro não atesta conformidade. Integrado ao menu existente quando o segmento é Logística e Armazéns: Estoque/WMS com seco/frio, Logística com transporte/protocolo/Detran-ANTT, Financeiro com cobranças/simuladores e Gestão com Anvisa, sem grupo solto do segmento. Estoque/WMS mostra onde está a carga do cliente (cliente, produto, lote/validade, quantidade, seco/frio, rua/prédio/nível/posição/pallet, entrada/movimentação), com busca por cliente/produto/lote/pallet/endereço e conferência cega/por endereço com divergência calculada, sem ajustar estoque sozinho. Tipos de estoque padrão do segmento no menu Estoque: Cliente (carga de terceiros, sem misturar com estoque próprio), Armazém (seco/frio), Almoxarifado, Manutenção, EPIs e Limpeza. Inventário por estoque/cliente/endereço com ajuste só autorizado pelo ADM, etiqueta de entrada imprimível, nota/comprovante de entrada e saída, cargos padrão conferente/encarregado/auxiliar de logística e conferência de saída em duas etapas com responsáveis diferentes. No Financeiro, faturar cliente com cobrança definida na hora do faturamento, diferente por cliente e separada por movimentação, transporte/entregas e armazenamento; extrato detalhado imprimível lista cada item com data/hora, evento, produto/lote/pallet/endereço, quantidade, subtotais, total, período, vencimento e status, sem item já faturado cobrar de novo e sem dado de outro cliente. Ao confirmar, gera NF de cobrança em Notas Fiscais (status fiscal honesto, transmissão depende de configuração/certificado), conta a receber e provisão no livro caixa eletrônico sem duplicar ao reenviar; recebimento baixa a conta pelo caixa geral/tesouraria e confirma a provisão, estorno cancela conta aberta, NF não transmitida e provisão não conciliada. A impressão do faturamento é documento A4 com leiaute inspirado na ABNT NBR 14724 (margens superior/esquerda 3 cm, inferior/direita 2 cm, corpo 12 pt e tabelas/notas 10 pt), título, empresa/cliente, data/hora de emissão, marca d’água e selo do ERP, tabela detalhada, subtotais/total, NF/conta/status, assinatura do responsável e rodapé com página; opções Compacto/Normal/Grande na prévia, sem certificação ABNT inventada. Tesouraria fica no Financeiro logo após Contas ("Tesouraria — abrir/fechar o dia"), é núcleo financeiro de todo segmento e quem abre/fecha é administrador, financeiro ou gerente confirmando com a própria senha; operador/conferente/encarregado/auxiliar/motorista não têm permissão. A tela mostra status aberta/fechada, bloqueio quando ainda há caixa aberto e o relatório do fechamento. O gerente também vê e edita a loja/site: menu Loja Online inteiro (Criar/Editar Site da Loja, acessos, clientes e pedidos do site) e gravação da configuração com a própria senha, na matriz ou na filial; operador/conferente/encarregado/auxiliar/motorista não editam a loja, salvo módulo site-config liberado num perfil personalizado. **Núcleo de integração em todos os segmentos (regra geral, 2026-12-23):** independente dos módulos liberados e da seleção salva de empresa antiga, toda empresa nasce pronta para integração com banco, fintech, outros sistemas e fisco — Contas, Financeiro, Tesouraria/Bancos, Fluxo de Caixa, Conciliação, Boletos, Notas Fiscais, Carteira LcA, Banco/BACEN/IRPF/Livro/LGPD e Integrações são módulos universais (servidor e tela espelhados); quem usa é ADM, financeiro e gerente conforme a permissão, operacional continua barrado no servidor. Cliente/ADM insere certificado A1 (.pfx/.p12 + senha mascarada, validado e guardado cifrado) e configuração fiscal em **Configurações → Integrações fiscais** ou **Logística → Transporte → CT-e**; senha gov.br (eCAC) também cifrada; chaves Cora/Asaas/InfinitePay na **Carteira LcA** com campo mascarado, máscara de conferência e teste de conexão honesto — segredo nunca volta pela API nem aparece na tela depois de salvo. O site público do ERP (`/erp.html`) anuncia o segmento com card de módulo, destaque na seção de segmentos e plano Completo, sem promessa de conformidade Anvisa/Detran.
- **Educação grátis — creche ao 9º ano (24/12/2026):** segmento livre e grátis para escola pública e particular (sem ensino médio, curso técnico ou faculdade nesta versão; sem bloqueio por trial/assinatura e sem atestar conformidade oficial). Já no cadastro o ADM decide pública ou particular e quantas séries a escola tem (creche/infantil ao 9º ano), e o sistema monta as turmas base e liga os módulos pertinentes; ajustar tipo/séries depois não apaga aluno/turma, e retirar série com aluno matriculado é bloqueado até resolver. Integrado ao menu existente: Gestão (Diretoria da escola, Escola: tipo e séries), Secretaria (matrículas/rematrículas, alunos, responsáveis, turmas/séries/salas, grade de horários com choque avisado, calendário/eventos, documentos/histórico/atestados, ocorrências, área do aluno e área dos pais), Pedagógico (área do professor/diário de classe, chamada/frequência, notas/boletim/recuperação, comunicação com pais, conteúdos/tarefas/provas com prazo, biblioteca acervo/empréstimos, orientação educacional restrita, laboratórios com reserva/equipamentos e choque barrado, aulas diferenciadas/inclusão), Operação escolar (merenda cardápio/consumo ligada ao estoque com custo por aluno, transporte rotas/embarques) e Financeiro (particular: mensalidade/carnê gerando conta a receber sem duplicar, boleto pelos Boletos existentes, bolsas/descontos com aprovação da diretoria e inadimplência do responsável sem constranger o aluno; pública: sem mensalidade, com prestação de contas/merenda/transporte). Cada aluno é uma conta com número de matrícula sequencial por escola começando em 1, único e nunca reutilizado — é o ID visível na secretaria, chamada, boletim, biblioteca, transporte, área do aluno (login por esse número) e área dos pais (números dos filhos vinculados), sem confundir com código da empresa nem matrícula de funcionário. Documentos da secretaria imprimíveis em ABNT com selo, nº de matrícula e assinatura: histórico escolar completo por ano/série, declaração de matrícula, declaração/atestado de frequência, atestado de vaga/transferência, boletim e documentos pendentes; secretaria/diretoria emite registrando quem emitiu e quando, e aluno/responsável só baixa documento liberado dele. Área do aluno mostra conteúdos, agenda de tarefas/provas com vencimento e calendário escolar/da turma, só da turma dele; área dos pais acompanha tarefas, calendário, notas, frequência, documentos liberados e mensalidades dos filhos vinculados. Cargos padrão: diretor, coordenador pedagógico, secretaria, professor, auxiliar/monitor, orientador educacional, bibliotecário, merendeira, motorista escolar, financeiro (núcleo), aluno e responsável — permissão por coleção e por linha no servidor (professor só turmas dele, responsável só filhos, aluno só ele, operacional sem financeiro, saúde do aluno só para quem precisa). Guia Relatórios ganha boletim, frequência, matrículas/ocupação, inadimplência, merenda, transporte e biblioteca, só neste segmento, com impressão ABNT. Com verde+LGPD+APIE, o EDRAS espelha só agregado da escola (matriculados, turmas, frequência média, inadimplência total da particular, custo de merenda por aluno, rotas, biblioteca), nunca nome, nota ou foto de aluno. Site público anuncia Educação grátis creche ao 9º ano.
- **17 segmentos testados ao vivo:** os 17 segmentos da plataforma foram exercitados em empresas de teste reais (cadastro, login, primeiro acesso, dashboard e telas típicas do segmento), incluindo Hospital e Clínica (prontuário, leitos e agenda de consultas), Farmácia e Drogaria (receituário controlado e validade), Vestuário e Calçados (tamanhos/cores e condicional), Igrejas e Ministérios, Condomínios, Imobiliária e Segurança Corporativa. Módulo típico de cada segmento entra no padrão do próprio segmento — inclusive para empresa já criada, somando sem apagar a seleção existente — e fica travado nos demais segmentos.
- **Padrão pertinente + liberação do Master:** o catálogo completo aparece para selecionar (primeiro acesso e Configurações), mas pré-marcado vem só o **padrão pertinente** de cada segmento. Módulo fora do padrão aparece como **“(liberação do administrador)”**, desabilitado, e só ativa quando o ADM master libera para aquela empresa em **Master · Liberar módulos**, com senha e auditoria; a trava vale também no servidor. **Marcar todos** marca só módulos habilitados/pertinentes e universais, nunca os travados; concluir/salvar descarta módulo travado sem prender o usuário. O que já estava ativo continua ativo. Ver “Módulos por segmento e liberação do administrador (2026-12-17)”, no fim deste README.
- **Universais site/bot/IA:** loja/site (`pedidos-site`, com **Criar/Editar Site** da própria empresa), bot (`bot-config`, `bot-celular`) e IA (`ia-vendas`, `meta-ia`) são **padrão universal em toda empresa**, inclusive empresa antiga com seleção salva sem eles: vêm marcados como “(padrão universal)”, não desmarcam e salvar módulos não desliga nenhum deles.
- **Login empresa + matrícula, sem lista:** o acesso pede **empresa (número com confirmação do nome, ou nome) + matrícula + senha**, com o campo de empresa sempre visível e **sem lista/autocomplete das empresas** da plataforma. Erro é genérico, sem revelar cadastro. Usuário comum entra só na própria empresa; o Master entra no dashboard próprio dele e só acessa os dados de uma empresa com a liberação dela ativa (ver acima).
- **Acesso do Master:** identidade própria da plataforma, com dashboard separado das empresas (ver “Estado em 2026-12-21” acima). O Master não conta como ERP cliente: indicadores e listas contam só empresas clientes, e a sessão do Master não marca a empresa visitada como online. Empresa comum vê só o grupo do segmento dela ou módulo típico liberado pelo Master.
- **Condomínios com cadastro estruturado:** aba **Cadastro do condomínio** com nome, CNPJ, **CEP com máscara e busca**, endereço/número/complemento/bairro, **UF em lista das 27** e **cidade em lista de municípios do IBGE por UF**, quantidade de unidades e síndico (nome, telefone com máscara e e-mail); gerar unidades padrão sem duplicar. Máscaras, listas, sugestões e padrões do já cadastrado valem nas telas dos segmentos novos.
- **Reforma Tributária IBS/CBS em duas frentes:** a **normativa antiga continua ativa** (ICMS/ISS/PIS/COFINS) para período anterior — nota/lançamento antigo mantém os tributos da época e nunca recalcula com regra nova — e a **normativa nova IBS/CBS** calcula por CNAE principal/secundários + segmento + regime + classificação fiscal do item (NCM, CFOP, CST/CSOSN, origem, categoria fiscal, cClassTrib) + competência, nos 18 segmentos. Inclui **tabela CNAE × reduções da LC 214** com base legal (categoria de segmento/CNAE só sugere; a redução só vale com a categoria do item/empresa), **apuração IBS/CBS** (débitos, créditos e saldo, com DRE antiga × nova), **XML** NF-e/CT-e com grupo IBSCBS e totais, NFC-e/NFS-e gerados aguardando transmissão, chave de normativa por empresa (Automática/Antiga/Transição/Nova) com senha do ADM e auditoria, e o **campo de importar o certificado A1** (upload `.pfx`/`.p12` com validação de arquivo, senha, validade e CNPJ do certificado × empresa; certificado e senha guardados cifrados e nunca retornados pela API). Ver “Fiscal — Reforma Tributária IBS/CBS + normativa antiga (ativo)”, no fim deste README.
- **Grupo com CEO (administrador do grupo):** hierarquia **Master geral > CEO (administrador do grupo) > diretoria > ADM da empresa**. Quem forma o grupo e vincula/tirar empresas dele é só o Master; o grupo tem código próprio, diferente do número da empresa, e o administrador do grupo (CEO, login próprio) acessa o grupo, cada empresa dele e o consolidado daquele grupo específico, e cadastra diretores de grupo por área (comercial, financeiro, operações, RH, tecnologia). CEO de um grupo não vê empresas de outro grupo.
- **Piloto de 90 dias:** para as primeiras empresas conhecidas, 90 dias grátis com implantação assistida e depois R$ 149,90/mês de fundador por 12 meses, hospedagem incluída (ver “Piloto grátis e planos”).
- **Primeiro acesso guiado e isolamento:** empresa nova passa uma única vez por **segmento → módulos → faixa de funcionários**; a escolha fica gravada no servidor e filtra de verdade menu, cartões/KPIs, atalhos e telas. Cada empresa enxerga somente os próprios dados, usuários, unidades, identidade e loja; o Administrador Geral da plataforma não aparece no painel de nenhuma empresa.
- **Operação do dia a dia:** caixa sempre recebe toda transação (Financeiro emite, Caixa autentica; Caixa fecha para a Tesouraria), estoque por unidade sem cair para a matriz, comandas com item direto e envio ao PDV, permissões por cargo/perfil em grade organizada, Contabilidade no menu Gestão (DRE, Plano de contas, Balancete e Balanço Patrimonial), autorização do administrador na hora (cartão/QR do crachá ou matrícula + senha, concessão curta e auditada, sem elevar perfil), senha do próprio usuário nas ações importantes e ponto só de gerente para baixo (administrador não bate ponto; ciclo mínimo de 1 hora entre marcações).
- **Clientes, leads e parceiros:** carteira de clientes com leads da loja de origem registrada e conversão em cadastro com confirmação de senha, sem duplicar quem já é cliente; **Clientes sem conta — Crédito** (só ADM, com senha, sem criar login para o prospect e sem aparecer nas listas comuns); Corretores/Terceiros PJ com consulta somente leitura liberada por corretor e frequência diária por unidade; e **Parceiros Pay e Investimentos** com carteira só de clientes com consentimento LGPD para ofertas, minimização de dados por tipo de parceiro no servidor e revogação do consentimento cortando o acesso na hora. A ponte autorizada com o EDRAS 360° segue com opt-in da empresa, incluindo as movimentações do dia.
- **Bot com base de conhecimento:** pergunta conceitual/contábil consulta primeiro a base de conhecimento do segmento/empresa e responde citando a fonte; pergunta de pagamento é respondida como pagamento. A base só é incluída/editada/excluída no console geral/master, com senha — ADM de empresa não inclui nem lista conhecimento.
- **Segurança:** protocolos apresentados no site em alto nível (40 mecanismos) — senha com hash, verificação em duas etapas, isolamento entre empresas, autorização do administrador na hora, auditoria e LGPD — com `SECURITY.md` real e reporte responsável privado, sem expor vulnerabilidade. Monitoria de unidades da Segurança Corporativa liga/desliga com confirmação de senha e estado gravado no banco por empresa.
- **Domínio próprio e e-mail do funcionário:** a empresa pode cadastrar domínio próprio, que entra como pedido pendente para o Master cadastrar no provedor e autorizar com senha (empresa comum não se auto-autoriza); funcionário cadastrado ganha e-mail fixo gerado pelo servidor no domínio da empresa, somente leitura e sem troca/apagamento posterior.

### Pendências honestas (2026-12-23)

- **Integrações fiscais e de transporte construídas (2026-12-23):** cliente SEFAZ NF-e/NFC-e, CT-e e MDF-e com assinatura XMLDSig A1, envio síncrono, consulta, cancelamento por evento, encerramento de MDF-e, inutilização de numeração e DAMDFE A4 com leiaute inspirado na ABNT NBR 14724 (marca d'água, selo, data e título); CIOT ANTT/PEF e conector genérico de transportadoras (cotação/rastreio/etiqueta) com endpoint/credencial do cliente. Fluxo: campo pronto para o cliente preencher → **Testar comunicação** por integração (Notas Fiscais) → só após resposta real a integração é marcada efetiva; antes disso, aguardando preenchimento/teste e nada transmite. **A Fazenda/SEFAZ não distribui certificado nem documento genérico de teste:** homologação usa o certificado A1 real da empresa credenciada/habilitada na UF, com documentos sem validade fiscal. Sem certificado/credencial/ativação, o documento fica pendente honesto, sem fingir autorização. NFS-e padrão nacional segue gerando a DPS aguardando transmissão. Roteiro completo em `docs/testes-integracoes-tecnico.md`.
- **Contador precisa validar o enquadramento fiscal:** categorias de redução da LC 214, alíquota de referência e enquadramento por CNAE/regime estão parametrizados e marcados para confirmação do contador antes de valer para recolhimento real.
- **Conferência visual logada:** o dashboard Master, o cartão de identidade em Configurações, os campos de chave da Carteira LcA e a área Financeiro → Banco/BACEN/IRPF/Livro/LGPD aguardam a conferência do dono logado para fechar; endpoints e telas estão publicados e testados. Saldo/extrato/cobranças reais da carteira dependem de conectar as contas Cora/Asaas/InfinitePay com as chaves oficiais de cada empresa.
- **Homologação fiscal real e iFood produção:** código SEFAZ/CT-e/MDF-e/CIOT/transportadoras e iFood sandbox provados; homologação real depende de certificado A1 da empresa credenciada na UF, credencial PEF/ANTT e contrato de transportadora, e iFood produção exige app de produção, homologação do iFood e acesso ao merchant real. Pix/oferta e WhatsApp/Meta ficam por último, como definido pelo dono.
- **Piloto panificadora:** visita técnica e questionário preenchido ainda faltam para definir módulos/usuários e cadastrar a empresa limpa; cabeçalho da loja aguardando aprovação da padaria antes de ir ao site.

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

Na primeira definição, a empresa escolhe o segmento, a logo e as categorias-base, e o menu passa a destacar os módulos desse segmento, recalculado pelo segmento vigente no servidor. **Depois de definido, o segmento fica travado para todos, inclusive o Master** — quem precisar de outro segmento abre outra conta. Sem segmento definido, o comportamento atual da empresa é preservado — **regra permanente do produto: o que já funciona para o cliente atual não quebra.**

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

- Quem forma o grupo e vincula/tirar empresas dele é **só o Administrador Master**; empresa cadastra apenas o próprio ERP individual e solicita a formação do grupo ao Master.
- A entrada de cada empresa no grupo fica registrada com auditoria.
- Ao sair do grupo (desvinculação pelo Master), a diretoria perde imediatamente a visão sobre a empresa.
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
- **Financeiro:** contas a pagar e receber, tesouraria e bancos, fluxo de caixa, remessas, relatórios, baixa autenticada pelo caixa, **Carteira LcA** (Cora/Asaas/InfinitePay com chave do ADM) e **Banco / BACEN / IRPF / Livro / LGPD** (Conector Banco, BACEN/SCR & Registrato, IRPF & Carteira, Recebíveis, Livro Eletrônico, Termo & Auditoria LGPD e Conector IA — sem consentimento nada sensível grava e sem conta conectada nenhum valor é inventado).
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

## Testes

Os testes ficam em `testes/*.test.js` (unitários e de API, só com dados fictícios locais) e rodam com o test runner do próprio Node — não há script `npm test`:

```bash
node --test testes/assinatura-unit.test.js   # um arquivo
node --test testes/                          # a pasta inteira
```

Teste verde não substitui a conferência logada na tela: função nova só fecha depois de abrir o caminho real (empresa do segmento, cargo, master dentro/fora da empresa) como o usuário abre, sem quebrar o que já funciona para o cliente atual.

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
| `WHATSAPP_WEBHOOK_TOKEN` | Token que autentica o webhook de WhatsApp; sem ele, o webhook aceita sem autenticação e só avisa no log — defina no servidor e no provedor |
| `INFINITEPAY_HANDLE`, `INFINITEPAY_API_KEY`, `INFINITEPAY_WEBHOOK_TOKEN` | Conta InfinitePay da plataforma/Carteira LcA (vendas da maquininha/link entram por webhook autenticado); sem elas, a carteira mostra “sem conta conectada”, sem valor inventado |
| `ASAAS_API_KEY`, `CORA_CLIENT_ID`, `CORA_CERTIFICADO` | Contas Asaas/Cora da Carteira LcA quando conectadas pelo ambiente; a chave por empresa também pode ser cadastrada na tela pelo ADM (mascarada e cifrada) |
| `CONECTOR_WEBHOOK_CHAVE` | Chave que cifra os segredos dos webhooks do Conector IA (sem ela, usa a `SUPABASE_KEY` do servidor) |
| `INSTANCIA_UNICA_ESTRITA` | Com `1`, segunda instância do servidor recusa escritas com 503 (ver “Persistência confirmada e instância única”) |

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
19. [sql/23-multinegocio-chaves.sql](sql/23-multinegocio-chaves.sql) — chaves compostas por empresa (idempotente). **Rodada em produção em 2026-12-22** no Supabase do ERP; em base nova, rode no SQL Editor do projeto correto — até rodar, gravação de configuração de empresa diferente da empresa 1 pode responder erro limpo (503) em vez de sobrescrever outra empresa, comportamento seguro intencional.
20. [sql/25-grupos.sql](sql/25-grupos.sql) — grupos de empresas, regiões e diretoria.
21. [sql/26-vice-presidente.sql](sql/26-vice-presidente.sql) — papel de vice-presidente na diretoria.
22. [sql/27-suporte-empresa.sql](sql/27-suporte-empresa.sql) — suporte e descontos de parceiros por empresa.
23. [sql/28-valor-marca-historico.sql](sql/28-valor-marca-historico.sql) — histórico do valor da marca e prestação de contas do grupo.
24. [sql/29-sku-unico-empresa.sql](sql/29-sku-unico-empresa.sql) — SKU único por empresa.
25. [sql/30-configuracoes-id-config.sql](sql/30-configuracoes-id-config.sql) — sequence/default do `id_config` de `configuracoes_sistema` (o código já funciona antes dela).
26. [sql/31-fila-persistencia-uuid-fidelidade.sql](sql/31-fila-persistencia-uuid-fidelidade.sql) — fila de persistência e fidelidade por UUID.
27. [sql/32-colunas-venda-estoque.sql](sql/32-colunas-venda-estoque.sql) — colunas extras de venda/estoque (opcional; o código já funciona antes dela).
28. [sql/33-assinatura.sql](sql/33-assinatura.sql) — cobrança recorrente: colunas `empresas.assinatura_*` e tabela `pagamentos_assinatura` (o código já funciona antes dela, via `configuracoes_sistema`).
29. [sql/31-bot-config-loja-por-empresa.sql](sql/31-bot-config-loja-por-empresa.sql) e [sql/34-bot-config-schema-real.sql](sql/34-bot-config-schema-real.sql) — configuração do bot/loja por empresa no schema real.
30. [sql/35-reforma-tributaria-ibs-cbs.sql](sql/35-reforma-tributaria-ibs-cbs.sql) — colunas da Reforma Tributária IBS/CBS (normativa antiga × nova).
31. [sql/36-diretores-area-grupo.sql](sql/36-diretores-area-grupo.sql) — diretores de área do grupo de empresas.
32. [sql/37-mov-estoque-datas.sql](sql/37-mov-estoque-datas.sql) — datas de movimentação de estoque (entrada × movimentação); o sistema não trava sem ela.
33. [sql/38-ponto-folha-cargo.sql](sql/38-ponto-folha-cargo.sql) — ponto ligado à folha proporcional e valor da hora por cargo (rodada em produção em 2026-12-21).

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

**Proposta oficial do piloto (2026-12-19):** para as primeiras empresas conhecidas — panificadora, mercearia e restaurante — são **90 dias grátis** com implantação assistida; depois, **R$ 149,90/mês por empresa** no preço de fundador, travado por 12 meses, com hospedagem incluída e suporte de 4 eventos/mês (evento extra R$ 49,90; erro do sistema não conta como evento), em troca de uso diário, retorno dos erros e depoimento se aprovar. O cadastro público é a participação no piloto (sem cartão). Planos por empresa: **Essencial R$ 79,90/mês** (empresa única, módulos essenciais e loja online) e **Completo R$ 149,90/mês** (filiais, segmentos avançados — vestuário/farmácia/eletrônicos/autopeças — e grupo de empresas/diretoria). O cadastro público tem **trial de 30 dias**; os 90 dias são só do piloto assistido das primeiras empresas conhecidas, não do cadastro público. Limites são suaves e só recusam criação nova fora do plano, com mensagem clara; empresa sem plano definido não perde nada.

Pagamento **via Pix manual**: a tela Assinatura (ADM da empresa) mostra valor e chave da plataforma (`ASSINATURA_PIX_*`), a empresa registra o comprovante e a plataforma confirma na tela Empresas e Assinaturas (allowlist `PLATAFORMA_ADMIN_MATRICULAS` e/ou `ADMIN_EMAIL`), estendendo o vencimento por um mês com auditoria. Carência de 7 dias após o vencimento.

O bloqueio é por ambiente e **começa desligado**: `ASSINATURA_MODO=aviso` (padrão — só banner/tela, ninguém bloqueado), `suave` (empresa bloqueada lê, mas escrita nova recebe 402) ou `total` (usuário comum recebe 402 e o ADM entra em sessão restrita para pagar/exportar). A empresa 1 (Casa de Assados) é **sempre isenta**, em qualquer modo.

## Ponte autorizada com o EDRAS 360°

Com autorização explícita do ADM de cada empresa, o EDRAS 360° lê um **resumo agregado** dela para diagnóstico: faturamento (mês atual, mês anterior e 90 dias), resultado/margem de 90 dias (vendas − contas a pagar baixadas), contas a receber/pagar abertas e vencidas (receber + pagar), estoque (itens com saldo, valor a custo e abaixo do mínimo), vendas/ticket médio de 90 dias, quantidade de clientes ativos, o bloco **`logistica`** (só empresa do segmento Logística e Armazéns: cargas armazenadas/expedidas seco e frio, etiquetas/notas/conferências/inventários em contagens, cobranças confirmadas e faturamento do cliente do mês separado em movimentação/transporte/armazenamento — sem nome de cliente, lote, pallet ou endereço), o bloco **`educacao`** (só empresa do segmento Educação: tipo pública/particular, alunos matriculados/cadastrados, turmas, frequência média, mensalidades abertas e inadimplência total da particular, custo médio de merenda por aluno, rotas de transporte, biblioteca e ocorrências em contagens — nunca nome, nota, foto ou documento de aluno/responsável), o bloco **`tesouraria`** (status de hoje, saldo e caixas abertos da própria empresa) e o bloco **`pessoas`** (agregados de RH do Recrutamento: vagas publicadas/abertas/não preenchidas, candidatos em processo e por etapa, banco de talentos e contratações — só contagens). **Sem senhas e sem dados pessoais** de clientes, funcionários ou candidatos; campo sem dado é `0` (soma/contagem) ou `null` (margem/ticket sem denominador), nunca inventado.

Como funciona:

- **Opt-in por empresa:** pelo **atalho EDRAS 360° no topo do menu** (interruptor só do ADM, todos os segmentos; ligar abre o modal LGPD e aceitou fica verde) ou na tela **Assinatura** do painel, cartão “EDRAS 360° — diagnóstico autorizado” — mesma autorização, o ADM autoriza/revoga com confirmação do que é compartilhado. Fica registrado quem (matrícula/nome) e quando, com histórico de mudanças; **revogar vale na hora**. Empresa sem opt-in (inclusive a Casa de Assados) não compartilha nada.
- **Leitura do EDRAS:** `GET /api/ponte-edras/diagnostico?empresa_id=<id>` com header `X-Ponte-Secret` igual à variável `PONTE_EDRAS_SECRET` (mesmo valor configurado nos dois servidores; comparação em tempo constante). Sem a variável → `503 Ponte EDRAS não configurada`; segredo errado/ausente → `401`; empresa sem opt-in ou revogado → `403 Empresa não autorizou o EDRAS 360°`; autorizado → `200` com o resumo escopado só naquela empresa.
- **Bloco `pessoas` (RH, só agregados):** `vagas_publicadas_qtd`, `vagas_abertas_qtd` (publicada e prazo não vencido), `vagas_nao_preenchidas_qtd` (abertas sem candidato contratado naquela vaga), `candidatos_em_processo_qtd`, `candidatos_por_etapa` (só em processo, por `etapa_id`), `banco_talentos_qtd` e `contratacoes_qtd` — nenhum nome/e-mail/documento de candidato. `melhor_empresa_para_trabalhar` vai `{ enps: null, respostas_qtd: 0, fonte: null, sem_dados: true }` enquanto não houver pesquisa de clima/eNPS no ERP (índice nunca inventado). Empresa sem recrutamento registrado responde zeros reais; sem fonte de recrutamento no cálculo, `pessoas` é `null`. Sem opt-in, a rota continua `403` sem ler nada. Dentro dele, `pessoas.agp` traz os agregados da **Avaliação de Pessoas (AGP)**: `{ sem_dados, media_geral (1–5 ou null), distribuicao {"1".."5"} por arredondamento da nota geral, avaliados, periodo_inicio, periodo_fim }`, calculados da avaliação mais recente por funcionário no período mais recente — nenhum nome/matrícula/e-mail; sem avaliação, `sem_dados: true`, média `null` e distribuição zerada. Também dentro dele, `pessoas.lideranca` traz os agregados da **avaliação sigilosa de supervisores/líderes**: `{ media (1–5 ou null), avaliados, respostas, periodo: { inicio, fim } ou null }`, do período mais recente — nenhum nome/matrícula/autor/ressalva; sem solicitação, média `null`, contagens zeradas e `periodo: null`.
- **Selo do ecossistema no painel:** no topo de todas as telas do cliente, selo verde **“LcA Dash AI — ecossistema ligado”** quando a empresa logada autorizou a ponte, a assinatura não está vencida/bloqueada e a ponte está configurada no servidor; selo vermelho **“LcA ERP — ecossistema desligado”** sem opt-in, revogado, vencido/bloqueado ou sem segredo da ponte. O estado vem do servidor (`GET /api/ponte-edras/ecossistema`, qualquer usuário logado da empresa: booleanos/motivo + bloco `plano`), atualiza ao autorizar/revogar, ao voltar para a aba e a cada 60s; erro de comunicação esconde o selo em vez de segurar um verde velho. Textos em PT/EN/ES.
- **Plano junto ao selo:** na mesma pílula, ao lado do selo, o plano da empresa logada com situação e expiração reais (bloco `plano` da rota: `nome`, `situacao`, `expira_em`, `dias_restantes` — mapeado do estado da assinatura em `assinatura.js:resumoPlanoSelo`; sem valores no selo). Texto exibido por situação: ativa com vencimento **“Essencial · ativo · vence 12/01/2027”** (idem Completo); trial sem plano escolhido **“Trial · expira 12/01/2027”** e com plano escolhido **“Completo · trial · expira 12/01/2027”**; vencida **“Essencial · vencido · venceu 08/12/2026”**; bloqueada **“Essencial · bloqueado · venceu 01/11/2026”** (trial vencido/bloqueado sem plano: **“Trial · vencido/bloqueado · expirou <data>”**); isenta (empresa 1/Casa de Assados) **“Isenta · sem vencimento”**; sem plano **“Sem plano”**; plano ativo sem vencimento registrado **“Essencial · ativo · sem vencimento”**. Isenta e sem plano vêm sem data — nunca vencimento inventado; nenhum valor de plano aparece no selo nem no `title`/`aria-label`. Não existe estado “cancelado” no núcleo de assinatura: carência esgotada é **bloqueado**. No celular o sufixo “— ecossistema ligado/desligado” some e o plano continua legível na pílula.
- **Estado mínimo para o selo do EDRAS:** `GET /api/ponte-edras/estado?empresa_id=<id>` com o mesmo header `X-Ponte-Secret` responde **só** `{ "autorizado": true|false, "autorizado_em": "<ISO|null>" }`, conforme o opt-in (a assinatura de cada lado entra no selo de cada sistema). Sem a variável → `503`; segredo errado/ausente → `401` (conferido antes de olhar a empresa — quem não tem o segredo não confirma existência); `empresa_id` inválido → `400`; empresa inexistente → `404` (só com segredo válido). **Contrato do selo:** verde só com `200` + `autorizado: true` (e assinatura em dia); qualquer erro/`false` é vermelho — nunca verde por falha de comunicação.
- **Movimentações do dia (linha do tempo):** `GET /api/ponte-edras/movimentacoes?empresa_id=<id>&data=AAAA-MM-DD` (sem `data`, hoje em São Paulo) com o mesmo header `X-Ponte-Secret` e o mesmo opt-in: sem a variável → `503`; segredo errado/ausente → `401`; `empresa_id`/`data` inválidos → `400`; sem opt-in ou revogado → `403`; autorizado → `200` com `{ sucesso, empresa: { id, nome }, data, fuso: "America/Sao_Paulo", total, movimentacoes: [{ quando (ISO), hora (HH:MM de São Paulo), pessoa, modulo, acao, descricao, valor (número ou null) }], fontes }`, ordenado por hora, limite de 1000. Monta só de **registros reais daquele dia** daquela empresa — vendas, movimentos e abertura/fechamento de caixa, estoque, contas lançadas/baixadas, marcações de ponto, comandas, ordens de serviço, pedidos da loja, atividades de CRM, exclusões auditadas, checklists, devoluções e remessas (as tabelas vão declaradas em `fontes`). `pessoa` é o funcionário responsável do registro quando ele existe, senão “—”. **Sem senhas e sem documento/contato de cliente**; movimentação sem registro não é inventada.
- **Auditoria:** cada leitura com segredo válido — diagnóstico, movimentações e estado do selo (lida ou recusada) — fica registrada (quando + resultado) e visível ao ADM no cartão; autorizar/revogar grava histórico (quem/quando). Tentativa sem segredo ou com segredo errado não grava.
- **Ativação:** gere um segredo forte, configure `PONTE_EDRAS_SECRET` com o mesmo valor no serviço do LcA-ERP e no do EDRAS 360° (nunca no Git nem no navegador) e reinicie/republique. O estado da autorização vive em `configuracoes_sistema` (chave `ponte_edras_estado`, JSON por empresa) e sobrevive a restart sem migração SQL.
- **Estado em produção (2026-12-13):** ponte provada ponta a ponta com empresa fictícia — opt-in registrado, diagnóstico gerado no EDRAS com os dados reais do ERP, revogação cortando a leitura na hora (403). Teste integrado dos dois sistemas: 60/60 (feliz, vazio, erros e conferência de mesa).

## Conector para IAs e ferramentas

Na tela **Gestão → Integrações / Conector IA** (ADM da empresa e funcionário liberado por ele), o ADM cria **conectores nomeados** com **chave de API própria da empresa** e **escopos somente leitura** para IAs, planilhas, BI e relatórios externos lerem dados **agregados** da própria empresa: `resumo_financeiro` (faturamento, resultado/margem, clientes ativos em quantidade), `vendas` (quantidade, ticket médio, faturamento por período), `estoque` (itens, valor, produtos abaixo do mínimo), `contas` (abertas, vencidas e a vencer, agregados sem nomes) e os escopos da **porta do agente**: `ambiente`, `agenda`, `tarefas`, `vencimentos`, `pedidos`, `clientes` e `funcionarios` (agregados), com interruptor do ADM/financeiro em Financeiro → Carteira LcA — desligado, a chave não lê nada. **Sem senhas, sem dados pessoais, nunca outra empresa** (a empresa vem da chave) e sem nenhuma escrita.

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
├── conector-ia.js            # conector para IAs/ferramentas e porta do agente: chaves, escopos, webhooks, auditoria
├── dois-fatores.js           # verificação em 2 etapas no login (TOTP e recuperação)
├── dominio-loja.js           # domínio próprio da loja por empresa (pedido + autorização do Master)
├── fiscal-reforma.js         # Reforma Tributária IBS/CBS + normativa antiga
├── funcionario-email.js      # e-mail fixo do funcionário no domínio da empresa
├── gestao-router.js          # rotas de gestão (módulos administrativos)
├── impostos-estimador.js     # estimativa de impostos
├── master-indicadores.js     # indicadores do dashboard do Administrador Master
├── modulos-dependencias.js   # catálogo de módulos por segmento e dependências
├── notificacoes.js           # notificações ao ADM: opt-in, canais, eventos e anti-spam
├── permissoes.js             # autenticação, sessões e permissões empresa/unidade/grupo
├── persistencia.js           # escrita confirmada no banco, fila com retry e exclusão real
├── ponte-edras.js            # ponte autorizada com o EDRAS 360°: diagnóstico + movimentações do dia (opt-in/LGPD)
├── pwa-icons.js              # ícones do aplicativo instalável (PWA)
├── recrutamento.js           # vagas, candidatos, testes, banco de talentos e contratação
├── seg-operacao.js           # operação do segmento Segurança Corporativa
├── site.html                 # loja online (vitrine por empresa)
├── visitas.js                # contador privado de visitas às páginas públicas (sem IP/cookie)
├── admin-geral.js            # Administrador Geral da plataforma: metadados das empresas + saúde (sem dado interno)
├── testes-basicos.js         # checagens básicas rápidas
├── package.json              # dependências e scripts Node (start/dev; testes via node --test)
├── README.md                 # este documento
├── SECURITY.md               # política de segurança
├── docs/                     # guias: conector IA, 2 etapas, espelho de tributos, instalação limpa,
│                             #   instância única/conflitos, WhatsApp por empresa e reforma tributária
├── public/                   # telas servidas ao navegador
│   ├── dashboard.html        # painel principal do ERP
│   ├── erp.html              # página comercial do LcA-ERP
│   ├── login.html            # tela de login (número da empresa + matrícula + senha)
│   ├── criar-conta.html      # cadastro público de empresa (piloto/trial)
│   ├── financeiro-integracoes.js # Financeiro → Banco/BACEN/IRPF/Livro/LGPD
│   ├── vagas.html            # página pública de vagas da empresa
│   ├── teste-candidato.html  # teste/avaliação do candidato por link
│   ├── foto-candidato.js     # foto do candidato no recrutamento
│   ├── solicitar-senha.html / solicitacoes-senha.html / trocar-senha.html # recuperação e troca de senha
│   ├── modulos-gestao.html   # telas de módulos de gestão
│   ├── edras-estrategico.html # visão estratégica ligada ao EDRAS
│   ├── termo-adesao.html     # termo de adesão do aplicativo
│   ├── offline.html          # tela sem conexão do PWA
│   ├── i18n.js               # dicionário de idiomas PT/EN/ES
│   ├── voz.js                # operação por voz
│   ├── pwa.js / sw.js        # instalação do app e service worker (sem cache de dados)
│   └── manifest.webmanifest  # manifesto do aplicativo instalável
├── scripts/
│   └── instalacao-limpa.js   # utilitário de instalação limpa para cliente novo
├── sql/                      # migrações numeradas do Supabase (01 a 38, rodar em ordem)
└── testes/                   # testes automatizados unitários e de API por módulo (node --test)
    └── *.test.js             # assinatura, atendimento, avaliações, carteira, conector, 2 etapas,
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
- **Pendências honestas (atualizado em 2026-12-22):** a `sql/23-multinegocio-chaves.sql` foi rodada em produção em 2026-12-22 (ver “Supabase e migrações”) e a limpeza total da plataforma foi executada e conferida, restando a Assados nº 1 preservada; a categoria exibida na loja de uma empresa do segmento Segurança Corporativa ainda pode vir como “Restaurante e Delivery” em vez de seguir o segmento; a aba única de Segurança Corporativa pode mostrar contadores com dados de demonstração em empresa de teste; conferências visuais logadas (dashboard Master, cartão da empresa, Carteira LcA, Financeiro Banco/BACEN) e a visita do piloto panificadora seguem pendentes do dono.
- Catálogo de aplicação veicular de autopeças é manual (sem importação de catálogo de montadoras); a garantia da peça é registrada após a venda, não automaticamente no PDV.

## Roteiro

Entregues e provados ao vivo em 2026-12-12/13: baixa automática na venda (grade de vestuário e lote FEFO de farmácia), autopeças pronto para venda, WhatsApp por empresa, camadas do grupo (projeção, estratégias, análise matinal, compra/venda de marcas e eleição de CEO), cobrança recorrente em modo aviso e a ponte autorizada com o EDRAS 360°.

Próximos passos, **não tratados como prontos**:

- Redesenho transacional para multi-instância de verdade (leitura por demanda + transações no banco).
- Cobrança automática por provedor de pagamento (hoje Pix manual com confirmação auditada).

## Escopo e integrações

- Os envios de e-mail exigem configuração SMTP válida.
- O envio de SMS não está integrado por padrão; requer contratação e configuração de provedor compatível.
- **Integrações:** SEFAZ (NF-e/NFC-e/CT-e/MDF-e), CIOT ANTT/PEF e transportadoras têm cliente construído e testado com mock; a comunicação real de cada empresa só efetiva após ela preencher certificado A1 real/credenciais, testar a comunicação com resposta real e ativar — campo preenchido não significa integração ativa. **iFood** tem cliente real conectado e provado em sandbox em 2026-12-23 (OAuth `client_credentials` do app centralizado de teste, Client ID/Secret/Merchant por empresa cifrados/mascarados, botão **Testar comunicação** aprovando com resposta real, polling oficial de eventos com `x-polling-merchants` e acknowledgment, webhook assinado HMAC, pedido de teste chegando no ERP, deduplicação por ID do pedido inclusive no cancelamento e ações confirmar/preparar/pronto/despachar/cancelar/concluir por código): só marca conectado após resposta real do iFood; sandbox usa a conta de desenvolvedor perfil Pessoal/Estudante e a loja de teste do Portal do Desenvolvedor, e produção exige app de produção homologado com acesso ao merchant real. Uber Direct (todos os segmentos), 99 (só alimentação), WhatsApp Meta, Google Maps, Correios, Asaas sandbox, Cora Stage e SMTP seguem o mesmo padrão teste → cliente: prontos/testados no ambiente de teste quando ele existe, efetivando só com credencial/contrato/homologação do cliente ou parceiro. Integrações externas podem exigir credenciais, homologação, contrato e implementação adicional.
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

Regra do dono: todas as funcionalidades aparecem no catálogo para selecionar (primeiro acesso e Configurações → Segmento e módulos → Módulos ativos); pré-marcado só o padrão pertinente de cada um dos 18 segmentos (site/loja, bot e IA são padrão universal em todos os 18 segmentos; Segurança Corporativa é padrão do segmento Segurança e aparece no catálogo dos demais). Módulo fora do padrão pode ser inserido, mas quem libera para a empresa é o ADM master (botão **Master · Liberar módulos**, com senha e auditoria); sem liberação ele aparece como "(liberação do administrador)", desabilitado, e não ativa. **Marcar todos** (primeiro acesso e Configurações) marca só módulos habilitados do segmento + universais — nunca os travados; **Desmarcar todos** mantém site/bot/IA; e Concluir/Salvar nunca bloqueia por módulo travado: o servidor descarta o travado da seleção e grava o restante (correção 17/12 do usuário preso no primeiro acesso). O que já estava ativo continua ativo (grandfather). Menu acompanha: liberado/ativo aparece, não liberado não aparece no menu. Site/loja (`pedidos-site`), bot (`bot-config`, `bot-celular`) e IA (`ia-vendas`, `meta-ia`) são universais de verdade: sempre ativos para toda empresa, inclusive empresa existente com seleção salva antiga sem eles — no catálogo vêm marcados como "(padrão universal)" e não desmarcam; salvar módulos não desliga nenhum deles.
## Fiscal — Reforma Tributária IBS/CBS + normativa antiga (ativo)

Duas frentes ativas ao mesmo tempo, nos 18 segmentos: a **normativa antiga**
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
assinatura A1 e cliente de transmissão SEFAZ estão construídos; a
efetivação por empresa depende do certificado A1 real dela, do teste de
comunicação com resposta real e da ativação — sem isso o XML fica gerado
aguardando transmissão, sem fingir autorização. Matriz
automatizada dos 18 segmentos em `testes/fiscal-reforma-matriz.js`.


## Tecnologias da vaga FranQ — adotado e caminho futuro (2026-12-29)

A partir dos requisitos da vaga de Pessoa Engenheira de Software da FranQ,
o que o LcA-ERP já tinha, o que foi adotado e o que ficou como caminho
futuro — sem fingir que roda o que não roda. Detalhe em
[docs/ARQUITETURA.md](docs/ARQUITETURA.md) e [docs/APIS.md](docs/APIS.md).

- **Já tinha:** Node.js + Express no Render, banco relacional PostgreSQL
  (Supabase), APIs REST extensas (802 registros de rota no código), Git,
  entrega incremental e suíte de testes em `testes/`.
- **Adotado agora:** `eventos.js` (solução baseada em eventos: barramento
  pub/sub em processo, erro de ouvinte isolado) e `etl.js` (pipeline
  extrair → transformar → carregar puro e testável), com testes próprios
  (`testes/eventos-unit.test.js`, `testes/etl-unit.test.js`) no padrão
  TDD — caminho feliz, vazio e erro. São módulos prontos e testados,
  ainda não ligados a rota nenhuma, para não mudar comportamento de
  produção nesta entrega. Clean Code/Design Patterns: Observer/Factory
  nos eventos, Pipeline no ETL, módulo genérico sem regra de segmento
  (vale para os 37 segmentos).
- **Python/Django: não será adotado.** Django é o framework web completo
  do Python (ORM, admin, autenticação inclusos); decisão do Leandro:
  fora do caminho, sem migração. Se um dia houver serviço Python isolado,
  a preferência é **Flask**, bem mais leve (só o essencial). Hoje não há
  Python no ERP.
- **Go:** linguagem compilada de alta concorrência; não roda e não há
  necessidade declarada — Node atende o porte atual.
- **Serverless na prática já funciona; FaaS formal, ainda não.**
  Conferido no código (2026-12-29): webhooks sob demanda
  (`/api/ifood/webhook`, `/api/v2/infinitepay/webhook`,
  `/api/bot/webhook`), fila de webhooks do conector com retry/backoff,
  jobs periódicos (notificações, backup, polling iFood, limpezas) e o
  serviço do Render que dorme sem uso e acorda na requisição. O limite
  honesto: tudo isso roda dentro do mesmo processo Node — não há AWS
  Lambda nem função implantada separada no repositório.
- **AWS EKS/RDS e serverless/FaaS formal: só explicação e caminho
  futuro a verificar depois, sem migrar agora.** EKS é Kubernetes
  gerenciado (contêineres em escala), RDS é banco relacional gerenciado
  (hoje o papel é do Supabase/PostgreSQL) e FaaS formal é função sob
  demanda (ex.: Lambda) implantada e cobrada por chamada, acordando
  sozinha. A ordem de verificação, do
  menor para o maior passo — função serverless pontual, depois RDS,
  depois EKS — e o critério de ganho medido estão em
  [docs/ARQUITETURA.md](docs/ARQUITETURA.md). Produção continua
  Node/Render + Supabase.
