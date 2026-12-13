# Conector para IAs e ferramentas — LcA-ERP

Integração **somente leitura** para ferramentas de IA, planilhas, BI e
relatórios externos lerem dados **agregados** de uma empresa do
LcA-ERP, com chave própria criada pelo ADM da empresa.

## Como funciona (para o ADM)

1. No painel, abra **Gestão → Integrações / Conector IA** (só o ADM
   da empresa vê).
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
| `GET /api/conector-ia` | Lista conectores (sem hash), auditoria, escopos e endpoints. |
| `POST /api/conector-ia/chaves` `{ nome, escopos: [...] }` | Cria; devolve a chave **só nesta resposta** (`201`). |
| `POST /api/conector-ia/chaves/:id/revogar` | Revoga um conector (idempotente). |
| `POST /api/conector-ia/chaves/revogar-todas` | Revoga todos os ativos de uma vez. |

A empresa é sempre a da sessão do ADM — ADM de uma empresa não cria
nem revoga conector de outra. Funcionário comum e diretoria de grupo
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

## Webhooks — próxima etapa (ainda NÃO disponível)

Webhooks de eventos (ex.: `assinatura.vencendo`,
`estoque.abaixo_minimo`) **não estão implementados** — a tela avisa
isso. Desenho previsto para quando entrar, sem afrouxar o acima:

- URL cadastrada pelo ADM (só `https`), com proteção SSRF (bloquear
  IPs privados/reservados e redirects para eles, timeout curto,
  resposta ignorada além do status).
- Assinatura HMAC-SHA256 do corpo com segredo próprio do webhook,
  mostrado uma vez e guardado de forma que o servidor consiga
  assinar sem expor o segredo em tela/log (exige cofre/criptografia
  com chave de ambiente — por isso ficou para a próxima etapa, em
  vez de guardar segredo em texto puro no banco).
- Corpo mínimo: tipo do evento, empresa, quando e agregados — sem
  dado pessoal desnecessário. Entrega com retry limitado e
  auditoria visível ao ADM, no mesmo padrão do conector.
