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

**Estado real:** módulo pronto e testado (`testes/etl-unit.test.js`), ainda
não ligado a rota nenhuma, pelo mesmo motivo acima.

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
| Serverless / FaaS | Função sob demanda (ex.: AWS Lambda): roda só quando chamada, sem servidor ligado 24h | Não roda; caminho futuro a verificar (abaixo) |

## Caminho futuro AWS/serverless — verificar depois, sem migrar agora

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
