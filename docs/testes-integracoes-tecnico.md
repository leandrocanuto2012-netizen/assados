# Documento técnico — testes das integrações do LcA-ERP

Versão: 23/12/2026 · LcA-ERP (LcAdvisory / EDRAS 360°)
Público: cliente, contador e responsável técnico pela homologação.

## 1. Regra central: não existe certificado de teste da Fazenda

A Fazenda/SEFAZ **não distribui certificado nem documento genérico de
teste** para qualquer pessoa testar a integração. O caminho correto é:

- **Homologação SEFAZ** usa o **certificado digital A1 real da empresa**
  (e-CNPJ), com a empresa **credenciada/habilitada na UF** para emitir
  o documento (NF-e, NFC-e, CT-e ou MDF-e).
- Documento emitido em **ambiente de homologação não tem validade
  fiscal** — serve só para validar comunicação, assinatura e layout.
- Sem certificado A1 real e credenciamento, **não há como testar contra
  a SEFAZ**. Nesse caso vale a alternativa mock/local (seção 9), que
  prova o sistema sem transmitir nada.
- Nunca prometa nem aceite "certificado de teste da Fazenda": quem
  oferece isso está vendendo outra coisa.

O mesmo vale, em espírito, para CIOT (credenciamento na PEF/ANTT),
banco/fintech (conta e chaves da empresa) e transportadora (contrato e
credencial do provedor): a integração só efetiva com a credencial real
do cliente.

## 2. Fluxo de efetivação (vale para toda integração)

1. **Campo pronto:** o cliente preenche certificado/credenciais na tela
   indicada. Segredo entra mascarado, é guardado cifrado e **nunca**
   volta pela API nem aparece na tela depois de salvo.
   **Nunca envie certificado, senha ou chave por chat, e-mail ou
   WhatsApp** — só pela tela do sistema, logado como administrador.
2. **Testar comunicação:** botão **Testar comunicação** da integração
   (Notas Fiscais → Integrações fiscais). O sistema faz uma chamada
   real (status do serviço SEFAZ, status da PEF/transportadora, teste
   de conexão da carteira) e mostra o resultado honesto.
3. **Efetivar:** só depois de resposta real o status vira **efetivo**.
   Antes disso o status é **aguardando preenchimento** ou **aguardando
   teste** — e nada é transmitido, cobrado ou autorizado.
4. Para a SEFAZ, depois do teste OK o administrador liga
   **Transmissão SEFAZ ativa** na configuração fiscal. Sem ativar, o
   documento continua gerado aguardando transmissão.

Quem pode: **administrador, financeiro e gerente**. Operador,
conferente, encarregado, auxiliar e motorista são barrados no servidor.

## 3. Pré-requisitos por integração

### 3.1 SEFAZ — NF-e (55) e NFC-e (65)
- Empresa com CNPJ, inscrição estadual ativa e credenciamento para
  NF-e/NFC-e na UF (contador confirma; NFC-e também exige CSC/token do
  contribuinte na SEFAZ da UF quando aplicável ao QR Code).
- Certificado A1 e-CNPJ válido, do mesmo CNPJ da matriz.
- Dados da matriz completos: razão social, CNPJ, IE, UF, município e
  código IBGE do município.
- Classificação fiscal dos itens conferida com o contador (NCM, CFOP,
  CST/CSOSN, origem, categoria IBS/CBS).

### 3.2 SEFAZ — CT-e (57)
- Credenciamento como emissor de CT-e na UF, RNTRC quando aplicável,
  certificado A1 real e dados da matriz como acima.
- Ordem de transporte recebida no sistema para gerar o CT-e.

### 3.3 SEFAZ — MDF-e (58)
- Credenciamento para MDF-e, certificado A1 real, veículo (placa,
  tara, capacidade), condutor (nome e CPF) e ao menos um CT-e ou NF-e
  autorizado vinculado (chave de 44 dígitos).

### 3.4 CIOT — ANTT/PEF
- Credenciamento/contrato com uma PEF (Instituição de Pagamento
  Eletrônico de Frete) habilitada, endpoint base da API e
  credencial (token ou usuário/senha) fornecidos pela PEF.
- Dados do frete, contratante, contratado e veículo conforme a PEF pede.

### 3.5 Transportadora
- Contrato com a transportadora e credencial da API dela (endpoint
  base + token ou usuário/senha). Cotação, rastreio e etiqueta só
  respondem o que o provedor responder — preço/status nunca é inventado.

### 3.6 Banco/fintech (Carteira LcA)
- Conta da empresa na Cora, Asaas ou InfinitePay e as chaves oficiais
  de cada provedor. Saldo/extrato só aparecem com conta conectada de
  verdade; sem conexão, o sistema mostra "conecte sua conta".

### 3.7 EDRAS 360° (ponte)
- Autorização explícita do administrador da empresa no ERP
  (Assinatura → cartão EDRAS 360°) e vínculo da empresa no Console ADM
  do EDRAS. Sem os dois, nada espelha — por desenho (LGPD).

## 4. Onde inserir (sem segredo no chat)

| Integração | Tela | O que preencher |
|---|---|---|
| Certificado A1 + config fiscal | Configurações → Integrações fiscais **ou** Logística → Transporte → CT-e | UF, código IBGE UF/município, CNPJ, IE, cidade, ambiente (homologação/produção), série, arquivo `.pfx/.p12`, senha do certificado, ativar transmissão após o teste |
| CIOT | Logística → Transporte → CT-e (bloco CIOT) | Endpoint base da PEF, usuário, token/senha |
| Transportadora | Logística → Transporte → CT-e (bloco transportadora) | Nome, endpoint base, token |
| Banco/fintech | Financeiro → Carteira LcA | Client ID/certificado Cora, chave Asaas, InfiniteTag/chave/token InfinitePay |
| EDRAS | Assinatura → cartão EDRAS 360° | Autorização do ADM (revogável) |

Endpoints SEFAZ padrão por UF já vêm no sistema; se a UF mudar a URL,
o suporte pode sobrescrever por serviço na configuração
(`integracoes.sefaz_endpoints`), sem nova versão.

## 5. Ambientes

- **Homologação (ambiente 2):** testes contra a SEFAZ com certificado
  real; documento **sem validade fiscal**. É onde todo teste deste
  roteiro acontece primeiro.
- **Produção (ambiente 1):** só depois do roteiro de homologação
  aprovado e registrado (seção 10). Trocar o ambiente é decisão do
  administrador, com o contador ciente.
- CIOT/transportadora/banco: usar sandbox do provedor quando ele
  oferecer; sem sandbox, testar comunicação (status) antes de qualquer
  operação que gere código, etiqueta ou cobrança.

## 6. Roteiro de testes — SEFAZ

Dados fictícios de homologação: cliente "Cliente Teste Homologação",
item de teste com classificação conferida pelo contador, valores
baixos. Nunca usar dado de cliente real em homologação.

| # | Teste | Como | Resultado esperado |
|---|---|---|---|
| S1 | Sem certificado | Transmitir uma NF gerada | Recusa 409 "aguardando preenchimento", nada transmitido |
| S2 | Testar comunicação sem certificado | Notas Fiscais → Testar comunicação SEFAZ | "Aguardando preenchimento" e aviso de que não há certificado genérico de teste |
| S3 | Cadastrar A1 | Enviar `.pfx` + senha | Valida arquivo, senha, validade e CNPJ × empresa; status do certificado visível; senha nunca reaparece |
| S4 | A1 com senha errada / CNPJ divergente | Repetir S3 com dado errado | Recusa clara, nada cadastrado |
| S5 | Testar comunicação com A1 | Botão Testar comunicação SEFAZ | Resposta real da SEFAZ (cStat 107 = serviço em operação em homologação) e status efetivo |
| S6 | Ativar transmissão | Ligar "Transmissão SEFAZ ativa" e salvar | Configuração salva; documento novo nasce aguardando transmissão |
| S7 | Emitir e transmitir NF-e | Emitir NF → Transmitir SEFAZ | cStat 100 + protocolo, status autorizada; XML assinado guardado |
| S8 | Consultar | Consulta pela chave de 44 dígitos | Mesmo protocolo/status da SEFAZ |
| S9 | Rejeição | Emitir com dado fiscal errado de propósito (ex.: CFOP inválido) | Status rejeitada com cStat/motivo da SEFAZ, sem protocolo inventado |
| S10 | Cancelar | Cancelar NF autorizada com justificativa de 15–255 caracteres e senha | Evento registrado (cStat 135/101), status cancelada |
| S11 | Inutilizar | Inutilizar faixa de numeração não usada, com justificativa | cStat 102, protocolo de inutilização registrado |
| S12 | NFC-e | Gerar NFC-e e transmitir | Mesmo caminho da NF-e (modelo 65) |
| S13 | CT-e | Ordem recebida → emitir CT-e → transmitir | cStat 100 + protocolo ou rejeição com motivo |
| S14 | MDF-e | Emitir com CT-e/NF-e vinculado, placa e condutor → transmitir | cStat 100 + protocolo; DAMDFE imprimível com selo/data |
| S15 | Encerrar MDF-e | Encerrar com senha após autorizar | Evento de encerramento registrado |
| S16 | Permissão | Repetir transmitir como operador/conferente/motorista | 403 no servidor; gerente/financeiro/ADM acessa |
| S17 | Duplicidade | Transmitir de novo documento já autorizado | Recusa orientando consultar o protocolo |

## 7. Roteiro de testes — CIOT, transportadora, banco, EDRAS

| # | Teste | Resultado esperado |
|---|---|---|
| C1 | Gerar CIOT sem credencial | 409 pendente, nenhum código gerado |
| C2 | Preencher endpoint/credencial PEF e testar comunicação | Resposta real da PEF; status efetivo só então |
| C3 | Gerar CIOT de frete fictício | Código retornado pela PEF gravado; sem código na resposta = recusado pelo provedor, sem inventar |
| C4 | Consultar e cancelar CIOT (com senha) | Status conforme a PEF; cancelamento só marca após OK dela |
| T1 | Cotação sem transportadora cadastrada | 409 pendente |
| T2 | Cadastrar endpoint/token e testar | Resposta real do provedor; efetivo só então |
| T3 | Cotação, rastreio e etiqueta fictícios | Só dados que o provedor responder; erro dele aparece como erro |
| B1 | Carteira sem conta conectada | Saldo "—", extrato vazio, nenhum valor inventado |
| B2 | Conectar chave e testar conexão | Teste honesto por provedor; saldo/extrato reais só com conta conectada |
| E1 | EDRAS sem autorização da empresa | Nada espelha; leitura sem segredo responde 401/403 |
| E2 | Autorizar no ERP + vincular no Console EDRAS | Diagnóstico espelha agregados (sem nome de cliente/lote/endereço) |
| E3 | Revogar autorização | Leitura corta na hora |

## 8. Erros e rejeições esperados

- **cStat 100/150:** autorizado. **101/135/136/155:** cancelamento ou
  evento registrado. **102:** inutilização homologada.
  **103/105:** em processamento — consultar depois, não retransmitir.
  **107:** serviço em operação. **108/109:** serviço paralisado —
  aguardar a SEFAZ. **110/205/301/302/303:** denegado — contador
  resolve a irregularidade; documento denegado não se cancela.
- **Rejeição (demais cStat):** ler o motivo retornado, corrigir o dado
  (classificação, endereço, numeração) e gerar documento novo quando a
  regra exigir; nunca editar XML assinado na mão.
- **Falha de comunicação (timeout/TLS):** documento **não** autorizado;
  consultar pela chave antes de retransmitir para não duplicar.
- **Certificado vencido/divergente:** status do certificado mostra;
  renovar o A1 e recadastrar.

## 9. Alternativa mock/local (sem certificado real)

Para provar o sistema antes de o cliente providenciar o A1 real:

- Testes automatizados do repositório rodam com transporte mock:
  `node --test testes/integracoes-fiscais-unit.test.js` (assinatura
  A1 com certificado gerado localmente só para o teste, cliente SEFAZ
  mock autorizar/consultar/cancelar/inutilizar, MDF-e/DAMDFE, CIOT e
  transportadora mock, estado honesto) e
  `node --test testes/integracoes-fiscais-api.test.js` (pendente sem
  certificado, segredo mascarado, operacional barrado).
- Isso prova código, assinatura e fluxo — **não** prova a SEFAZ da UF,
  o credenciamento da empresa nem a PEF/transportadora. Homologação
  real continua dependendo do cliente (seção 3).

## 10. Evidências e critérios de aceite

Registrar por teste: data/hora, ambiente, usuário/cargo, documento
(número/chave), cStat e motivo, protocolo quando houver, print da tela
e XML assinado/retorno quando aplicável. Sem evidência, teste não
conta como feito.

Aceite para produção, todos obrigatórios:

1. S1–S17 e C1–C4/T1–T3/B1–B2/E1–E3 aplicáveis executados em
   homologação/sandbox com evidência.
2. Contador validou classificação fiscal e credenciamento na UF.
3. Administrador trocou o ambiente para produção ciente do contador.
4. Primeiro documento real conferido na consulta pública da SEFAZ.

## 11. Pendências externas (não dependem do sistema)

- Certificado A1 real e credenciamento/habilitação da empresa em cada
  UF/documento; CSC da NFC-e quando a UF exigir.
- Contrato/credenciamento com PEF (CIOT) e com a transportadora.
- Contas e chaves oficiais de banco/fintech.
- NFS-e padrão nacional: o sistema gera a DPS; a transmissão ao
  ambiente nacional segue o mesmo fluxo (certificado real + teste +
  ativação) quando o município/empresa estiver habilitado.
- Mudanças de URL/layout da SEFAZ: endpoint sobrescrevível na
  configuração; layout novo exige atualização do sistema.

## 12. Matriz integrações externas — teste → cliente (23/12/2026)

Regra: campo pronto, cliente insere ID/credencial (cifrado/mascarado),
**Testar comunicação** e só após resposta real fica efetiva. Menu só
onde faz sentido: **iFood/99 só alimentação; Uber todos os segmentos;
PDV também na logística** (venda de serviço).

| Integração | Cliente real | Sandbox/teste oficial | Cliente insere | Homologação pendente |
|---|---|---|---|---|
| Uber Direct | OAuth, cotação, criar/consultar/cancelar entrega | Credencial Test mode | Customer/Client ID + Secret | Conta produção + billing/aprovação Uber |
| iFood | OAuth, polling eventos, ack, consultar/confirmar/preparar/despachar/cancelar, sincronizar sem duplicar | Loja/app de teste do portal | Client ID/Secret + Merchant ID | App produção + homologação iFood |
| 99Food | Token da loja + assinatura webhook | Sandbox no portal (parceiro aprovado) | App ID/Secret + App Shop ID | Aprovação parceiro/NDA |
| WhatsApp Meta | Graph API: validar número/token, template hello_world, texto/template | Número de teste do app | Phone Number ID/WABA + token | Número real, template aprovado, opt-in |
| Google Maps | Geocode + teste | Sem sandbox (cota) | Chave API | Billing Google do cliente |
| Correios CWS | Token CWS | Homologação CWS | Usuário/código/cartão | Contrato ativo |
| Asaas | Teste `/myAccount` | Sandbox `api-sandbox.asaas.com` | Chave (teste/produção) | Conta produção |
| Cora | Teste mTLS `/token` | Stage | Client ID + certificado/chave PEM | Integração Direta aprovada |
| InfinitePay | Handle/chave guardados | Sem sandbox público | InfiniteTag/chave/token | 1ª cobrança real confirma |
| SEFAZ/CT-e/MDF-e/CIOT/transportadoras | Ver seções 1–11 | Homologação UF/PEF | A1/credenciais | Credenciamento cliente |
| E-mail SMTP | `verify` sem enviar | Sem sandbox | Variáveis servidor | Conta/domínio reais |

EDRAS 360° (auditoria 23/12): Pix/WhatsApp/SMTP têm cliente real por
variável de ambiente do operador, sem campo do cliente, sem teste de
comunicação dedicado e sem sandbox no código; ponte ERP tem teste de
estado/selo fail-closed. Item 6/7 do fechamento (Pix/WhatsApp) segue
por último, decisão do Leandro.
