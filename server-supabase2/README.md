# server-supabase2 — camada só para funções novas

Decisão do Leandro (2026-12-25): o `server-supabase.js` atual, com mais de
32 mil linhas, fica **intacto** — nada é movido, reescrito ou migrado.
Função nova nasce nesta pasta, modular, e o servidor atual apenas monta a
camada uma vez, antes dos handlers 404. Se a montagem falhar, o servidor
atual segue no ar (try/catch no ponto de montagem) e o erro vai para o log.

## Como nasce uma função nova aqui

1. Criar `rotas/<dominio>.js` exportando `registrar<Nome>(app, contexto, modulos)`.
2. Registrar o módulo no array `MODULOS` de `index.js` (uma linha).
3. Rotas sempre sob `/api/v2/<dominio>/...`.
4. Teste em `testes/` e prova ao vivo em empresa teste antes de fechar.

## Regras

- Sessão, permissão e isolamento por empresa são os do servidor atual
  (`permissoes.js`): leitura exige sessão; escrita sem regra própria cai em
  "só administrador". Rota pública nova só com decisão explícita e entrada
  na lista de rotas públicas — nunca por acidente.
- Dados reais, nada forçado: sem selo verde sem conexão real, sem número
  inventado; o que estiver pendente se declara pendente.
- Dados só pelo contexto injetado (`obterDB`, `empresaIdDe`, `daEmpresa`,
  `saveDB`, `agora`, `erroCliente`, `exigirSenhaAdm`). Módulo novo não cria
  cliente Supabase próprio nem lê segredo do ambiente.
- CEO em empresa do grupo continua somente consulta também aqui (a trava é
  do servidor atual e vale para `/api/v2/*`).

## Prova de vida

`GET /api/v2/status` (autenticado) devolve a camada, a versão no ar, a
empresa da própria sessão e os módulos registrados.

## Módulos

- `status` — prova de vida da camada.
- `vendedora-simuladores` — consórcio, CDC e leasing da Vendedora de veículos, interno (`POST /api/v2/vendedora/simuladores/simular`) e site (`POST /api/v2/vendedora/simuladores/site`, pública explícita; lead só com LGPD). Taxa/custo só informado.
- `loja-departamentos` — segmento Loja de Departamentos completo (`GET/POST /api/v2/loja-departamentos[/salvar|/excluir]`): departamentos/categorias, grade SKU/tamanho/cor/código de barras, estoque por loja/setor, preços/promoções, venda espelho do PDV (sem caixa duplicado), provador/reserva, troca só de venda existente, crediário/cartão da loja com limite e taxa só informada, encomenda/retirada, fornecedores/compras, inventário, perdas, metas/comissão, cliente LGPD e avisos (estoque baixo, promoção e crediário vencendo). Cliente da loja só vê os dados dele.
- `credito-imobiliario-simuladores` — CGI, consórcio imobiliário, interveniente quitante, custeio rural e Pronaf, interno e site (lead só com LGPD). Tetos normativos conferidos (CMN 4.676/2018, Lei 11.795/2008, BNDES Pronaf Custeio); taxa/custo só informado.
- `infinitepay-checkout` — checkout InfinitePay real, todos os segmentos (`GET /api/v2/infinitepay/status`, `POST /api/v2/infinitepay/checkout` caixa/painel, `POST /api/v2/infinitepay/checkout-site` cliente do pedido com número+telefone, `POST /api/v2/infinitepay/webhook` público sem assinatura, `POST /api/v2/infinitepay/retorno`, `POST /api/v2/infinitepay/verificar-pagamento`): link único (`options.single_payment` + `valid_until`, exige `X-Api-Key` no servidor) com handle+chave cifrados da Carteira LcA da empresa — sem credencial, recusa honesta e nenhum link. `order_nsu` determinístico (idempotente), itens em centavos, webhook com eventos created/paid/settled/canceled/refunded/payment_failed só dispara o `payment_check`; baixa do pedido do site/caixa uma única vez e só com `paid:true` e valor conferido. Estorno/cancelamento não existem na API (App/Conta Web).
