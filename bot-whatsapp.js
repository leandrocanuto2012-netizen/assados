/**
 * Serviço do bot WhatsApp (roda separado do ERP, no Render).
 * Ele mantém a sessão do WhatsApp no celular e empurra o QR para o painel do ERP.
 *
 * Instalar:  npm i whatsapp-web.js
 * Rodar:     node bot-whatsapp.js
 * Variáveis: ERP_URL (ex.: https://assados.onrender.com) e BOT_TOKEN (o token mostrado no painel)
 * Multinegócio: um serviço por empresa/número. O BOT_TOKEN é o token do
 * serviço daquela empresa (gerado em Bot no celular no painel dela) e é
 * ele que diz ao ERP de qual empresa é a conversa — nunca misture tokens
 * nem números entre empresas. Opcional: BOT_INSTANCIA (nome da instância).
 */
const { Client, LocalAuth } = require('whatsapp-web.js');

const ERP = (process.env.ERP_URL || 'https://assados.onrender.com').replace(/\/$/, '');
const TOKEN = process.env.BOT_TOKEN || '';

async function avisar(qr, status) {
  try {
    const r = await fetch(ERP + '/api/bot/instancia/qr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-token': TOKEN },
      body: JSON.stringify({ qr: qr || '', status: status || '' })
    });
    const j = await r.json().catch(() => ({}));
    console.log('[ERP]', status, r.status, j.erro || j.status || '');
  } catch (e) {
    console.error('[ERP] falha ao avisar:', e.message);
  }
}

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: './sessao-bot' }),
  puppeteer: { headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] }
});

client.on('qr', async (qr) => {
  console.log('QR gerado. Enviando para o painel...');
  await avisar(qr, 'AGUARDANDO_LEITURA');
});

client.on('authenticated', () => console.log('WhatsApp autenticado.'));
client.on('ready', async () => {
  console.log('Bot pronto para responder.');
  await avisar('', 'CONECTADO');
  enviarNotificacoesPendentes();
// =====================================================
// DESTAQUE SERVERLESS (sob demanda) — Leandro 2026-12-29
// Fila de notificacoes do bot: job de 30s que
// drena pendencias, estilo funcao agendada.
// FaaS formal (AWS Lambda) NAO adotado: roda neste processo.
// =====================================================
  setInterval(enviarNotificacoesPendentes, 30000);
});
client.on('disconnected', async (motivo) => {
  console.log('Desconectado:', motivo);
  await avisar('', 'DESCONECTADO');
});

// Notificações ao ADM: busca a fila da empresa dona do BOT_TOKEN,
// envia pelo número conectado e confirma no ERP (só aí vira 'enviado'
// no painel). Sem opt-in/canal ligado, a fila vem vazia.
let buscandoFila = false;
async function enviarNotificacoesPendentes() {
  if (buscandoFila || !TOKEN) return;
  buscandoFila = true;
  try {
    const r = await fetch(ERP + '/api/bot/notificacoes/fila', {
      headers: { 'x-bot-token': TOKEN }
    }).then((x) => x.json()).catch(() => null);
    const lista = (r && r.notificacoes) || [];
    for (const n of lista) {
      let enviado = false;
      let erro = '';
      try {
        const destino = String(n.destino || '').replace(/\D/g, '') + '@c.us';
        await client.sendMessage(destino, (n.titulo ? '*' + n.titulo + '*\n' : '') + (n.mensagem || ''));
        enviado = true;
      } catch (e) { erro = e.message || 'falha ao enviar'; }
      await fetch(ERP + '/api/bot/notificacoes/confirmar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bot-token': TOKEN },
        body: JSON.stringify({ id: n.id, enviado, erro })
      }).catch(() => {});
      console.log('[notificacao]', n.id, enviado ? 'enviada' : 'falhou: ' + erro);
    }
  } catch (e) {
    console.error('[notificacao] fila:', e.message);
  } finally {
    buscandoFila = false;
  }
}

client.on('message', async (msg) => {
  try {
    if (msg.fromMe) return;
    if (msg.from && msg.from.includes('@g.us')) return; // ignora grupos
    const texto = (msg.body || '').trim();
    if (!texto) return;
    const destino = (client.info && client.info.wid && client.info.wid.user) || '';
    const r = await fetch(ERP + '/api/bot/responder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-token': TOKEN },
      body: JSON.stringify({ mensagem: texto, numero_destino: destino, instancia: process.env.BOT_INSTANCIA || '' })
    }).then((x) => x.json());
    if (r && r.resposta) await msg.reply(r.resposta);
  } catch (e) {
    console.error('Erro ao responder:', e.message);
  }
});

client.initialize();
