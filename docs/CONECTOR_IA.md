# Conector para IAs e ferramentas — LcA-ERP

Integração **somente leitura** para ferramentas de IA, planilhas, BI e
relatórios externos lerem dados **agregados** de uma empresa do
LcA-ERP, com chave própria criada pelo ADM da empresa.

## Como funciona (para o ADM)

1. No painel, abra **Gestão → Integrações / Conector IA** (só o ADM da empresa vê).
2. Dê um **nome** ao conector (ex.: "Assistente de relatórios"),
   escolha os **escopos** de leitura e clique em **Criar conector e
   gerar chave**.
3. A chave (`lca_<id>_<segredo>`) é mostrada **uma única vez**.
   Guarde num cofre de senhas e cole na ferramenta. O sistema guarda
   só o **hash SHA-256** da chave — nem o ADM nem a plataforma
   conseguem recuperá-la depois. Perdeu? Revogue e crie outro.
4. A tela lista cada conector (nome, escopos, criado em, último uso,
   estado) com **Revogar** individual e **Revogar TODOS**. Revogar
   vale **na hora**: a próxima chamada com a chave recebe `401`.
   Quem revogou, quando e qual conector fica na **auditoria** da
   própria tela (junto com cada leitura e cada recusa; recusa
   repetida com a mesma chave é registrada no máximo 1×/minuto,
   para não virar amplificação de escrita).
5. Sem conector criado, nada muda para a empresa: nenhuma ferramenta
   externa lê dado algum.

Limites: até 10 conectores ativos por empresa; 120 chamadas por
minuto por chave (`429` acima disso).

## Acesso de funcionários (liberação pelo ADM)

O ADM mantém **acesso total**. Além dele, o ADM pode liberar
funcionários um a um, na seção **Acesso de funcionários ao
conector** da mesma tela, escolhendo:

- **Pode gerar chaves** — cria conectores vinculados a ele, só com
  escopos dentro do teto.
- **Pode usar/ler** — acessa a tela, vê os conectores vinculados a
  ele e a auditoria deles.
- **Pode revogar** — revoga os conectores vinculados a ele.
- **Pode revogar TODOS** — revoga qualquer conector da empresa,
  inclusive o botão Revogar TODOS (permissão separada e explícita).
- **Teto de escopos** — o máximo que ele pode conceder/usar
  (ex.: só `vendas`). Pedir escopo acima do teto recebe `403`.

Regras:

- Funcionário **sem liberação** não vê o menu, não abre a tela e
  recebe `403` claro em todas as rotas de gestão. A checagem é no
  servidor, **a cada chamada**: liberar/alterar/revogar vale na
  hora, mesmo com a sessão do funcionário já aberta.
- Funcionário liberado vê **só os conectores vinculados a ele**
  (dono ou criador) e a auditoria deles — nunca os do ADM nem os de
  colegas. O ADM também pode criar uma chave já vinculada a um
  funcionário liberado (dentro do teto dele).
- **Revogar a liberação do funcionário revoga junto todas as
  chaves vinculadas a ele** (efeito imediato, `401`). É a regra mais
  segura: chave que o funcionário gerou ou conhecia não sobrevive à
  saída dele. Se a ferramenta continuar, o ADM cria um conector
  novo. Chaves do ADM e de outros funcionários não são afetadas.
- Tudo auditado na tela: liberar, alterar, revogar funcionário,
  gerar/usar/revogar chave — com quem fez, quando e sobre quem.
- Empresa sem liberação nenhuma (inclusive a Casa de Assados) se
  comporta exatamente como antes: só o ADM acessa.

## Escopos (somente leitura, agregados)

| Escopo | Endpoint | O que sai |
|---|---|---|
| — (qualquer chave válida) | `GET /api/conector/v1/quem-sou` | Empresa dona da chave, nome/escopos do conector, lista de endpoints (teste de conexão). |
| `resumo_financeiro` | `GET /api/conector/v1/resumo` | Faturamento (mês atual, mês anterior, 90 dias), resultado/margem de 90 dias, clientes ativos (quantidade). |
| `vendas` | `GET /api/conector/v1/vendas` | Quantidade de vendas e ticket médio (90 dias), faturamento por período. |
| `estoque` | `GET /api/conector/v1/estoque` | Itens com saldo, valor em estoque, quantidade abaixo do mínimo e a lista de produtos abaixo do mínimo (nome do catálogo, saldo, mínimo; até 50). |
| `contas` | `GET /api/conector/v1/contas` | A receber/pagar abertos, vencidas (quantidade/valor) e a vencer em 7/30 dias — agregados, sem nomes. |

Nunca sai: senha ou hash de senha, dado pessoal de cliente ou
funcionário, dado de outra empresa (a empresa vem da chave, não de
parâmetro), nem qualquer escrita — o conector não cria, altera ou
apaga nada.

## Autenticação e erros

```bash
curl -H "X-Api-Key: SUA_CHAVE" https://assados.onrender.com/api/conector/v1/resumo
# ou
curl -H "Authorization: Bearer SUA_CHAVE" https://assados.onrender.com/api/conector/v1/resumo
```

- `401` — chave ausente, inválida ou **revogada**.
- `403` — chave válida, mas sem o escopo daquele endpoint.
- `429` — limite de 120 chamadas/minuto da chave atingido.
- `200` — JSON com `sucesso: true`, `empresa`, `gerado_em`,
  `periodo` (janela de 90 dias) e a fatia do escopo.

Contrato machine-readable: `GET /api/conector/v1/openapi.json`
(OpenAPI 3, público — descreve os endpoints, não contém dados).

## Gestão (sessão do ADM, não a chave)

| Rota | O que faz |
|---|---|
| `GET /api/conector-ia/acesso` | Qualquer logado: `{ acesso, eh_adm, liberacao }` (menu/tela). |
| `GET /api/conector-ia` | Lista conectores (sem hash), auditoria, escopos e endpoints — ADM vê tudo; funcionário liberado, só os dele. Sem liberação: `403`. |
| `POST /api/conector-ia/liberacoes` `{ funcionario_id, pode_gerar, pode_usar, pode_revogar, pode_revogar_todos, pode_webhooks, escopos: [...] }` | Só ADM: libera/altera funcionário e o teto dele. |
| `POST /api/conector-ia/liberacoes/:funcionarioId/revogar` | Só ADM: corta o funcionário na hora e revoga as chaves vinculadas a ele. |
| `POST /api/conector-ia/chaves` `{ nome, escopos: [...], dono_funcionario_id? }` | Cria; devolve a chave **só nesta resposta** (`201`). Funcionário: só com `pode_gerar` e dentro do teto. |
| `POST /api/conector-ia/chaves/:id/revogar` | Revoga um conector (idempotente). Funcionário: só os dele, salvo `pode_revogar_todos`. |
| `POST /api/conector-ia/chaves/revogar-todas` | Revoga todos os ativos de uma vez (ADM ou `pode_revogar_todos`). |
| `POST /api/conector-ia/webhooks` `{ nome, url, eventos: [...], dono_funcionario_id? }` | Cadastra webhook; devolve o segredo **só nesta resposta** (`201`). ADM ou funcionário com `pode_webhooks`. |
| `POST /api/conector-ia/webhooks/:id/revogar` / `revogar-todos` | Revoga e cancela a fila pendente. |
| `POST /api/conector-ia/webhooks/:id/teste` | Enfileira o evento `teste` para aquele webhook. |
| `POST /api/conector-ia/webhooks/verificar` | Avalia agora os eventos de estado e enfileira os presentes. |

A empresa é sempre a da sessão — ninguém cria nem revoga conector
de outra empresa. Funcionário sem liberação e diretoria de grupo
recebem `403`. Revogar continua possível mesmo com a assinatura
bloqueada (sessão restrita): cortar acesso externo nunca espera o
pagamento.

## Segurança / LGPD

- Chave com 256 bits aleatórios; guardada só como hash SHA-256,
  comparação em tempo constante; nunca registrada em log nem na
  auditoria (a auditoria guarda quando, endpoint, escopo e
  sucesso/recusa — sem a chave).
- Sem chave global da plataforma: cada chave é de uma empresa e só
  lê aquela empresa, nos escopos que o ADM escolheu.
- Persistência em `configuracoes_sistema` (chave
  `conector_ia_estado`, JSON por empresa) — sem migração nova;
  sobrevive a restart. Mutações serializadas por empresa: auditoria
  de uso nunca ressuscita chave revogada.
- Base legal: o ADM da empresa (controladora dos dados) cria e revoga
  o acesso; os dados expostos são agregados operacionais da própria
  empresa, sem dados pessoais.

## Webhooks (eventos do ERP para a sua ferramenta/IA)

Na seção **Webhooks** da tela, o ADM (ou funcionário com a
permissão **gerenciar webhooks**) cadastra nome, **URL HTTPS
pública** e os **eventos assinados**. O **segredo** (`whsec_...`) é
gerado e mostrado **uma vez**; no banco ele fica só **cifrado**
(AES-256-GCM com chave do ambiente do servidor —
`CONECTOR_WEBHOOK_CHAVE` dedicada, ou a `SUPABASE_KEY` que já é
segredo do servidor; sem material no ambiente o cadastro é
recusado com `503`, nunca guarda texto puro). Trocar a chave do
ambiente invalida os segredos antigos: recadastre os webhooks.

### Eventos (só os que disparam de verdade)

| Evento | Quando dispara | Dados (mínimos, sem dado pessoal) |
|---|---|---|
| `venda_realizada` | Caixa autentica e conclui uma venda | `venda_id`, `codigo`, `total`, `forma_pagamento`, `itens_qtd`, `unidade_id` |
| `novo_pedido_loja` | Pedido novo na loja online | `pedido_id`, `numero`, `total`, `tipo_entrega` |
| `assinatura_vencendo` | Trial/assinatura a 7, 3 ou 1 dia(s) do vencimento | `situacao`, `vencimento`, `dias_restantes` |
| `assinatura_vencida` | Assinatura vencida/bloqueada | `situacao`, `vencimento`, `dias_restantes` |
| `conta_vencida` | Contas vencidas em aberto (resumo diário) | `referencia` |
| `estoque_minimo` | Produtos abaixo do mínimo (resumo diário) | `referencia` |
| `ponte_edras_autorizada` / `ponte_edras_revogada` | ADM autoriza/revoga o diagnóstico EDRAS | `autorizado` |
| `teste` | Botão **Enviar teste** na tela | `mensagem` |

Eventos de estado (assinatura/contas/estoque) são avaliados de 6
em 6 horas e no botão **Verificar eventos agora**, com dedupe (o
mesmo aviso não repete). Corpo da entrega:

```json
{
  "id": "whd_...",
  "evento": "venda_realizada",
  "empresa_id": 2,
  "ocorrido_em": "2026-12-13T15:00:00.000Z",
  "dados": { "venda_id": 123, "total": 150.0 }
}
```

### Assinatura HMAC (conferir no receptor)

Headers: `X-LcA-Event`, `X-LcA-Delivery` (id da entrega) e
`X-LcA-Signature: t=<unix>,v1=<hex>`, onde
`v1 = HMAC-SHA256(segredo, t + "." + corpo_bruto)`. Confira a
assinatura com comparação em tempo constante e rejeite `t` fora de
uma tolerância curta (ex.: 5 minutos) contra replay. Responda
`2xx` para confirmar; qualquer outro status (inclusive redirect,
que **não é seguido**) entra na fila de retry.

### Fila, retry e revogação

- Entrega **assíncrona e persistida**: o evento entra na fila e a
  operação do ERP não espera o receptor. Estado de cada entrega
  (pendente/entregue/falhou/cancelada, tentativas, último HTTP/erro)
  aparece em **Entregas recentes**.
- **Retry com backoff**: 1m, 5m, 30m, 2h, 6h — teto de 5
  tentativas, depois `falhou`. Timeout de 5s por tentativa.
- **Revogar** um webhook ou **todos**: efeito imediato, a fila
  pendente dele é **cancelada** e nada mais é entregue. A lista
  mostra nome, URL mascarada (caminho/query ocultos), eventos,
  criado em, último envio/resultado e estado.
- Funcionário só gerencia webhook com a permissão **gerenciar
  webhooks** na liberação dele, e só os vinculados a ele (revogar
  todos exige também `pode_revogar_todos`). **Revogar a liberação
  do funcionário revoga os webhooks dele** e cancela a fila.
- Auditoria completa na tela: cadastrar, revogar, entregar e
  falhar (quem/quando) — sem segredo e sem URL completa.

### Proteção SSRF

Só **HTTPS na porta 443**, sem usuário/senha embutidos na URL.
Localhost, domínios internos (`.local`, `.internal` etc.) e IP
literal privado/reservado/link-local/metadata (ex.:
`169.254.169.254`) são recusados no cadastro. Em **cada entrega** o
DNS é resolvido e **todos** os IPs são validados como públicos; a
conexão é feita no **IP validado** com TLS/SNI e certificado do
hostname (anti DNS-rebinding), **redirect não é seguido**,
timeout de 5s e resposta limitada a 64KB e descartada. A variável
`CONECTOR_WEBHOOK_PERMITIR_LOCAL=1` libera `http://127.0.0.1` só
para teste local controlado — **nunca** definir em produção.

## Porta de agente (tipo JIM) — visão de ambiente

Um agente externo autorizado consulta o ambiente da empresa numa
chamada só. O ADM cria a chave em **Integrações / Conector IA** com
o escopo **`ambiente`** (e os escopos das fatias que quer liberar:
`resumo_financeiro`, `vendas`, `estoque`, `contas`).

```bash
curl -H "X-Api-Key: lca_..." https://assados.onrender.com/api/conector/v1/ambiente
```

Resposta: empresa, segmento, carteira agregada (conexões Cora/
Asaas/InfinitePay e total de vendas InfinitePay; saldo `null` sem
conta conectada — nada inventado) e somente as fatias cujos escopos
a chave possui. Sem chave/inválida/revogada: **401**. Sem o escopo
`ambiente`: **403**. Limite de 120 chamadas/min por chave, auditoria
de cada uso e isolamento total por empresa (a empresa vem da chave).

## Catálogo público para agentes de compra

Sem chave, só vitrine (nome, categoria, preço — sem custo, estoque
interno ou dado pessoal):

- `GET /api/agente/catalogo?loja=<id-ou-slug>` — JSON de produtos e preços.
- `GET /llms.txt?loja=<id-ou-slug>` — mesmo catálogo em texto/Markdown
  para agentes de IA descobrirem a loja.

### Escopos do agente (somente leitura)

`ambiente`, `agenda`, `tarefas`, `vencimentos`, `pedidos`,
`clientes` (agregado) e `funcionarios` (agregado por cargo/status,
sem nomes/salários), além de `resumo_financeiro`, `vendas`,
`estoque` e `contas`. Cada um tem endpoint próprio
`/api/conector/v1/<escopo>` e entra na visão `/ambiente` quando a
chave o possui. **Escrita não existe**: qualquer ação futura do
agente só com confirmação explícita do ADM.

### Interruptor do agente (ADM e financeiro com permissão)

Em **Financeiro → Carteira LcA** há o interruptor **Agente da
empresa**, padrão **desligado** para empresa nova. Desligado, a
chave não lê dado nenhum: os endpoints de dados respondem **403**
com `agente_desligado: true`. Religar volta a ler na hora. ADM e funcionário do financeiro com permissão (cargo financeiro/gerente/tesoureiro ou liberado na carteira) ligam/desligam; sem permissão, 403 (`POST /api/carteira/agente` com `{ "ligado": true }`),
com auditoria de quem ligou/desligou e quando, visível na tela.
