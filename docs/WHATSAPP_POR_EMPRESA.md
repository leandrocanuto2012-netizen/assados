# WhatsApp por empresa — LcA-ERP

Cada empresa do LcA-ERP tem o **seu** WhatsApp: número, instância/provedor,
tokens e mensagens do bot são dela, e conversa de uma empresa nunca aparece
nem responde em outra. A Casa de Assados (empresa 1) continua com a instância
atual, sem precisar reconfigurar nada.

## Como funciona 

- A configuração de cada empresa fica em `configuracoes_sistema`
  (chave `whatsapp_config`, um JSON por `empresa_id`) — sem migração nova.
  Campos: `numero`, `instancia`, `provedor`, `ativo`, `unidade_id`,
  `token_servico`, `token_provedor`, `webhook_token`, `status`, `qr`.
- `bot_instancias` continua como índice de roteamento instância → unidade.
- Sem configuração nova, a empresa 1 lê o registro legado de
  `bot_instancias` e as variáveis de ambiente atuais (`WHATSAPP_PROVIDER`,
  `WHATSAPP_API_KEY`, `WHATSAPP_WEBHOOK_TOKEN`, `BOT_TOKEN`,
  `WHATSAPP_INSTANCIA_UNIDADE`) — comportamento idêntico ao de hoje.
- **Roteamento de entrada:** o webhook (`POST /api/bot/webhook`) identifica a
  empresa dona pelo nome da instância e/ou pelo número de destino do payload
  (Evolution `instance`/`sender`, Z-API `instance`/`connectedPhone`, Twilio
  `To`, Meta Cloud API `phone_number_id`/`display_phone_number`, formato
  legado `instancia`/`numero_destino`).
  - Destino informado e **não configurado** → recusado (404) com log claro.
    Nunca cai na empresa 1 nem em outra empresa.
  - Destino de empresa com WhatsApp **inativo** → recusado (403).
  - Instância e número apontando para empresas diferentes → recusado (404).
  - Payload **sem nenhum destino** → fluxo legado atual (instância única da
    Assados). Provedores devem sempre mandar instância ou número de destino.
- **Token do webhook:** cada empresa pode ter o seu (`webhook_token`, enviado
  pelo provedor no cabeçalho `x-webhook-token` ou `apikey`, ou `?token=`).
  O token global de ambiente continua aceito (legado da Assados). Se houver
  token configurado (da empresa ou global), a chamada sem token válido é 401.
- **Serviço do bot por QR** (`bot-whatsapp.js`, whatsapp-web.js): um serviço
  por empresa/número. O `BOT_TOKEN` do serviço é o **token do serviço**
  daquela empresa (gerado no painel dela); é ele que identifica a empresa no
  QR (`POST /api/bot/instancia/qr`) e nas respostas (`POST /api/bot/responder`).
  Token de outra empresa não mexe na sua.
- **Segredos:** `token_provedor`, `webhook_token` e `token_servico` nunca
  saem em leitura (só mascarados, com `tem_*`). Token novo só aparece uma
  vez, na resposta de quem gerou, para o ADM da própria empresa. Só o ADM da
  empresa configura; número/instância já usados por outra empresa dão 409.
- **Mensagens do bot** (nome, saudação, horário, endereço e regras de
  resposta) já eram por empresa (`bot_config`/`bot_regras`) e continuam:
  tela **Config. do Bot**. A configuração do número fica em **Bot no celular**.
- **Empresa sem WhatsApp configurado:** a tela mostra "Não configurado" com
  instruções, o status diz o que falta, e nenhum envio/recebimento acontece
  em nome dela — muito menos pela instância de outra empresa.

## O que cada empresa precisa fornecer para ativar

1. **Um número de WhatsApp da empresa** (de preferência WhatsApp Business,
   com DDD; ex.: `41999998888`). Esse número é o destino que roteia as
   conversas para a empresa — ele não pode ser o mesmo de outra empresa.
2. **Uma forma de conexão**, escolhida na tela **Bot no celular**:
   - **Celular com QR (whatsapp-web.js):** um celular/serviço rodando
     `bot-whatsapp.js` com `ERP_URL` e `BOT_TOKEN` = token do serviço gerado
     no painel. Depois é ler o QR em WhatsApp → Aparelhos conectados.
     É a forma atual da Assados. Não é API oficial da Meta: número pode ser
     limitado/banido pela Meta se houver abuso/spam.
   - **Evolution API / Z-API (provedores):** conta no provedor, instância
     criada e conectada ao número, nome da instância + token do provedor
     cadastrados na tela, e o webhook do provedor apontando para
     `https://<dominio-do-erp>/api/bot/webhook` com o token do webhook no
     cabeçalho `x-webhook-token`.
   - **Twilio:** conta Twilio com sender de WhatsApp aprovado; webhook de
     entrada apontando para a mesma URL (o destino vem no campo `To`).
   - **Meta WhatsApp Cloud API (oficial):** app na Meta, número verificado
     na WhatsApp Business Platform, `phone_number_id` como "instância" e o
     número exibido como número da empresa; webhook do app apontando para a
     mesma URL. Exige verificação da empresa na Meta e, para iniciar
     conversa fora da janela de 24h, templates aprovados.
3. **Token do webhook** (recomendado): gerar na tela e configurar no
   provedor, para só ele conseguir entregar mensagens.

## Limitações por licenciamento de terceiros 

- O ERP **registra** a conversa/atendimento e **devolve a resposta** no
  retorno do webhook (ou para o serviço do bot entregar). O **envio direto**
  pelo ERP via API do provedor/Meta ainda não está ligado
  (`envio_whatsapp: false`, modo `registro_somente`) — ligar o envio exige a
  credencial de cada empresa no provedor escolhido e é o próximo passo.
- Sem credencial de provedor/Meta não há como conectar número novo de forma
  oficial: o caminho sem terceiro é o celular com QR (whatsapp-web.js).
- Disparo em massa/prospecção não faz parte deste desenho: a Meta exige
  opt-in e template aprovado; lista fria derruba o número.
- Uma configuração de WhatsApp por empresa (um número/instância). Filiais
  compartilham o número da empresa; a conversa nasce na unidade configurada.
