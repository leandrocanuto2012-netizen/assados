# Cobrança recorrente — assinatura por empresa (item 6)

Preços decididos pelo usuário em 2026-12-12. Núcleo puro e testável em
`assinatura.js`; integração em `server-supabase.js`; telas no painel
(`public/dashboard.html`); preços públicos em `public/erp.html`.

## Planos

| Plano | Preço | Inclui |
| --- | --- | --- |
| **Essencial** | R$ 79,90/mês por empresa | Empresa única (só a matriz), PDV/caixa, comandas e pedidos, estoque, compras, financeiro/contas, clientes/CRM/fidelidade, equipe/cargos/ponto, loja online própria, segmentos comuns (alimentação, papelaria, móveis, comércio em geral) |
| **Completo** | R$ 149,90/mês por empresa | Tudo do Essencial + filiais (permissões por unidade e consolidado), segmentos avançados (vestuário com grade, farmácia com lote/FEFO, eletrônicos e autopeças com garantia/aplicação veicular) e grupo de empresas/diretoria |

Limites são **suaves** e só valem para criação nova: no Essencial, criar
filial, formar/entrar em grupo e publicar segmento avançado são recusados
com mensagem clara apontando o Completo. Filial/grupo/segmento que já
existe nunca é apagado por troca de plano (o downgrade avisa isso).
Empresa sem plano definido (legado ou trial sem escolha) não perde nada:
o trial testa tudo e o plano escolhido passa a valer nos limites.

## Estados e prazos

- **isenta** — empresa 1 (Casa de Assados) sempre, antes de qualquer
  regra, em qualquer modo; ou isenção manual da plataforma (com motivo).
- **trial** — 30 dias grátis do cadastro público (plano pode ser
  escolhido já no cadastro ou depois; extensão pela plataforma com
  motivo registrado).
- **ativa** — vencimento pago no futuro (o dia do vencimento ainda vale).
- **vencida** — venceu, dentro da carência de **7 dias**: só aviso, em
  qualquer modo.
- **bloqueada** — carência esgotada: o modo decide o bloqueio.
- **sem_plano** — empresa existente sem plano/trial/vencimento: nunca
  bloqueia, só aviso para escolher o plano.

Confirmar um pagamento estende o vencimento por **um mês**: quem paga
adiantado não perde dias (estende do vencimento atual); quem paga
atrasado recomeça de hoje (sem acumular meses parados nesta etapa
manual). Troca de plano não tem cobrança proporcional: o valor novo vale
do próximo pagamento.

## Modos de bloqueio (ambiente do servidor)

`ASSINATURA_MODO` no Render — **o padrão é `aviso` e deploy nunca
bloqueia ninguém**; só o usuário liga os outros modos:

| Modo | Empresa bloqueada |
| --- | --- |
| `aviso` (padrão) | Nada bloqueia. Banner no painel + tela Assinatura mostram situação e vencimento |
| `suave` | Leitura continua; **escrita nova é recusada com 402** (mensagem clara). Pagar/registrar Pix, sair e exportar continuam liberados |
| `total` | Usuário comum recebe **402** em tudo (fora de resumo/logout); o **ADM entra em sessão restrita** — só tela Assinatura (pagar) e exportação. Sessões já abertas passam a receber 402 na próxima requisição |

O login em si nunca é barrado por assinatura (a resposta do login e de
`/api/session` já trazem a situação). A loja pública sem login e a
diretoria de grupo (somente leitura consolidada) não passam pelo portão.
Para ligar: Render → Environment → `ASSINATURA_MODO=suave` (ou `total`)
→ salvar (reinicia o serviço). Para desligar, volte para `aviso`.

## Pix manual (sem provedor automático nesta etapa)

1. Configure no ambiente: `ASSINATURA_PIX_CHAVE` (chave Pix da
   plataforma), `ASSINATURA_PIX_NOME` (recebedor) e, se quiser,
   `ASSINATURA_PIX_INSTRUCOES`. Sem a chave, a tela Assinatura avisa que
   falta configurar (o registro de comprovante continua possível).
2. O ADM da empresa paga o valor do plano na chave e registra o
   comprovante na tela **Assinatura** (valor, data e referência).
   Referência repetida aguardando confirmação não duplica (409 claro).
3. A plataforma confirma (ou recusa com motivo) na tela **Empresas e
   Assinaturas** — confirmação estende o ciclo com auditoria; confirmar
   de novo não estende outra vez.

## Tela da plataforma (só LcAdvisory)

**Empresas e Assinaturas** (menu Gestão) só aparece e só responde para
quem está na allowlist do ambiente:

- `PLATAFORMA_ADMIN_MATRICULAS` — matrículas separadas por vírgula
  (ex.: a matrícula do ADM da Casa de Assados), e/ou
- `ADMIN_EMAIL` — e-mail do funcionário administrador.

Sem nenhuma das duas, ninguém acessa (a tela diz o que configurar).
Ações: confirmar/recusar pagamento, estender trial (dias + motivo),
trocar plano, isentar/remover isenção (motivo) e ajustar vencimento
(motivo) — tudo registrado nos eventos de auditoria da empresa.

## Armazenamento e migração sql/33

O estado canônico vive em `configuracoes_sistema`, chave
`assinatura_estado` (JSON por empresa: plano, vencimento, isenção,
pagamentos e eventos), gravado com upsert aguardado — **funciona antes
da migração**. A `sql/33-assinatura.sql` (idempotente) cria as colunas
`empresas.assinatura_*` e a tabela `pagamentos_assinatura`, que passam a
receber o espelho do mesmo estado para relatório/consulta SQL; o
servidor detecta a migração em até ~1 minuto, sem restart. Se o espelho
falhar, a resposta avisa (`espelho_erro`) sem desfazer o registro
canônico. `/api/status` mostra `assinatura: { modo, sql33_ok,
pix_configurada }` e segue 95/95.

## Limites honestos desta etapa

- Sem provedor automático: não há cobrança recorrente no cartão, Pix
  com QR dinâmico nem baixa automática — confirmação é manual.
- Sem cobrança proporcional em troca de plano e sem multa/juros.
- A loja pública da empresa bloqueada continua no ar (o bloqueio é do
  painel/APIs autenticadas); fechar a vitrine é decisão comercial futura.
- Nota fiscal/recibo do pagamento não são emitidos pelo sistema.
- Um pagamento estende um mês; pagar vários meses = registrar/confirmar
  cada mês (ou ajustar o vencimento manualmente, com motivo).
