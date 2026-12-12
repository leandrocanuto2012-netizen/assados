# Instância única, trava contra foto velha e o redesenho restante

Estado em 2026-12-12 (item 5 do roteiro). Este documento é o registro
honesto do que já está protegido, do que continua exigindo UMA
instância e do desenho do redesenho transacional completo.

## Como funciona hoje

O banco inteiro é carregado em memória no boot e o estado de trabalho
é a memória de um processo. Sobre isso já existem, publicados e
testados:

1. **Escrita só confirma após persistir** — rota de escrita só responde
   sucesso depois de o motor (`persistencia.js`) confirmar no Supabase;
   falha responde 503 claro e a fila retenta com backoff sem desistir
   em silêncio. Persistência por registro alterado (nunca a tabela
   inteira), exclusão vira DELETE real, idempotência de criação por
   chave do cliente.
2. **Trava contra foto velha nas tabelas críticas** — `caixas`,
   `tesouraria`, `contas`, `estoque`, `vendas`, `comandas`, `empresas`,
   `unidades`, `produtos`, `clientes`, `fornecedores`, `funcionarios` e
   `configuracoes_sistema` (inclui grade/lotes/garantias, configurações
   por empresa e as camadas do grupo, que vivem em JSON nessa tabela).
   Antes de gravar um registro alterado ou excluído, a fila relê a
   linha atual no banco e faz **merge em 3 vias** (foto confirmada ×
   banco × memória):
   - campo que só o outro lado mudou é **adotado** — nunca reverte em
     silêncio (vale também para escrita direta antiga, ex.: aceite LGPD);
   - campo que os dois lados mudaram para valores diferentes **não é
     sobrescrito**: a escrita falha com conflito claro (503 para quem
     escreveu), a memória adota a versão do banco e repetir a operação
     já parte do dado atual;
   - id novo que já existe no banco (colisão de `nextId` entre
     instâncias) e exclusão de registro alterado pelo outro lado
     seguem a mesma regra; registro excluído pelo outro lado não
     ressuscita; retry da própria escrita já confirmada é idempotente;
   - os mapas JSON de versões e de idempotência mesclam por chave
     (duas instâncias mexendo em registros diferentes não conflitam);
   - o heartbeat da instância fica fora da trava, de propósito.
   Conflitos recentes aparecem em `GET /api/status`
   (`persistencia.conflitos_foto_velha`) e no log com a chave do registro.
3. **Versão otimista na API** — `versao_registro` em produtos, clientes,
   fornecedores, funcionários, metas, contas (pagar), caixa
   (abrir/fechar/movimento), tesouraria (abrir/fechar), estoque
   (ajuste) e configurações da empresa (segmento/logo/categorias):
   edição com versão velha responde **409** em vez de sobrescrever.
   Diretor do grupo e prestação de contas usam CAS por `atualizado_em`
   direto no banco (update condicional; 0 linhas = conflito 409 com
   adoção da versão atual). As camadas do grupo (propostas, eleição,
   análise) já tinham máquinas de estado com 409 e agora também estão
   sob a trava da tabela de configurações.
4. **Detecção de segunda instância** — heartbeat a cada 60s relendo a
   linha `instancia_servidor` direto no banco (antes lia a própria
   memória e nunca via a outra instância depois do boot).
   - Detecção isolada = deploy sobreposto normal do Render: só avisa
     no log, **não trava nada** (a instância antiga morre em segundos).
   - Detecções contínuas por **3+ minutos** = segunda instância
     confirmada (réplica esquecida): log alto a cada beat e estado em
     `GET /api/status` (campo `instancia`). Por padrão as escritas
     continuam (conflitos respondem 503 claro, sem perda silenciosa).
   - Com `INSTANCIA_UNICA_ESTRITA=1`, segunda instância confirmada
     recusa escritas com 503 claro (modo seguro opt-in; leitura e
     login continuam). Desligado por padrão para o deploy normal
     nunca travar a produção.

Prova local: `testes/conflito-instancias-unit.test.js` roda **duas
instâncias do motor sobre o mesmo banco falso** (mesmo campo = conflito
sem perda; campos diferentes = merge; id colidido; exclusão protegida;
não ressuscita; retry idempotente; mapa de versões mesclável;
heartbeat fora da trava) e `testes/versao-criticos-api.test.js` cobre o
409 de versão em configurações/caixa/conta.

## O que ainda exige instância única (limites honestos)

- **Não é multi-instância.** Rode UMA instância no Render. A trava
  reduz o estrago a um 503 claro nos registros críticos, mas:
  - resta a janela entre conferir e gravar (duas escritas no mesmo
    instante ainda podem se cruzar — a última ganha, sem 409);
  - tabelas fora da lista protegida (sessões, presença, logs,
    atendimento, tabelas append-only e cadastros menores) continuam
    com o comportamento antigo de última escrita;
  - fluxos que leem vários registros e decidem em memória (ex.: saldo
    do caixa + movimento, baixa de estoque da venda) não são
    transacionais entre registros: com duas instâncias, um fluxo pode
    enxergar metade do outro;
  - `nextId` em memória pode colidir entre instâncias (a trava recusa
    a colisão com 503, mas a operação precisa ser repetida);
  - caches e estados só de memória (rate limit, presença, bot) não são
    compartilhados.
- Durante o deploy sobreposto, uma escrita feita na instância antiga
  depois de a nova carregar o banco pode gerar 503 de conflito na nova
  ao tocar o mesmo registro — é o comportamento desejado (claro, sem
  perda), e repetir a operação resolve.

## Redesenho completo restante (multi-instância de verdade)

Desenho alvo, em ordem de dependência:

1. **Coluna de versão no banco** (`versao_registro bigint` + trigger de
   incremento) nas tabelas críticas e update condicional
   (`WHERE id = ? AND versao_registro = ?`) em toda escrita — fecha a
   janela conferir→gravar. Migração nova (sql/34+) e troca do upsert
   por update condicional no motor. Estimativa: 1–2 dias com testes.
2. **IDs gerados pelo banco** (identity/sequence em todas as tabelas,
   fim do `nextId` em memória) — elimina colisão entre instâncias.
   Estimativa: 1 dia (migração + ajuste dos pontos de criação).
3. **Leitura por demanda + escrita transacional por fluxo** — sair do
   "banco inteiro em memória": cada rota lê o que precisa do Supabase
   (com cache curto onde fizer sentido) e os fluxos críticos
   (venda/caixa/estoque/contas) viram transação no banco (RPC/PLpgSQL
   ou transação via conexão direta), com isolamento por `empresa_id`
   mantido no servidor. É a parte grande: o servidor tem ~12 mil
   linhas e dezenas de fluxos leem o `DB` em memória. Estimativa
   honesta: **3–6 semanas** de trabalho focado, em lotes por módulo
   (financeiro/caixa primeiro), com a suíte de testes crescendo junto;
   não é um lote único publicável.
4. **Estado compartilhado** — sessões/presença/rate-limit no banco ou
   Redis, bot WhatsApp com lock por empresa. Estimativa: 2–4 dias
   depois do item 3.

Até lá: uma instância, trava contra foto velha ligada e `/api/status`
como fonte de verdade sobre fila, conflitos e segunda instância.
