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
| `POST /api/conector-ia/liberacoes` `{ funcionario_id, pode_gerar, pode_usar, pode_revogar, pode_revogar_todos, escopos: [...] }` | Só ADM: libera/altera funcionário e o teto dele. |
| `POST /api/conector-ia/liberacoes/:funcionarioId/revogar` | Só ADM: corta o funcionário na hora e revoga as chaves vinculadas a ele. |
| `POST /api/conector-ia/chaves` `{ nome, escopos: [...], dono_funcionario_id? }` | Cria; devolve a chave **só nesta resposta** (`201`). Funcionário: só com `pode_gerar` e dentro do teto. |
| `POST /api/conector-ia/chaves/:id/revogar` | Revoga um conector (idempotente). Funcionário: só os dele, salvo `pode_revogar_todos`. |
| `POST /api/conector-ia/chaves/revogar-todas` | Revoga todos os ativos de uma vez (ADM ou `pode_revogar_todos`). |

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
