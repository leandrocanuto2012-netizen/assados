# Instalação limpa do LcA-ERP para um cliente novo

O LcA-ERP nasceu sob medida para uma única empresa (a Casa de Assados) e
o servidor, sem banco, semeia os dados dela (produtos, funcionários,
usuário admin com senha fraca). Para vender o ERP para outro comércio é
preciso **implantar uma cópia vazia**: só a estrutura + um admin inicial.
Este documento explica como.

> **Não é uma migração.** A instalação atual da Casa de Assados não muda
> nada e não é tocada por este processo. A instalação limpa é um caminho
> novo, para um projeto novo (Render + Supabase novos).

## O que a instalação limpa cria

- **Estrutura:** as 93 tabelas do sistema vazias + `controle_sistema`
  padrão (sistema aberto). `/api/status` mostra **94/94** — o mesmo total
  da instalação atual.
- **Unidade:** só a matriz, com o nome "Matriz" (a filial é criada depois,
  se o cliente tiver).
- **Admin inicial:** 1 funcionário com `role: admin`, `nivel: 6`,
  `deve_trocar_senha: true` — no primeiro login o sistema obriga a trocar
  a senha. A senha é guardada como hash scrypt (o mesmo algoritmo do
  servidor); nunca em texto puro.
- **Empresa (opcional):** se passar `--empresa "Nome Fantasia"`, o nome
  já fica salvo em `empresa_matriz`. CNPJ, endereço, segmento e logo são
  completados no onboarding, na aba Segmento.
- **Nada de exemplo:** sem produtos, clientes, vendas, funcionários de
  teste nem as senhas fracas do seed (`123`, `adm`, `as`).

## Passo a passo (Render + Supabase)

### 1. Crie o projeto novo no Supabase

1. Crie um projeto novo (não reuse o da Casa de Assados).
2. No SQL Editor, rode as migrações em ordem: `sql/01-*.sql` até a
   última disponível (incluindo `sql/21-meeting-ponto.sql`). São elas que
   criam as tabelas — sem elas o servidor sobe degradado.
3. Anote a **URL** do projeto e a **service_role key**
   (Settings → API). A service_role é necessária porque o script apaga
   linhas de todas as tabelas; a anon key não tem permissão para isso.

### 2. Gere a base limpa

Na raiz do repositório:

```bash
SUPABASE_URL="https://SEU-PROJETO.supabase.co" \
SUPABASE_KEY="SUA-SERVICE-ROLE-KEY" \
node scripts/instalacao-limpa.js --supabase \
  --empresa "Mercado Exemplo Ltda" \
  --matricula admin \
  --sim
```

- Sem `--senha`, o script **gera uma senha aleatória de 12 caracteres e
  imprime uma única vez** — anote e entregue ao cliente. (Se preferir,
  passe `--senha` com uma senha provisória forte.)
- Sem `--sim`, o script pede confirmação antes de apagar qualquer coisa.
- **Trava de segurança:** se o alvo tiver a "impressão digital" da Casa
  de Assados (unidade "Matriz - Sede" + produto de SKU `PAO-FRA`), o
  script **recusa** rodar. Só `--forcar` ignora a trava — use apenas se
  tiver certeza absoluta do alvo.

### 3. Crie o serviço no Render

1. Crie um serviço web novo a partir do mesmo repositório
   (`leandrocanuto2012-netizen/assados`, branch `main`).
2. Configure as variáveis de ambiente:
   - `SUPABASE_URL` e `SUPABASE_KEY` — as do projeto novo (passo 1).
   - `NODE_ENV=production` (recomendado).
   - Opcional: `CORS_ORIGENS` com o domínio do cliente, se houver site.
3. Deploy. O servidor sobe com o banco novo e vazio.

### 4. Onboarding do cliente (primeiro login)

1. Abra a URL do Render e entre com a matrícula (`admin`) e a senha
   gerada. **Troque a senha** quando o sistema pedir.
2. Em **Configurações**, o banner **"Primeiros passos da empresa"**
   guia a ordem:
   1. Complete o **nome fantasia** em "Dados da matriz" e salve.
   2. Escolha o **segmento**, envie a **logo** e clique em **Publicar**.
   3. Clique em **Aplicar modelos do segmento** para trazer as
      categorias-base do segmento.
   4. Cadastre os produtos. Conforme o segmento publicado, aparecem os
      recursos de produto: **grade de tamanhos e cores** (vestuário),
      **lotes e validade** (farmácia) e **garantia** (eletrônicos).
3. Crie os funcionários em **RH → Funcionários** (cada um com a sua
   matrícula e senha; a troca de senha no primeiro login vale para eles
   também) e, se houver filiais, libere o acesso em **Permissões**.

## Testar localmente (sem Supabase)

Para testar o fluxo sem criar projeto nenhum:

```bash
node scripts/instalacao-limpa.js --data-file /tmp/lca-limpo/data.json \
  --empresa "Loja Teste" --senha "Trocar123!" --sim
DATA_FILE=/tmp/lca-limpo/data.json node server-supabase.js
```

O servidor sobe em `http://localhost:10000` com a base limpa. O login é
`admin` / `Trocar123!` (troca obrigatória no primeiro acesso).

## O que muda em relação à instalação atual

| | Casa de Assados (atual) | Cliente novo (limpa) |
|---|---|---|
| Dados | Produtos, clientes, vendas e funcionários reais | Tudo vazio |
| Admin | Usuários seed (`adm`, `as`, `SV-2026-0001`, senha `123`) | 1 admin, senha gerada, troca obrigatória |
| Unidades | Matriz + Filial - Centro | Só a matriz |
| Segmento/logo | Não publicados (menu como hoje) | A publicar no onboarding |
| Módulos | Todos os atuais | Os mesmos; grade/lotes/garantia só valem para o segmento publicado |
| Código | O mesmo | O mesmo — nada muda no comportamento |

## Perguntas frequentes

- **Posso rodar o script na instalação da Casa de Assados para "limpar"?**
  Não — e o script recusa. A instalação limpa é para um projeto novo.
  Para a Casa de Assados, nada muda.
- **O cliente já tem dados (planilha de produtos, por exemplo)?**
  Importe depois do onboarding, pelos cadastros do painel ou por uma
  importação pontual. O script só cria a base vazia.
- **E se o cliente for açougue ou mercearia?**
  O onboarding é o mesmo. Nesses segmentos o menu e os produtos funcionam
  exatamente como hoje — grade, lotes e garantia só existem em vestuário,
  farmácia e eletrônicos.
- **Posso rodar o script duas vezes no mesmo projeto?**
  Sim: ele apaga tudo e recria a base vazia. Só faça isso antes do cliente
  começar a usar — depois, apagar é perder os dados dele.
