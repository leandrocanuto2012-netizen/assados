# Espelho de tributos ERP → EDRAS (bloco `tributos`)

Desde 2026-12-17 o diagnóstico da ponte autorizada
(`GET /api/ponte-edras/diagnostico`, segredo + opt-in da empresa, sem
mudança nessas regras) inclui o bloco `tributos`, calculado pelo
mesmo `calcularFiscal` de `fiscal-reforma.js` usado nas telas fiscais
— a ponte (`ponte-edras.js`) importa o módulo fiscal, então a fiação
vale em produção, não só em teste.

Vale para **todos os 17 segmentos** (acougue, mercearia, padaria,
restaurante, vestuario, autopecas, farmacia, papelaria, eletronicos,
moveis, pizzaria, hospital, seguranca_corporativa, igrejas,
condominios, imobiliaria, geral) e também **sem segmento publicado**:
empresa sem segmento espelha igual, com categoria padrão (geral) e
`aviso_contador`. Slug legado `mercado` é espelhado como `mercearia`
(`segmento_legado: "mercado"`).

## Contrato (plano + aninhado preservado)

Campos planos em `tributos`:

| campo | significado |
|---|---|
| `normativa` / `normativa_modo` | efetiva (antiga/transicao/nova) e modo da empresa |
| `competencia` | `AAAA-MM` do cálculo (mês do diagnóstico) |
| `regime` | regime tributário usado |
| `segmento` | slug normalizado ou `null` |
| `segmento_publicado` | `true` só se é um dos 17 |
| `cnae` | CNAE principal mascarado ou `null` |
| `categoria_fiscal` / `categoria_origem` | categoria IBS/CBS resolvida e de onde veio |
| `base_calculo` / `base_fonte` / `sem_dados` | base (faturamento do mês atual) e se não há dado |
| `total_antiga_recolher` | estimativa gerencial da normativa antiga (por regime) |
| `total_nova_destaque` | IBS+CBS **destacados** |
| `total_nova_recolher` | IBS/CBS **a recolher** pelo cálculo existente (ano de teste 2025/2026: 0) |
| `total_antiga` / `total_nova` | aliases legados dos `*_recolher` |
| `icms` `iss` `pis` `cofins` | componentes antigos, só com alíquota cadastrada no item; senão `null` |
| `ibs` `cbs` | componentes novos destacados |
| `icms_residual` `iss_residual` | ICMS/ISS da transição (2027+), fora do `total_nova_recolher`; `null` sem alíquota cadastrada |
| `teste` / `recolhe` | flags do ano na normativa nova |
| `aviso_contador` | texto quando fallback/sem segmento/categoria a confirmar; senão `null` |
| `antiga` / `nova` | cálculo aninhado original do `calcularFiscal`, intacto |

Destaque ≠ recolher: no Simples/MEI e no ano de teste o valor
destacado na nota não é o que se recolhe. Por isso os nomes são
separados e `total_nova` (legado) aponta para o **recolher**, nunca
para o destaque.

A soma de `icms+iss+pis+cofins` não é o `total_antiga_recolher`: os
componentes vêm da alíquota cadastrada no item e o total antiga é o
estimador por regime — os dois lados são declarados como são, sem
forçar fechamento.

Parâmetros IBS/CBS são os versionados de `fiscal-reforma.js`
(ex.: CBS 2027 = 10,4%, referência 10,5% − 0,1 p.p., confirmar com
contador na virada). Nada de alíquota nova foi criada neste espelho.

## Fonte dos dados fiscais da empresa

`montarTributos` lê segmento/regime/CNAE/normativa de
`dados.fiscal`/`dados.empresa_fiscal` (precedência) ou de campos da
`empresa`. A rota atual do servidor passa só `{ id, nome }`, então em
produção o espelho sai hoje no fallback honesto (`segmento: null`,
categoria padrão + `aviso_contador`) até a rota passar
`empresaFiscal(empresa.id)` — função que já existe no servidor:

```js
empresa: { ...empresaFiscal(empresa.id), id: empresa.id, nome: nomePublicoEmpresa(empresa.id) }
```

(vale para as duas chamadas de `montarDiagnostico`: rota da ponte e
`diagnosticoConectorIa`; neste último as fatias do Conector IA são
whitelist e não incluem `tributos`.)

## Teste

`node testes/ponte-edras-tributos-matriz.js` — matriz ponte × 17
segmentos + sem segmento + legado `mercado` + desconhecido +
vazio/inválido + regras puras de opt-in/segredo. O 401/403 da rota
segue coberto por `testes/ponte-edras-api.test.js`.
