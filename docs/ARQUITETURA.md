# Arquitetura do LcA-ERP

Documento honesto do que roda hoje, do que foi adotado em 2026-12-29 a partir
das tecnologias pedidas na vaga de Pessoa Engenheira de Software da FranQ, e
do caminho futuro a verificar depois. Nada aqui finge tecnologia que não roda.

## O que roda hoje

```text
Navegador / PWA (public/, site.html)
        |  HTTPS
        v
Node.js + Express no Render  (server-supabase.js + módulos na raiz)
        |                         \
        |                          -> Ponte autorizada -> EDRAS 360
        v
Supabase (PostgreSQL relacional) — banco único, isolamento por empresa_id
```

- **Node.js + Express** é a stack do servidor (a vaga cita Node.js como
  destaque — já era a realidade do ERP, não foi troca).
- **Banco relacional**: PostgreSQL via Supabase, com migrações em `sql/`
  (36 arquivos na data deste documento) e isolamento por empresa. O master é
  a "loja de ERPs": não conta como ERP nem como empresa nos indicadores.
- **37 segmentos** no catálogo, sobre a mesma plataforma ("condomínio de
  ERPs"): regra de negócio nova vale para todos os segmentos, salvo regra
  declarada do próprio segmento.
- **APIs REST** extensas — ver [APIS.md](APIS.md).
- **Git + GitHub** para versionamento e publicação; deploy no **Render**.
- **Testes**: `testes/*.test.js` (120 arquivos antes desta entrega; 122 com
  os dois novos), rodando com o test runner do próprio Node
  (`node --test testes/`). TDD é a prática adotada para módulo novo: teste
  junto, cobrindo caminho feliz, vazio e erro.
- **Ágil**: entrega incremental em commits pequenos sobre a `main`,
  conferindo o estado ao vivo antes e depois de publicar.

## Adotado em 2026-12-29 (vaga FranQ)

### Eventos — `eventos.js`

Solução baseada em eventos dentro do processo: barramento pub/sub
(padrão Observer). Quem produz um fato publica (`venda.registrada`,
`estoque.baixo`); quem se interessa assina. Erro de um ouvinte não derruba
os outros nem quem publicou; publicar sem ouvinte é válido; cancelar é
idempotente; `*` escuta tudo (auditoria).

**Estado real:** módulo pronto e testado (`testes/eventos-unit.test.js`),
ainda **não ligado** a nenhum ponto do servidor — de propósito, para não
mudar comportamento de produção nesta entrega. A ligação futura é publicar
nos pontos que hoje chamam o próximo módulo direto (ex.: venda → estoque/
notificação/ponte EDRAS), um de cada vez, com teste.

### ETL — `etl.js`

Pipeline extrair → transformar → carregar, puro e testável. Antes o ETL
existia implícito dentro de cada rota (importação, espelho de tributos
ERP → EDRAS, exportação); agora há o trilho único: vazio é válido,
descarte (`null`) conta separado, expansão (lista) vira N registros, erro
de um registro não derruba o lote e erro de extrair/carregar rejeita sem
fingir sucesso.

**Estado real:** módulo pronto e testado (`testes/etl-unit.test.js`) e
**ligado a um fluxo real** em 2026-12-29 (autorização do Leandro):
`montarMovimentacoes` em `ponte-edras.js`, o espelho operacional
ERP → EDRAS servido por `GET /api/ponte-edras/movimentacoes`
(somente leitura, atrás do segredo da ponte e do opt-in da empresa).
Escolhido por ser o fluxo de menor risco: função pura, sem escrita,
sem regra de segmento/cargo, igual para os 37 segmentos.

Como ficou a ligação, sem mudar entrada nem saída da rota:

- **Extrair:** os laços existentes coletam candidatos das 14 coleções
  (vendas, caixa, estoque, contas, ponto, comandas, OS, pedidos do
  site, CRM, auditoria, checklists, devoluções, remessas etc.), na
  mesma ordem e com a mesma descrição/pessoa/módulo/valor crus.
- **Transformar:** `transformarLote` (versão síncrona do `etl.js`,
  porque a rota é síncrona — `executarETL` async mudaria a assinatura
  de quem chama) valida instante e dia em America/Sao_Paulo e formata
  o item; candidato sem hora válida ou fora do dia é descartado
  (`null`), como antes.
- **Carregar:** ordenar por instante, cortar em 1000 e montar a
  resposta, como antes.
- **Erro:** erro de transformação não é isolado em silêncio neste
  fluxo — o primeiro erro é relançado, igual ao comportamento
  anterior (sem lote parcial fingido de sucesso; registro `null`
  numa coleção continua lançando `TypeError`, como antes).

**Prova:** bateria de equivalência de 19 casos rodada contra o código
antes e depois da ligação, com diff vazio (normal com as 14 fontes,
vazio/`null`/ausente, coleção de tipo errado, empresa `null`, outro
dia, teto de 1000 na mesma hora, registro `null`, valores de tipos
variados, texto longo, limites de fuso, falha de `dataSP`/`horaSP`).
Os casos permanentes ficaram em
`testes/ponte-edras-etl-movimentacoes.test.js`, junto de
`testes/etl-unit.test.js`, `testes/eventos-unit.test.js`,
`testes/ponte-edras-unit.test.js` e `testes/ponte-edras-api.test.js`.

**Limites desta ligação:** só o miolo de transformação usa o ETL; a
extração continua nos laços por coleção (cada fonte tem regra própria
de descrição) e não há agendamento, fila nem carga incremental. Os
demais fluxos (importação, espelho de tributos, diagnóstico) seguem
como estavam — ligar um por vez, com a mesma prova de equivalência.

**Como usar** (quem chama decide origem, destino e quando roda):

```js
const { executarETL } = require('./etl');
const resumo = await executarETL({
  extrair: async () => lerLinhasDaPlanilha(),       // lista, [] ou null
  transformar: [normalizarProduto, validarPreco],   // null descarta; lista expande
  carregar: async (registros) => gravarProdutos(registros), // pode devolver a contagem
  pararNoErro: false // padrão: erro de 1 registro é isolado em resumo.erros
});
// resumo = { extraidos, transformados, carregados, descartados, erros }
```

`transformarLote(registros, transformacoes)` é a versão pura/síncrona só
da etapa de transformação, para reusar sem origem/destino.

**Casos de mesa cobertos** (`node testes/etl-unit.test.js`): fluxo
completo; vazio (`[]`/`null`/`undefined` carrega `[]` e zera, sem erro
inventado); descarte `null`/`undefined` contado separado; expansão
1→N e expansão vazia; erro síncrono e assíncrono de um registro isolado
com índice, lote segue; `pararNoErro` derruba e não entrega lote parcial
ao destino; falha de conexão na origem rejeita sem chamar o destino;
falha de conexão no destino rejeita sem sucesso fingido; tipo errado
(texto no lugar da lista — não vira lista de letras —, função ausente/
errada, opções nulas) é `TypeError` claro; iterável (`Set`) extrai;
destino confirmando contagem parcial é respeitado.

**Limites honestos:** é orquestração em memória de um lote por chamada —
sem agendamento, sem fila, sem checkpoint/retomada, sem carga
incremental, sem transação entre origem e destino (se o destino gravar
metade e falhar, quem chama trata; o resumo não finge). Não valida regra
de negócio nem de segmento: a transformação é de quem chama, igual para
todos os segmentos. Não registra aceite/consentimento LGPD por ninguém.

**Caminho para ligar os próximos fluxos:** o primeiro foi o espelho de
movimentações (acima). Para o próximo (ex.: importação de produtos ou
espelho de tributos ERP → EDRAS), o mesmo roteiro: escolher UM fluxo,
trocar só o miolo mantendo a mesma entrada/saída, provar equivalência
antes/depois + mesa (vazio/erro/conexão) e publicar um por vez.
Agendamento/fila, se um dia precisar, entra por fora chamando o
pipeline — não dentro dele.

### Clean Code / Design Patterns

Os dois módulos seguem o padrão dos módulos puros que já existiam
(ex.: `porte-empresa.js`): `'use strict'`, função pequena com nome claro,
validação de entrada com erro explícito, sem regra de segmento/empresa/
cargo dentro de módulo genérico, exportação explícita no fim. Padrões
usados: Observer e Factory (`eventos.js`), Pipeline/Pipe (`etl.js`).

### Regras que nenhum módulo novo muda

- LGPD: aceite/consentimento de ofertas só a própria empresa registra ou
  revoga; ADM/master só vê status/protocolo (somente leitura). Evento e
  ETL não registram aceite por ninguém.
- Master é loja de ERPs, não ERP/empresa; aba TI só no ERP, nunca no EDRAS.
- Sem dado de teste criado em produção.

## O que cada tecnologia da vaga é — e a decisão

| Tecnologia | O que é | Situação no LcA-ERP |
| --- | --- | --- |
| Node.js | Runtime JavaScript no servidor | **Já roda** (Express, Render) |
| Banco relacional | Tabelas com relação e integridade (SQL) | **Já roda** (PostgreSQL/Supabase) |
| APIs | Contratos HTTP entre sistemas | **Já roda** (REST, ver APIS.md) |
| Git / ágil | Versionamento e entrega incremental | **Já é a prática** |
| Eventos | Módulos reagindo a fatos, sem chamada direta | **Adotado** (`eventos.js`, em processo) |
| ETL | Extrair → transformar → carregar dado | **Adotado** (`etl.js`) |
| TDD | Teste antes/junto da função, vazio e erro inclusos | **Prática adotada** p/ módulo novo |
| Data Storage/Architecture | Como o dado é guardado e organizado | PostgreSQL único + isolamento por empresa; evolução futura abaixo |
| Python + Django | Django é um framework web completo ("baterias inclusas": ORM, admin, autenticação) em Python | **Não será adotado.** Decisão do Leandro (2026-12-29): Django fora do caminho, sem migração. Se um dia houver um serviço Python isolado, **Flask** — framework mínimo, bem mais leve, só o essencial — é a preferência declarada; hoje não há Python no ERP e nada muda |
| Go | Linguagem compilada, rápida, comum em serviço de alta concorrência | Não roda; sem necessidade declarada — Node atende o porte atual |
| AWS EKS | Kubernetes gerenciado da AWS (orquestra contêineres em escala) | Não roda; caminho futuro a verificar (abaixo) |
| AWS RDS | Banco relacional gerenciado da AWS | Não roda; hoje o papel é do Supabase/PostgreSQL |
| Serverless / FaaS | Função sob demanda (ex.: AWS Lambda): roda só quando chamada, sem servidor ligado 24h | **Na prática, parcialmente já funciona** (webhooks/jobs/serviço que dorme e acorda — seção abaixo); FaaS formal (Lambda) não adotado |

## Serverless na prática — o que já funciona (conferido no código, 2026-12-29)

O Leandro afirmou que serverless já está implementado nos sistemas.
Conferindo o código do ERP, a afirmação tem base prática, com um limite
claro de nome:

**Já funciona como serverless na prática:**

- **Webhooks sob demanda** — função que só roda quando o parceiro chama:
  `POST /api/ifood/webhook`, `POST /api/v2/infinitepay/webhook` (e
  `/api/carteira/infinitepay/webhook`), `POST /api/bot/webhook`. Nada
  fica processando à toa esperando; chegou o evento, processa.
- **Fila de webhooks do conector com retry** — eventos de estado da
  empresa são enfileirados e entregues com backoff
  (`processarFilaWebhooksConector`, timer de 30s, varredura de eventos
  de 6 em 6 horas), no estilo de uma fila de funções assíncronas.
- **Jobs internos periódicos** (`setInterval`): notificações (6h),
  backup agendado, polling do iFood, limpeza de sessões e de desafios
  de dois fatores, heartbeat de instância única (60s), fila de
  notificações do bot WhatsApp (30s, `GET /api/bot/notificacoes/fila`).
- **Serviço que dorme e acorda no Render** — sem uso, a instância
  hiberna; a primeira requisição acorda o serviço (cold start
  perceptível na primeira chamada). É o comportamento "paga/usa sob
  demanda" típico de serverless, na hospedagem atual.

Esses pontos estão **marcados no código** com o comentário
`DESTAQUE SERVERLESS (sob demanda)` — em `server-supabase.js` (webhooks
iFood e bot, fila do conector, jobs de notificações/iFood/backup/limpeza
de sessões), em `server-supabase2/rotas/infinitepay-checkout.js` (webhook
InfinitePay) e em `bot-whatsapp.js` (fila de notificações). São só
comentários: nenhuma lógica foi alterada para marcar.

**O que ainda NÃO é (sem prova no código, não alegar):**

- **FaaS formal** — não há AWS Lambda (nem equivalente) no repositório:
  nenhuma função implantada separada, nenhum SDK/configuração de nuvem
  de função. As "funções sob demanda" acima rodam **dentro do mesmo
  processo Node** do ERP.
- Consequência prática do limite: job de timer só roda com o processo
  acordado; webhook acorda o serviço, mas paga o cold start. Num FaaS
  formal cada função acordaria sozinha, com escala e cobrança por
  chamada — é esse o passo futuro a verificar, não uma realidade atual.

## Caminho futuro AWS/serverless formal — verificar depois, sem migrar agora

Isto é explicação e roteiro de verificação, **não** migração em curso.
Hoje produção é Node/Render + Supabase, e continua assim.

O que seria, em ordem de menor para maior mudança:

1. **Serverless pontual (FaaS)**: uma função isolada para tarefa esporádica
   e sem estado (ex.: processar webhook, gerar arquivo, rodar um ETL de
   `etl.js` agendado). É o passo menor: o ERP continua onde está e só
   chama a função. Verificar antes: custo por chamada, tempo limite da
   função, como ela acessa o banco sem abrir o banco para a internet e
   onde fica o segredo.
2. **RDS**: trocar o PostgreSQL gerenciado atual por PostgreSQL gerenciado
   na AWS. Só faz sentido junto de uma mudança maior de nuvem; verificar
   backup, janela de manutenção, custo fixo mensal e migração sem parar
   o cliente.
3. **EKS**: rodar o servidor em contêineres orquestrados. É o passo maior
   e só se justifica com escala/equipe que o Render não atenda; verificar
   custo fixo, complexidade de operação e quem mantém.

Critério para qualquer passo: ganho medido (custo, escala ou confiabilidade)
maior que o custo de operar, provado em ambiente de teste antes, sem
quebrar os 37 segmentos nem as regras acima. Sem esse ganho, fica como está.
