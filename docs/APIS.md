# APIs do LcA-ERP

Mapa das APIs REST que **já existem** no código. Nenhuma rota deste
documento foi inventada: os grupos e exemplos saíram da leitura dos
registros `app.<método>('/api/...')` e `router.<método>(...)` dos arquivos
JavaScript do servidor (fora de `public/` e `testes/`) na `main`
`37a1087`, em 2026-12-29.

## Números (conferidos na leitura do código)

- **802 registros de rota únicos** `app.*`/`router.*` (299 GET, 494 POST,
  4 PUT, 2 PATCH, 3 DELETE). É contagem de registro no código, não promessa
  de que toda rota esteja liberada para toda empresa: módulo, segmento,
  cargo e permissão decidem o acesso de cada uma.
- A maioria das rotas é da API interna do painel (sessão do usuário,
  escopo por empresa). Rota interna não é API pública para terceiros.

## Saúde e versão (sem credencial)

| Rota | O que devolve |
| --- | --- |
| `GET /api/status` | `{ ok, versao }` — `versao` é o commit servindo em produção |
| `GET /api/health` | Saúde do serviço |
| `GET /api/v2/status` | Status da API v2 |

É por `/api/status` que se confere se um deploy novo já está no ar.

## API pública para integrações (conector)

Contrato versionado, com chave por empresa e escopos — é a API pensada
para ferramenta externa/IA, com dado agregado:

| Rota | Escopo |
| --- | --- |
| `GET /api/conector/v1/openapi.json` | Público, sem dados (descrição OpenAPI 3.0.3) |
| `GET /api/conector/v1/quem-sou` | Empresa e escopos da chave |
| `GET /api/conector/v1/resumo` | `resumo_financeiro` |
| `GET /api/conector/v1/vendas` | `vendas` |
| `GET /api/conector/v1/estoque` | `estoque` |
| `GET /api/conector/v1/contas` | `contas` |
| `GET /api/conector/v1/ambiente` | `ambiente` |

Também existem no mesmo contrato `agenda`, `tarefas`, `vencimentos`,
`pedidos`, `clientes` e `funcionarios` (agregados, por escopo).

## Ponte com o EDRAS 360

`GET /api/ponte-edras/estado`, `/autorizacao`, `/autorizadas`,
`/diagnostico`, `/ecossistema`, `/grupos`, `/movimentacoes`,
`/bot-conhecimento` (10 registros no grupo). A ponte só movimenta dado de
empresa que autorizou; aceite/consentimento LGPD continua sendo registrado
só pela própria empresa — ADM/master só lê status/protocolo.

## Routers montados com prefixo

- `/api/gestao/*` — `gestao-router.js`: `contabilidade/lancamentos`
  (GET/POST, PATCH `/:id/confirmar`), `contabilidade/impostos/estimar`,
  `contabilidade/impostos/consolidado`, `edras/movimentos`,
  `juridico/processos`, `juridico/prazos` (PATCH `/:id/concluir`).
- `/api/atendimento/*` — `atendimento.js`: `conversas`, `instancias`,
  `registros` e afins.

## Grupos internos maiores (registros no código)

Contagem de registros por prefixo, para achar onde mexer — não é catálogo
público nem garantia de acesso:

| Prefixo | Registros | Prefixo | Registros |
| --- | ---: | --- | ---: |
| `/api/v2` | 85 | `/api/funcionarios` | 11 |
| `/api/producao` | 57 | `/api/ponte-edras` | 10 |
| `/api/grupo` | 48 | `/api/avaliacao-lideranca` | 10 |
| `/api/master` | 27 | `/api/admin` | 10 |
| `/api/site` | 26 | `/api/integracoes` | 9 |
| `/api/recrutamento` | 23 | `/api/conector` | 8 |
| `/api/publico` | 19 | `/api/comandas` | 8 |
| `/api/rh` | 17 | `/api/dois-fatores` | 7 |
| `/api/bot` | 17 | `/api/crm` | 7 |
| `/api/fiscal` | 15 | `/api/ti` | 5 |
| `/api/produtos` | 14 | `/api/pdv` | 5 |
| `/api/plataforma` | 13 | `/api/login` | 4 |
| `/api/conector-ia` | 12 | `/api/caixa` | 6 |

Exemplos reais de leitura: `GET /api/clientes`, `GET /api/funcionarios`,
`GET /api/produtos` (grupo), `GET /api/dashboard/resumo`,
`GET /api/contas`, `GET /api/agenda`, `GET /api/ifood/status`,
`GET /api/bot/status`, `GET /api/email/status`.

## Regras que valem para qualquer rota

- Isolamento por empresa no servidor; master (loja de ERPs) não conta
  como ERP/empresa e não vira atalho de dado de cliente.
- Permissão por cargo/módulo/segmento decide acesso — a existência da
  rota não libera o uso.
- Aba TI existe só no ERP (grupo `/api/ti`), nunca no EDRAS.
- Webhook de entrada já existe onde o parceiro exige (ex.:
  `POST /api/ifood/webhook`, com corpo bruto preservado para conferência).
