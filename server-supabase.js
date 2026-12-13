// =====================================================
// ASSADOS ERP - BACKEND COM SUPABASE
// Configure no Render (env vars):
//   SUPABASE_URL = https://seu-projeto.supabase.co
//   SUPABASE_KEY = service_role do projeto (somente como segredo do servidor)
// Nunca envie SUPABASE_KEY ao navegador, Git, mensagens ou respostas da API.
// As tabelas devem ser criadas executando sql/01-estrutura-completa.sql
// Se as env vars não estiverem definidas, usa arquivo local (data.json)
// =====================================================
// FIX RENDER - evita warning localStorage no Node 22+
if (typeof localStorage === 'undefined') {
  try {
    const { LocalStorage } = require('node-localstorage');
    global.localStorage = new LocalStorage('/tmp/scratch');
  } catch(e) {}
}

const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const gzipAsync = promisify(zlib.gzip);
const { createClient } = require('@supabase/supabase-js');
const atendimento = require('./atendimento');
const { criarPersistencia } = require('./persistencia');
const assinatura = require('./assinatura');
const ponteEdras = require('./ponte-edras');
const notificacoes = require('./notificacoes');
const conectorIa = require('./conector-ia');
const doisFatores = require('./dois-fatores');
const pwaIcones = require('./pwa-icons');
let nodemailer, XLSX, docx;
try { nodemailer = require('nodemailer'); } catch(e) { console.log('nodemailer não instalado - email desativado'); }
try { XLSX = require('xlsx'); } catch(e) { console.log('xlsx não instalado - Excel desativado'); }
try { docx = require('docx'); } catch(e) { console.log('docx não instalado - Word desativado'); }

const app = express();
const PORT = process.env.PORT || 10000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const USAR_SUPABASE = !!(SUPABASE_URL && SUPABASE_KEY);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
// Cobrança recorrente (item 6): modo de bloqueio e Pix manual.
// ASSINATURA_MODO=aviso (padrão: ninguém bloqueado) | suave | total.
// Só o usuário liga suave/total no ambiente — deploy nunca bloqueia.
// Pix manual: ASSINATURA_PIX_CHAVE/NOME/INSTRUCOES (chave da plataforma
// mostrada na tela Assinatura; sem chave, a tela avisa que falta
// configurar e o registro de comprovante continua possível).
// Plataforma (tela Empresas e Assinaturas): PLATAFORMA_ADMIN_MATRICULAS
// (matrículas separadas por vírgula) e/ou ADMIN_EMAIL (e-mail do ADM).
const ASSINATURA_MODO = assinatura.normalizarModo(process.env.ASSINATURA_MODO);
if (process.env.ASSINATURA_MODO && ASSINATURA_MODO !== String(process.env.ASSINATURA_MODO).trim().toLowerCase()) {
  console.warn('[assinatura] ASSINATURA_MODO inválido ("' + process.env.ASSINATURA_MODO + '") — usando "aviso" (nada bloqueia). Valores: aviso, suave, total.');
}
const ASSINATURA_PIX = {
  chave: String(process.env.ASSINATURA_PIX_CHAVE || '').trim(),
  nome: String(process.env.ASSINATURA_PIX_NOME || '').trim(),
  instrucoes: String(process.env.ASSINATURA_PIX_INSTRUCOES || '').trim()
};
const PLATAFORMA_ADMIN_MATRICULAS = new Set(String(process.env.PLATAFORMA_ADMIN_MATRICULAS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
const ADMIN_RECOVERY_TOKEN = process.env.ADMIN_RECOVERY_TOKEN || '';
const BACKUP_ADMIN_TOKEN = process.env.BACKUP_ADMIN_TOKEN || '';
const BACKUP_DIR = process.env.BACKUP_DIR || (process.env.RENDER_DISK_PATH ? path.join(process.env.RENDER_DISK_PATH, 'backups') : path.join(__dirname, 'backups'));
const BACKUP_ENABLED = process.env.BACKUP_ENABLED === 'true';
const BACKUP_STORAGE_PERSISTENT = process.env.BACKUP_STORAGE_PERSISTENT === 'true';
const BACKUP_INTERVAL_HOURS = Math.min(720, Math.max(1, Number(process.env.BACKUP_INTERVAL_HOURS || 24)));
const BACKUP_RETENTION = Math.min(90, Math.max(1, Number(process.env.BACKUP_RETENTION || 7)));
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_HOURS = 24;

const supabase = USAR_SUPABASE ? createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
}) : null;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

// CORS restrito: sem Origin (mesmo site) passa; com Origin, so os listados em CORS_ORIGENS.
const ORIGENS_PERMITIDAS = (process.env.CORS_ORIGENS || '').split(',').map(o => o.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || ORIGENS_PERMITIDAS.length === 0 || ORIGENS_PERMITIDAS.includes(origin)) return cb(null, true);
    return cb(new Error('Origem nao permitida'));
  },
  credentials: true
}));
app.use(bodyParser.json({ limit: '15mb' }));

// ===== ANTI-XSS ARMAZENADO (2026-12-12) =====
// Diagnóstico reproduziu nome de produto/cliente com <script>/<img onerror>
// gravado cru e renderizado via innerHTML. Aqui as tags HTML são removidas
// de todo texto que entra pela API (produtos, clientes, fornecedores e
// demais cadastros), preservando acentos, aspas e &. Campos de segredo e
// de imagem/arquivo (data URI) não são tocados. A segunda camada é o
// sanitizador de innerHTML no front (dashboard/loja), que neutraliza
// registros antigos já gravados com script.
const CAMPOS_SEM_SANITIZAR = /senha|password|foto|logo|imagem|avatar|assinatura|base64|data_uri|qr_code|token|segredo|access_key|api_key/i;
function removerTagsHtml(texto) {
  return String(texto)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/<\/[a-zA-Z]*>?/g, '');
}
function sanitizarTextosDoCorpo(valor, chave, profundidade) {
  if (profundidade > 8 || valor === null || valor === undefined) return valor;
  if (typeof valor === 'string') {
    if (chave && CAMPOS_SEM_SANITIZAR.test(chave)) return valor;
    if (/^\s*data:/i.test(valor)) return valor;
    return removerTagsHtml(valor);
  }
  if (Array.isArray(valor)) return valor.map(item => sanitizarTextosDoCorpo(item, chave, profundidade + 1));
  if (typeof valor === 'object') {
    for (const k of Object.keys(valor)) valor[k] = sanitizarTextosDoCorpo(valor[k], k, profundidade + 1);
    return valor;
  }
  return valor;
}
app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.path.startsWith('/api/') && req.body && typeof req.body === 'object') {
    sanitizarTextosDoCorpo(req.body, '', 0);
  }
  next();
});
// ===== SESSÕES (token aleatório, com expiração e revogação) =====
// O token NUNCA é derivado do id do funcionário: é aleatório (32 bytes) e só
// vale enquanto a sessão existir no servidor. Logout revoga de verdade.
const SESSAO_TTL_MS = Math.max(15 * 60 * 1000, Math.min(7 * 24 * 60 * 60 * 1000, Number(process.env.SESSION_TTL_MINUTES || 480) * 60000));
const SESSOES = new Map();

function cookieSessao(req) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  const m = raw.match(/(?:^|; )assados_session=([^;]*)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function tokenDaRequisicao(req) {
  const auth = String((req && req.headers && req.headers.authorization) || '');
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  if (m && m[1]) return m[1].trim();
  return cookieSessao(req);
}
/* Sessão persistida no Supabase (F5): o Map em memória continua sendo
   o caminho rápido, mas a sessão também fica gravada na tabela
   `sessoes` — depois de um restart do Render, o boot recarrega as
   sessões válidas do banco para o Map (ver o startup, após loadDB).
   Sem a migração sql/13, o insert falha e o login continua valendo
   só até o restart (o erro é só registrado, não derruba o login). */
async function registrarSessao(sessao, req) {
  const token = 'sess-' + crypto.randomBytes(32).toString('hex');
  const agoraMs = Date.now();
  sessao.criada_em = new Date(agoraMs).toISOString();
  sessao.expira_em = agoraMs + SESSAO_TTL_MS;
  sessao.ip = (req && req.ip) ? String(req.ip) : null;
  SESSOES.set(token, sessao);
  try {
    DB.sessoes = DB.sessoes || [];
    const linha = { token, funcionario_id: sessao.funcionario_id ?? null, empresa_id: sessao.empresa_id ?? null, matricula: sessao.matricula || null, criada_em: sessao.criada_em, expira_em: new Date(sessao.expira_em).toISOString(), ip: sessao.ip, ultimo_uso: sessao.criada_em };
    // Escopo da diretoria (sql/25) só entra na linha da sessão dela —
    // a linha do funcionário continua idêntica à de antes da migração.
    if (sessao.tipo_sessao === 'diretoria') {
      linha.tipo_sessao = 'diretoria';
      linha.grupo_id = sessao.grupo_id;
      linha.diretor_id = sessao.diretor_id;
      linha.papel_grupo = sessao.papel_grupo;
      linha.regiao_grupo = sessao.regiao_grupo || null;
    }
    DB.sessoes.push(linha);
    if (USAR_SUPABASE) {
      let { error } = await supabase.from('sessoes').insert(linha);
      if (error && linha.tipo_sessao === 'diretoria') {
        // Colunas da sql/25 ainda não existem: a sessão vale em memória
        // até o restart (as rotas de grupo pedem a migração de qualquer
        // forma) e o login não quebra.
        const legada = { ...linha };
        delete legada.tipo_sessao; delete legada.grupo_id; delete legada.diretor_id;
        delete legada.papel_grupo; delete legada.regiao_grupo;
        ({ error } = await supabase.from('sessoes').insert(legada));
      }
      if (error) console.error('Não foi possível persistir a sessão no Supabase:', error.message);
    } else saveDB();
  } catch (e) { console.error('Não foi possível persistir a sessão:', e.message); }
  return token;
}
async function criarSessao(funcionario, req) {
  return registrarSessao({
    funcionario_id: funcionario.id,
    empresa_id: empresaIdDe(funcionario),
    matricula: funcionario.matricula || null
  }, req);
}
// Sessão da diretoria de grupo: não pertence a empresa nenhuma — carrega
// grupo, diretor, papel e região. O middleware (permissoes.js) barra
// qualquer API operacional para ela; só /api/grupo/* responde.
async function criarSessaoDiretoria(diretor, req) {
  return registrarSessao({
    funcionario_id: null,
    empresa_id: null,
    matricula: diretor.matricula || null,
    tipo_sessao: 'diretoria',
    grupo_id: Number(diretor.grupo_id),
    diretor_id: diretor.id,
    papel_grupo: diretor.papel,
    regiao_grupo: diretor.regiao || null
  }, req);
}
function revogarSessoesDiretor(diretorId) {
  for (const [token, sessao] of SESSOES) {
    if (sessao && sessao.tipo_sessao === 'diretoria' && String(sessao.diretor_id) === String(diretorId)) SESSOES.delete(token);
  }
  try {
    if (Array.isArray(DB.sessoes)) DB.sessoes = DB.sessoes.filter(s => !(s && s.tipo_sessao === 'diretoria' && String(s.diretor_id) === String(diretorId)));
    if (USAR_SUPABASE) {
      supabase.from('sessoes').delete().eq('diretor_id', diretorId).then(({ error }) => { if (error) console.error('Não foi possível revogar sessões do diretor:', error.message); }).catch(e => console.error('Não foi possível revogar sessões do diretor:', e.message));
    } else saveDB();
  } catch (e) { console.error('Não foi possível revogar sessões do diretor:', e.message); }
}
function revogarSessao(token) {
  if (!token) return false;
  const chave = String(token);
  const removida = SESSOES.delete(chave);
  try {
    if (Array.isArray(DB.sessoes)) DB.sessoes = DB.sessoes.filter(s => String(s.token) !== chave);
    if (USAR_SUPABASE) {
      supabase.from('sessoes').delete().eq('token', chave).then(({ error }) => { if (error) console.error('Não foi possível revogar a sessão no Supabase:', error.message); }).catch(e => console.error('Não foi possível revogar a sessão no Supabase:', e.message));
    } else saveDB();
  } catch (e) { console.error('Não foi possível revogar a sessão:', e.message); }
  return removida;
}
function sessaoValida(token) {
  if (!token) return null;
  const chave = String(token);
  const sessao = SESSOES.get(chave);
  if (!sessao) return null;
  if (!Number.isFinite(sessao.expira_em) || sessao.expira_em <= Date.now()) {
    SESSOES.delete(chave);
    return null;
  }
  return sessao;
}
const limpezaSessoes = setInterval(() => {
  const agoraMs = Date.now();
  for (const [chave, sessao] of SESSOES) {
    if (!sessao || !Number.isFinite(sessao.expira_em) || sessao.expira_em <= agoraMs) SESSOES.delete(chave);
  }
  // Remove também as expiradas do banco (para o boot não recarregá-las).
  try {
    if (Array.isArray(DB.sessoes)) DB.sessoes = DB.sessoes.filter(s => new Date(s.expira_em || 0).getTime() > agoraMs);
    if (USAR_SUPABASE) {
      supabase.from('sessoes').delete().lt('expira_em', new Date(agoraMs).toISOString()).then(({ error }) => { if (error) console.error('Não foi possível limpar sessões expiradas no Supabase:', error.message); }).catch(e => console.error('Não foi possível limpar sessões expiradas no Supabase:', e.message));
    }
  } catch (e) { console.error('Falha ao limpar sessões expiradas:', e.message); }
}, 10 * 60 * 1000);
if (typeof limpezaSessoes.unref === 'function') limpezaSessoes.unref();

// ===== PORTÃO DE LOGIN (lado servidor) =====
// Páginas protegidas só são servidas com cookie de sessão válido (sessão real,
// registrada no servidor — não basta o formato antigo tok-<id>).
const PAGINAS_PROTEGIDAS = new Set(['/dashboard', '/painel', '/dashboard.html', '/public/dashboard.html', '/modulos-gestao.html', '/public/modulos-gestao.html', '/solicitacoes-senha.html', '/public/solicitacoes-senha.html', '/edras-estrategico.html', '/public/edras-estrategico.html']);
function caminhoNormalizado(caminho) {
  const limpo = String(caminho || '').toLowerCase().replace(/\\+/g, '/').replace(/\/{2,}/g, '/');
  return limpo.length > 1 ? limpo.replace(/\/$/, '') : limpo;
}
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const alvo = caminhoNormalizado(req.path);
  if (!PAGINAS_PROTEGIDAS.has(alvo)) return next();
  if (!sessaoValida(cookieSessao(req))) return res.redirect(302, '/login.html');
  if (alvo.startsWith('/public/')) return res.redirect(302, '/dashboard.html');
  return next();
});

// ===== ARQUIVOS PÚBLICOS (lista fechada) =====
// Nada da raiz do projeto é servido como estático: data.json, server-supabase.js,
// package.json, .git, *.sql e afins ficam inacessíveis por HTTP.
const ARQUIVO_SENSIVEL = /^\/(?:data\.json|server-supabase\.js|server_antes_seguranca\.js|gestao-router(?:\.original)?\.js|atendimento\.js|permissoes\.js|assinatura\.js|persistencia\.js|dois-fatores\.js|conector-ia\.js|notificacoes\.js|ponte-edras\.js|package(?:-lock)?\.json|node_modules(?:\/|$)|backups?(?:\/|$)|\.git(?:\/|$)|\.env[^/]*|\.gitignore|[^/]*\.sql|[^/]*\.log|[^/]*\.md|testes?(?:\/|$)|[^/]*\.test\.js)$/i;
app.use((req, res, next) => {
  if (ARQUIVO_SENSIVEL.test(req.path)) return res.status(404).type('text/plain').send('Não encontrado.');
  return next();
});

// Loja pública (site.html) — arquivo explicitamente liberado da raiz.
// O site.html da raiz é o arquivo atual (fluxo do pedido com NR e
// "Consultar pedido"). A cópia velha public/Site.html foi excluída
// (2026-12-09): ela sombreava o arquivo novo e deixava o site no ar
// desatualizado mesmo com o código novo no GitHub/Render.
// Título da vitrine já vem certo do servidor: o HTML estático nasce
// "Loja | Assados Nobre" e o JS só troca depois de buscar a config — na
// loja de outra empresa a aba/prévia de link mostrava a Assados. Aqui o
// <title> (e og:title/descrição) são injetados com o nomeLoja da empresa
// dona da loja, o mesmo valor que o JS aplica depois (lerConfigSite).
function escaparHtmlTitulo(valor) {
  return String(valor == null ? '' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
let cacheSiteHtml = { mtimeMs: 0, html: '' };
function servirLoja(req, res, empresaId) {
  const p1 = path.join(__dirname, 'site.html');
  if (!fs.existsSync(p1)) return res.status(404).send('site.html não encontrado');
  try {
    const stat = fs.statSync(p1);
    if (cacheSiteHtml.mtimeMs !== stat.mtimeMs) {
      cacheSiteHtml = { mtimeMs: stat.mtimeMs, html: fs.readFileSync(p1, 'utf8') };
    }
    let nomeLoja = '';
    let descricao = '';
    try {
      const config = lerConfigSite(empresaId);
      nomeLoja = String(config.nomeLoja || '').trim();
      descricao = String(config.descricao || '').trim();
    } catch (e) { /* banco ainda carregando: cai no nome público abaixo */ }
    if (!nomeLoja) {
      try { nomeLoja = nomePublicoEmpresa(empresaId); } catch (e) { nomeLoja = ''; }
    }
    if (!nomeLoja) nomeLoja = Number(empresaId) === 1 ? 'Assados Nobre' : 'Loja ' + empresaId;
    const titulo = escaparHtmlTitulo('Loja | ' + nomeLoja);
    const metaDescricao = escaparHtmlTitulo(descricao || ('Faça seu pedido online na ' + nomeLoja + '.'));
    const metas = '<meta name="description" content="' + metaDescricao + '">'
      + '<meta property="og:title" content="' + titulo + '">'
      + '<meta property="og:description" content="' + metaDescricao + '">'
      + '<meta property="og:type" content="website">';
    let html = cacheSiteHtml.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + titulo + '</title>' + metas);
    if (html === cacheSiteHtml.html) html = cacheSiteHtml.html.replace(/<\/head>/i, '<title>' + titulo + '</title>' + metas + '</head>');
    return res.type('html').send(html);
  } catch (e) {
    return res.sendFile(p1);
  }
}
app.get(['/site.html', '/Site.html'], (req, res) => {
  // /site.html?loja=<slug-ou-id> é a vitrine daquela empresa (o JS já
  // lia o parâmetro); sem parâmetro, é a Assados, título idêntico.
  const bruto = req.query && req.query.loja;
  if (bruto !== undefined && String(bruto).trim() !== '') {
    const empresaId = resolverEmpresaLoja(bruto);
    if (!empresaId) return res.status(404).type('text/plain; charset=utf-8').send('Loja não encontrada.');
    return servirLoja(req, res, empresaId);
  }
  return servirLoja(req, res, 1);
});

// Apenas a pasta public/ é estática (index desativado: o portão de login manda).
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'ignore', index: false }));

// ===== APLICATIVO INSTALÁVEL (PWA) + TERMO DE ADESÃO =====
// Ícones gerados da logo LC (base64 em texto; snapshot não envia binário).
app.get('/pwa/icon-:tamanho.png', (req, res) => {
  const b64 = pwaIcones[String(req.params.tamanho || '')];
  if (!b64) return res.status(404).send('Ícone não encontrado.');
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'public, max-age=604800');
  return res.send(Buffer.from(b64, 'base64'));
});
// Aceite do termo de adesão do aplicativo: registrado por usuário logado
// (quem/quando/versão) em configuracoes_sistema da empresa da sessão.
// Sem login, 401 — o aceite local do aparelho sincroniza após o login.
app.post('/api/termo-adesao/aceite', async (req, res) => {
  const sessao = usuarioPorToken(req);
  if (!sessao) return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada. Faça login novamente.' });
  const versao = String((req.body || {}).versao || '').trim();
  if (!versao || versao.length > 20) return res.status(400).json({ sucesso: false, erro: 'Informe a versão do termo aceita.' });
  const empresaId = empresaIdDe(sessao.empresa_id || req);
  const chave = 'termo_adesao_aceites';
  let lista = [];
  try { lista = JSON.parse(configSistema(chave, empresaId) || '[]'); } catch (e) { lista = []; }
  if (!Array.isArray(lista)) lista = [];
  const registro = {
    matricula: sessao.matricula || null,
    nome: sessao.nome || null,
    versao,
    aceite_em: String((req.body || {}).aceite_em || '').slice(0, 40) || agora(),
    registrado_em: agora()
  };
  const jaTem = lista.some(r => r && r.matricula === registro.matricula && r.versao === versao);
  if (!jaTem) {
    lista.push(registro);
    if (lista.length > 500) lista = lista.slice(-500);
    salvarConfigSistema(chave, JSON.stringify(lista), empresaId);
    saveDB(['configuracoes_sistema']);
  }
  return res.json({ sucesso: true, ja_registrado: jaTem, versao });
});
// Rota explícita para garantir dashboard.html
app.get('/login.html', (req, res) => {
  const p1 = path.join(__dirname, 'public', '/login.html');
  const p2 = path.join(__dirname, 'login.html');
  if (fs.existsSync(p1)) return res.sendFile(p1);
  if (fs.existsSync(p2)) return res.sendFile(p2);
  return res.status(404).send('login.html não encontrado - coloque o arquivo em /public/login.html');
});


// Rotas amigáveis (sem .html)
// A chamada principal (raiz) abre o site do LcA-ERP — a plataforma
// multinegócios. A loja de cada cliente fica dentro, no endereço dela
// (/loja e /site.html — hoje a loja da Casa de Assados, cliente-exemplo);
// o painel continua em /dashboard.html e pede autenticação.
app.get('/', (req, res) => res.redirect('/erp.html'));
app.get('/dashboard', (req, res) => res.redirect('/dashboard.html'));
app.get('/site', (req, res) => servirLoja(req, res, 1));
app.get('/painel', (req, res) => res.redirect('/dashboard.html'));
app.get('/loja', (req, res) => servirLoja(req, res, 1));
// Loja própria de cada empresa: /loja/<nome>-<id> (o id no fim garante
// unicidade sem migração; /loja/<id> também resolve). O caminho é
// preservado para o site.html saber de qual loja buscar os dados.
app.get(['/loja/:loja', '/site/:loja'], (req, res) => {
  const empresaId = resolverEmpresaLoja(req.params.loja);
  if (!empresaId) {
    return res.status(404).type('text/plain; charset=utf-8').send('Loja não encontrada.');
  }
  return servirLoja(req, res, empresaId);
});
app.get('/erp', (req, res) => res.redirect('/erp.html'));

// ===== AUTENTICAÇÃO DAS APIs =====
// Toda rota /api exige sessão válida, exceto a lista pública de permissoes.js
// (login, site, webhook do bot e o mínimo que a loja consome).
const permissoes = require('./permissoes');
const { ehAdminTotal, podeVerTodasFiliais, lerMapaFiliais, unidadesVisiveis } = permissoes;
// Contexto da loja pública (?loja=<slug-ou-id>): só vale nos endpoints
// públicos da vitrine — fora deles a empresa continua vindo da sessão.
app.use(contextoLojaPublica);
app.use(permissoes.middlewareApi({
  obterUsuario: (req) => usuarioPorToken(req),
  obterDB: () => DB,
  agora
}));

// ===== COBRANÇA: PORTÃO DE BLOQUEIO POR ASSINATURA (item 6) =====
// Roda depois da autenticação (req.usuario pronto) e antes de qualquer
// rota. Modo AVISO (padrão) nunca bloqueia — só banner/tela mostram a
// situação. SUAVE recusa escrita nova da empresa bloqueada mantendo a
// leitura. TOTAL devolve 402 ao usuário comum e deixa o ADM em sessão
// restrita (tela Assinatura para pagar + exportar). Empresa 1 sempre
// isenta antes de qualquer regra; diretoria de grupo (somente leitura
// consolidada, sem empresa própria) e rotas públicas (loja, login,
// status) não passam pelo portão. Sessões já abertas passam a receber
// 402 na próxima requisição — o estado é lido a cada chamada.
app.use((req, res, next) => {
  if (ASSINATURA_MODO === 'aviso') return next();
  const caminho = String(req.path || '');
  if (!caminho.startsWith('/api/')) return next();
  const usuario = req.usuario;
  if (!usuario) return next(); // sem sessão: loja pública/login seguem livres
  // Rota pública COM sessão do painel passa pelo portão (ex.: GET
  // /api/produtos é público para a vitrine, mas logado é leitura do
  // ERP). Ficam livres login/status/identidade e a vitrine com ?loja=.
  if (permissoes.rotaPublica(req.method, caminho)
    && (req.loja_empresa_id
      || ['/api/login', '/api/logout', '/api/status', '/api/health', '/api/empresa-publica', '/api/ponte-edras/diagnostico', '/api/ponte-edras/estado'].includes(caminho) || caminho.startsWith('/api/conector/v1/'))) {
    return next();
  }
  if (usuario.tipo_usuario === 'diretoria' || usuario.tipo_sessao === 'diretoria') return next();
  const empresaId = empresaIdDe(req);
  if (empresaId === EMPRESA_PADRAO) return next(); // Assados isenta sempre
  const empresa = empresaAssinaturaDe(empresaId);
  if (!empresa) return next();
  const { estado } = assinaturaDaEmpresa(empresa);
  const decisao = assinatura.decisaoAcesso({
    estado, modo: ASSINATURA_MODO, eh_admin: ehAdminTotal(usuario),
    metodo: req.method, caminho
  });
  if (decisao.permitido) return next();
  return res.status(decisao.status).json({
    sucesso: false,
    assinatura_bloqueada: true,
    situacao: estado.situacao,
    modo: ASSINATURA_MODO,
    plano: estado.plano,
    vencimento: estado.referencia,
    carencia_ate: estado.carencia_ate,
    erro: decisao.mensagem
  });
});

// ===== VERIFICAÇÃO EM 2 ETAPAS: PORTÃO DA EXIGÊNCIA DO ADM =====
// Só age quando o ADM da empresa ligou a exigência E o prazo venceu E
// o usuário ainda não ativou: a sessão dele fica restrita à tela de
// ativação (/api/dois-fatores), sessão/logout e troca de senha — ele é
// conduzido a ativar, nunca fica sem caminho (o ADM também pode
// desligar a exigência na hora, e o estado é relido a cada chamada).
// Quem ativou, quem está dentro do prazo e empresa sem exigência:
// nada muda. Diretoria de grupo e rotas públicas não passam aqui.
app.use((req, res, next) => {
  const caminho = String(req.path || '');
  if (!caminho.startsWith('/api/')) return next();
  const usuario = req.usuario;
  if (!usuario) return next();
  if (usuario.tipo_usuario === 'diretoria' || usuario.tipo_sessao === 'diretoria') return next();
  if (caminho.startsWith('/api/dois-fatores')
    || ['/api/session', '/api/logout', '/api/login', '/api/senha/trocar', '/api/status', '/api/health'].includes(caminho)) {
    return next();
  }
  if (permissoes.rotaPublica(req.method, caminho)) return next();
  let pendencia = null;
  try { pendencia = pendenciaAtivacaoDoisFatores(usuario); } catch (e) { pendencia = null; }
  if (!pendencia) return next();
  return res.status(403).json({
    sucesso: false,
    dois_fatores_pendente: true,
    prazo_ate: pendencia.prazo_ate,
    erro: 'O administrador da empresa exige a verificação em 2 etapas e o prazo venceu. Ative em Verificação em 2 etapas para continuar usando o sistema.'
  });
});

// ===== ESCRITA SÓ RESPONDE SUCESSO DEPOIS DE PERSISTIDA (2026-12-12) =====
// Diagnóstico profundo item 2(a): a rota respondia sucesso e a gravação
// acontecia depois (ou nunca, se a fila desistisse/restart). Este
// middleware segura a resposta de sucesso das rotas de escrita até o
// motor de persistência confirmar no Supabase (ou no arquivo local); se
// a gravação falhar, responde 503 claro — o dado continua em memória e a
// fila retenta sozinha, e repetir a criação com a mesma chave de
// idempotência não duplica. Cobre cadastros, caixa/tesouraria, contas,
// comandas, configurações e demais escritas /api de uma vez, sem tocar
// em cada handler. Ficam FORA da espera (assíncrono, como hoje, porque
// são sessão/analytics/tempo-real e a falha não pode travar o fluxo):
// login/logout, presença, acesso/evento do site, webhook/chat do bot e
// criação de backup. A gravação dessas continua na fila com retry.
const ROTAS_SEM_ESPERA_PERSISTENCIA = [
  /^\/api\/login$/, /^\/api\/login\/dois-fatores(\/email)?$/, /^\/api\/logout$/, /^\/api\/presenca$/,
  /^\/api\/site\/(acesso|evento)$/,
  /^\/api\/bot\/(webhook|chat|responder)$/,
  /^\/api\/backup\/criar$/
];
app.use((req, res, next) => {
  const metodo = String(req.method || '').toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(metodo)) return next();
  if (!String(req.path || '').startsWith('/api/')) return next();
  if (ROTAS_SEM_ESPERA_PERSISTENCIA.some(re => re.test(req.path))) return next();
  // Modo seguro opt-in (INSTANCIA_UNICA_ESTRITA=1): com segunda
  // instância confirmada há 3+ min, recusa escrita com 503 claro em
  // vez de gerar conflito. Desligado por padrão: deploy sobreposto
  // normal nunca trava a produção (ver heartbeat de instância).
  if (typeof segundaInstanciaConfirmada === 'function' && INSTANCIA_ESTRITA && segundaInstanciaConfirmada()) {
    return res.status(503).json({ sucesso: false, segunda_instancia: true, erro: 'Há duas instâncias do servidor rodando ao mesmo tempo e o modo estrito está ligado: escrita recusada para não gerar conflito. Reduza o Render para uma instância e tente de novo.' });
  }
  const geracaoInicio = geracaoPersistencia();
  const falhasAnteriores = new Set((persistencia && persistencia.estado().ultima_falha && persistencia.estado().tentativas_seguidas > 0)
    ? persistencia.estado().ultima_falha.falhas.map(f => f.tabela) : []);
  const jsonOriginal = res.json.bind(res);
  let respondeu = false;
  res.json = (corpo) => {
    if (respondeu) return res;
    const status = res.statusCode || 200;
    const ehSucesso = status < 400 && !(corpo && typeof corpo === 'object' && (corpo.sucesso === false || (corpo.erro && corpo.sucesso !== true)));
    const escreveu = USAR_SUPABASE ? geracaoPersistencia() > geracaoInicio : true;
    if (!ehSucesso || !escreveu) { respondeu = true; return jsonOriginal(corpo); }
    aguardarPersistencia(geracaoPersistencia()).then((resultado) => {
      respondeu = true;
      if (resultado.ok) return jsonOriginal(corpo);
      // Tabela já quebrada ANTES desta escrita (ex.: constraint violada
      // por dado antigo) não pode travar o ERP inteiro: esta escrita
      // gravou nas tabelas dela; a falha antiga segue visível no log e
      // em /api/status, com a fila retentando.
      if (resultado.falhas.length && resultado.falhas.every(f => falhasAnteriores.has(f.tabela))) {
        console.error('[persistência] escrita de', metodo, req.path, 'confirmada; falha anterior continua pendente em:', [...falhasAnteriores].join(', '));
        return jsonOriginal(corpo);
      }
      console.error('[persistência] escrita de', metodo, req.path, 'NÃO confirmada no banco:', JSON.stringify(resultado.falhas));
      res.status(503);
      return jsonOriginal({
        sucesso: false,
        persistencia_pendente: true,
        erro: 'Não foi possível confirmar a gravação no banco agora. O sistema continua tentando salvar automaticamente; aguarde alguns segundos e confira a lista antes de cadastrar de novo (repetir com a mesma chave de idempotência não duplica).'
      });
    }).catch((e) => {
      respondeu = true;
      console.error('[persistência] erro aguardando confirmação de', metodo, req.path, ':', e && e.message);
      res.status(503);
      return jsonOriginal({ sucesso: false, persistencia_pendente: true, erro: 'Não foi possível confirmar a gravação no banco agora. Confira a lista antes de repetir.' });
    });
    return res;
  };
  return next();
});

// ===== STORE - Supabase (se configurado) ou arquivo local =====
let DB = {};
const TABELAS = ['empresas','unidades','funcionarios','produtos','clientes','fidelidade','fornecedores','caixas','tesouraria','vendas','comandas','contas','notas_fiscais','autorizacoes','ponto','ferias','holerites','documentos_rh','remessas','patrimonio','imoveis','eventos','fichas_tecnicas','ordens_servico','estoque','mov_estoque','pdv_emergencial','log_bloqueio','log_caixa','mov_caixa','logistica','frota','checklists_exec','site_clientes','site_pedidos','site_acessos','bot_config','bot_regras','ia_pedidos','receitas','acertos','abonos','transferencias','bot_log','login_security','support_tickets','backup_settings','backup_runs','almoxarifado','endomarketing','treinamentos','avaliacoes_treinamento','agenda','post_its','integracoes_personalizadas','perfis_permissao','atendimento_conversas','atendimento_mensagens','atendimento_registros','atendimento_historico','bot_instancias','solicitacoes_senha','alertas_seguranca','produto_aprovacoes','ordens_transporte','ordens_producao','site_eventos','avaliacoes_produto','cte_emissoes','cargos','crm_contatos','devolucoes','bank_statement','gestao_lancamentos_contabeis','boletos','crm_atividades','crm_atividade_eventos','relatorios_diarios','pedidos_financeiro','banco_api_config','usuario_painel_prefs','sessoes','configuracoes_sistema','chamadas_suporte','folha_config','folha_pagamento','chamados','protocolos_entrega','auditoria_exclusoes','esocial_eventos','meetings','meeting_mensagens','meeting_dms','meeting_presenca'];
let STATUS_BANCO = { tipo: USAR_SUPABASE ? 'supabase' : 'local', conectado: !USAR_SUPABASE, tabelas_com_erro: [] };
// Grupos de empresas (sql/25): tabelas opcionais na janela deploy ->
// migração. Sem a migração, o ERP funciona como hoje e só /api/grupo/*
// responde pedindo a sql/25 — por isso grupos/grupo_diretores NÃO entram
// em TABELAS (a ausência não degrada o banco nem trava o backup).
let GRUPOS_MIGRACAO_OK = !USAR_SUPABASE;
let SESSOES_GRUPO_OK = !USAR_SUPABASE;
// Histórico do valor da marca + prestação de contas (sql/28): mesmo
// padrão opcional — sem a migração, o painel do grupo funciona como
// hoje (sem histórico/prestação, com aviso) e nada mais muda. A
// detecção é refeita em tempo de execução (garantirTabelasGrupo28),
// então rodar a sql/28 liga o recurso sem restart do servidor.
// GRUPO_SQL28_DESLIGADO=1 força a janela pré-migração (testes).
let GRUPO_SQL28_OK = !USAR_SUPABASE && process.env.GRUPO_SQL28_DESLIGADO !== '1';
let grupoSql28UltimaTentativa = 0;
// Cobrança (sql/33): colunas de assinatura em empresas + tabela
// pagamentos_assinatura. Mesmo padrão opcional: sem a migração, o
// estado vive em configuracoes_sistema (chave assinatura_estado, JSON
// por empresa) e tudo funciona; rodar a sql/33 liga o espelho nas
// colunas/tabela sem restart (garantirAssinaturaSql33).
// ASSINATURA_SQL33_DESLIGADO=1 força a janela pré-migração (testes).
let ASSINATURA_SQL33_OK = !USAR_SUPABASE && process.env.ASSINATURA_SQL33_DESLIGADO !== '1';
let assinaturaSql33UltimaTentativa = 0;

// ===== MULTINEGÓCIO — isolamento por empresa (fase 1) =====
// A Assados Nobre é a empresa nº 1 (sql/22). Toda leitura de lista filtra
// pela empresa da sessão e toda criação carimba empresa_id; registro sem
// empresa_id (legado) conta como empresa padrão. No painel, a empresa vem
// do funcionário da sessão (req.usuario), nunca do navegador. A única
// exceção é a vitrine pública: ?loja=<slug-ou-id> é validado contra as
// empresas existentes e guardado em req.loja_empresa_id somente nos
// endpoints públicos da loja (contextoLojaPublica).
const EMPRESA_PADRAO = 1;
// Aceita req (usa req.usuario), um id numérico ou um registro com
// empresa_id (helpers internos derivam a empresa do registro relacionado,
// ex.: pedido/produto/caixa). Sem nada disso, empresa padrão.
function empresaIdDe(req) {
  if (req && typeof req === 'object') {
    // Na vitrine pública, a loja visitada manda — mesmo se quem visita
    // estiver logado no painel de outra empresa.
    const bruto = req.loja_empresa_id ?? (req.usuario && req.usuario.empresa_id) ?? req.empresa_id;
    const n = Number(bruto);
    if (Number.isFinite(n) && n > 0) return n;
    return EMPRESA_PADRAO;
  }
  const n = Number(req);
  return Number.isFinite(n) && n > 0 ? n : EMPRESA_PADRAO;
}
function daEmpresa(req, lista) {
  const empresaId = empresaIdDe(req);
  return (lista || []).filter(r => Number((r && r.empresa_id) || EMPRESA_PADRAO) === empresaId);
}
function carimbarEmpresa(req, registro) {
  if (registro && typeof registro === 'object') registro.empresa_id = empresaIdDe(req);
  return registro;
}
function pertenceEmpresa(req, registro) {
  return !!registro && Number(registro.empresa_id || EMPRESA_PADRAO) === empresaIdDe(req);
}
// Corpo de edição sem as chaves de identidade: o cliente não troca o id nem
// a empresa de um registro existente mandando id/empresa_id no corpo.
// Também saem os metadados de validação/idempotência/versão e segredos:
// eles nunca viram coluna do registro (o upsert da tabela inteira falharia
// com coluna inexistente).
function corpoSemChaves(body) {
  const { id, empresa_id, chave_idempotencia, _idem, versao_registro, _versao, senha_usuario, senha_confirmacao, __qrValidado, ...resto } = body || {};
  return resto;
}

// ===== VALIDAÇÃO + IDEMPOTÊNCIA + VERSÃO (2026-12-12) =====
// Diagnóstico profundo reproduziu cadastros aceitos sem validação (produto
// vazio, preço negativo/texto, nome de ~200 mil caracteres, conta com
// vencimento 45/13/2026, comanda na mesa 99999/-3, meta/salário negativos,
// data de admissão inválida virando hoje em silêncio, atualização de ID
// inexistente retornando sucesso) e duplicação por repetição/concorrência
// (mesmo SKU 3x, 5 comandas abertas na mesma mesa, retry duplicando,
// edição simultânea perdendo uma alteração em silêncio).
// Regras: validar só a escrita nova (leitura de dado antigo nunca quebra);
// erro 400 em português nomeando o campo; criação aceita chave de
// idempotência (header Idempotency-Key ou campo chave_idempotencia) e a
// repetição devolve o registro já criado; edição com versao_registro
// velha = 409 em vez de perda silenciosa. Chaves e versões ficam em
// configuracoes_sistema (JSON por empresa, padrão grade/lotes) — zero
// migração e nenhuma coluna nova nas tabelas de cadastro.
const TEXTO_CURTO_MAX = 200;
const TEXTO_LONGO_MAX = 2000;
// Tetos de sanidade (2026-12-12, teste de entradas proibidas): valor
// absurdo (preço/conta/meta/movimento de caixa de R$ 1e15, estoque de
// 999.999.999) entrava na memória, estourava a coluna numérica do banco
// e envenenava a fila de persistência (503 que "gravava" em memória e
// duplicava na repetição). Limites generosos para comércio real:
// dinheiro até R$ 10 milhões por lançamento/cadastro, estoque até
// 1 milhão de unidades.
const VALOR_MAX = 10000000;
const ESTOQUE_MAX = 1000000;
function responderErro(res, status, mensagem, extra) {
  return res.status(status).json({ sucesso: false, erro: mensagem, ...(extra || {}) });
}
// Número aceito: number finito ou texto brasileiro ("12,50", "1.234,56",
// "12.50", "1500"). Texto não numérico/objeto/booleano = inválido.
// Retorna { presente, valor } ou { erro }.
function numeroFlexivel(v) {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return { presente: false, valor: null };
  if (typeof v === 'number') return Number.isFinite(v) ? { presente: true, valor: v } : { erro: true };
  if (typeof v !== 'string') return { erro: true };
  let s = v.trim().replace(/^R\$\s*/i, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { erro: true };
  const n = Number(s);
  return Number.isFinite(n) ? { presente: true, valor: n } : { erro: true };
}
// Valida/normaliza um campo numérico em `dados`. Retorna mensagem de erro
// ou null. opcoes: { obrigatorio, min, maiorQue, max, inteiro }
function validarNumero(dados, campo, rotulo, opcoes) {
  const o = opcoes || {};
  const r = numeroFlexivel(dados[campo]);
  if (r.erro) return rotulo + ' inválido — informe um número válido (ex.: 12,50).';
  if (!r.presente) return o.obrigatorio ? rotulo + ' é obrigatório — informe o valor.' : null;
  if (o.inteiro && !Number.isInteger(r.valor)) return rotulo + ' inválido — informe um número inteiro.';
  if (o.maiorQue !== undefined && !(r.valor > o.maiorQue)) return rotulo + ' precisa ser maior que ' + o.maiorQue + '.';
  if (o.min !== undefined && r.valor < o.min) return rotulo + ' não pode ser negativo.';
  if (o.max !== undefined && r.valor > o.max) return rotulo + ' acima do limite permitido (' + Number(o.max).toLocaleString('pt-BR') + ') — confira o valor informado.';
  dados[campo] = r.valor;
  return null;
}
// Valida/normaliza um campo de texto em `dados` (trim + limite).
function validarTexto(dados, campo, rotulo, opcoes) {
  const o = opcoes || {};
  const max = o.max || TEXTO_CURTO_MAX;
  const v = dados[campo];
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
    if (o.obrigatorio) return rotulo + ' é obrigatório — preencha o campo.';
    if (typeof v === 'string') dados[campo] = '';
    return null;
  }
  if (typeof v !== 'string') return rotulo + ' inválido — informe um texto.';
  if (v.trim().length > max) return rotulo + ' muito longo — máximo de ' + max + ' caracteres.';
  dados[campo] = v.trim();
  return null;
}
// Teto genérico: nenhum texto do cadastro passa de TEXTO_LONGO_MAX, exceto
// imagem/arquivo/segredo (data URI continua valendo).
function validarTextosGenericos(dados) {
  for (const campo of Object.keys(dados || {})) {
    const v = dados[campo];
    if (typeof v !== 'string') continue;
    if (CAMPOS_SEM_SANITIZAR.test(campo) || /^\s*data:/i.test(v)) continue;
    if (v.length > TEXTO_LONGO_MAX) return 'Campo "' + campo + '" muito longo — máximo de ' + TEXTO_LONGO_MAX + ' caracteres.';
  }
  return null;
}
// Campo de cadastro é escalar (texto/número/booleano): objeto/array em
// campo comum (ex.: matrícula {x:1}) gravava lixo na memória e derrubava
// o upsert da tabela (503 que "gravava"). Campos JSON conhecidos ficam
// de fora via `permitidos`.
function validarCamposEscalares(dados, permitidos) {
  const ok = new Set(permitidos || []);
  for (const campo of Object.keys(dados || {})) {
    const v = dados[campo];
    if (v !== null && typeof v === 'object' && !ok.has(campo)) {
      return 'Campo "' + campo + '" inválido — informe um valor simples (texto ou número).';
    }
  }
  return null;
}
// Unicidade de cliente/fornecedor por documento e e-mail na mesma
// empresa (2026-12-12): mesmo CPF/CNPJ ou e-mail criava 2, 3 registros —
// e, onde o banco tem unique, derrubava a persistência (503 que gravava
// em memória). Só vale para documento/e-mail preenchidos; sem documento
// continua permitido. Na edição, campo inalterado não é conferido (dado
// antigo duplicado da Assados não trava a edição dos outros campos).
function conferirUnicidadeCadastro(req, colecao, dados, idInformado, existente, rotulo) {
  const docsNovos = ['cpf_cnpj', 'cpf', 'cnpj'].map(c => digitosDe(dados[c])).filter(d => d.length >= 11);
  const emailNovo = String(dados.email || '').trim().toLowerCase();
  const docsAntigos = existente ? ['cpf_cnpj', 'cpf', 'cnpj'].map(c => digitosDe(existente[c])).filter(d => d.length >= 11) : [];
  const emailAntigo = existente ? String(existente.email || '').trim().toLowerCase() : '';
  const conferirDoc = docsNovos.some(d => !docsAntigos.includes(d));
  const conferirEmail = !!emailNovo && emailNovo !== emailAntigo;
  if (!conferirDoc && !conferirEmail) return null;
  const outros = daEmpresa(req, DB[colecao] || []).filter(x =>
    String(x.id) !== String(idInformado)
    && x.ativo !== false
    && !['INATIVO', 'ARQUIVADO'].includes(String(x.status || '').toUpperCase()));
  if (conferirDoc) {
    const dup = outros.find(x => ['cpf_cnpj', 'cpf', 'cnpj'].some(c => docsNovos.includes(digitosDe(x[c]))));
    if (dup) return 'Já existe ' + rotulo + ' com este CPF/CNPJ (' + (dup.nome || 'sem nome') + '). Edite o cadastro existente em vez de criar outro.';
  }
  if (conferirEmail) {
    const dup = outros.find(x => String(x.email || '').trim().toLowerCase() === emailNovo);
    if (dup) return 'Já existe ' + rotulo + ' com este e-mail (' + (dup.nome || 'sem nome') + '). Edite o cadastro existente em vez de criar outro.';
  }
  return null;
}
// Data ISO (AAAA-MM-DD) ou brasileira (DD/MM/AAAA) -> ISO. Inválida = erro,
// nunca conversão silenciosa. Ausente = null sem erro (salvo obrigatório).
function validarData(dados, campo, rotulo, opcoes) {
  const o = opcoes || {};
  const v = dados[campo];
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
    return o.obrigatorio ? rotulo + ' é obrigatória — informe a data.' : null;
  }
  if (typeof v !== 'string') return rotulo + ' inválida — informe uma data válida.';
  let iso = v.trim();
  const br = iso.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) iso = br[3] + '-' + br[2] + '-' + br[1];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return rotulo + ' inválida — use uma data válida (ex.: 31/12/2026).';
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return rotulo + ' inválida — essa data não existe no calendário.';
  dados[campo] = iso;
  return null;
}
function emailFormatoValido(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());
}
function validarEmail(dados, campo, rotulo) {
  const v = dados[campo];
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  if (typeof v !== 'string' || !emailFormatoValido(v)) return (rotulo || 'E-mail') + ' inválido — confira o endereço informado.';
  dados[campo] = v.trim();
  return null;
}
function digitosDe(v) { return String(v || '').replace(/\D/g, ''); }
function cpfDigitosValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (const pos of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < pos; i++) soma += Number(d[i]) * (pos + 1 - i);
    if ((soma * 10) % 11 % 10 !== Number(d[pos])) return false;
  }
  return true;
}
function cnpjDigitosValido(d) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  for (const pos of [12, 13]) {
    let soma = 0, peso = pos - 7;
    for (let i = 0; i < pos; i++) { soma += Number(d[i]) * peso; peso = peso === 2 ? 9 : peso - 1; }
    if ((soma % 11 < 2 ? 0 : 11 - (soma % 11)) !== Number(d[pos])) return false;
  }
  return true;
}
// CPF/CNPJ quando preenchido: formato + dígito verificador.
function validarDocumento(dados, campo, rotulo, tipo) {
  const v = dados[campo];
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  if (typeof v !== 'string' && typeof v !== 'number') return rotulo + ' inválido — confira o número informado.';
  const d = digitosDe(v);
  const ok = tipo === 'cnpj' ? cnpjDigitosValido(d)
    : tipo === 'cpf' ? cpfDigitosValido(d)
    : (cpfDigitosValido(d) || cnpjDigitosValido(d));
  if (!ok) return rotulo + ' inválido — confira o número informado.';
  return null;
}
// --- Idempotência de criação (chave do cliente, por empresa e rota) ---
function chaveIdempotenciaDe(req) {
  const bruta = (req.headers && req.headers['idempotency-key']) || (req.body && (req.body.chave_idempotencia || req.body._idem)) || '';
  const chave = String(bruta).trim().slice(0, 200);
  return chave || null;
}
function idempotenciaBuscar(req, escopo) {
  const chave = chaveIdempotenciaDe(req);
  if (!chave) return null;
  const mapa = lerJSONConfig('idempotencia_criacoes', {}, empresaIdDe(req));
  const reg = mapa && typeof mapa === 'object' ? mapa[escopo + '|' + chave] : null;
  return reg && reg.id !== undefined ? reg : null;
}
function idempotenciaRegistrar(req, escopo, colecao, id) {
  const chave = chaveIdempotenciaDe(req);
  if (!chave) return;
  const empresaId = empresaIdDe(req);
  let mapa = lerJSONConfig('idempotencia_criacoes', {}, empresaId);
  if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) mapa = {};
  mapa[escopo + '|' + chave] = { colecao, id, em: agora() };
  // Poda: no máximo 500 chaves por empresa, fora as com mais de 7 dias.
  const limite = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const entradas = Object.entries(mapa)
    .filter(([, r]) => !r || !r.em || Date.parse(r.em) >= limite)
    .sort((a, b) => String((a[1] || {}).em || '').localeCompare(String((b[1] || {}).em || '')));
  mapa = Object.fromEntries(entradas.slice(-500));
  salvarJSONConfig('idempotencia_criacoes', mapa, empresaId);
}
// --- Versão de registro (edição simultânea não perde em silêncio) ---
function versaoAtualRegistro(req, colecao, id) {
  const mapa = lerJSONConfig('versoes_registros', {}, empresaIdDe(req));
  const n = mapa && typeof mapa === 'object' ? Number(mapa[colecao + ':' + id]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1;
}
function avancarVersaoRegistro(req, colecao, id) {
  const empresaId = empresaIdDe(req);
  let mapa = lerJSONConfig('versoes_registros', {}, empresaId);
  if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) mapa = {};
  const chave = colecao + ':' + id;
  mapa[chave] = (Number(mapa[chave]) > 0 ? Number(mapa[chave]) : 1) + 1;
  salvarJSONConfig('versoes_registros', mapa, empresaId);
  return mapa[chave];
}
// Se o cliente mandou versao_registro e ela não é a atual, alguém salvou
// antes: 409 claro em vez de sobrescrever. Sem versão no corpo (telas
// antigas), o comportamento é o de hoje.
function conferirVersaoRegistro(req, res, colecao, registro) {
  const enviada = req.body && (req.body.versao_registro !== undefined ? req.body.versao_registro : req.body._versao);
  if (enviada === undefined || enviada === null || enviada === '') return true;
  const atual = versaoAtualRegistro(req, colecao, registro.id);
  if (Number(enviada) === atual) return true;
  responderErro(res, 409, 'Este cadastro foi alterado por outra pessoa ou tela enquanto você editava. Recarregue a lista e confira antes de salvar de novo.', { versao_registro: atual });
  return false;
}
function comVersaoRegistro(req, colecao, lista) {
  return (lista || []).map(r => (r && typeof r === 'object') ? { ...r, versao_registro: versaoAtualRegistro(req, colecao, r.id) } : r);
}
// Empresa dona de uma unidade (para helpers que só recebem unidade_id).
function empresaDaUnidade(unidadeId) {
  const un = (DB.unidades || []).find(u => Number(u.id) === Number(unidadeId));
  return un ? empresaIdDe(un) : EMPRESA_PADRAO;
}
// ===== LOJA POR EMPRESA (endereço público da vitrine) =====
// /loja continua sendo a Casa de Assados (empresa 1). Cada outra empresa
// ganha /loja/<nome>-<id>: slug derivado do nome público, sempre com o id
// no fim para ser único sem precisar de coluna/migração. /loja/<id>
// também resolve. Slug de empresa inexistente é 404 — nunca cai na
// Assados em silêncio.
function slugBaseLoja(nome) {
  const base = String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48).replace(/-+$/g, '');
  return base || 'loja';
}
function registroEmpresaLoja(empresaId) {
  return (DB.empresas || []).find(e => Number(e.id) === Number(empresaId)) || null;
}
function nomePublicoEmpresa(empresaId) {
  const id = empresaIdDe(empresaId);
  const empresa = registroEmpresaLoja(id) || {};
  const matriz = empresaMatriz(id) || {};
  const unidades = daEmpresa(id, DB.unidades || []);
  const unidadeMatriz = unidades.find(u => u.e_matriz || String(u.tipo || '').toLowerCase() === 'matriz') || unidades[0] || {};
  const candidatos = [
    matriz.nome_fantasia, empresa.nome_fantasia, empresa.nome,
    empresa.razao_social, matriz.razao_social,
    /^matriz$/i.test(String(unidadeMatriz.nome || '').trim()) ? '' : unidadeMatriz.nome
  ];
  for (const candidato of candidatos) {
    const nome = String(candidato || '').trim();
    if (nome) return nome;
  }
  return id === EMPRESA_PADRAO ? 'Assados Nobre' : 'Loja ' + id;
}
function slugLojaEmpresa(empresaId) {
  const id = empresaIdDe(empresaId);
  const base = slugBaseLoja(nomePublicoEmpresa(id));
  return base.endsWith('-' + id) ? base : base + '-' + id;
}
function caminhoLojaEmpresa(empresaId) {
  const id = empresaIdDe(empresaId);
  return id === EMPRESA_PADRAO ? '/loja' : '/loja/' + slugLojaEmpresa(id);
}
function idsEmpresasLoja() {
  const ids = new Set([EMPRESA_PADRAO]);
  (DB.empresas || []).forEach(e => { const id = Number(e && e.id); if (Number.isFinite(id) && id > 0) ids.add(id); });
  (DB.unidades || []).forEach(u => { const id = Number(u && u.empresa_id); if (Number.isFinite(id) && id > 0) ids.add(id); });
  return ids;
}
function resolverEmpresaLoja(valor) {
  const bruto = String(valor == null ? '' : valor).trim().toLowerCase();
  if (!bruto) return null;
  const ids = idsEmpresasLoja();
  if (/^\d+$/.test(bruto)) {
    const id = Number(bruto);
    return ids.has(id) ? id : null;
  }
  const m = bruto.match(/-(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    return ids.has(id) ? id : null;
  }
  // Slug sem id: só resolve se for inequívoco.
  const achadas = [...ids].filter(id => slugBaseLoja(nomePublicoEmpresa(id)) === bruto);
  return achadas.length === 1 ? achadas[0] : null;
}
function unidadeMatrizEmpresa(empresaId) {
  const unidades = daEmpresa(empresaId, DB.unidades || []);
  const matriz = unidades.find(u => u.e_matriz || String(u.tipo || '').toLowerCase() === 'matriz') || unidades[0];
  return matriz ? Number(matriz.id) || null : null;
}
function identidadePublicaEmpresa(empresaId) {
  const id = empresaIdDe(empresaId);
  const segmento = String(configSistema('empresa_segmento', id) || '').trim();
  return {
    empresa_id: id,
    nome_fantasia: nomePublicoEmpresa(id),
    segmento,
    segmento_rotulo: SEGMENTOS_EMPRESA[segmento] || segmento,
    logo: configSistema('empresa_logo', id) || '',
    categorias: lerCategoriasEmpresa(id),
    loja_slug: slugLojaEmpresa(id),
    loja_url: caminhoLojaEmpresa(id)
  };
}
// Endpoints públicos da vitrine que aceitam ?loja=. Qualquer outra rota
// ignora o parâmetro: no painel, quem manda é a sessão.
const ROTAS_LOJA_PUBLICA = [
  /^GET \/api\/empresa-publica$/,
  /^GET \/api\/produtos$/,
  /^GET \/api\/site\/produtos$/,
  /^GET \/api\/site\/config$/,
  /^GET \/api\/site\/pedido\/consultar$/,
  /^GET \/api\/site\/produto\/[^/]+\/avaliacoes$/,
  /^POST \/api\/site\/pedido$/,
  /^POST \/api\/site\/cliente\/cadastro$/,
  /^POST \/api\/site\/cliente\/login$/,
  /^POST \/api\/site\/cliente$/,
  /^POST \/api\/site\/acesso$/,
  /^POST \/api\/site\/evento$/,
  /^POST \/api\/site\/produto\/[^/]+\/avaliacao$/,
  /^POST \/api\/bot\/chat$/,
  /^POST \/api\/bot\/responder$/
];
function contextoLojaPublica(req, res, next) {
  const alvo = String(req.method || '').toUpperCase() + ' ' + String(req.path || '');
  if (!ROTAS_LOJA_PUBLICA.some(re => re.test(alvo))) return next();
  const bruto = (req.query && req.query.loja) ?? (req.body && req.body.loja);
  if (bruto === undefined || bruto === null || String(bruto).trim() === '') return next();
  const empresaId = resolverEmpresaLoja(bruto);
  if (!empresaId) return res.status(404).json({ sucesso: false, erro: 'Loja não encontrada.' });
  req.loja_empresa_id = empresaId;
  req.loja_slug = slugLojaEmpresa(empresaId);
  return next();
}
// ===== CONTROLE DO SISTEMA POR EMPRESA (multinegócio) =====
// DB.controle_sistema é uma LISTA: uma linha por empresa (a linha legada,
// sem empresa_id ou objeto único no arquivo local, vira a da empresa 1 —
// comportamento da Assados idêntico ao de antes). Empresa sem linha ainda
// nasce "aberta" em memória e persiste no próximo saveDB().
function controleSistemaPadrao(empresaId) {
  return { id: empresaId, empresa_id: empresaId, matriz_aberta: true, status_geral: 'aberta', permite_pdv_emergencial: true, mensagem_aviso: 'Sistema operando normalmente' };
}
function normalizarControleSistema() {
  const atual = DB.controle_sistema;
  if (Array.isArray(atual) && atual.length && atual.every(r => r && typeof r === 'object' && Number(r.empresa_id) > 0)) return atual;
  const linhas = Array.isArray(atual) ? atual : (atual ? [atual] : []);
  const porEmpresa = new Map();
  for (const linha of linhas) {
    if (!linha || typeof linha !== 'object') continue;
    const empresa = Number(linha.empresa_id) || EMPRESA_PADRAO;
    if (!porEmpresa.has(empresa)) porEmpresa.set(empresa, { ...linha, empresa_id: empresa, id: linha.id ?? empresa });
  }
  if (!porEmpresa.has(EMPRESA_PADRAO)) porEmpresa.set(EMPRESA_PADRAO, controleSistemaPadrao(EMPRESA_PADRAO));
  DB.controle_sistema = [...porEmpresa.values()];
  return DB.controle_sistema;
}
function controleSistemaDe(req) {
  const empresa = empresaIdDe(req);
  const linhas = normalizarControleSistema();
  let row = linhas.find(r => Number(r.empresa_id) === empresa);
  if (!row) {
    row = controleSistemaPadrao(empresa);
    row.id = nextId('controle_sistema');
    linhas.push(row);
  }
  return row;
}
let backupTimer = null;

// Carga paginada: o PostgREST corta select sem range em 1000 linhas.
// Tabela com mais de 1000 registros carregava truncada — registro de
// hoje fora da memória (tesouraria duplicava contra o unique do banco)
// e nextId podendo colidir com id não carregado. Página até esgotar.
async function lerTabelaInteira(tabela) {
  const linhas = [];
  const PAGINA = 1000;
  for (let inicio = 0; ; inicio += PAGINA) {
    const { data, error } = await supabase.from(tabela).select('*').range(inicio, inicio + PAGINA - 1);
    if (error) return { data: null, error };
    linhas.push(...(data || []));
    if (!data || data.length < PAGINA) break;
  }
  return { data: linhas, error: null };
}

async function loadDB() {
  if (USAR_SUPABASE) {
    console.log('🔌 Conectando ao Supabase:', SUPABASE_URL);
    const falhas = [];
    DB = {};
    for (const tabela of TABELAS) {
      try {
        const { data, error } = await lerTabelaInteira(tabela);
        if (!error) DB[tabela] = data || [];
        else { DB[tabela] = []; falhas.push(tabela); console.error(`Erro ao ler tabela ${tabela}:`, error.message); }
      } catch(e) { DB[tabela] = []; falhas.push(tabela); console.error(`Erro ao ler tabela ${tabela}:`, e.message); }
    }
    try {
      const { data, error } = await supabase.from('controle_sistema').select('*');
      if (error) { falhas.push('controle_sistema'); console.error('Erro ao ler tabela controle_sistema:', error.message); }
      DB.controle_sistema = Array.isArray(data) && data.length ? data : [controleSistemaPadrao(EMPRESA_PADRAO)];
    } catch(e) {
      falhas.push('controle_sistema');
      console.error('Erro ao ler tabela controle_sistema:', e.message);
      DB.controle_sistema = [controleSistemaPadrao(EMPRESA_PADRAO)];
    }
    normalizarControleSistema();
    // Grupos (sql/25): carga opcional, fora da contagem de saúde do banco.
    try {
      const g = await supabase.from('grupos').select('*');
      const d = await supabase.from('grupo_diretores').select('*');
      const e = await supabase.from('empresas').select('id, grupo_id, regiao').limit(1);
      if (!g.error && !d.error && !e.error) {
        DB.grupos = g.data || [];
        DB.grupo_diretores = d.data || [];
        GRUPOS_MIGRACAO_OK = true;
      } else {
        DB.grupos = []; DB.grupo_diretores = [];
        GRUPOS_MIGRACAO_OK = false;
        console.warn('[grupos] sql/25-grupos.sql ainda não rodada no Supabase — grupos de empresas indisponíveis até a migração; o resto do ERP segue normal.');
      }
      const ses = await supabase.from('sessoes').select('token, tipo_sessao, grupo_id, diretor_id').limit(1);
      SESSOES_GRUPO_OK = !ses.error;
    } catch (e) {
      DB.grupos = []; DB.grupo_diretores = [];
      GRUPOS_MIGRACAO_OK = false; SESSOES_GRUPO_OK = false;
      console.warn('[grupos] falha ao carregar grupos (sql/25):', e.message);
    }
    // Histórico do valor da marca + prestação de contas (sql/28):
    // carga opcional igual à dos grupos, fora da saúde do banco.
    try {
      const h = await supabase.from('grupo_valor_marca_historico').select('*');
      const p = await supabase.from('grupo_prestacoes').select('*');
      if (!h.error && !p.error && process.env.GRUPO_SQL28_DESLIGADO !== '1') {
        DB.grupo_valor_marca_historico = h.data || [];
        DB.grupo_prestacoes = p.data || [];
        GRUPO_SQL28_OK = true;
      } else {
        DB.grupo_valor_marca_historico = []; DB.grupo_prestacoes = [];
        GRUPO_SQL28_OK = false;
        console.warn('[grupos] sql/28-valor-marca-historico.sql ainda não rodada no Supabase — histórico do valor da marca e prestação de contas indisponíveis até a migração; o painel do grupo segue normal.');
      }
    } catch (e) {
      DB.grupo_valor_marca_historico = []; DB.grupo_prestacoes = [];
      GRUPO_SQL28_OK = false;
      console.warn('[grupos] falha ao carregar histórico/prestações (sql/28):', e.message);
    }
    // Cobrança (sql/33): carga opcional igual à dos grupos, fora da
    // saúde do banco (status segue 95/95). Sem a migração, o estado da
    // assinatura vem de configuracoes_sistema e nada mais muda.
    try {
      const p = await supabase.from('pagamentos_assinatura').select('*');
      const e = await supabase.from('empresas').select('id, assinatura_vencimento, assinatura_isenta').limit(1);
      if (!p.error && !e.error && process.env.ASSINATURA_SQL33_DESLIGADO !== '1') {
        DB.pagamentos_assinatura = p.data || [];
        ASSINATURA_SQL33_OK = true;
      } else {
        DB.pagamentos_assinatura = [];
        ASSINATURA_SQL33_OK = false;
        console.warn('[assinatura] sql/33-assinatura.sql ainda não rodada no Supabase — cobrança funcionando via configuracoes_sistema (assinatura_estado); rode a migração para espelhar em empresas/pagamentos_assinatura.');
      }
    } catch (e) {
      DB.pagamentos_assinatura = [];
      ASSINATURA_SQL33_OK = false;
      console.warn('[assinatura] falha ao carregar pagamentos_assinatura (sql/33):', e.message);
    }
    STATUS_BANCO = { tipo: 'supabase', conectado: falhas.length === 0, tabelas_carregadas: TABELAS.length + 1 - falhas.length, total_tabelas: TABELAS.length + 1, tabelas_com_erro: [...new Set(falhas)] };
    console.log(STATUS_BANCO.conectado ? '✅ Supabase carregado -' : '⚠️ Supabase carregado parcialmente -', STATUS_BANCO.tabelas_carregadas, '/', STATUS_BANCO.total_tabelas, 'tabelas');
  } else {
    try { if (fs.existsSync(DATA_FILE)) DB = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch(e) { DB = {}; }
    DB.grupos = DB.grupos || [];
    DB.grupo_diretores = DB.grupo_diretores || [];
    DB.grupo_valor_marca_historico = DB.grupo_valor_marca_historico || [];
    DB.grupo_prestacoes = DB.grupo_prestacoes || [];
    DB.pagamentos_assinatura = DB.pagamentos_assinatura || [];
    ASSINATURA_SQL33_OK = process.env.ASSINATURA_SQL33_DESLIGADO !== '1';
    GRUPOS_MIGRACAO_OK = true; SESSOES_GRUPO_OK = true;
    GRUPO_SQL28_OK = process.env.GRUPO_SQL28_DESLIGADO !== '1';
    if (!DB.unidades || !DB.unidades.length) seed();
    // Modo arquivo: toda tabela conhecida existe como lista (o seed não
    // criava pedidos_financeiro etc. e a venda era impossível local).
    // No Supabase, tabela ausente continua ausente (erro honesto).
    for (const t of TABELAS) if (!Array.isArray(DB[t])) DB[t] = DB[t] || [];
    normalizarControleSistema();
    STATUS_BANCO = { tipo: 'local', conectado: true, tabelas_carregadas: Object.keys(DB).length, total_tabelas: Object.keys(DB).length, tabelas_com_erro: [] };
  }
}

// ===== PERSISTÊNCIA CONFIRMADA (persistencia.js, 2026-12-12) =====
// Antes: saveDB marcava TODAS as tabelas e a fila fazia upsert da tabela
// inteira em segundo plano, desistindo após 3 tentativas — a rota já
// tinha respondido sucesso, restart nessa janela perdia a escrita e
// exclusão (só remover do array) ressuscitava após restart.
// Agora: o motor compara a memória com a foto confirmada no Supabase,
// sobe só os registros alterados, apaga de verdade os excluídos, retenta
// com backoff sem desistir em silêncio e permite à rota AGUARDAR a
// confirmação (middleware de escrita confirmada) — sucesso só depois de persistido.
// LIMITE: instância única (ver persistencia.js, item e).
let falhaArquivoLocal = null;
let timerRetryLocal = null;
function salvarArquivoLocal() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(DB, null, 2));
    if (falhaArquivoLocal) console.log('[persistência] arquivo local gravado após falha anterior.');
    falhaArquivoLocal = null;
    return true;
  } catch (e) {
    falhaArquivoLocal = e.message;
    console.error('[persistência] FALHA ao gravar o arquivo local:', e.message, '— retentando em segundo plano; nada foi dado como salvo.');
    if (!timerRetryLocal) {
      timerRetryLocal = setTimeout(() => { timerRetryLocal = null; salvarArquivoLocal(); }, 5000);
      if (timerRetryLocal.unref) timerRetryLocal.unref();
    }
    return false;
  }
}
function saveDB(tabelas) {
  if (!USAR_SUPABASE) { salvarArquivoLocal(); return 0; }
  return persistencia.marcarSujo(tabelas);
}
async function aguardarPersistencia(geracaoAlvo) {
  if (!USAR_SUPABASE) {
    return falhaArquivoLocal
      ? { ok: false, falhas: [{ tabela: 'arquivo_local', erro: falhaArquivoLocal }] }
      : { ok: true, falhas: [] };
  }
  return persistencia.aguardarConfirmacao(geracaoAlvo, 15000);
}
function geracaoPersistencia() {
  return USAR_SUPABASE ? persistencia.geracaoAtual() : 0;
}

// Chave de conflito do upsert por tabela: quase todas usam id; as tabelas
// chave/valor e por matrícula usam a chave COMPOSTA com empresa_id
// (sql/23-multinegocio-chaves.sql troca a PK simples pela composta).
// JANELA PRÉ-MIGRAÇÃO: sem a constraint composta, o upsert composto é
// recusado pelo Postgres (42P10) — o motor cai para a chave legada
// (comportamento de antes) e registra o aviso no log.
const CHAVE_CONFLITO = { login_security: 'matricula,empresa_id', usuario_painel_prefs: 'matricula,empresa_id', sessoes: 'token', configuracoes_sistema: 'chave,empresa_id', meeting_presenca: 'matricula,empresa_id' };
const CHAVE_CONFLITO_LEGADO = { login_security: 'matricula', usuario_painel_prefs: 'matricula', configuracoes_sistema: 'chave', meeting_presenca: 'matricula' };

// v14/v15: normaliza funcionarios antes do upsert (colunas NOT NULL com
// default: null explícito viola a constraint e derruba o lote inteiro).
function normalizarFuncionariosParaUpsert(linhas) {
  return linhas.map(r => {
    if (!r || typeof r !== 'object') return r;
    const c = { ...r };
    c.deve_trocar_senha = !!c.deve_trocar_senha;
    if (c.salario == null) c.salario = 0;
    if (c.dependentes == null) c.dependentes = 0;
    if (c.plano_saude == null) c.plano_saude = 0;
    if (c.vale_transporte == null) c.vale_transporte = 0;
    return c;
  });
}
// Normalizações por tabela aplicadas ao payload (1:1 com a memória).
function prepararLinhasPersistencia(tabela, linhas) {
  let dados = linhas;
  if (tabela === 'funcionarios') dados = normalizarFuncionariosParaUpsert(dados);
  // Janela pré-sql/25: sem as colunas de grupo, o upsert de empresas com
  // grupo_id/regiao derrubaria a gravação de TODAS as empresas.
  if (tabela === 'empresas' && !GRUPOS_MIGRACAO_OK) dados = dados.map(r => { const c = { ...r }; delete c.grupo_id; delete c.regiao; delete c.grupo_entrou_em; delete c.grupo_entrou_por; return c; });
  // Janela pré-sql/33: sem as colunas de assinatura, o upsert de
  // empresas com assinatura_* derrubaria a gravação de TODAS as
  // empresas. Em memória e em configuracoes_sistema o estado segue.
  if (tabela === 'empresas' && !ASSINATURA_SQL33_OK) dados = dados.map(r => { const c = { ...r }; delete c.assinatura_vencimento; delete c.assinatura_isenta; delete c.assinatura_isenta_motivo; delete c.assinatura_atualizado_em; delete c.assinatura_atualizado_por; return c; });
  if (tabela === 'sessoes' && !SESSOES_GRUPO_OK) dados = dados.map(r => { const c = { ...r }; delete c.tipo_sessao; delete c.grupo_id; delete c.diretor_id; delete c.papel_grupo; delete c.regiao_grupo; return c; });
  // meeting_posicao é NOT NULL no banco vivo: null derruba o upsert.
  if (tabela === 'usuario_painel_prefs') dados = dados.map(r => (r && r.meeting_posicao == null) ? { ...r, meeting_posicao: {} } : r);
  // Ponto do PDV: funcionario_matricula/funcionario_nome só existem na
  // tabela depois de sql/21; em memória continuam (o front usa).
  if (tabela === 'ponto') dados = dados.map(r => { const c = { ...r }; delete c.funcionario_matricula; delete c.funcionario_nome; return c; });
  return dados;
}
const persistencia = USAR_SUPABASE ? criarPersistencia({
  supabase,
  tabelas: [...TABELAS, 'controle_sistema'],
  chaveConflito: CHAVE_CONFLITO,
  chaveLegado: CHAVE_CONFLITO_LEGADO,
  obterLinhas: (tabela) => tabela === 'controle_sistema' ? normalizarControleSistema() : (DB[tabela] || []),
  prepararLinhas: prepararLinhasPersistencia,
  tabelasBloqueadas: () => new Set(STATUS_BANCO.tabelas_com_erro || []),
  permitirExclusaoEmMassa: process.env.PERSISTENCIA_PERMITIR_EXCLUSAO_EM_MASSA === '1',
  empresaPadrao: EMPRESA_PADRAO,
  // Trava contra foto velha (item 5): registros críticos são relidos
  // no banco antes de gravar; conflito vira 503 claro em vez de perda
  // silenciosa (merge em 3 vias em persistencia.js). Fora da lista:
  // tabelas de sessão/presença/log (churn, baixo valor) e append-only.
  tabelasProtegidas: ['caixas', 'tesouraria', 'contas', 'estoque', 'vendas', 'comandas',
    'empresas', 'unidades', 'produtos', 'clientes', 'fornecedores', 'funcionarios',
    'configuracoes_sistema'],
  // O heartbeat da instância é escrito pelas duas instâncias de
  // propósito durante o deploy sobreposto: fora da trava.
  registroForaDaTrava: (tabela, row) => tabela === 'configuracoes_sistema' && String((row && row.chave) || '') === 'instancia_servidor',
  chavesMesclaJSON: ['versoes_registros', 'idempotencia_criacoes']
}) : null;
function upsertComFallback(tabela, dados, conflito, conflitoLegado) {
  return persistencia.upsertComFallback(tabela, dados, conflito, conflitoLegado);
}
// Gravação direta (aguardada) de uma configuração chave/valor da empresa.
// Sem id_config no payload: a coluna é NOT NULL com default de sequence
// no banco vivo — omitir deixa o default gerar; mandar null derruba.
async function upsertConfigSistema(chave, valor, empresaId) {
  return upsertComFallback('configuracoes_sistema',
    { chave, valor, empresa_id: empresaIdDe(empresaId), atualizado_em: agora() },
    CHAVE_CONFLITO.configuracoes_sistema, CHAVE_CONFLITO_LEGADO.configuracoes_sistema);
}

// ===== INSTÂNCIA ÚNICA (limite restante, item 5) =====
// O estado de trabalho é a memória deste processo: o Render deve rodar
// UMA instância até o redesenho completo (escrita transacional direto
// no banco). A trava contra foto velha (persistencia.js) já impede a
// perda silenciosa nos registros críticos, mas duas instâncias vivas
// geram conflitos 503 e fluxos fora da trava continuam expostos.
//
// Heartbeat reforçado (2026-12-12): a cada 60s esta instância RELÊ a
// linha instancia_servidor direto no banco (antes lia a própria
// memória, que nunca via a outra instância depois do boot). Se o
// heartbeat gravado é de outra instância e está fresco, ela bateu
// desde o nosso último beat. Detecção isolada é o deploy sobreposto
// normal do Render (a antiga morre em segundos) — só avisa no log e
// NÃO trava nada. Detecções contínuas por 3+ minutos = segunda
// instância confirmada (réplica esquecida): log alto a cada beat,
// estado em /api/status e, com INSTANCIA_UNICA_ESTRITA=1, escritas
// recusadas com 503 claro (modo seguro opt-in; padrão desligado para
// deploy normal nunca travar a produção).
const INSTANCIA_ID = require('crypto').randomUUID();
const INSTANCIA_ESTRITA = process.env.INSTANCIA_UNICA_ESTRITA === '1';
let outraInstancia = null; // { id, desde_ms, ultimo_ms, confirmada }
function registrarDeteccaoOutraInstancia(idOutra, emIso) {
  const agoraMs = Date.now();
  if (!outraInstancia || outraInstancia.id !== idOutra) {
    outraInstancia = { id: idOutra, desde_ms: agoraMs, ultimo_ms: agoraMs, confirmada: false };
    console.error('[persistência] ATENÇÃO: outra instância do servidor parece viva (heartbeat de ' + (emIso || 'agora') + '). Se for o deploy sobreposto do Render, ela morre em segundos; se persistir, reduza para UMA instância. Registros críticos estão protegidos contra sobrescrita silenciosa (conflito vira 503 claro).');
    return;
  }
  outraInstancia.ultimo_ms = agoraMs;
  if (!outraInstancia.confirmada && agoraMs - outraInstancia.desde_ms >= 180000) {
    outraInstancia.confirmada = true;
    console.error('[persistência] SEGUNDA INSTÂNCIA CONFIRMADA há mais de 3 minutos — isto não é deploy sobreposto. Reduza o Render para UMA instância agora.' + (INSTANCIA_ESTRITA ? ' Modo estrito ligado: escritas recusadas com 503 até resolver.' : ' Escritas continuam, mas conflitos de foto velha vão responder 503; ligue INSTANCIA_UNICA_ESTRITA=1 para recusar escritas neste estado.'));
  } else if (outraInstancia.confirmada) {
    console.error('[persistência] SEGUNDA INSTÂNCIA continua viva (desde ' + new Date(outraInstancia.desde_ms).toISOString() + '). Reduza o Render para UMA instância.');
  }
}
function segundaInstanciaConfirmada() {
  return !!(outraInstancia && outraInstancia.confirmada && Date.now() - outraInstancia.ultimo_ms < 150000);
}
function estadoInstancia() {
  return {
    id: INSTANCIA_ID,
    modo_estrito: INSTANCIA_ESTRITA,
    outra_instancia: outraInstancia && Date.now() - outraInstancia.ultimo_ms < 150000
      ? { detectada_desde: new Date(outraInstancia.desde_ms).toISOString(), confirmada: segundaInstanciaConfirmada() }
      : null
  };
}
function iniciarHeartbeatInstancia() {
  if (!USAR_SUPABASE) return;
  try {
    const anterior = JSON.parse(configSistema('instancia_servidor', EMPRESA_PADRAO) || 'null');
    if (anterior && anterior.id && anterior.id !== INSTANCIA_ID
        && Date.now() - Date.parse(anterior.em || 0) < 90000) {
      registrarDeteccaoOutraInstancia(anterior.id, anterior.em);
    }
  } catch (e) { /* heartbeat ilegível não trava o boot */ }
  const bater = async () => {
    try {
      // Relê direto no banco: a memória local só tem o nosso heartbeat.
      let consulta = supabase.from('configuracoes_sistema').select('valor')
        .eq('chave', 'instancia_servidor').eq('empresa_id', EMPRESA_PADRAO).maybeSingle();
      let { data, error } = await consulta;
      if (error && /empresa_id/.test(String(error.message || ''))) {
        ({ data, error } = await supabase.from('configuracoes_sistema').select('valor')
          .eq('chave', 'instancia_servidor').maybeSingle());
      }
      if (!error && data && data.valor) {
        const atual = JSON.parse(data.valor);
        if (atual && atual.id && atual.id !== INSTANCIA_ID
            && Date.now() - Date.parse(atual.em || 0) < 150000) {
          registrarDeteccaoOutraInstancia(atual.id, atual.em);
        } else if (outraInstancia && Date.now() - outraInstancia.ultimo_ms >= 150000) {
          console.log('[persistência] outra instância não bate mais — seguindo em instância única.');
          outraInstancia = null;
        }
      }
    } catch (e) { /* heartbeat ilegível não trava o servidor */ }
    salvarConfigSistema('instancia_servidor', JSON.stringify({ id: INSTANCIA_ID, em: new Date().toISOString() }), EMPRESA_PADRAO);
    saveDB(['configuracoes_sistema']);
  };
  void bater();
  const timer = setInterval(() => { void bater(); }, 60000);
  if (timer.unref) timer.unref();
}

// ===== ATENDIMENTO WHATSAPP -> ERP (somente registro; nenhum envio) =====
async function persistirAtendimento(tabela, registro) {
  if (!USAR_SUPABASE) { saveDB(); return; }
  try {
    const { error } = await supabase.from(tabela).upsert(registro, { onConflict: 'id' });
    if (error) console.error(`Erro ao persistir ${tabela}:`, error.message);
  } catch (e) { console.error(`Erro ao persistir ${tabela}:`, e.message); }
}
const atendimentoServico = atendimento.criarServicoAtendimento({
  getDB: () => DB,
  persistir: persistirAtendimento,
  agora,
  // site_pedidos/site_clientes têm id UUID no banco vivo: registro do
  // bot com id numérico envenenava a fila de persistência (2026-12-12).
  nextId: (tabela) => (tabela === 'site_pedidos' || tabela === 'site_clientes') ? novoIdLegado(tabela) : nextId(tabela),
  // Pedido/encomenda do bot marcado ENTREGUE baixa o estoque e registra
  // o comprovante (passo 5); a venda só nasce no PDV, na confirmação
  // do pagamento (passo 6).
  aoEntregarPedido: (pedido) => {
    const resultado = registrarEntregaPedidoSite(pedido, { tipo: 'sistema', ref: 'Confirmação pelo assistente' });
    if (resultado && resultado.sucesso) saveDB();
    return resultado;
  }
});

// ===== BACKUP =====
let backupEmAndamento = false;
let ultimoBackup = null;
let erroUltimoBackup = null;
async function criarBackup() {
  if (backupEmAndamento) return { sucesso: false, erro: 'Já existe um backup em andamento.' };
  if (USAR_SUPABASE && !STATUS_BANCO.conectado) return { sucesso: false, erro: 'Banco degradado; backup cancelado para evitar cópia incompleta.' };
  backupEmAndamento = true;
  try {
    await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
    const criadoEm = agora();
    let dados;
    if (USAR_SUPABASE) {
      const colecoes = {};
      for (const tabela of TABELAS) {
        const { data, error } = await lerTabelaInteira(tabela);
        if (error) throw new Error(`Falha lendo ${tabela}: ${error.message}`);
        colecoes[tabela] = data || [];
      }
      for (const tabela of ['login_security', 'support_tickets']) {
        const { data, error } = await lerTabelaInteira(tabela);
        if (error) throw new Error(`Falha lendo ${tabela}: ${error.message}. Execute a migração de segurança antes de habilitar backups.`);
        colecoes[tabela] = data || [];
      }
      const { data: controle, error } = await supabase.from('controle_sistema').select('*');
      if (error) throw new Error(`Falha lendo controle_sistema: ${error.message}`);
      colecoes.controle_sistema = controle || [];
      if (GRUPOS_MIGRACAO_OK) {
        const tabelasGrupo = GRUPO_SQL28_OK
          ? ['grupos', 'grupo_diretores', 'grupo_valor_marca_historico', 'grupo_prestacoes']
          : ['grupos', 'grupo_diretores'];
        for (const tabela of tabelasGrupo) {
          const { data, error: erroGrupo } = await lerTabelaInteira(tabela);
          if (erroGrupo) throw new Error(`Falha lendo ${tabela}: ${erroGrupo.message}`);
          colecoes[tabela] = data || [];
        }
      }
      dados = { sistema: 'Assados ERP', criado_em: criadoEm, colecoes };
    } else {
      const conteudo = await fs.promises.readFile(DATA_FILE, 'utf8');
      dados = { sistema: 'Assados ERP', criado_em: criadoEm, colecoes: JSON.parse(conteudo) };
    }
    const nome = `assados-${criadoEm.replace(/[:.]/g, '-')}.json.gz`;
    const destino = path.join(BACKUP_DIR, nome);
    const compactado = await gzipAsync(Buffer.from(JSON.stringify(dados)), { level: 6 });
    await fs.promises.writeFile(destino, compactado, { flag: 'wx', mode: 0o600 });
    const arquivos = (await fs.promises.readdir(BACKUP_DIR))
      .filter(n => /^assados-.*\.json\.gz$/.test(n))
      .sort();
    const excedentes = arquivos.slice(0, Math.max(0, arquivos.length - BACKUP_RETENTION));
    for (const antigo of excedentes) await fs.promises.unlink(path.join(BACKUP_DIR, antigo));
    ultimoBackup = { nome, criado_em: criadoEm, tamanho_bytes: compactado.length };
    erroUltimoBackup = null;
    console.log(`✅ Backup criado: ${nome} (${compactado.length} bytes)`);
    return { sucesso: true, ...ultimoBackup };
  } catch (e) {
    erroUltimoBackup = e.message;
    console.error('❌ Erro ao criar backup:', e.message);
    return { sucesso: false, erro: 'Backup falhou. Consulte os logs do servidor.' };
  } finally { backupEmAndamento = false; }
}

async function statusBackups() {
  const config = getBackupSettings();
  try {
    const arquivos = (await fs.promises.readdir(BACKUP_DIR)).filter(n => /^assados-.*\.json\.gz$/.test(n));
    const registros = await Promise.all(arquivos.map(async nome => {
      const stat = await fs.promises.stat(path.join(BACKUP_DIR, nome));
      return { nome, criado_em: stat.mtime.toISOString(), tamanho_bytes: stat.size };
    }));
    registros.sort((a, b) => b.criado_em.localeCompare(a.criado_em));
    const ultimo = ultimoBackup || registros[0] || null;
    return { habilitado: Boolean(config.habilitado || BACKUP_ENABLED), destino: config.destino || 'local', intervalo_horas: Number(config.intervalo_horas || BACKUP_INTERVAL_HOURS), retencao: Number(config.retencao || BACKUP_RETENTION), armazenamento_persistente: BACKUP_STORAGE_PERSISTENT, em_andamento: backupEmAndamento, ultimo_backup: ultimo, erro_ultimo_backup: erroUltimoBackup, backups: registros, configuracao: config };
  } catch (e) {
    return { habilitado: Boolean(config.habilitado || BACKUP_ENABLED), destino: config.destino || 'local', intervalo_horas: Number(config.intervalo_horas || BACKUP_INTERVAL_HOURS), retencao: Number(config.retencao || BACKUP_RETENTION), armazenamento_persistente: BACKUP_STORAGE_PERSISTENT, em_andamento: backupEmAndamento, ultimo_backup: ultimoBackup, erro_ultimo_backup: erroUltimoBackup || e.message, backups: [], configuracao: config };
  }
}

function getBackupSettings() {
  DB.backup_settings = DB.backup_settings || [];
  let cfg = DB.backup_settings.find(item => item.id === 1) || DB.backup_settings[0] || null;
  if (!cfg) {
    cfg = { id: 1, habilitado: false, destino: 'local', intervalo_horas: 24, retencao: 7, ultimo_backup: null, proximo_backup: null };
    DB.backup_settings.push(cfg);
  }
  cfg.id = 1;
  cfg.habilitado = cfg.habilitado !== undefined ? Boolean(cfg.habilitado) : false;
  cfg.destino = cfg.destino || 'local';
  cfg.intervalo_horas = Number(cfg.intervalo_horas || 24);
  cfg.retencao = Number(cfg.retencao || 7);
  return cfg;
}
function setBackupSettings(payload = {}) {
  const cfg = getBackupSettings();
  const dados = {
    ...cfg,
    habilitado: Boolean(payload.habilitado ?? cfg.habilitado),
    destino: payload.destino || cfg.destino || 'local',
    intervalo_horas: Number(payload.intervalo_horas || cfg.intervalo_horas || 24),
    retencao: Number(payload.retencao || cfg.retencao || 7),
    atualizado_em: agora()
  };
  DB.backup_settings = [{ ...dados, id: 1 }];
  saveDB();
  return DB.backup_settings[0];
}
function nextId(col) { DB[col] = DB[col] || []; return (DB[col].reduce((m, r) => { const n = Number(r && r.id); return Math.max(m, Number.isFinite(n) ? n : 0); }, 0)) + 1; }
// Tabelas legadas com id UUID no banco vivo (site_pedidos e
// gestao_lancamentos_contabeis nasceram UUID; a conversão para bigint
// da sql/13 não se aplicou): gerar id numérico nelas derrubava a
// persistência para sempre ("invalid input syntax for type uuid") e
// envenenava a fila — toda escrita seguinte respondia 503 que gravava
// em memória (reproduzido ao vivo em 2026-12-12). Com Supabase e sem
// linhas numéricas existentes, o id novo é UUID; em modo arquivo ou
// com ids numéricos já existentes, continua numérico como hoje.
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function novoIdLegado(col) {
  const linhas = DB[col] || DB[col === 'pedidos_site' ? 'site_pedidos' : col] || [];
  const temUuid = linhas.some(r => r && REGEX_UUID.test(String(r.id || '')));
  const temNumerico = linhas.some(r => r && Number.isFinite(Number(r.id)) && String(r.id).trim() !== '');
  if (temUuid || (USAR_SUPABASE && !temNumerico)) return require('crypto').randomUUID();
  return nextId(col);
}
function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(senha), salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}
function verificarSenha(hash, senha) {
  if (typeof hash !== 'string' || typeof senha !== 'string') return false;
  if (hash.startsWith('scrypt$')) {
    const [, saltHex, derivedHex] = hash.split('$');
    if (!saltHex || !derivedHex) return false;
    try {
      const expected = Buffer.from(derivedHex, 'hex');
      const actual = crypto.scryptSync(senha, Buffer.from(saltHex, 'hex'), expected.length);
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch { return false; }
  }
  const expected = Buffer.from(hash);
  const actual = Buffer.from(senha);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
// A senha de confirmação pode chegar no corpo (compatibilidade) ou no cabeçalho
// X-Confirm-Password (forma usada pelo painel, que não envia segredos no JSON).
function cabecalhoConfirmacao(entrada, nomes) {
  if (!entrada || typeof entrada.get !== 'function') return '';
  for (const nome of nomes) {
    try {
      const valor = entrada.get(nome);
      if (valor) return String(valor);
    } catch { /* cabeçalho ausente */ }
  }
  return '';
}
function dadosConfirmacao(entrada) {
  const ehRequisicao = !!(entrada && typeof entrada === 'object' && entrada.body !== undefined && typeof entrada.get === 'function');
  const body = (ehRequisicao ? entrada.body : entrada) || {};
  const matricula = String(
    body?.usuario?.matricula ||
    body?.matricula ||
    cabecalhoConfirmacao(entrada, ['x-usuario-matricula']) ||
    (ehRequisicao && entrada.usuario ? entrada.usuario.matricula : '') ||
    ''
  ).trim();
  const senha = String(
    body?.senha_usuario ||
    body?.senha ||
    cabecalhoConfirmacao(entrada, ['x-confirm-password', 'x-admin-confirm-password', 'x-operator-confirm-password']) ||
    ''
  ).trim();
  return { matricula, senha };
}
function funcionarioERP(entrada){
  const { matricula, senha } = dadosConfirmacao(entrada);
  if (!matricula || !senha) return null;
  const candidatos = (DB.funcionarios || []).filter(x => String(x.matricula) === matricula && x.status !== 'INATIVO');
  const funcionario = candidatos.find(x => verificarSenha(x.senha_hash, senha) && (!(entrada && entrada.usuario) || pertenceEmpresa(entrada, x))) || null;
  return funcionario;
}
function adminERP(entrada){
  const funcionario = funcionarioERP(entrada);
  if (!funcionario) return null;
  /* Correção 09/12/2026: antes qualquer funcionário da matriz contava
     como "administrador" aqui — a senha de um Gerente/Caixa da matriz
     confirmava ações de ADM (consultar pedidos, movimentar o
     almoxarifado). Só o administrador (papel/cargo de administrador ou
     nível 6) confirma. Ser da matriz não é ser administrador. */
  const cargo = String(funcionario.cargo || '').toLowerCase().trim();
  const ehAdmin =
    ['admin', 'adm', 'administrador', 'administrador geral'].includes(String(funcionario.role || '').toLowerCase()) ||
    ['administrador', 'admin', 'administrador geral'].includes(cargo) ||
    Number(funcionario.nivel_permissao || 0) >= 6;
  return ehAdmin ? funcionario : null;
}
// Senha de administrador para ações pontuais (sangria, cancelamento de NF, etc.).
function senhaAdministradorDe(req) {
  const body = (req && req.body) || {};
  return String(body.senha_adm || cabecalhoConfirmacao(req, ['x-admin-confirm-password', 'x-confirm-password']) || '').trim();
}
// Só administrador total (matriz/nível 6) pode criar ou promover administrador.
function payloadDefineAdmin(body) {
  const role = String(body?.role || '').toLowerCase();
  return ['admin', 'adm', 'administrador', 'administrador geral'].includes(role) || Number(body?.nivel_permissao || 0) >= 6;
}
function segredoValido(recebido, esperado) {
  if (!esperado || !recebido) return false;
  const a = Buffer.from(String(recebido));
  const b = Buffer.from(String(esperado));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function fmt(v) { return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ','); }
// ===== FUSO HORÁRIO — SÃO PAULO (America/Sao_Paulo) =====
// O servidor roda no Render em UTC. Sem isto, "hoje" virava o dia seguinte
// entre 21h e 23h59 no Brasil e os carimbos de hora saíam 3h adiantados.
// Regra: data/hora de parede (dia, hora, saudação, códigos do dia, datas de
// documentos) usam São Paulo; instantes guardados no banco continuam em ISO
// (UTC) e a tela converte para o fuso do navegador ao exibir.
const TZ_SP = 'America/Sao_Paulo';
function partesSP(data) {
  const d = data ? new Date(data) : new Date();
  const alvo = Number.isNaN(d.getTime()) ? new Date() : d;
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: TZ_SP, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(alvo)) if (x.type !== 'literal') p[x.type] = x.value;
  return p;
}
// Data de hoje em São Paulo, AAAA-MM-DD.
function hoje() { const p = partesSP(); return p.year + '-' + p.month + '-' + p.day; }
// Dia (AAAA-MM-DD) de um valor de data vindo do banco: a coluna pode
// voltar como '2026-12-12' ou '2026-12-12T00:00:00+00:00' conforme o
// tipo no Supabase — comparar a string inteira com hoje() falhava após
// restart e a tesouraria do dia "sumia" da memória (duplicava contra o
// unique unidade+data ao abrir de novo).
function diaDe(v) { return String(v || '').slice(0, 10); }
// Data (AAAA-MM-DD) de um instante, no calendário de São Paulo. Sem valor, ''.
function dataSP(data) { if (!data) return ''; const p = partesSP(data); return p.year + '-' + p.month + '-' + p.day; }
// Hora de parede em São Paulo, HH:MM.
function horaSP(data) { const p = partesSP(data); return p.hour + ':' + p.minute; }
// Hora de parede em São Paulo, HH:MM:SS.
function horaSegSP(data) { const p = partesSP(data); return p.hour + ':' + p.minute + ':' + p.second; }
// Data em pt-BR (DD/MM/AAAA) em São Paulo — para documentos gerados no servidor.
function dataBR(data) { const p = partesSP(data); return p.day + '/' + p.month + '/' + p.year; }
// Ano e ano-mês em São Paulo (códigos PAT-/CHM- e chaves NF-e/CT-e).
function anoSP(data) { return Number(partesSP(data).year); }
function aammSP(data) { const p = partesSP(data); return p.year.slice(2) + p.month; }
function mesSP(data) { const p = partesSP(data); return p.year + '-' + p.month; }
// Desloca uma data AAAA-MM-DD em N dias no calendário de São Paulo.
function deslocarDataSP(isoData, dias) {
  const base = new Date(isoData + 'T12:00:00-03:00');
  base.setDate(base.getDate() + dias);
  return dataSP(base);
}
// Instante ISO da meia-noite de hoje em São Paulo (limite >= em timestamptz).
function inicioHojeSPISO() {
  const p = partesSP();
  const base = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 12, 0, 0);
  const q = partesSP(new Date(base));
  const offsetHoras = Number(q.hour) - 12 + Number(q.minute) / 60;
  return new Date(base - (12 + offsetHoras) * 3600000).toISOString();
}
// Instante em ISO com o deslocamento de São Paulo (dhEmi de NF-e/CT-e).
function dataHoraSPISO(data) {
  const d = data ? new Date(data) : new Date();
  const alvo = Number.isNaN(d.getTime()) ? new Date() : d;
  const p = partesSP(alvo);
  const utcMs = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  const offMin = Math.round((utcMs - alvo.getTime()) / 60000);
  const sinal = offMin <= 0 ? '-' : '+';
  const abs = Math.abs(offMin);
  const off = sinal + String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0');
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + off;
}
function agora() { return new Date().toISOString(); }
function arred2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

// ===== SEED INICIAL =====
function seed() {
  DB.unidades = [
    { id: 1, empresa_id: 1, nome: 'Matriz - Sede', tipo: 'matriz', e_matriz: true, regime_tributario: 'simples_nacional', ativo: true },
    { id: 2, empresa_id: 1, nome: 'Filial - Centro', tipo: 'filial', e_matriz: false, regime_tributario: 'simples_nacional', ativo: true }
  ];
  DB.funcionarios = [
    { id: 1, empresa_id: 1, matricula: 'SV-2026-0001', nome: 'Administrador Geral', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-01' },
  { id: 'adm', empresa_id: 1, matricula: 'adm', nome: 'ADM Sistema', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-01' },
  { id: 'as', empresa_id: 1, matricula: 'as', nome: 'AS Admin', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-01' },
  { id: 'SV-2026-0001', empresa_id: 1, nome: 'Administrador Geral', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-15' },
  { id: 'adm', empresa_id: 1, matricula: 'adm', nome: 'ADM Sistema', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-01' },
  { id: 'as', empresa_id: 1, matricula: 'as', nome: 'AS Admin', cargo: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', senha_hash: '123', status: 'ATIVO', salario_base: 5000, jornada_diaria: 8, data_admissao: '2024-01-01' },
    { id: 2, empresa_id: 1, matricula: 'SV-2026-0002', nome: 'Maria Silva', cargo: 'Atendente', unidade_id: 2, unidade_tipo: 'filial', role: 'operador', senha_hash: '123', status: 'ATIVO', salario_base: 1600, jornada_diaria: 8, data_admissao: '2025-03-10' }
  ];
  DB.controle_sistema = [{ id: 1, empresa_id: 1, matriz_aberta: true, status_geral: 'aberta', permite_pdv_emergencial: true, mensagem_aviso: 'Sistema operando normalmente', updated_at: agora() }];
  DB.produtos = [
    { id: 1, empresa_id: 1, sku: 'PAO-FRA', nome: 'Pão Francês 1kg', categoria: 'Pães', sabor: 'Tradicional', preco_venda: 45.90, preco_por_kg: 22.95, custo: 18, estoque_minimo: 20, producao_propria: true, status: 'ATIVO', unidade_id: 1 },
    { id: 2, empresa_id: 1, sku: 'BOL-CHOC', nome: 'Bolo de Chocolate', categoria: 'Bolos', sabor: 'Chocolate', preco_venda: 4.50, custo: 1.20, estoque_minimo: 100, producao_propria: true, status: 'ATIVO', unidade_id: 1 },
    { id: 3, empresa_id: 1, sku: 'FRA-ASS', nome: 'Frango Assado Inteiro', categoria: 'Assados', sabor: 'Temperado', preco_venda: 12.90, custo: 4.50, estoque_minimo: 30, producao_propria: true, status: 'ATIVO', unidade_id: 1 },
    { id: 4, empresa_id: 1, sku: 'BEB-COLA', nome: 'Refrigerante Cola 350ml', categoria: 'Bebidas', preco_venda: 5.00, custo: 2.50, estoque_minimo: 48, producao_propria: false, status: 'ATIVO', unidade_id: 1 },
    { id: 5, empresa_id: 1, sku: 'INS-LEITE', nome: 'Leite Integral 1L', categoria: 'Insumos', preco_venda: 6.50, custo: 4.80, estoque_minimo: 50, producao_propria: false, status: 'ATIVO', unidade_id: 1 }
  ];
  DB.clientes = [{ id: 1, empresa_id: 1, nome: 'Cliente Balcão', cpf_cnpj: '', telefone: '', ativo: true, pontos_disponiveis: 0, valor_total_gasto: 0 }];
  DB.fidelidade = [{ id: 1, empresa_id: 1, cliente_id: 1, pontos_total: 0, pontos_disponiveis: 0, valor_total_gasto: 0 }];
  DB.fornecedores = [{ id: 1, empresa_id: 1, nome: 'Laticínios Bom Leite', cnpj: '00.000.000/0001-00', telefone: '(41) 3333-3333', categoria_fornecimento: 'Insumos', status: 'ATIVO' }];
  DB.caixas = [{ id: 1, empresa_id: 1, nome: 'Caixa Principal', status: 'fechado', saldo_inicial: 0, saldo_atual: 0, unidade_id: 1, ativo: true }];
  DB.tesouraria = [];
  DB.vendas = []; DB.comandas = []; DB.contas = []; DB.notas_fiscais = []; DB.autorizacoes = [];
  DB.ponto = []; DB.ferias = []; DB.holerites = []; DB.documentos_rh = [];
  DB.remessas = []; DB.patrimonio = []; DB.imoveis = []; DB.eventos = [];
  DB.fichas_tecnicas = []; DB.ordens_servico = []; DB.estoque = []; DB.mov_estoque = [];
  DB.pdv_emergencial = []; DB.log_bloqueio = []; DB.log_caixa = []; DB.mov_caixa = [];
  DB.logistica = []; DB.frota = []; DB.checklists_exec = []; DB.pedidos_site = [];
  DB.atendimento_conversas = []; DB.atendimento_mensagens = []; DB.atendimento_registros = []; DB.atendimento_historico = [];
  DB.bot_instancias = [];
  DB.login_security = []; DB.support_tickets = []; DB.backup_runs = []; DB.backup_settings = [{ id: 1, empresa_id: 1, habilitado: false, destino: 'local', intervalo_horas: 24, retencao: 7, atualizado_em: agora() }];
  DB.bot_config = [{ empresa_id: 1, nome: 'nome_bot', valor: 'AssadosBot' }, { empresa_id: 1, nome: 'saudacao', valor: 'Olá! Bem-vindo à Assados Nobre!' }];
  DB.bot_regras = [
    { id: 1, empresa_id: 1, palavras_chave: 'cardapio|menu|carne|assado', resposta: 'Temos Costela, Picanha, Cupim, Frango Assado, Linguiça e Kafta! Qual você deseja?' },
    { id: 2, empresa_id: 1, palavras_chave: 'preco|preço|valor|quanto', resposta: 'Costela R$ 89,90/kg | Picanha R$ 129,90/kg | Frango R$ 49,90/kg | Acompanhamentos a partir de R$ 12,90' },
    { id: 3, empresa_id: 1, palavras_chave: 'horario|horário|abre|fecha|funcionamento', resposta: 'Funcionamos de segunda a domingo, das 10h as 20h! Faça seu pedido.' },
    { id: 4, empresa_id: 1, palavras_chave: 'evento|festa|aniversario|empresa', resposta: 'Fazemos assados para eventos! Informe data, quantidade de pessoas e local que enviamos o orcamento.' },
    { id: 5, empresa_id: 1, palavras_chave: 'ifood|delivery|entrega|entregador', resposta: 'Estamos no iFood! Ou fazemos entrega propria - informe seu endereco.' },
    { id: 6, empresa_id: 1, palavras_chave: 'acompanhamento|maionese|farofa|arroz', resposta: 'Acompanhamentos: Maionese, Farofa, Arroz, Vinagrete, Pao com alho!' }
  ];
  DB.ia_pedidos = [];
  DB.almoxarifado = []; DB.endomarketing = []; DB.treinamentos = []; DB.avaliacoes_treinamento = [];
  DB.agenda = []; DB.post_its = []; DB.integracoes_personalizadas = []; DB.perfis_permissao = [];
  saveDB();
}

// ===== MIDDLEWARE: verifica estado do sistema (Matriz aberta?) =====
function verificarEstado(req, res, next) {
  const body = req.body || {};
  const unidadeId = body.unidade_id || 1;
  const modulo = req.path.split('/')[2] || 'geral';
  const cs = controleSistemaDe(req);
  const unidade = daEmpresa(req, DB.unidades || []).find(u => u.id == unidadeId);
  // Matriz sempre liberada
  if (unidade && unidade.e_matriz) return next();
  // Matriz aberta → tudo liberado
  if (cs.matriz_aberta) return next();
  // Matriz fechada → só PDV emergencial e ponto
  const permitidos = ['pdv-emergencial', 'rh'];
  if (cs.permite_pdv_emergencial && permitidos.some(p => req.path.includes(p))) return next();
  // Bloqueia
  DB.log_bloqueio.push(carimbarEmpresa(req, { id: nextId('log_bloqueio'), unidade_id: unidadeId, funcionario_id: body.funcionario_id || null, modulo_tentado: modulo, data_tentativa: agora(), mensagem_retorno: cs.mensagem_aviso }));
  saveDB();
  return res.json({ erro: cs.mensagem_aviso || 'Matriz fechada', codigo: 'MATRIZ_FECHADA', liberado: false });
}

// ===== AUTH =====

// ===== GUARDA DE EXCLUSAO: senha do usuario + autorizacao + auditoria =====
function senhaConfere(func, senha) {
  if (!func || !senha) return false;
  const guardada = String(func.senha_hash || func.senha || '');
  if (!guardada) return false;
  // Usa exatamente a mesma verificacao do login (scrypt ou texto puro).
  try { if (typeof verificarSenha === 'function') return !!verificarSenha(guardada, String(senha)); } catch (e) {}
  return guardada === String(senha);
}
function ehAdministrador(func) {
  const papel = String((func && func.role) || '').toLowerCase();
  return papel === 'admin' || papel === 'adm' || papel === 'administrador' || Number((func && func.nivel_permissao) || 0) >= 6;
}
function registrarExclusao(req, detalheExtra) {
  const marca = req._exclusao || {};
  const corpo = Object.assign({}, req.body || {});
  ['senha', 'senha_usuario', 'confirmar_senha', 'autorizador_senha', 'senha_autorizador'].forEach(k => { delete corpo[k]; });
  let detalhe = detalheExtra || '';
  if (!detalhe) { try { detalhe = JSON.stringify(corpo).slice(0, 800); } catch (e) { detalhe = ''; } }
  const registro = {
    empresa_id: empresaIdDe(req),
    quem_excluiu: marca.quem || '', nome_excluiu: marca.nome || '',
    quem_autorizou: marca.autorizou || '', nome_autorizou: marca.nomeAutorizou || '',
    rota: req.method + ' ' + req.path,
    alvo: String((req.params && req.params.id) || (req.body && (req.body.id || req.body.os_id || req.body.logistica_id || req.body.funcionario_id)) || ''),
    detalhe, criado_em: agora()
  };
  DB.auditoria_exclusoes = DB.auditoria_exclusoes || [];
  DB.auditoria_exclusoes.push(carimbarEmpresa(req, { id: nextId('auditoria_exclusoes'), ...registro }));
  saveDB();
  if (USAR_SUPABASE) { try { supabase.from('auditoria_exclusoes').insert(registro).then(() => {}).catch(() => {}); } catch (e) {} }
  return registro;
}
const RE_EXCLUSAO = /\/(excluir|deletar|remover|exclusao)(\/|$)/i;
app.use((req, res, next) => {
  if (!RE_EXCLUSAO.test(req.path)) return next();
  if (!['POST', 'DELETE', 'PUT'].includes(req.method)) return next();
  const u = req.usuario;
  if (!u) return res.status(401).json({ sucesso: false, erro: 'Sessao obrigatoria para excluir.' });
  const corpo = req.body || {};
  const senhaLogado = corpo.senha || corpo.senha_usuario || corpo.confirmar_senha;
  if (!senhaLogado) return res.status(400).json({ sucesso: false, erro: 'Confirme com a sua senha para excluir.' });
  const candidatos = daEmpresa(req, DB.funcionarios || []).filter(f => String(f.matricula) === String(u.matricula) || String(f.id) === String(u.id));
  const eu = candidatos.find(f => senhaConfere(f, senhaLogado)) || candidatos[0] || {};
  if (!senhaConfere(eu, senhaLogado)) return res.status(403).json({ sucesso: false, erro: 'Senha incorreta. Nada foi excluido.' });
  const matAut = corpo.autorizador_matricula || corpo.matricula_autorizador;
  const senhaAut = corpo.autorizador_senha || corpo.senha_autorizador;
  let autorizador = eu;
  if (matAut || senhaAut) {
    if (!matAut || !senhaAut) return res.status(400).json({ sucesso: false, erro: 'Informe matricula e senha de quem autoriza.' });
    const achados = daEmpresa(req, DB.funcionarios || []).filter(f => String(f.matricula) === String(matAut));
    if (!achados.length) return res.status(404).json({ sucesso: false, erro: 'Autorizador nao encontrado.' });
    autorizador = achados.find(f => senhaConfere(f, senhaAut)) || null;
    if (!autorizador) return res.status(403).json({ sucesso: false, erro: 'Senha do autorizador incorreta.' });
    if (!ehAdministrador(autorizador)) return res.status(403).json({ sucesso: false, erro: 'Quem autoriza precisa ser administrador.' });
  }
  req._exclusao = { quem: eu.matricula || u.matricula || '', nome: eu.nome || u.nome || '', autorizou: autorizador.matricula || '', nomeAutorizou: autorizador.nome || '' };
  res.on('finish', () => { if (res.statusCode < 400) { try { registrarExclusao(req); } catch (e) { console.error('Falha ao auditar exclusao:', e.message); } } });
  next();
});
app.get('/api/auditoria/exclusoes', (req, res) => {
  const u = req.usuario || {};
  if (!ehAdminERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a administracao ve a auditoria.' });
  const lista = daEmpresa(req, DB.auditoria_exclusoes || []).slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em))).slice(0, 200);
  res.json({ exclusoes: lista });
});

app.get('/api/status', (req, res) => {
  res.json({ ok:true, banco: STATUS_BANCO, persistencia: persistencia ? persistencia.estado() : { tipo: 'arquivo_local', falha: falhaArquivoLocal }, instancia: estadoInstancia(), assinatura: { modo: ASSINATURA_MODO, sql33_ok: ASSINATURA_SQL33_OK, pix_configurada: !!ASSINATURA_PIX.chave }, total_funcionarios: daEmpresa(req, DB.funcionarios || []).length, usando_supabase: USAR_SUPABASE, hora: new Date().toISOString() });
});

// ===== COBRANÇA RECORRENTE — ASSINATURA POR EMPRESA (item 6) =====
// Planos decididos em 2026-12-12: Essencial R$ 79,90/mês (empresa
// única, módulos essenciais, loja) e Completo R$ 149,90/mês (filiais,
// segmentos avançados, grupo/diretoria) — divisão completa em
// assinatura.js. Trial de 30 dias do cadastro público ligado ao
// estado; carência de 7 dias após o vencimento; modos por ambiente
// ASSINATURA_MODO=aviso|suave|total (padrão aviso: ninguém bloqueado
// sem o usuário ligar). Empresa 1 (Casa de Assados) sempre isenta.
//
// Armazenamento: o estado canônico vive em configuracoes_sistema,
// chave `assinatura_estado` (JSON por empresa: plano, vencimento,
// isenção, pagamentos Pix e eventos de auditoria) — funciona antes da
// sql/33 e persiste com upsert aguardado (sem sucesso falso). Depois
// da sql/33, o mesmo estado é espelhado nas colunas empresas.
// assinatura_* e na tabela pagamentos_assinatura (relatório/SQL); se
// o espelho falhar, a resposta avisa (espelho_erro) sem desfazer o
// registro canônico já confirmado. empresas.plano/trial_ate (colunas
// que já existem) acompanham plano/trial como sempre.
//
// Pix MANUAL nesta etapa (sem provedor automático): a tela mostra
// valor + chave da plataforma (ASSINATURA_PIX_*), a empresa registra
// o comprovante (valor/data/referência) e a plataforma confirma na
// tela Empresas e Assinaturas, estendendo o ciclo com auditoria.
function empresaAssinaturaDe(empresaId) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  const empresa = (DB.empresas || []).find(e => Number(e && e.id) === id) || null;
  if (empresa) return empresa;
  // A empresa 1 pode não ter linha em empresas no modo local/legado.
  if (id === EMPRESA_PADRAO) return { id: EMPRESA_PADRAO, nome: 'Casa de Assados', plano: 'full', status: 'ativa' };
  return null;
}
function lerEstadoAssinaturaSalvo(empresaId) {
  try {
    const bruto = configSistema('assinatura_estado', empresaId);
    const v = bruto ? JSON.parse(bruto) : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return {
        plano: assinatura.normalizarPlano(v.plano),
        vencimento: assinatura.dataValidaISO(v.vencimento),
        isenta: v.isenta === true,
        isenta_motivo: v.isenta_motivo || null,
        pagamentos: Array.isArray(v.pagamentos) ? v.pagamentos : [],
        eventos: Array.isArray(v.eventos) ? v.eventos : [],
        atualizado_em: v.atualizado_em || null,
        atualizado_por: v.atualizado_por || null
      };
    }
  } catch (e) { /* JSON ilegível: cai para as colunas da empresa */ }
  return { plano: null, vencimento: null, isenta: false, isenta_motivo: null, pagamentos: [], eventos: [], atualizado_em: null, atualizado_por: null };
}
function assinaturaDaEmpresa(empresa) {
  const salvo = lerEstadoAssinaturaSalvo(empresa.id);
  const plano = salvo.plano || assinatura.normalizarPlano(empresa.plano);
  const vencimento = salvo.vencimento || assinatura.dataValidaISO(empresa.assinatura_vencimento);
  const isenta = salvo.isenta || empresa.assinatura_isenta === true;
  const estado = assinatura.estadoAssinatura({
    empresa_id: empresa.id, plano, trial_ate: empresa.trial_ate,
    vencimento, isenta, hoje: hoje()
  });
  return { salvo, estado, plano, vencimento, isenta };
}
function usoAssinaturaEmpresa(empresa) {
  const unidades = (DB.unidades || []).filter(u => Number((u && u.empresa_id) || EMPRESA_PADRAO) === Number(empresa.id) && u.ativo !== false);
  return {
    unidades: unidades.length,
    filiais: unidades.filter(u => String(u.tipo || '').toLowerCase() === 'filial' || u.e_matriz === false).length,
    grupo: !!empresa.grupo_id,
    segmento: String(configSistema('empresa_segmento', empresa.id) || '').trim() || null
  };
}
function ehPlataformaAdmin(usuario) {
  if (!usuario || usuario.tipo_usuario === 'diretoria' || usuario.tipo_sessao === 'diretoria') return false;
  const matricula = String(usuario.matricula || '').trim().toLowerCase();
  if (matricula && PLATAFORMA_ADMIN_MATRICULAS.has(matricula)) return true;
  const email = String(usuario.email || '').trim().toLowerCase();
  if (email && ADMIN_EMAIL && email === String(ADMIN_EMAIL).trim().toLowerCase()) return true;
  return false;
}
function resumoAssinatura(empresa, usuario) {
  const { estado, isenta } = assinaturaDaEmpresa(empresa);
  const info = assinatura.planoInfo(estado.plano);
  return {
    empresa_id: Number(empresa.id),
    empresa_nome: empresa.nome || empresa.razao_social || ('Empresa ' + empresa.id),
    situacao: estado.situacao,
    situacao_rotulo: assinatura.ROTULOS_SITUACAO[estado.situacao] || estado.situacao,
    plano: estado.plano,
    plano_rotulo: info ? info.nome : null,
    preco: info ? info.preco : null,
    preco_formatado: info ? assinatura.precoFormatado(info.id) : null,
    trial_ate: estado.trial_ate,
    vencimento: estado.vencimento,
    referencia: estado.referencia,
    dias_restantes: estado.dias_restantes,
    dias_vencida: estado.dias_vencida,
    carencia_ate: estado.carencia_ate,
    bloqueada: estado.bloqueada,
    isenta: estado.situacao === 'isenta',
    isenta_manual: isenta,
    modo: ASSINATURA_MODO,
    mensagem: assinatura.mensagemSituacao(estado, ASSINATURA_MODO),
    eh_admin: ehAdminTotal(usuario),
    plataforma_admin: ehPlataformaAdmin(usuario),
    uso: usoAssinaturaEmpresa(empresa),
    limites: info ? info.limites : null
  };
}
function linhaPagamentoAssinatura(empresaId, p) {
  return {
    id: String(p.id),
    empresa_id: Number(empresaId),
    plano: p.plano || null,
    valor: Number(p.valor || 0),
    data_pagamento: p.data_pagamento || null,
    referencia: p.referencia || null,
    status: p.status || 'aguardando_confirmacao',
    registrado_por: p.registrado_por || null,
    registrado_em: p.registrado_em || null,
    confirmado_por: p.confirmado_por || null,
    confirmado_em: p.confirmado_em || null,
    motivo_recusa: p.motivo_recusa || null,
    vencimento_antes: p.vencimento_antes || null,
    vencimento_depois: p.vencimento_depois || null,
    criado_em: p.registrado_em || agora(),
    atualizado_em: agora()
  };
}
// Re-detecta a sql/33 em tempo de execução (padrão grupo sql/28):
// rodar a migração liga o espelho sem restart. Pagamentos que só
// existam na tabela (ex.: gravados por outra via) entram no estado.
async function garantirAssinaturaSql33() {
  if (ASSINATURA_SQL33_OK) return true;
  if (process.env.ASSINATURA_SQL33_DESLIGADO === '1') return false;
  if (!USAR_SUPABASE) { ASSINATURA_SQL33_OK = true; return true; }
  if (Date.now() - assinaturaSql33UltimaTentativa < 60000) return false;
  assinaturaSql33UltimaTentativa = Date.now();
  try {
    const p = await supabase.from('pagamentos_assinatura').select('*');
    const e = await supabase.from('empresas').select('id, assinatura_vencimento, assinatura_isenta').limit(1);
    if (p.error || e.error) return false;
    DB.pagamentos_assinatura = p.data || [];
    ASSINATURA_SQL33_OK = true;
    console.log('[assinatura] sql/33 detectada — espelho em empresas/pagamentos_assinatura ligado.');
    return true;
  } catch (err) { return false; }
}
// Grava o estado com upsert aguardado; falha desfaz a memória (sem
// sucesso falso). `evento` entra na auditoria do próprio estado.
async function gravarAssinatura(empresa, salvo, ator, evento) {
  const anteriorSalvo = lerEstadoAssinaturaSalvo(empresa.id);
  const anteriorEmpresa = {
    plano: empresa.plano, trial_ate: empresa.trial_ate,
    assinatura_vencimento: empresa.assinatura_vencimento,
    assinatura_isenta: empresa.assinatura_isenta,
    assinatura_isenta_motivo: empresa.assinatura_isenta_motivo,
    assinatura_atualizado_em: empresa.assinatura_atualizado_em,
    assinatura_atualizado_por: empresa.assinatura_atualizado_por
  };
  salvo.atualizado_em = agora();
  salvo.atualizado_por = ator || null;
  if (evento) {
    salvo.eventos = [...(salvo.eventos || []), { em: agora(), por: ator || null, ...evento }].slice(-200);
  }
  if (salvo.plano) empresa.plano = salvo.plano;
  empresa.assinatura_vencimento = salvo.vencimento || null;
  empresa.assinatura_isenta = salvo.isenta === true;
  empresa.assinatura_isenta_motivo = salvo.isenta_motivo || null;
  empresa.assinatura_atualizado_em = salvo.atualizado_em;
  empresa.assinatura_atualizado_por = ator || null;
  try {
    if (USAR_SUPABASE) {
      const { error } = await upsertConfigSistema('assinatura_estado', JSON.stringify(salvo), empresa.id);
      if (error) throw error;
    }
  } catch (e) {
    Object.assign(empresa, anteriorEmpresa);
    salvarConfigSistema('assinatura_estado', JSON.stringify(anteriorSalvo), empresa.id);
    throw e;
  }
  salvarConfigSistema('assinatura_estado', JSON.stringify(salvo), empresa.id);
  saveDB(['empresas', 'configuracoes_sistema']);
  let espelhoErro = null;
  if (ASSINATURA_SQL33_OK && USAR_SUPABASE && Array.isArray(salvo.pagamentos) && salvo.pagamentos.length) {
    try {
      const linhas = salvo.pagamentos.map(p => linhaPagamentoAssinatura(empresa.id, p));
      const { error } = await supabase.from('pagamentos_assinatura').upsert(linhas, { onConflict: 'id' });
      if (error) espelhoErro = error.message;
      else {
        DB.pagamentos_assinatura = DB.pagamentos_assinatura || [];
        for (const linha of linhas) {
          const i = DB.pagamentos_assinatura.findIndex(x => String(x.id) === String(linha.id));
          if (i >= 0) DB.pagamentos_assinatura[i] = linha; else DB.pagamentos_assinatura.push(linha);
        }
      }
    } catch (e) { espelhoErro = e.message; }
    if (espelhoErro) console.error('[assinatura] espelho pagamentos_assinatura falhou (estado canônico já gravado):', espelhoErro);
  } else if (!USAR_SUPABASE && Array.isArray(salvo.pagamentos)) {
    DB.pagamentos_assinatura = (DB.pagamentos_assinatura || [])
      .filter(x => Number(x.empresa_id) !== Number(empresa.id))
      .concat(salvo.pagamentos.map(p => linhaPagamentoAssinatura(empresa.id, p)));
    saveDB();
  }
  return { espelho_erro: espelhoErro };
}
function atorAssinatura(req) {
  const u = req.usuario || {};
  return u.matricula || (u.id !== undefined ? String(u.id) : null);
}
function exigirAdmAssinatura(req, res) {
  if (!ehAdminTotal(req.usuario)) {
    res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa gerencia a assinatura.' });
    return null;
  }
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) {
    res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
    return null;
  }
  return empresa;
}
function exigirPlataforma(req, res) {
  if (ehPlataformaAdmin(req.usuario)) return true;
  const configurado = PLATAFORMA_ADMIN_MATRICULAS.size > 0 || !!ADMIN_EMAIL;
  res.status(403).json({
    sucesso: false,
    erro: configurado
      ? 'Área da plataforma: somente o administrador da plataforma (LcAdvisory) acessa Empresas e Assinaturas.'
      : 'Área da plataforma ainda não configurada: defina PLATAFORMA_ADMIN_MATRICULAS (matrículas separadas por vírgula) e/ou ADMIN_EMAIL no ambiente do servidor e reinicie.'
  });
  return false;
}
function catalogoPlanosAssinatura() {
  return Object.values(assinatura.PLANOS).map(p => ({
    id: p.id, nome: p.nome, preco: p.preco,
    preco_formatado: assinatura.precoFormatado(p.id),
    resumo: p.resumo, inclui: p.inclui, limites: p.limites
  }));
}

// Resumo para banner/login: qualquer usuário logado vê a situação da
// própria empresa (sem chave Pix nem histórico — isso é do ADM).
app.get('/api/assinatura/resumo', (req, res) => {
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) return res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
  res.json({ sucesso: true, assinatura: resumoAssinatura(empresa, req.usuario) });
});

// Tela Assinatura do ADM: plano, situação, vencimento, Pix manual e
// histórico de pagamentos/eventos da própria empresa.
app.get('/api/assinatura', async (req, res) => {
  const empresa = exigirAdmAssinatura(req, res);
  if (!empresa) return;
  await garantirAssinaturaSql33();
  const { salvo } = assinaturaDaEmpresa(empresa);
  res.json({
    sucesso: true,
    assinatura: resumoAssinatura(empresa, req.usuario),
    planos: catalogoPlanosAssinatura(),
    pix: {
      configurada: !!ASSINATURA_PIX.chave,
      chave: ASSINATURA_PIX.chave || null,
      nome: ASSINATURA_PIX.nome || null,
      instrucoes: ASSINATURA_PIX.instrucoes || 'Pague o valor do plano na chave Pix acima e registre o comprovante aqui (valor, data e referência). A confirmação é manual pela plataforma e estende o vencimento por um mês.'
    },
    pagamentos: [...(salvo.pagamentos || [])].reverse(),
    eventos: [...(salvo.eventos || [])].reverse().slice(0, 50),
    sql33_ok: ASSINATURA_SQL33_OK
  });
});

// Trocar de plano (ADM). Sem prorata nesta etapa: o novo plano vale
// nos limites desde já e o valor novo vale do próximo pagamento.
// Downgrade não apaga filial/grupo/segmento existente — só recusa
// criação nova fora do plano (aviso no retorno).
app.post('/api/assinatura/plano', async (req, res) => {
  const empresa = exigirAdmAssinatura(req, res);
  if (!empresa) return;
  const plano = assinatura.normalizarPlano((req.body || {}).plano);
  if (!plano) return res.status(400).json({ sucesso: false, erro: 'Plano inválido — escolha essencial ou completo.' });
  const { salvo, estado } = assinaturaDaEmpresa(empresa);
  if (estado.situacao === 'isenta') return res.status(409).json({ sucesso: false, erro: 'Empresa isenta de cobrança: não há plano para trocar.' });
  const anterior = salvo.plano || assinatura.normalizarPlano(empresa.plano);
  salvo.plano = plano;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'troca_plano', de: anterior, para: plano, origem: 'adm_empresa' });
    const uso = usoAssinaturaEmpresa(empresa);
    const avisos = [];
    if (plano === 'essencial' && uso.unidades > 1) avisos.push('Sua empresa já tem ' + uso.unidades + ' unidades: elas continuam funcionando; o Essencial só recusa criar filial nova.');
    if (plano === 'essencial' && uso.grupo) avisos.push('Sua empresa já está num grupo: o vínculo continua; o Essencial só recusa formar/entrar em grupo novo.');
    if (plano === 'essencial' && assinatura.SEGMENTOS_AVANCADOS.includes(uso.segmento || '')) avisos.push('O segmento avançado já publicado continua; o Essencial só recusa publicar segmento avançado novo.');
    res.json({
      sucesso: true,
      mensagem: 'Plano alterado para ' + assinatura.PLANOS[plano].nome + ' (' + assinatura.precoFormatado(plano) + '/mês). O valor novo vale do próximo pagamento; sem cobrança proporcional nesta etapa.',
      avisos, espelho_erro: gravacao.espelho_erro,
      assinatura: resumoAssinatura(empresa, req.usuario)
    });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar o plano: ' + e.message });
  }
});

// Registrar comprovante Pix (ADM): fica aguardando a confirmação
// manual da plataforma. Mesma referência pendente não duplica.
app.post('/api/assinatura/pagamento-pix', async (req, res) => {
  const empresa = exigirAdmAssinatura(req, res);
  if (!empresa) return;
  const { salvo, estado, plano } = assinaturaDaEmpresa(empresa);
  if (estado.situacao === 'isenta') return res.status(409).json({ sucesso: false, erro: 'Empresa isenta de cobrança: não há pagamento para registrar.' });
  const b = req.body || {};
  const planoPagamento = assinatura.normalizarPlano(b.plano) || plano;
  if (!planoPagamento) return res.status(400).json({ sucesso: false, erro: 'Escolha o plano (Essencial ou Completo) antes de registrar o pagamento.' });
  const validacao = assinatura.validarPagamentoPix(
    { plano: planoPagamento, valor: b.valor === undefined || b.valor === '' ? assinatura.PLANOS[planoPagamento].preco : b.valor, data_pagamento: b.data_pagamento, referencia: b.referencia },
    hoje());
  if (validacao.erro) return res.status(400).json({ sucesso: false, erro: validacao.erro });
  const dados = validacao.pagamento;
  const duplicado = (salvo.pagamentos || []).find(p => p.status === 'aguardando_confirmacao'
    && String(p.referencia || '').trim().toLowerCase() === dados.referencia.toLowerCase());
  if (duplicado) {
    return res.status(409).json({ sucesso: false, erro: 'Já existe um comprovante aguardando confirmação com esta referência (' + duplicado.id + '). Aguarde a plataforma confirmar ou use outra referência.', pagamento: duplicado });
  }
  const pagamento = {
    id: 'pag-' + crypto.randomUUID(),
    plano: dados.plano, valor: dados.valor,
    data_pagamento: dados.data_pagamento, referencia: dados.referencia,
    status: 'aguardando_confirmacao',
    registrado_por: atorAssinatura(req), registrado_em: agora(),
    confirmado_por: null, confirmado_em: null, motivo_recusa: null,
    vencimento_antes: null, vencimento_depois: null
  };
  salvo.pagamentos = [...(salvo.pagamentos || []), pagamento];
  if (!salvo.plano) salvo.plano = planoPagamento;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'pagamento_pix_registrado', pagamento_id: pagamento.id, plano: dados.plano, valor: dados.valor, referencia: dados.referencia });
    res.status(201).json({
      sucesso: true, pagamento, espelho_erro: gravacao.espelho_erro,
      mensagem: 'Comprovante registrado. A plataforma confirma manualmente e o vencimento estende por um mês a partir da confirmação.',
      assinatura: resumoAssinatura(empresa, req.usuario)
    });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar o comprovante: ' + e.message });
  }
});

// ===== PLATAFORMA — EMPRESAS E ASSINATURAS (só LcAdvisory) =====
app.get('/api/plataforma/empresas', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  await garantirAssinaturaSql33();
  const lista = [...(DB.empresas || [])];
  if (!lista.some(e => Number(e.id) === EMPRESA_PADRAO)) lista.unshift(empresaAssinaturaDe(EMPRESA_PADRAO));
  const empresas = lista
    .sort((x, y) => Number(x.id) - Number(y.id))
    .map(empresa => {
      const { salvo } = assinaturaDaEmpresa(empresa);
      return {
        ...resumoAssinatura(empresa, req.usuario),
        status_empresa: empresa.status || null,
        criado_em: empresa.criado_em || null,
        pagamentos: [...(salvo.pagamentos || [])].reverse(),
        pagamentos_pendentes: (salvo.pagamentos || []).filter(p => p.status === 'aguardando_confirmacao').length,
        eventos: [...(salvo.eventos || [])].reverse().slice(0, 30)
      };
    });
  res.json({
    sucesso: true, modo: ASSINATURA_MODO, sql33_ok: ASSINATURA_SQL33_OK,
    pix_configurada: !!ASSINATURA_PIX.chave,
    planos: catalogoPlanosAssinatura(), empresas
  });
});
function empresaPlataforma(req, res) {
  const empresa = empresaAssinaturaDe(Number(req.params.id));
  if (!empresa) res.status(404).json({ sucesso: false, erro: 'Empresa não encontrada.' });
  return empresa;
}
// Confirmar pagamento Pix: estende o ciclo por um mês com auditoria.
// Confirmar de novo não estende outra vez (idempotente).
app.post('/api/plataforma/empresas/:id/confirmar-pagamento', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  await garantirAssinaturaSql33();
  const { salvo, vencimento } = assinaturaDaEmpresa(empresa);
  const pagamentoId = String((req.body || {}).pagamento_id || '');
  const pagamento = (salvo.pagamentos || []).find(p => String(p.id) === pagamentoId);
  if (!pagamento) return res.status(404).json({ sucesso: false, erro: 'Pagamento não encontrado nesta empresa.' });
  if (pagamento.status === 'confirmado') {
    return res.json({ sucesso: true, ja_confirmado: true, pagamento, mensagem: 'Este pagamento já estava confirmado — o vencimento não foi estendido de novo.', assinatura: resumoAssinatura(empresa, req.usuario) });
  }
  if (pagamento.status !== 'aguardando_confirmacao') {
    return res.status(409).json({ sucesso: false, erro: 'Pagamento com status "' + pagamento.status + '" não pode ser confirmado.' });
  }
  const vencimentoAntes = vencimento || null;
  const vencimentoDepois = assinatura.proximoVencimento(vencimentoAntes, hoje());
  pagamento.status = 'confirmado';
  pagamento.confirmado_por = atorAssinatura(req);
  pagamento.confirmado_em = agora();
  pagamento.vencimento_antes = vencimentoAntes;
  pagamento.vencimento_depois = vencimentoDepois;
  if (pagamento.plano) salvo.plano = pagamento.plano;
  salvo.vencimento = vencimentoDepois;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'pagamento_confirmado', pagamento_id: pagamento.id, valor: pagamento.valor, vencimento_antes: vencimentoAntes, vencimento_depois: vencimentoDepois });
    res.json({
      sucesso: true, pagamento, espelho_erro: gravacao.espelho_erro,
      mensagem: 'Pagamento confirmado. Novo vencimento: ' + vencimentoDepois.split('-').reverse().join('/') + '.',
      assinatura: resumoAssinatura(empresa, req.usuario)
    });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível confirmar o pagamento: ' + e.message });
  }
});
app.post('/api/plataforma/empresas/:id/recusar-pagamento', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  const { salvo } = assinaturaDaEmpresa(empresa);
  const b = req.body || {};
  const motivo = String(b.motivo || '').trim().slice(0, 300);
  if (motivo.length < 3) return res.status(400).json({ sucesso: false, erro: 'Informe o motivo da recusa (fica registrado para a empresa).' });
  const pagamento = (salvo.pagamentos || []).find(p => String(p.id) === String(b.pagamento_id || ''));
  if (!pagamento) return res.status(404).json({ sucesso: false, erro: 'Pagamento não encontrado nesta empresa.' });
  if (pagamento.status !== 'aguardando_confirmacao') {
    return res.status(409).json({ sucesso: false, erro: 'Pagamento com status "' + pagamento.status + '" não pode ser recusado.' });
  }
  pagamento.status = 'recusado';
  pagamento.motivo_recusa = motivo;
  pagamento.confirmado_por = atorAssinatura(req);
  pagamento.confirmado_em = agora();
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'pagamento_recusado', pagamento_id: pagamento.id, motivo });
    res.json({ sucesso: true, pagamento, espelho_erro: gravacao.espelho_erro, mensagem: 'Comprovante recusado com motivo registrado.', assinatura: resumoAssinatura(empresa, req.usuario) });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível recusar o pagamento: ' + e.message });
  }
});
// Estender trial com motivo registrado (auditoria).
app.post('/api/plataforma/empresas/:id/estender-trial', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  const b = req.body || {};
  const dias = Number(b.dias);
  const motivo = String(b.motivo || '').trim().slice(0, 300);
  if (!Number.isInteger(dias) || dias < 1 || dias > 90) return res.status(400).json({ sucesso: false, erro: 'Informe quantos dias estender (1 a 90).' });
  if (motivo.length < 3) return res.status(400).json({ sucesso: false, erro: 'Informe o motivo da extensão do trial (fica registrado).' });
  const { salvo } = assinaturaDaEmpresa(empresa);
  const trialAntes = assinatura.dataValidaISO(empresa.trial_ate);
  const trialDepois = assinatura.estenderTrialAte(trialAntes, dias, hoje());
  empresa.trial_ate = trialDepois;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'trial_estendido', dias, motivo, trial_antes: trialAntes, trial_depois: trialDepois });
    res.json({ sucesso: true, trial_ate: trialDepois, espelho_erro: gravacao.espelho_erro, mensagem: 'Trial estendido até ' + trialDepois.split('-').reverse().join('/') + ' (' + dias + ' dia(s)).', assinatura: resumoAssinatura(empresa, req.usuario) });
  } catch (e) {
    empresa.trial_ate = trialAntes;
    res.status(500).json({ sucesso: false, erro: 'Não foi possível estender o trial: ' + e.message });
  }
});
app.post('/api/plataforma/empresas/:id/plano', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  const plano = assinatura.normalizarPlano((req.body || {}).plano);
  if (!plano) return res.status(400).json({ sucesso: false, erro: 'Plano inválido — escolha essencial ou completo.' });
  const { salvo } = assinaturaDaEmpresa(empresa);
  const anterior = salvo.plano || assinatura.normalizarPlano(empresa.plano);
  salvo.plano = plano;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'troca_plano', de: anterior, para: plano, origem: 'plataforma' });
    res.json({ sucesso: true, espelho_erro: gravacao.espelho_erro, mensagem: 'Plano da empresa alterado para ' + assinatura.PLANOS[plano].nome + '.', assinatura: resumoAssinatura(empresa, req.usuario) });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível trocar o plano: ' + e.message });
  }
});
app.post('/api/plataforma/empresas/:id/isencao', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  const b = req.body || {};
  if (typeof b.isenta !== 'boolean') return res.status(400).json({ sucesso: false, erro: 'Informe isenta: true ou false.' });
  const motivo = String(b.motivo || '').trim().slice(0, 300);
  if (b.isenta && motivo.length < 3) return res.status(400).json({ sucesso: false, erro: 'Informe o motivo da isenção (fica registrado).' });
  const { salvo } = assinaturaDaEmpresa(empresa);
  salvo.isenta = b.isenta;
  salvo.isenta_motivo = b.isenta ? motivo : null;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: b.isenta ? 'isencao_concedida' : 'isencao_removida', motivo: motivo || null });
    res.json({
      sucesso: true, espelho_erro: gravacao.espelho_erro,
      mensagem: Number(empresa.id) === EMPRESA_PADRAO
        ? 'A empresa 1 (Casa de Assados) é isenta sempre, independente deste registro.'
        : (b.isenta ? 'Empresa isenta de cobrança.' : 'Isenção removida — vale o plano/vencimento registrados.'),
      assinatura: resumoAssinatura(empresa, req.usuario)
    });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar a isenção: ' + e.message });
  }
});
// Ajuste manual de vencimento (regularização fora do Pix), auditado.
app.post('/api/plataforma/empresas/:id/vencimento', async (req, res) => {
  if (!exigirPlataforma(req, res)) return;
  const empresa = empresaPlataforma(req, res);
  if (!empresa) return;
  const b = req.body || {};
  const vencimento = b.vencimento === null || b.vencimento === '' ? null : assinatura.dataValidaISO(b.vencimento);
  if (b.vencimento && !vencimento) return res.status(400).json({ sucesso: false, erro: 'Vencimento inválido — use AAAA-MM-DD ou vazio para limpar.' });
  const motivo = String(b.motivo || '').trim().slice(0, 300);
  if (motivo.length < 3) return res.status(400).json({ sucesso: false, erro: 'Informe o motivo do ajuste de vencimento (fica registrado).' });
  const { salvo, vencimento: vencimentoAntes } = assinaturaDaEmpresa(empresa);
  salvo.vencimento = vencimento;
  try {
    const gravacao = await gravarAssinatura(empresa, salvo, atorAssinatura(req),
      { tipo: 'vencimento_ajustado', motivo, vencimento_antes: vencimentoAntes || null, vencimento_depois: vencimento });
    res.json({ sucesso: true, espelho_erro: gravacao.espelho_erro, mensagem: vencimento ? 'Vencimento ajustado para ' + vencimento.split('-').reverse().join('/') + '.' : 'Vencimento limpo.', assinatura: resumoAssinatura(empresa, req.usuario) });
  } catch (e) {
    res.status(500).json({ sucesso: false, erro: 'Não foi possível ajustar o vencimento: ' + e.message });
  }
});
// Limite suave de plano para criação nova (filial/grupo/segmento):
// devolve a mensagem de recusa ou null. Nunca apaga o que já existe.
function recusaLimitePlano(req, recurso, contexto) {
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa || Number(empresa.id) === EMPRESA_PADRAO) return null;
  const { estado, plano } = assinaturaDaEmpresa(empresa);
  if (estado.situacao === 'isenta') return null;
  const limite = assinatura.limitePlano(plano, recurso, contexto || {});
  return limite.permitido ? null : limite.mensagem;
}

// ===== PONTE AUTORIZADA LcA-ERP -> EDRAS 360° (diagnóstico) =====
// O EDRAS só lê o resumo agregado de uma empresa se o ADM dela
// autorizou explicitamente (opt-in registrado com quem/quando,
// histórico de mudanças, revogação imediata). Sem opt-in, nada sai —
// empresa 1 sem autorizar se comporta exatamente como hoje. O resumo
// é só financeiro/estoque agregado: nunca senhas nem dados pessoais
// de clientes/funcionários. Cálculo e regras puras em ponte-edras.js.
//
// Armazenamento: configuracoes_sistema, chave `ponte_edras_estado`
// (JSON por empresa: autorizado, autorizado_em/por, histórico e
// auditoria das leituras) — persiste hoje, sobrevive a restart, sem
// migração. Gravação com upsert aguardado e rollback da memória em
// falha (sem sucesso falso), padrão da assinatura.
//
// Contrato da leitura (EDRAS chama servidor-a-servidor):
//   GET /api/ponte-edras/diagnostico?empresa_id=<id>
//   header X-Ponte-Secret igual à env PONTE_EDRAS_SECRET (o mesmo
//   valor nos dois servidores; comparação em tempo constante).
//   Sem env configurada -> 503; segredo errado/ausente -> 401;
//   empresa sem opt-in ou revogado (ou inexistente) -> 403;
//   autorizado -> 200 com o resumo. Cada leitura com segredo válido
//   (ok ou recusada por falta de opt-in) entra na auditoria visível
//   ao ADM; 401/503 não gravam (sem amplificação de escrita por
//   tentativa sem segredo).
function lerEstadoPonteEdras(empresaId) {
  try {
    const bruto = configSistema('ponte_edras_estado', empresaId);
    return ponteEdras.normalizarEstado(bruto ? JSON.parse(bruto) : null);
  } catch (e) { return ponteEdras.estadoPadrao(); }
}
async function gravarEstadoPonteEdras(empresaId, estado) {
  const anterior = configSistema('ponte_edras_estado', empresaId);
  const valor = JSON.stringify(estado);
  try {
    if (USAR_SUPABASE) {
      const { error } = await upsertConfigSistema('ponte_edras_estado', valor, empresaId);
      if (error) throw error;
    }
  } catch (e) {
    if (anterior === null || anterior === undefined) {
      DB.configuracoes_sistema = (DB.configuracoes_sistema || [])
        .filter(r => !(String(r.chave || '') === 'ponte_edras_estado'
          && Number(r.empresa_id || EMPRESA_PADRAO) === Number(empresaId)));
    } else {
      salvarConfigSistema('ponte_edras_estado', anterior, empresaId);
    }
    throw e;
  }
  salvarConfigSistema('ponte_edras_estado', valor, empresaId);
  saveDB(['configuracoes_sistema']);
}
function exigirAdmPonteEdras(req, res) {
  if (req.usuario && (req.usuario.tipo_usuario === 'diretoria' || req.usuario.tipo_sessao === 'diretoria')) {
    res.status(403).json({ sucesso: false, erro: 'A diretoria do grupo não autoriza a ponte; quem autoriza é o ADM de cada empresa.' });
    return null;
  }
  if (!ehAdminTotal(req.usuario)) {
    res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa autoriza ou revoga o diagnóstico do EDRAS 360°.' });
    return null;
  }
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) {
    res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
    return null;
  }
  return empresa;
}
function resumoAutorizacaoPonteEdras(empresa) {
  const estado = lerEstadoPonteEdras(empresa.id);
  return {
    empresa_id: Number(empresa.id),
    autorizado: estado.autorizado,
    autorizado_em: estado.autorizado_em,
    autorizado_por: estado.autorizado_por,
    historico: [...estado.historico].reverse(),
    leituras: [...estado.leituras].reverse(),
    ponte_configurada: !!String(process.env.PONTE_EDRAS_SECRET || '').trim()
  };
}

// Cartão do ADM (tela Assinatura): estado, quem autorizou e quando,
// histórico de mudanças e auditoria das leituras do EDRAS.
app.get('/api/ponte-edras/autorizacao', (req, res) => {
  const empresa = exigirAdmPonteEdras(req, res);
  if (!empresa) return;
  res.json({ sucesso: true, autorizacao: resumoAutorizacaoPonteEdras(empresa) });
});

// Autorizar/revogar (ADM da própria empresa; a empresa vem da sessão,
// nunca do corpo — ADM de uma empresa não mexe na autorização de outra).
app.post('/api/ponte-edras/autorizacao', async (req, res) => {
  const empresa = exigirAdmPonteEdras(req, res);
  if (!empresa) return;
  const autorizar = (req.body || {}).autorizar;
  if (typeof autorizar !== 'boolean') {
    return res.status(400).json({ sucesso: false, erro: 'Informe autorizar como true (autorizar) ou false (revogar).' });
  }
  const por = { matricula: req.usuario.matricula || null, nome: req.usuario.nome || null };
  const { estado, mudou } = ponteEdras.aplicarAutorizacao(
    lerEstadoPonteEdras(empresa.id), { autorizar, por, em: agora() });
  if (!mudou) {
    return res.json({
      sucesso: true, ja_estava: true,
      mensagem: autorizar
        ? 'O diagnóstico do EDRAS 360° já estava autorizado para esta empresa.'
        : 'O diagnóstico do EDRAS 360° já estava revogado para esta empresa.',
      autorizacao: resumoAutorizacaoPonteEdras(empresa)
    });
  }
  try {
    await gravarEstadoPonteEdras(empresa.id, estado);
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar a autorização: ' + e.message });
  }
  emitirEventoWebhookConector(empresa.id,
    autorizar ? 'ponte_edras_autorizada' : 'ponte_edras_revogada',
    { autorizado: autorizar });
  res.json({
    sucesso: true,
    mensagem: autorizar
      ? 'Diagnóstico do EDRAS 360° autorizado. O EDRAS passa a ler só o resumo financeiro/estoque desta empresa; você pode revogar a qualquer momento e a revogação vale na hora.'
      : 'Autorização revogada. O EDRAS 360° não lê mais nada desta empresa a partir de agora.',
    autorizacao: resumoAutorizacaoPonteEdras(empresa)
  });
});

// Selo do ecossistema no topo do painel (LcA Dash AI verde / LcA ERP
// vermelho): qualquer usuário logado da empresa lê só o estado —
// booleanos e motivo, sem histórico, sem quem autorizou (isso é do
// cartão do ADM). Verde só com opt-in ativo, assinatura não
// vencida/bloqueada e ponte configurada (estadoEcossistema). Diretoria de
// grupo não tem empresa própria: mostrar=false e o painel esconde.
app.get('/api/ponte-edras/ecossistema', (req, res) => {
  if (req.usuario && (req.usuario.tipo_usuario === 'diretoria' || req.usuario.tipo_sessao === 'diretoria')) {
    return res.json({ sucesso: true, ecossistema: { mostrar: false, ligado: false, autorizado: false, motivo: 'sem_empresa', assinatura_situacao: null, plano: null } });
  }
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) {
    return res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
  }
  const estado = lerEstadoPonteEdras(empresa.id);
  const { estado: estadoAssinatura } = assinaturaDaEmpresa(empresa);
  const ponteConfigurada = !!String(process.env.PONTE_EDRAS_SECRET || '').trim();
  const eco = ponteEdras.estadoEcossistema({
    autorizado: estado.autorizado,
    situacaoAssinatura: estadoAssinatura.situacao,
    ponteConfigurada
  });
  res.json({
    sucesso: true,
    ecossistema: {
      mostrar: true, ...eco,
      assinatura_situacao: estadoAssinatura.situacao,
      ponte_configurada: ponteConfigurada,
      // Plano junto ao selo: nome/preço/situação/expiração reais do
      // estado da assinatura (assinatura.resumoPlanoSelo) — isenta e
      // sem plano vêm sem data, nunca com vencimento inventado.
      plano: assinatura.resumoPlanoSelo(estadoAssinatura)
    }
  });
});

// Estado mínimo para o selo do lado EDRAS (rota pública no
// permissoes.js, autenticada pelo segredo — nunca por sessão).
// Contrato consumido pelo EDRAS já publicado: sucesso responde SÓ
// { autorizado: true|false, autorizado_em: <ISO|null> }, conforme
// o opt-in. Sem env -> 503; segredo errado/ausente -> 401 (antes de
// olhar a empresa: quem não tem o segredo não confirma existência);
// empresa inexistente -> 404 (só com segredo válido, servidor a
// servidor). A leitura de estado fica registrada na auditoria
// visível ao ADM (resultado estado_autorizado/
// estado_sem_autorizacao); 401/503/404 não gravam.
app.get('/api/ponte-edras/estado', async (req, res) => {
  const segredoServidor = String(process.env.PONTE_EDRAS_SECRET || '');
  if (!segredoServidor.trim()) {
    return res.status(503).json({ erro: 'Ponte EDRAS não configurada' });
  }
  if (!ponteEdras.segredoConfere(req.get('X-Ponte-Secret'), segredoServidor)) {
    return res.status(401).json({ erro: 'Segredo da ponte inválido ou ausente' });
  }
  const empresaIdBruto = (req.query || {}).empresa_id;
  const empresaId = typeof empresaIdBruto === 'string' && /^[0-9]+$/.test(empresaIdBruto)
    ? Number(empresaIdBruto) : NaN;
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0) {
    return res.status(400).json({ erro: 'Informe empresa_id válido.' });
  }
  const empresa = empresaAssinaturaDe(empresaId);
  if (!empresa) {
    return res.status(404).json({ erro: 'Empresa não encontrada' });
  }
  const estado = lerEstadoPonteEdras(empresa.id);
  const autorizado = estado.autorizado === true;
  try {
    await gravarEstadoPonteEdras(empresa.id, ponteEdras.registrarLeitura(estado, {
      em: agora(),
      resultado: autorizado ? 'estado_autorizado' : 'estado_sem_autorizacao'
    }));
  } catch (e) {
    // Falha ao auditar não muda a resposta do contrato (padrão do
    // diagnóstico): registra no log e o estado segue o opt-in.
    console.error('[ponte-edras] falha ao auditar leitura de estado da empresa ' + empresa.id + ':', e.message);
  }
  res.json({ autorizado, autorizado_em: autorizado ? estado.autorizado_em : null });
});

// Leitura do EDRAS (rota pública no permissoes.js, autenticada pelo
// segredo compartilhado — nunca por sessão de usuário).
app.get('/api/ponte-edras/diagnostico', async (req, res) => {
  const segredoServidor = String(process.env.PONTE_EDRAS_SECRET || '');
  if (!segredoServidor.trim()) {
    return res.status(503).json({ erro: 'Ponte EDRAS não configurada' });
  }
  if (!ponteEdras.segredoConfere(req.get('X-Ponte-Secret'), segredoServidor)) {
    return res.status(401).json({ erro: 'Segredo da ponte inválido ou ausente' });
  }
  // empresa_id estrito: só dígitos (Number() aceitaria '2.0', '0x2',
  // '2e0' e array de query duplicada — tipo errado é 400, não leitura).
  const empresaIdBruto = (req.query || {}).empresa_id;
  const empresaId = typeof empresaIdBruto === 'string' && /^[0-9]+$/.test(empresaIdBruto)
    ? Number(empresaIdBruto) : NaN;
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0) {
    return res.status(400).json({ erro: 'Informe empresa_id válido.' });
  }
  const empresa = empresaAssinaturaDe(empresaId);
  const estado = empresa ? lerEstadoPonteEdras(empresa.id) : ponteEdras.estadoPadrao();
  const resultado = empresa && estado.autorizado ? 'ok' : 'sem_autorizacao';
  if (empresa) {
    // Auditoria da leitura (empresa, quando, resultado), visível ao
    // ADM no cartão. Falha ao auditar não entrega nem nega o resumo:
    // registra no log do servidor e a resposta segue o contrato.
    try {
      await gravarEstadoPonteEdras(empresa.id,
        ponteEdras.registrarLeitura(estado, { em: agora(), resultado }));
    } catch (e) {
      console.error('[ponte-edras] falha ao auditar leitura da empresa ' + empresa.id + ':', e.message);
    }
  }
  if (resultado !== 'ok') {
    return res.status(403).json({ erro: 'Empresa não autorizou o EDRAS 360°' });
  }
  const diagnostico = ponteEdras.montarDiagnostico({
    empresa: { id: empresa.id, nome: nomePublicoEmpresa(empresa.id) },
    estado,
    dados: {
      vendas: daEmpresa(empresa.id, DB.vendas || []),
      contas: daEmpresa(empresa.id, DB.contas || []),
      estoque: daEmpresa(empresa.id, DB.estoque || []),
      produtos: daEmpresa(empresa.id, DB.produtos || []),
      clientes: daEmpresa(empresa.id, DB.clientes || [])
    },
    hojeISO: hoje(),
    agoraISO: agora(),
    dataSP
  });
  res.json(diagnostico);
});

// ===== CONECTOR PARA IAs E FERRAMENTAS (chaves por empresa) =====
// O ADM de cada empresa (e funcionário liberado por ele, dentro do
// teto dele) cria conectores nomeados com chave própria e
// escopos somente leitura (resumo_financeiro, vendas, estoque,
// contas) para ferramentas de IA/relatórios consumirem agregados da
// PRÓPRIA empresa. A chave em texto puro aparece uma vez na criação;
// no banco fica só o hash SHA-256. Revogar uma ou todas vale na hora
// (próxima chamada = 401). Sem chave criada, nada muda para a
// empresa (Casa de Assados inclusive). Regras puras em
// conector-ia.js; contrato em docs/CONECTOR_IA.md e
// GET /api/conector/v1/openapi.json.
//
// Armazenamento: configuracoes_sistema, chave `conector_ia_estado`
// (JSON por empresa: chaves com hash + auditoria) — persiste hoje,
// sobrevive a restart, sem migração. Toda mutação passa por uma fila
// por empresa e relê o estado fresco dentro dela: uma auditoria de
// uso nunca ressuscita chave revogada nem perde uma criação.
// Gravação com upsert aguardado e rollback da memória em falha (sem
// sucesso falso), padrão da ponte EDRAS/assinatura.
function lerEstadoConectorIa(empresaId) {
  try {
    const bruto = configSistema('conector_ia_estado', empresaId);
    return conectorIa.normalizarEstado(bruto ? JSON.parse(bruto) : null);
  } catch (e) { return conectorIa.estadoPadrao(); }
}
async function gravarEstadoConectorIa(empresaId, estado) {
  const anterior = configSistema('conector_ia_estado', empresaId);
  const valor = JSON.stringify(estado);
  try {
    if (USAR_SUPABASE) {
      const { error } = await upsertConfigSistema('conector_ia_estado', valor, empresaId);
      if (error) throw error;
    }
  } catch (e) {
    if (anterior === null || anterior === undefined) {
      DB.configuracoes_sistema = (DB.configuracoes_sistema || [])
        .filter(r => !(String(r.chave || '') === 'conector_ia_estado'
          && Number(r.empresa_id || EMPRESA_PADRAO) === Number(empresaId)));
    } else {
      salvarConfigSistema('conector_ia_estado', anterior, empresaId);
    }
    throw e;
  }
  salvarConfigSistema('conector_ia_estado', valor, empresaId);
  // Com Supabase o upsert direto acima já confirmou a gravação:
  // mandar a mesma linha para a fila do saveDB gerava conflito de
  // "alterado por outra instância" e a criação respondia 503 com a
  // chave já ativa (provado ao vivo em 2026-12-13). No modo arquivo
  // local, o saveDB é quem grava.
  if (!USAR_SUPABASE) saveDB(['configuracoes_sistema']);
}
// Fila de mutações por empresa: fn recebe o estado fresco e devolve
// { estado, ...resultado } (estado null = nada a gravar).
const filasConectorIa = new Map();
function mutarEstadoConectorIa(empresaId, fn) {
  const id = Number(empresaId);
  const anterior = filasConectorIa.get(id) || Promise.resolve();
  const execucao = anterior.then(async () => {
    const resultado = fn(lerEstadoConectorIa(id));
    if (resultado && resultado.estado) await gravarEstadoConectorIa(id, resultado.estado);
    return resultado;
  });
  // A fila nunca trava por erro de uma mutação.
  filasConectorIa.set(id, execucao.catch(() => {}));
  return execucao;
}
// Acesso à gestão do conector: ADM da empresa tem acesso total;
// funcionário só com liberação do ADM (gerar/usar/revogar/revogar-
// todos + teto de escopos), conferida no servidor a CADA chamada —
// revogar a liberação corta na hora, sessão aberta inclusive.
// Funcionário sem liberação recebe 403 claro e não vê tela nem dado.
function atorConectorIa(req) {
  return {
    id: req.usuario && req.usuario.id !== undefined ? String(req.usuario.id) : null,
    matricula: (req.usuario && req.usuario.matricula) || null,
    nome: (req.usuario && req.usuario.nome) || null
  };
}
function acessoConectorIa(req, res) {
  if (req.usuario && (req.usuario.tipo_usuario === 'diretoria' || req.usuario.tipo_sessao === 'diretoria')) {
    res.status(403).json({ sucesso: false, erro: 'A diretoria do grupo não gerencia conectores; quem gerencia é o ADM de cada empresa (e funcionário liberado por ele).' });
    return null;
  }
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) {
    res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
    return null;
  }
  const ehAdm = ehAdminTotal(req.usuario);
  const liberacao = ehAdm ? null
    : conectorIa.liberacaoDe(lerEstadoConectorIa(empresa.id), req.usuario && req.usuario.id);
  if (!ehAdm && !liberacao) {
    res.status(403).json({ sucesso: false, sem_liberacao_conector: true, erro: 'Você não tem liberação para o Conector IA. Peça ao administrador da empresa para liberar seu acesso em Integrações / Conector IA.' });
    return null;
  }
  return { empresa, ehAdm, liberacao, ator: atorConectorIa(req) };
}
function exigirAdmConectorIa(req, res) {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return null;
  if (!acesso.ehAdm) {
    res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa libera ou revoga o acesso de funcionários ao Conector IA.' });
    return null;
  }
  return acesso;
}
function funcionariosConectorIa(empresa) {
  return daEmpresa(empresa.id, DB.funcionarios || [])
    .filter(f => f && String(f.status || '').toUpperCase() !== 'INATIVO')
    .slice(0, 500)
    .map(f => ({
      id: String(f.id),
      matricula: f.matricula || null,
      nome: f.nome || null,
      cargo: f.cargo || f.role || null,
      eh_adm: ehAdminTotal(f)
    }));
}
function webhookDoFuncionario(registro, funcionarioId) {
  const id = String(funcionarioId ?? '');
  return !!registro && ((registro.dono && registro.dono.id === id)
    || (registro.criada_por && registro.criada_por.id === id));
}
function chaveDoFuncionario(registro, funcionarioId) {
  const id = String(funcionarioId ?? '');
  return !!registro && ((registro.dono && registro.dono.id === id)
    || (registro.criada_por && registro.criada_por.id === id));
}
function resumoConectorIa(acesso) {
  const { empresa, ehAdm, liberacao, ator } = acesso;
  const estado = lerEstadoConectorIa(empresa.id);
  const base = {
    empresa_id: Number(empresa.id),
    acesso: { eh_adm: ehAdm, liberacao: liberacao || null },
    endpoints: conectorIa.ENDPOINTS,
    limite_chaves_ativas: conectorIa.CHAVES_ATIVAS_MAX,
    // Webhooks ainda não existem: o desenho seguro (URL do ADM +
    // HMAC + proteção SSRF) está em docs/CONECTOR_IA.md como
    // próxima etapa — nada aqui finge estar pronto.
    eventos_webhook: conectorIa.EVENTOS_WEBHOOK,
    webhooks_disponivel: true
  };
  if (ehAdm) {
    return {
      ...base,
      chaves: estado.chaves.map(conectorIa.chavePublica).reverse(),
      auditoria: [...estado.auditoria].reverse(),
      escopos_disponiveis: conectorIa.ESCOPOS,
      liberacoes: estado.liberacoes,
      funcionarios: funcionariosConectorIa(empresa),
      webhooks: estado.webhooks.map(conectorIa.webhookPublico).reverse(),
      entregas: estado.entregas.slice(-50).map(conectorIa.entregaPublica).reverse()
    };
  }
  // Funcionário liberado vê só os conectores vinculados a ele e a
  // auditoria deles/das ações dele; escopos oferecidos = teto dele.
  const minhas = estado.chaves.filter(c => chaveDoFuncionario(c, ator.id));
  const meusIds = new Set(minhas.map(c => c.id));
  return {
    ...base,
    chaves: minhas.map(conectorIa.chavePublica).reverse(),
    auditoria: estado.auditoria
      .filter(a => (a.chave_id && meusIds.has(a.chave_id))
        || (a.por && a.por.id === ator.id)
        || (a.alvo && a.alvo.id === ator.id))
      .reverse(),
    escopos_disponiveis: conectorIa.ESCOPOS.filter(e => liberacao.escopos.includes(e.id)),
    liberacoes: [],
    funcionarios: [],
    webhooks: estado.webhooks
      .filter(w => webhookDoFuncionario(w, ator.id))
      .map(conectorIa.webhookPublico).reverse(),
    entregas: estado.entregas
      .filter(e => estado.webhooks.some(w => w.id === e.webhook_id && webhookDoFuncionario(w, ator.id)))
      .slice(-50).map(conectorIa.entregaPublica).reverse()
  };
}

// Menu/tela: qualquer logado pergunta se tem acesso (ADM ou
// liberado). Sem liberação, o menu nem aparece; a regra de verdade
// continua sendo a checagem em cada rota de gestão.
app.get('/api/conector-ia/acesso', (req, res) => {
  if (req.usuario && (req.usuario.tipo_usuario === 'diretoria' || req.usuario.tipo_sessao === 'diretoria')) {
    return res.json({ sucesso: true, acesso: false, eh_adm: false, liberacao: null });
  }
  const empresa = empresaAssinaturaDe(empresaIdDe(req));
  if (!empresa) return res.json({ sucesso: true, acesso: false, eh_adm: false, liberacao: null });
  const ehAdm = ehAdminTotal(req.usuario);
  const liberacao = ehAdm ? null
    : conectorIa.liberacaoDe(lerEstadoConectorIa(empresa.id), req.usuario && req.usuario.id);
  res.json({ sucesso: true, acesso: ehAdm || !!liberacao, eh_adm: ehAdm, liberacao: liberacao || null });
});

// Tela Integrações / Conector IA: lista conectores (nome, escopos,
// criado em, último uso, estado, dono) + auditoria, no alcance de
// quem chama. Nunca devolve hash.
app.get('/api/conector-ia', (req, res) => {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return;
  res.json({ sucesso: true, conector: resumoConectorIa(acesso) });
});

// Liberar/alterar funcionário (só ADM): o que ele pode fazer e o
// teto de escopos. Funcionário precisa existir na empresa e não ser
// ADM (ADM já tem acesso total, liberação seria redundante).
app.post('/api/conector-ia/liberacoes', async (req, res) => {
  const acesso = exigirAdmConectorIa(req, res);
  if (!acesso) return;
  const corpo = req.body || {};
  const funcionarioId = corpo.funcionario_id !== undefined && corpo.funcionario_id !== null
    ? String(corpo.funcionario_id) : '';
  const funcionario = daEmpresa(acesso.empresa.id, DB.funcionarios || [])
    .find(f => f && String(f.id) === funcionarioId);
  if (!funcionario || String(funcionario.status || '').toUpperCase() === 'INATIVO') {
    return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado nesta empresa.' });
  }
  if (ehAdminTotal(funcionario)) {
    return res.status(400).json({ sucesso: false, erro: 'Este funcionário já é administrador e tem acesso total ao conector; não precisa de liberação.' });
  }
  const permissoes = {
    pode_gerar: corpo.pode_gerar === true,
    pode_usar: corpo.pode_usar === true,
    pode_revogar: corpo.pode_revogar === true,
    pode_revogar_todos: corpo.pode_revogar_todos === true,
    pode_webhooks: corpo.pode_webhooks === true
  };
  if (!permissoes.pode_gerar && !permissoes.pode_usar && !permissoes.pode_revogar && !permissoes.pode_revogar_todos && !permissoes.pode_webhooks) {
    return res.status(400).json({ sucesso: false, erro: 'Marque pelo menos uma permissão (gerar, usar/ler, revogar, revogar todos ou gerenciar webhooks) — ou revogue a liberação do funcionário.' });
  }
  const escoposValidos = conectorIa.validarEscopos(corpo.escopos || [],
    { permitirVazio: !permissoes.pode_gerar && !permissoes.pode_usar });
  if (escoposValidos.erro) {
    return res.status(400).json({ sucesso: false, erro: 'Teto de escopos: ' + escoposValidos.erro });
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) =>
      conectorIa.liberarFuncionario(estado, {
        funcionario: { id: funcionario.id, matricula: funcionario.matricula, nome: funcionario.nome },
        permissoes, escopos: escoposValidos.escopos, por: acesso.ator, em: agora()
      }));
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar a liberação: ' + e.message });
  }
  res.json({
    sucesso: true,
    mensagem: (resultado.nova ? 'Acesso liberado para ' : 'Liberação atualizada para ')
      + (funcionario.nome || funcionario.matricula) + ': '
      + [permissoes.pode_gerar && 'gerar chaves', permissoes.pode_usar && 'usar/ler',
        permissoes.pode_revogar && 'revogar as dele', permissoes.pode_revogar_todos && 'revogar todos',
        permissoes.pode_webhooks && 'gerenciar webhooks dele']
        .filter(Boolean).join(', ')
      + (escoposValidos.escopos.length ? '; teto de escopos: ' + escoposValidos.escopos.join(', ') : '')
      + '. Vale na hora, sem precisar relogar.',
    liberacao: resultado.liberacao,
    conector: resumoConectorIa(acesso)
  });
});

// Revogar a liberação do funcionário (só ADM): corta o acesso dele
// na hora E revoga as chaves vinculadas a ele (regra mais segura).
app.post('/api/conector-ia/liberacoes/:funcionarioId/revogar', async (req, res) => {
  const acesso = exigirAdmConectorIa(req, res);
  if (!acesso) return;
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const r = conectorIa.revogarFuncionario(estado, {
        funcionarioId: req.params.funcionarioId, por: acesso.ator, em: agora()
      });
      return r.existe ? r : { ...r, estado: null };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível revogar a liberação: ' + e.message });
  }
  if (!resultado.existe) {
    return res.status(404).json({ sucesso: false, erro: 'Este funcionário não tem liberação ativa no conector.' });
  }
  const nome = (resultado.liberacao && (resultado.liberacao.nome || resultado.liberacao.matricula)) || 'funcionário';
  res.json({
    sucesso: true,
    chaves_revogadas: resultado.revogadas,
    webhooks_revogados: resultado.webhooksRevogados || 0,
    mensagem: 'Acesso de ' + nome + ' ao Conector IA revogado na hora'
      + (resultado.revogadas
        ? ' e ' + resultado.revogadas + ' chave(s) vinculada(s) a ele revogada(s) (401 imediato)'
        : '. Nenhuma chave vinculada a ele estava ativa')
      + (resultado.webhooksRevogados
        ? '; ' + resultado.webhooksRevogados + ' webhook(s) dele revogado(s) com fila cancelada.'
        : '.'),
    conector: resumoConectorIa(acesso)
  });
});

// Criar conector nomeado: a chave em texto puro vai SÓ nesta
// resposta (mostrada uma vez); depois só o prefixo identifica.
// ADM cria para a empresa ou vinculado a funcionário liberado
// (dono, dentro do teto dele); funcionário liberado só com
// pode_gerar e escopos dentro do próprio teto, dono = ele mesmo.
app.post('/api/conector-ia/chaves', async (req, res) => {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return;
  const nomeValido = conectorIa.validarNome((req.body || {}).nome);
  if (nomeValido.erro) return res.status(400).json({ sucesso: false, erro: nomeValido.erro });
  const escoposValidos = conectorIa.validarEscopos((req.body || {}).escopos);
  if (escoposValidos.erro) return res.status(400).json({ sucesso: false, erro: escoposValidos.erro });
  let dono = null;
  if (!acesso.ehAdm) {
    if (!acesso.liberacao.pode_gerar) {
      return res.status(403).json({ sucesso: false, erro: 'Sua liberação no Conector IA não permite gerar chaves. Peça ao administrador da empresa para incluir essa permissão.' });
    }
    if (!conectorIa.escoposDentroDoTeto(escoposValidos.escopos, acesso.liberacao.escopos)) {
      return res.status(403).json({ sucesso: false, erro: 'Escopo acima do seu teto no Conector IA (' + (acesso.liberacao.escopos.join(', ') || 'nenhum') + '). Peça ao administrador da empresa para ampliar seu teto.' });
    }
    dono = acesso.ator;
  } else if ((req.body || {}).dono_funcionario_id) {
    const donoId = String((req.body || {}).dono_funcionario_id);
    const liberacaoDono = conectorIa.liberacaoDe(lerEstadoConectorIa(acesso.empresa.id), donoId);
    if (!liberacaoDono) {
      return res.status(400).json({ sucesso: false, erro: 'Este funcionário não tem liberação no conector. Libere o acesso dele antes de criar uma chave vinculada a ele.' });
    }
    if (!conectorIa.escoposDentroDoTeto(escoposValidos.escopos, liberacaoDono.escopos)) {
      return res.status(400).json({ sucesso: false, erro: 'Escopo acima do teto deste funcionário (' + (liberacaoDono.escopos.join(', ') || 'nenhum') + '). Amplie o teto dele ou reduza os escopos da chave.' });
    }
    dono = { id: liberacaoDono.funcionario_id, matricula: liberacaoDono.matricula, nome: liberacaoDono.nome };
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) =>
      conectorIa.criarChave(estado, {
        nome: nomeValido.nome, escopos: escoposValidos.escopos,
        por: acesso.ator, em: agora(), dono
      }));
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar o conector: ' + e.message });
  }
  if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
  res.status(201).json({
    sucesso: true,
    mensagem: 'Conector "' + nomeValido.nome + '" criado. Copie a chave agora: ela é mostrada uma única vez e não fica guardada no sistema. Você pode revogar este conector a qualquer momento, com efeito imediato.',
    chave: resultado.chaveTexto,
    registro: conectorIa.chavePublica(resultado.registro),
    conector: resumoConectorIa(acesso)
  });
});

// Revogar TODOS os conectores ativos da empresa de uma vez: ADM ou
// funcionário com a permissão explícita de revogar todos.
app.post('/api/conector-ia/chaves/revogar-todas', async (req, res) => {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return;
  if (!acesso.ehAdm && !acesso.liberacao.pode_revogar_todos) {
    return res.status(403).json({ sucesso: false, erro: 'Sua liberação no Conector IA não permite revogar todos os conectores. Peça ao administrador da empresa.' });
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const r = conectorIa.revogarTodas(estado, { por: acesso.ator, em: agora() });
      return r.revogadas ? r : { ...r, estado: null };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível revogar os conectores: ' + e.message });
  }
  res.json({
    sucesso: true,
    revogadas: resultado.revogadas,
    mensagem: resultado.revogadas
      ? resultado.revogadas + ' conector(es) revogado(s). Nenhuma chave anterior funciona a partir de agora (401 imediato).'
      : 'Não havia conector ativo para revogar.',
    conector: resumoConectorIa(acesso)
  });
});

// Revogar UM conector: ADM revoga qualquer um; funcionário com
// pode_revogar_todos também; com pode_revogar, só os vinculados a
// ele. O nome/estado continua na lista e na auditoria.
app.post('/api/conector-ia/chaves/:id/revogar', async (req, res) => {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return;
  if (!acesso.ehAdm && !acesso.liberacao.pode_revogar && !acesso.liberacao.pode_revogar_todos) {
    return res.status(403).json({ sucesso: false, erro: 'Sua liberação no Conector IA não permite revogar conectores. Peça ao administrador da empresa.' });
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const registro = estado.chaves.find(c => c.id === String(req.params.id || ''));
      if (registro && !acesso.ehAdm && !acesso.liberacao.pode_revogar_todos
        && !chaveDoFuncionario(registro, acesso.ator.id)) {
        return { estado: null, existe: true, mudou: false, semPermissao: true, registro };
      }
      const r = conectorIa.revogarChave(estado, { id: req.params.id, por: acesso.ator, em: agora() });
      return r.mudou ? r : { ...r, estado: null };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível revogar o conector: ' + e.message });
  }
  if (!resultado.existe) {
    return res.status(404).json({ sucesso: false, erro: 'Conector não encontrado nesta empresa.' });
  }
  if (resultado.semPermissao) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode revogar conectores vinculados a você. Para revogar este, peça ao administrador da empresa.' });
  }
  res.json({
    sucesso: true,
    ja_revogada: !resultado.mudou,
    mensagem: resultado.mudou
      ? 'Conector "' + resultado.registro.nome + '" revogado. A chave dele não funciona mais (401 imediato); os outros conectores seguem como estavam.'
      : 'O conector "' + resultado.registro.nome + '" já estava revogado.',
    registro: conectorIa.chavePublica(resultado.registro),
    conector: resumoConectorIa(acesso)
  });
});

// --- API pública do conector (rotas públicas no permissoes.js,
// autenticadas pela chave da empresa — nunca por sessão) ---
// Limite de uso por chave: 120 chamadas/minuto (memória; reinicia
// com o processo, o que só afrouxa a janela, nunca aperta).
const usoConectorIa = new Map();
function dentroDoLimiteConectorIa(chaveId) {
  const agoraMs = Date.now();
  const janela = (usoConectorIa.get(chaveId) || []).filter(t => agoraMs - t < 60000);
  if (janela.length >= 120) { usoConectorIa.set(chaveId, janela); return false; }
  janela.push(agoraMs);
  usoConectorIa.set(chaveId, janela);
  return true;
}
// Localiza a empresa dona da chave pelo id público embutido nela,
// varrendo os estados guardados (poucas empresas; sem tabela nova).
function localizarChaveConectorIa(chaveId) {
  for (const row of DB.configuracoes_sistema || []) {
    if (!row || String(row.chave || '') !== 'conector_ia_estado') continue;
    let estado;
    try { estado = conectorIa.normalizarEstado(row.valor ? JSON.parse(row.valor) : null); }
    catch (e) { continue; }
    const registro = estado.chaves.find(c => c.id === chaveId);
    if (registro) return { empresaId: Number(row.empresa_id || EMPRESA_PADRAO), registro };
  }
  return null;
}
// Recusa repetida com a mesma chave (revogada/sem escopo/limite) é
// auditada no máximo 1x por minuto: a resposta continua 401/403/429,
// mas ninguém transforma uma chave revogada em amplificação de
// escrita no banco. Leitura com sucesso audita sempre.
const ultimaRecusaAuditadaConectorIa = new Map();
async function auditarUsoConectorIa(empresaId, entrada) {
  if (entrada.resultado !== 'ok') {
    const chaveMapa = entrada.chaveId + '|' + entrada.resultado + '|' + entrada.endpoint;
    const agoraMs = Date.now();
    if (agoraMs - (ultimaRecusaAuditadaConectorIa.get(chaveMapa) || 0) < 60000) return;
    ultimaRecusaAuditadaConectorIa.set(chaveMapa, agoraMs);
  }
  try {
    await mutarEstadoConectorIa(empresaId, (estado) =>
      ({ estado: conectorIa.registrarUso(estado, entrada) }));
  } catch (e) {
    // Falha ao auditar não entrega nem nega o dado (padrão da ponte):
    // registra no log do servidor — sem a chave, nunca.
    console.error('[conector-ia] falha ao auditar uso da empresa ' + empresaId + ':', e.message);
  }
}
// Autentica a chave e o escopo do endpoint. Responde o erro e
// devolve null quando recusa; quando aceita, devolve
// { empresa, registro } e já auditou o sucesso.
async function autenticarConectorIa(req, res, escopoExigido) {
  const endpoint = String(req.path || '');
  const cabecalho = String(req.get('X-Api-Key') || '').trim()
    || String(req.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const analisada = conectorIa.analisarChave(cabecalho);
  const localizada = analisada ? localizarChaveConectorIa(analisada.id) : null;
  if (!localizada || !conectorIa.hashConfere(cabecalho, localizada.registro.hash)) {
    // Chave desconhecida/errada: 401 sem gravar auditoria (não há
    // empresa a quem atribuir; evita amplificação de escrita).
    res.status(401).json({ sucesso: false, erro: 'Chave de API ausente, inválida ou revogada.' });
    return null;
  }
  const { empresaId, registro } = localizada;
  const empresa = empresaAssinaturaDe(empresaId);
  if (!empresa) {
    res.status(401).json({ sucesso: false, erro: 'Chave de API ausente, inválida ou revogada.' });
    return null;
  }
  if (registro.revogada_em) {
    await auditarUsoConectorIa(empresaId, {
      em: agora(), chaveId: registro.id, endpoint, escopo: escopoExigido, resultado: 'negado_revogada'
    });
    res.status(401).json({ sucesso: false, erro: 'Chave de API ausente, inválida ou revogada.' });
    return null;
  }
  if (!dentroDoLimiteConectorIa(registro.id)) {
    await auditarUsoConectorIa(empresaId, {
      em: agora(), chaveId: registro.id, endpoint, escopo: escopoExigido, resultado: 'negado_limite'
    });
    res.status(429).json({ sucesso: false, erro: 'Limite de uso desta chave atingido (120 chamadas por minuto). Tente em instantes.' });
    return null;
  }
  if (escopoExigido && !registro.escopos.includes(escopoExigido)) {
    await auditarUsoConectorIa(empresaId, {
      em: agora(), chaveId: registro.id, endpoint, escopo: escopoExigido, resultado: 'negado_escopo'
    });
    res.status(403).json({ sucesso: false, erro: 'Esta chave não tem o escopo "' + escopoExigido + '". O ADM da empresa pode criar um conector com esse escopo em Integrações / Conector IA.' });
    return null;
  }
  await auditarUsoConectorIa(empresaId, {
    em: agora(), chaveId: registro.id, endpoint, escopo: escopoExigido, resultado: 'ok'
  });
  return { empresa, registro };
}
function diagnosticoConectorIa(empresa) {
  return ponteEdras.montarDiagnostico({
    empresa: { id: empresa.id, nome: nomePublicoEmpresa(empresa.id) },
    estado: { autorizado: true, autorizado_em: null },
    dados: {
      vendas: daEmpresa(empresa.id, DB.vendas || []),
      contas: daEmpresa(empresa.id, DB.contas || []),
      estoque: daEmpresa(empresa.id, DB.estoque || []),
      produtos: daEmpresa(empresa.id, DB.produtos || []),
      clientes: daEmpresa(empresa.id, DB.clientes || [])
    },
    hojeISO: hoje(),
    agoraISO: agora(),
    dataSP
  });
}

app.get('/api/conector/v1/openapi.json', (req, res) => {
  res.json(conectorIa.openApi());
});
app.get('/api/conector/v1/quem-sou', async (req, res) => {
  const auth = await autenticarConectorIa(req, res, null);
  if (!auth) return;
  res.json({
    sucesso: true,
    empresa: { id: Number(auth.empresa.id), nome: nomePublicoEmpresa(auth.empresa.id) },
    conector: { nome: auth.registro.nome, prefixo: auth.registro.prefixo, escopos: auth.registro.escopos },
    endpoints: conectorIa.ENDPOINTS
  });
});
app.get('/api/conector/v1/resumo', async (req, res) => {
  const auth = await autenticarConectorIa(req, res, 'resumo_financeiro');
  if (!auth) return;
  res.json({ sucesso: true, ...conectorIa.fatiarDiagnostico(diagnosticoConectorIa(auth.empresa), 'resumo_financeiro') });
});
app.get('/api/conector/v1/vendas', async (req, res) => {
  const auth = await autenticarConectorIa(req, res, 'vendas');
  if (!auth) return;
  res.json({ sucesso: true, ...conectorIa.fatiarDiagnostico(diagnosticoConectorIa(auth.empresa), 'vendas') });
});
app.get('/api/conector/v1/estoque', async (req, res) => {
  const auth = await autenticarConectorIa(req, res, 'estoque');
  if (!auth) return;
  const fatia = conectorIa.fatiarDiagnostico(diagnosticoConectorIa(auth.empresa), 'estoque');
  fatia.estoque = {
    ...fatia.estoque,
    ...conectorIa.detalheEstoque({
      estoque: daEmpresa(auth.empresa.id, DB.estoque || []),
      produtos: daEmpresa(auth.empresa.id, DB.produtos || [])
    })
  };
  res.json({ sucesso: true, ...fatia });
});
app.get('/api/conector/v1/contas', async (req, res) => {
  const auth = await autenticarConectorIa(req, res, 'contas');
  if (!auth) return;
  const fatia = conectorIa.fatiarDiagnostico(diagnosticoConectorIa(auth.empresa), 'contas');
  fatia.contas = {
    ...fatia.contas,
    ...conectorIa.detalheContas({
      contas: daEmpresa(auth.empresa.id, DB.contas || []),
      hojeISO: hoje(),
      dataSP
    })
  };
  res.json({ sucesso: true, ...fatia });
});


// --- Webhooks do conector (eventos reais, HMAC, fila com retry) ---
// Cadastro pelo ADM (ou funcionário com pode_webhooks, só os dele):
// nome, URL HTTPS pública, eventos assinados; segredo gerado e
// mostrado uma vez, guardado só cifrado (AES-256-GCM, chave do
// ambiente: CONECTOR_WEBHOOK_CHAVE dedicada ou a SUPABASE_KEY que já
// é segredo do servidor; sem material, cadastro recusado — nunca
// texto puro). Entrega assíncrona persistida na fila do estado do
// conector, retry com backoff (1m/5m/30m/2h/6h, teto de 5
// tentativas), sem travar a operação que gerou o evento. Revogar
// (um/todos) cancela a fila pendente dele na hora.
// SSRF: só HTTPS:443, sem credencial embutida, DNS resolvido e TODOS
// os IPs validados como públicos antes de conectar, conexão pinada
// no IP validado (TLS com SNI/certificado do hostname — anti
// DNS-rebinding), redirect NÃO é seguido (3xx = falha registrada),
// timeout de 5s e resposta limitada a 64KB (descartada).
// CONECTOR_WEBHOOK_PERMITIR_LOCAL=1 libera http://127.0.0.1 só para
// teste local controlado — nunca definir em produção.
const dnsConector = require('node:dns').promises;
const httpsConector = require('node:https');
const httpConector = require('node:http');
function materialCifraWebhook() {
  return process.env.CONECTOR_WEBHOOK_CHAVE || process.env.SUPABASE_KEY || '';
}
function permitirLocalWebhook() {
  return process.env.CONECTOR_WEBHOOK_PERMITIR_LOCAL === '1'
    && process.env.NODE_ENV !== 'production';
}
function exigirGestaoWebhooks(req, res) {
  const acesso = acessoConectorIa(req, res);
  if (!acesso) return null;
  if (!acesso.ehAdm && !acesso.liberacao.pode_webhooks) {
    res.status(403).json({ sucesso: false, erro: 'Sua liberação no Conector IA não permite gerenciar webhooks. Peça ao administrador da empresa para incluir essa permissão.' });
    return null;
  }
  return acesso;
}

app.post('/api/conector-ia/webhooks', async (req, res) => {
  const acesso = exigirGestaoWebhooks(req, res);
  if (!acesso) return;
  const nomeValido = conectorIa.validarNome((req.body || {}).nome);
  if (nomeValido.erro) return res.status(400).json({ sucesso: false, erro: nomeValido.erro });
  const urlValida = conectorIa.validarUrlWebhook((req.body || {}).url,
    { permitirLocal: permitirLocalWebhook() });
  if (urlValida.erro) return res.status(400).json({ sucesso: false, erro: urlValida.erro });
  const eventosValidos = conectorIa.validarEventosWebhook((req.body || {}).eventos);
  if (eventosValidos.erro) return res.status(400).json({ sucesso: false, erro: eventosValidos.erro });
  if (!conectorIa.cifrarSegredoWebhook('teste', materialCifraWebhook())) {
    return res.status(503).json({ sucesso: false, erro: 'Webhooks não configurados no servidor: defina CONECTOR_WEBHOOK_CHAVE (segredo forte) no ambiente para guardar o segredo do webhook cifrado. Nada foi cadastrado.' });
  }
  let dono = acesso.ehAdm ? null : acesso.ator;
  if (acesso.ehAdm && (req.body || {}).dono_funcionario_id) {
    const liberacaoDono = conectorIa.liberacaoDe(
      lerEstadoConectorIa(acesso.empresa.id), String((req.body || {}).dono_funcionario_id));
    if (!liberacaoDono || !liberacaoDono.pode_webhooks) {
      return res.status(400).json({ sucesso: false, erro: 'Este funcionário não tem liberação de webhooks. Libere o acesso dele (com "pode gerenciar webhooks") antes de vincular.' });
    }
    dono = { id: liberacaoDono.funcionario_id, matricula: liberacaoDono.matricula, nome: liberacaoDono.nome };
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const r = conectorIa.criarWebhook(estado, {
        nome: nomeValido.nome, url: urlValida.url, eventos: eventosValidos.eventos,
        por: acesso.ator, em: agora(), dono
      });
      if (r.erro) return r;
      // Cifra ANTES de gravar: o estado persistido nunca tem o segredo.
      r.registro.segredo_cifrado = conectorIa.cifrarSegredoWebhook(r.segredoTexto, materialCifraWebhook());
      return r;
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível gravar o webhook: ' + e.message });
  }
  if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
  res.status(201).json({
    sucesso: true,
    mensagem: 'Webhook "' + nomeValido.nome + '" cadastrado. Copie o segredo agora: ele é mostrado uma única vez (no sistema fica só cifrado) e serve para conferir a assinatura HMAC de cada entrega.',
    segredo: resultado.segredoTexto,
    registro: conectorIa.webhookPublico(resultado.registro),
    conector: resumoConectorIa(acesso)
  });
});

app.post('/api/conector-ia/webhooks/revogar-todos', async (req, res) => {
  const acesso = exigirGestaoWebhooks(req, res);
  if (!acesso) return;
  if (!acesso.ehAdm && !acesso.liberacao.pode_revogar_todos) {
    return res.status(403).json({ sucesso: false, erro: 'Sua liberação não permite revogar todos os webhooks. Peça ao administrador da empresa.' });
  }
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const r = conectorIa.revogarTodosWebhooks(estado, { por: acesso.ator, em: agora() });
      return r.revogados ? r : { ...r, estado: null };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível revogar os webhooks: ' + e.message });
  }
  res.json({
    sucesso: true,
    revogados: resultado.revogados,
    entregas_canceladas: resultado.canceladas,
    mensagem: resultado.revogados
      ? resultado.revogados + ' webhook(s) revogado(s); fila pendente cancelada, nada mais será entregue a eles.'
      : 'Não havia webhook ativo para revogar.',
    conector: resumoConectorIa(acesso)
  });
});

app.post('/api/conector-ia/webhooks/:id/revogar', async (req, res) => {
  const acesso = exigirGestaoWebhooks(req, res);
  if (!acesso) return;
  let resultado;
  try {
    resultado = await mutarEstadoConectorIa(acesso.empresa.id, (estado) => {
      const registro = estado.webhooks.find(w => w.id === String(req.params.id || ''));
      if (registro && !acesso.ehAdm && !acesso.liberacao.pode_revogar_todos
        && !webhookDoFuncionario(registro, acesso.ator.id)) {
        return { estado: null, existe: true, mudou: false, semPermissao: true, registro, canceladas: 0 };
      }
      const r = conectorIa.revogarWebhook(estado, { id: req.params.id, por: acesso.ator, em: agora() });
      return r.mudou ? r : { ...r, estado: null };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível revogar o webhook: ' + e.message });
  }
  if (!resultado.existe) {
    return res.status(404).json({ sucesso: false, erro: 'Webhook não encontrado nesta empresa.' });
  }
  if (resultado.semPermissao) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode revogar webhooks vinculados a você. Para revogar este, peça ao administrador da empresa.' });
  }
  res.json({
    sucesso: true,
    ja_revogado: !resultado.mudou,
    entregas_canceladas: resultado.canceladas || 0,
    mensagem: resultado.mudou
      ? 'Webhook "' + resultado.registro.nome + '" revogado; fila pendente dele cancelada, nada mais será entregue.'
      : 'O webhook "' + resultado.registro.nome + '" já estava revogado.',
    registro: conectorIa.webhookPublico(resultado.registro),
    conector: resumoConectorIa(acesso)
  });
});

// Enviar evento de teste para um webhook (enfileira; entrega pela
// fila, com a mesma assinatura/SSRF de qualquer evento).
app.post('/api/conector-ia/webhooks/:id/teste', async (req, res) => {
  const acesso = exigirGestaoWebhooks(req, res);
  if (!acesso) return;
  const estado = lerEstadoConectorIa(acesso.empresa.id);
  const webhook = estado.webhooks.find(w => w.id === String(req.params.id || ''));
  if (!webhook) return res.status(404).json({ sucesso: false, erro: 'Webhook não encontrado nesta empresa.' });
  if (!acesso.ehAdm && !acesso.liberacao.pode_revogar_todos
    && !webhookDoFuncionario(webhook, acesso.ator.id)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode testar webhooks vinculados a você.' });
  }
  if (webhook.revogada_em) {
    return res.status(400).json({ sucesso: false, erro: 'Webhook revogado não recebe teste. Cadastre um novo.' });
  }
  try {
    await mutarEstadoConectorIa(acesso.empresa.id, (estadoAtual) => {
      // Enfileira só para este webhook, mesmo sem assinar 'teste'.
      const alvo = estadoAtual.webhooks.find(w => w.id === webhook.id);
      if (!alvo || alvo.revogada_em) return { estado: null, criadas: [] };
      const jaAssina = alvo.eventos.includes('teste');
      if (!jaAssina) alvo.eventos = [...alvo.eventos, 'teste'];
      const r = conectorIa.enfileirarEventoWebhook(estadoAtual, {
        evento: 'teste',
        dados: { mensagem: 'Evento de teste do Conector IA do LcA-ERP.' },
        em: agora()
      });
      if (!jaAssina) alvo.eventos = alvo.eventos.filter(e => e !== 'teste');
      // Só a entrega deste webhook fica (outros assinantes de teste não).
      const minhas = r.criadas.filter(e => e.webhook_id === webhook.id);
      r.estado.entregas = r.estado.entregas.filter(e => minhas.includes(e) || !r.criadas.includes(e));
      return { estado: r.estado, criadas: minhas };
    });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível enfileirar o teste: ' + e.message });
  }
  processarFilaWebhooksConector();
  res.json({
    sucesso: true,
    mensagem: 'Evento de teste enfileirado para "' + webhook.nome + '". O resultado aparece em Entregas recentes e na auditoria.',
    conector: resumoConectorIa(acesso)
  });
});

// Avalia agora os eventos de estado (assinatura/contas/estoque) e
// enfileira os presentes (com dedupe) — a varredura periódica faz o
// mesmo de 6 em 6 horas para empresas com webhook ativo.
app.post('/api/conector-ia/webhooks/verificar', async (req, res) => {
  const acesso = exigirGestaoWebhooks(req, res);
  if (!acesso) return;
  const enfileiradas = await verificarEventosEstadoWebhook(acesso.empresa.id);
  processarFilaWebhooksConector();
  res.json({
    sucesso: true,
    enfileiradas,
    mensagem: enfileiradas
      ? enfileiradas + ' entrega(s) enfileirada(s) a partir dos eventos presentes agora.'
      : 'Nenhum evento de estado presente agora (ou já avisado — dedupe).',
    conector: resumoConectorIa(acesso)
  });
});

// Enfileira um evento real para os webhooks assinantes da empresa.
// Nunca lança para quem gerou o evento: falha aqui vira log.
function emitirEventoWebhookConector(empresaId, evento, dados, dedupe) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  mutarEstadoConectorIa(id, (estado) => {
    const r = conectorIa.enfileirarEventoWebhook(estado, {
      evento, dados: dados || {}, em: agora(), dedupe: dedupe || null
    });
    return r.criadas.length ? r : { ...r, estado: null };
  }).then((r) => {
    if (r && r.criadas && r.criadas.length) processarFilaWebhooksConector();
  }).catch(e => console.error('[conector-ia] enfileirar webhook ' + evento + ' empresa ' + id + ':', e.message));
}

// Eventos de estado reaproveitam a coleta real das notificações
// (assinatura vencendo/vencida, conta vencida, estoque mínimo),
// com payload mínimo próprio (sem mensagem com nome de cliente).
async function verificarEventosEstadoWebhook(empresaId) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  const estado = lerEstadoConectorIa(id);
  const assinantes = estado.webhooks.filter(w => !w.revogada_em);
  if (!assinantes.length) return 0;
  let total = 0;
  for (const ev of coletarEventosNotificacao(id)) {
    const dados = { referencia: ev.referencia || null };
    if (ev.evento.startsWith('assinatura_')) {
      const empresa = empresaAssinaturaDe(id);
      const { estado: est } = assinaturaDaEmpresa(empresa);
      dados.situacao = est.situacao;
      dados.vencimento = est.referencia || null;
      dados.dias_restantes = est.dias_restantes;
    }
    const r = await mutarEstadoConectorIa(id, (estadoAtual) => {
      const enq = conectorIa.enfileirarEventoWebhook(estadoAtual, {
        evento: ev.evento, dados, em: agora(), dedupe: ev.dedupe || null
      });
      return enq.criadas.length ? enq : { ...enq, estado: null };
    });
    total += (r.criadas || []).length;
  }
  return total;
}

// --- Entrega com proteção SSRF ---
async function resolverDestinoWebhook(urlTexto) {
  const url = new URL(urlTexto);
  if (permitirLocalWebhook() && url.protocol === 'http:'
    && ['127.0.0.1', 'localhost'].includes(url.hostname)) {
    return { url, ip: '127.0.0.1', familia: 4, local: true };
  }
  const valida = conectorIa.validarUrlWebhook(urlTexto);
  if (valida.erro) throw new Error(valida.erro);
  const host = url.hostname.toLowerCase();
  const ehIp = /^[\d.]+$/.test(host) || host.includes(':');
  let enderecos;
  if (ehIp) {
    enderecos = [{ address: host.replace(/^\[|\]$/g, ''), family: host.includes(':') ? 6 : 4 }];
  } else {
    enderecos = await dnsConector.lookup(host, { all: true, verbatim: true });
  }
  if (!enderecos.length) throw new Error('DNS do webhook não resolveu nenhum endereço.');
  for (const endereco of enderecos) {
    if (conectorIa.ipBloqueado(endereco.address)) {
      throw new Error('DNS do webhook resolve para IP privado/reservado — entrega recusada por segurança.');
    }
  }
  return { url, ip: enderecos[0].address, familia: enderecos[0].family, local: false };
}

function entregarWebhookHttp({ destino, corpo, cabecalhos }) {
  return new Promise((resolve) => {
    const { url, ip, familia, local } = destino;
    const transporte = local ? httpConector : httpsConector;
    const opcoes = {
      host: ip,
      family: familia,
      port: local ? (Number(url.port) || 80) : 443,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        ...cabecalhos,
        Host: url.host,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(corpo)
      },
      timeout: 5000
    };
    if (!local) {
      // TLS valida o certificado do hostname, mas conecta no IP já
      // validado (anti DNS-rebinding entre validar e conectar).
      opcoes.servername = url.hostname;
      opcoes.rejectUnauthorized = true;
    }
    const reqHttp = transporte.request(opcoes, (resHttp) => {
      let lidos = 0;
      resHttp.on('data', (trecho) => {
        lidos += trecho.length;
        if (lidos > 65536) reqHttp.destroy(new Error('resposta do webhook maior que 64KB'));
      });
      resHttp.on('end', () => resolve({ statusHttp: resHttp.statusCode }));
      resHttp.on('error', (e) => resolve({ erro: e.message }));
    });
    reqHttp.on('timeout', () => reqHttp.destroy(new Error('timeout de 5s na entrega do webhook')));
    reqHttp.on('error', (e) => resolve({ erro: e.message }));
    reqHttp.end(corpo);
  });
}

const entregasWebhookEmCurso = new Set();
let processandoFilaWebhooks = false;
let timerFilaWebhooks = null;
function agendarFilaWebhooks(ms) {
  if (timerFilaWebhooks) return;
  timerFilaWebhooks = setTimeout(() => {
    timerFilaWebhooks = null;
    processarFilaWebhooksConector().catch(e => console.error('[conector-ia] fila webhooks:', e.message));
  }, Math.max(50, Math.min(ms, 30000)));
  if (timerFilaWebhooks.unref) timerFilaWebhooks.unref();
}
async function processarFilaWebhooksConector() {
  if (processandoFilaWebhooks) return;
  processandoFilaWebhooks = true;
  try {
    const agoraMs = Date.now();
    const empresaIds = new Set();
    (DB.configuracoes_sistema || []).forEach(r => {
      if (r && r.chave === 'conector_ia_estado') empresaIds.add(Number(r.empresa_id) || EMPRESA_PADRAO);
    });
    for (const empresaId of empresaIds) {
      const estado = lerEstadoConectorIa(empresaId);
      // Retry futuro acorda a fila na hora certa (sem esperar o
      // varredor de 30s): agenda para a próxima tentativa mais perto.
      estado.entregas
        .filter(e => e.status === 'pendente' && e.proxima_tentativa_em)
        .forEach(e => {
          const falta = new Date(e.proxima_tentativa_em).getTime() - agoraMs;
          if (falta > 0) agendarFilaWebhooks(falta);
        });
      const pendentes = estado.entregas.filter(e => e.status === 'pendente'
        && (!e.proxima_tentativa_em || new Date(e.proxima_tentativa_em).getTime() <= agoraMs)
        && !entregasWebhookEmCurso.has(e.id));
      for (const entrega of pendentes) {
        const webhook = estado.webhooks.find(w => w.id === entrega.webhook_id);
        if (!webhook || webhook.revogada_em) continue; // revogado: fila já cancelada
        entregasWebhookEmCurso.add(entrega.id);
        try {
          const segredo = conectorIa.decifrarSegredoWebhook(webhook.segredo_cifrado, materialCifraWebhook());
          let resultado;
          if (!segredo) {
            resultado = { erro: 'segredo do webhook não decifra (chave do servidor mudou?) — recadastre o webhook' };
          } else {
            const corpo = JSON.stringify({
              id: entrega.id,
              evento: entrega.evento,
              empresa_id: empresaId,
              ocorrido_em: entrega.criada_em,
              dados: entrega.dados || {}
            });
            const timestamp = Math.floor(Date.now() / 1000);
            try {
              const destino = await resolverDestinoWebhook(webhook.url);
              resultado = await entregarWebhookHttp({
                destino, corpo,
                cabecalhos: {
                  'User-Agent': 'LcA-ERP-Conector-IA/1.0',
                  'X-LcA-Event': entrega.evento,
                  'X-LcA-Delivery': entrega.id,
                  'X-LcA-Signature': conectorIa.assinarPayloadWebhook(segredo, timestamp, corpo)
                }
              });
            } catch (e) {
              resultado = { erro: e.message };
            }
          }
          const sucesso = resultado.statusHttp >= 200 && resultado.statusHttp < 300;
          const erro = sucesso ? null
            : (resultado.erro
              || ('receptor respondeu HTTP ' + resultado.statusHttp
                + (resultado.statusHttp >= 300 && resultado.statusHttp < 400
                  ? ' (redirect não é seguido por segurança)' : '')));
          const registrado = await mutarEstadoConectorIa(empresaId, (estadoAtual) => {
            const atual = estadoAtual.entregas.find(e => e.id === entrega.id);
            if (!atual || atual.status !== 'pendente') return { estado: null }; // revogado no meio
            return conectorIa.registrarTentativaWebhook(estadoAtual, {
              entregaId: entrega.id, em: agora(), sucesso,
              statusHttp: resultado.statusHttp || null, erro,
              backoffBaseMs: Number(process.env.CONECTOR_WEBHOOK_RETRY_MS) || null
            });
          });
          if (registrado && registrado.entrega && registrado.entrega.status === 'pendente'
            && registrado.entrega.proxima_tentativa_em) {
            agendarFilaWebhooks(new Date(registrado.entrega.proxima_tentativa_em).getTime() - Date.now());
          }
        } catch (e) {
          console.error('[conector-ia] entrega webhook empresa ' + empresaId + ':', e.message);
        } finally {
          entregasWebhookEmCurso.delete(entrega.id);
        }
      }
    }
  } finally {
    processandoFilaWebhooks = false;
  }
}
const timerWebhooksConector = setInterval(() => {
  processarFilaWebhooksConector().catch(e => console.error('[conector-ia] fila webhooks:', e.message));
}, 30000);
if (timerWebhooksConector.unref) timerWebhooksConector.unref();
// Varredura dos eventos de estado (6 em 6 horas, primeira em 5 min),
// só para empresas com webhook ativo assinando esses eventos.
function varrerEventosEstadoWebhook() {
  try {
    const ids = new Set();
    (DB.configuracoes_sistema || []).forEach(r => {
      if (r && r.chave === 'conector_ia_estado') ids.add(Number(r.empresa_id) || EMPRESA_PADRAO);
    });
    ids.forEach(id => {
      verificarEventosEstadoWebhook(id)
        .then(n => { if (n) processarFilaWebhooksConector(); })
        .catch(e => console.error('[conector-ia] varredura webhooks empresa', id, e.message));
    });
  } catch (e) { console.error('[conector-ia] varredura webhooks:', e.message); }
}
const timerVarreduraWebhooks = setInterval(varrerEventosEstadoWebhook, 6 * 3600000);
if (timerVarreduraWebhooks.unref) timerVarreduraWebhooks.unref();
const timerVarreduraWebhooksInicial = setTimeout(varrerEventosEstadoWebhook, 5 * 60000);
if (timerVarreduraWebhooksInicial.unref) timerVarreduraWebhooksInicial.unref();

app.post('/api/login', (req, res) => {
  void loginSeguro(req, res);
});

// ===== CADASTRO PÚBLICO DE NOVA EMPRESA (multinegócio fase 2) =====
// Página pública criar-conta.html -> POST /api/cadastro-empresa (rota
// pública em permissoes.js). Cria, numa tacada: a empresa (plano 'trial',
// trial_ate = hoje + 30 dias), a unidade matriz dela, os 8 cargos padrão
// e o funcionário ADM (senha só como hash scrypt). Tudo entra no DB em
// memória e o saveDB persiste por upsert — o login já funciona sem restart.
// Decisões desta fase:
// - Matrícula do ADM NÃO pode existir em nenhuma outra empresa: o
//   login_security ainda é chaveado só por matrícula (bloqueio de
//   tentativas seria compartilhado entre empresas). A chave composta
//   (empresa_id + matrícula) é a sql/23 futura; até lá, recusar é o seguro.
// - IDs via nextId() (max(id)+1 em memória), padrão do servidor — a
//   coluna unidades.id não é auto-gerada no banco vivo.
// - Anti-abuso mínimo: no máximo 5 cadastros por IP por hora (memória).
// - NÃO grava config 'empresa_matriz' da nova empresa: o upsert de
//   configuracoes_sistema usa onConflict 'chave' (única global), então
//   uma segunda linha com a mesma chave sobrescreveria a da Assados no
//   banco. Isso só entra depois da sql/23 (unique chave+empresa_id).
const CARGOS_PADRAO_EMPRESA = [
  { nome: 'Administrador', salario_base: 6000, role: 'admin', nivel_permissao: 6 },
  { nome: 'Gerente', salario_base: 4500, role: 'gerente', nivel_permissao: 5 },
  { nome: 'Financeiro', salario_base: 3500, role: 'financeiro', nivel_permissao: 4 },
  { nome: 'RH', salario_base: 3500, role: 'rh', nivel_permissao: 4 },
  { nome: 'Atendente', salario_base: 1800, role: 'atendente', nivel_permissao: 3 },
  { nome: 'Caixa', salario_base: 2000, role: 'caixa', nivel_permissao: 3 },
  { nome: 'Vendedor', salario_base: 2000, role: 'vendedor', nivel_permissao: 3 },
  { nome: 'Produtor', salario_base: 2200, role: 'producao', nivel_permissao: 2 }
];
const cadastrosEmpresaPorIp = new Map();
function cadastroEmpresaPermitido(req) {
  const ip = String(req.ip || (req.headers && req.headers['x-forwarded-for']) || 'sem-ip').split(',')[0].trim();
  const agoraMs = Date.now();
  const recentes = (cadastrosEmpresaPorIp.get(ip) || []).filter(t => agoraMs - t < 3600000);
  if (recentes.length >= 5) { cadastrosEmpresaPorIp.set(ip, recentes); return false; }
  recentes.push(agoraMs);
  cadastrosEmpresaPorIp.set(ip, recentes);
  return true;
}
app.post('/api/cadastro-empresa', async (req, res) => {
  const b = req.body || {};
  const nomeEmpresa = String(b.nome_empresa || '').trim().slice(0, 200);
  const nomeAdm = String(b.nome_adm || '').trim().slice(0, 200);
  const email = String(b.email || '').trim().slice(0, 120);
  const matricula = String(b.matricula || '').trim();
  const senha = typeof b.senha === 'string' ? b.senha : '';
  const cnpj = String(b.cnpj || '').replace(/\D/g, '');
  if (!cadastroEmpresaPermitido(req)) {
    return res.status(429).json({ sucesso: false, erro: 'Muitos cadastros a partir deste endereço. Aguarde uma hora e tente novamente.' });
  }
  if (nomeEmpresa.length < 2) return res.status(400).json({ sucesso: false, erro: 'Informe o nome da empresa.' });
  if (nomeAdm.length < 2) return res.status(400).json({ sucesso: false, erro: 'Informe o nome do responsável (administrador).' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ sucesso: false, erro: 'Informe um e-mail válido.' });
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(matricula)) return res.status(400).json({ sucesso: false, erro: 'A matrícula do administrador precisa ter de 3 a 30 caracteres (letras, números, ponto, hífen ou sublinhado).' });
  if (senha.length < 8) return res.status(400).json({ sucesso: false, erro: 'A senha precisa ter no mínimo 8 caracteres.' });
  if (cnpj && cnpj.length !== 14) return res.status(400).json({ sucesso: false, erro: 'CNPJ inválido — precisa ter 14 dígitos ou ficar em branco.' });
  DB.empresas = DB.empresas || [];
  DB.unidades = DB.unidades || [];
  DB.cargos = DB.cargos || [];
  DB.funcionarios = DB.funcionarios || [];
  // Matrícula única entre TODAS as empresas nesta fase (ver comentário acima).
  const matriculaEmUso = DB.funcionarios.some(f => String((f && f.matricula) || '').trim().toLowerCase() === matricula.toLowerCase());
  if (matriculaEmUso) {
    return res.status(409).json({ sucesso: false, erro: 'Esta matrícula já está em uso. Escolha outra matrícula para o administrador.' });
  }
  if (cnpj && DB.empresas.some(e => String((e && e.cnpj) || '').replace(/\D/g, '') === cnpj)) {
    return res.status(409).json({ sucesso: false, erro: 'Já existe uma empresa cadastrada com este CNPJ.' });
  }
  const trial = new Date(hoje() + 'T12:00:00Z');
  trial.setUTCDate(trial.getUTCDate() + assinatura.TRIAL_DIAS);
  const trialAte = trial.toISOString().slice(0, 10);
  // Plano escolhido já no cadastro (opcional): o trial de 30 dias vale
  // igual; o plano escolhido passa a valer nos limites e no primeiro
  // pagamento. Sem escolha, plano 'trial' (testa tudo, escolhe depois).
  const planoEscolhido = assinatura.normalizarPlano(b.plano);
  const empresa = {
    id: Math.max(2, nextId('empresas')),
    nome: nomeEmpresa,
    razao_social: nomeEmpresa,
    cnpj: cnpj || null,
    segmento: null,
    plano: planoEscolhido || 'trial',
    trial_ate: trialAte,
    status: 'ativa',
    criado_em: agora()
  };
  DB.empresas.push(empresa);
  const unidade = {
    id: nextId('unidades'),
    nome: 'Matriz',
    tipo: 'matriz',
    e_matriz: true,
    empresa_id: empresa.id,
    criado_em: agora()
  };
  DB.unidades.push(unidade);
  const cargosNovos = [];
  for (const padrao of CARGOS_PADRAO_EMPRESA) {
    const cargo = {
      id: nextId('cargos'),
      nome: padrao.nome,
      salario_base: padrao.salario_base,
      role: padrao.role,
      nivel_permissao: padrao.nivel_permissao,
      descricao: '',
      ativo: true,
      empresa_id: empresa.id,
      criado_em: agora(),
      atualizado_em: agora()
    };
    cargosNovos.push(cargo);
    DB.cargos.push(cargo);
  }
  const adm = {
    id: nextId('funcionarios'),
    matricula,
    nome: nomeAdm,
    cargo: 'Administrador',
    unidade_id: unidade.id,
    unidade_tipo: 'matriz',
    role: 'admin',
    nivel_permissao: 6,
    salario_base: 6000,
    // Colunas NOT NULL com default em public.funcionarios: no upsert em
    // lote, chave ausente numa linha vira NULL explícito e derruba a
    // gravação da tabela inteira (a empresa nova sumia no restart).
    salario: 6000,
    dependentes: 0,
    plano_saude: 0,
    vale_transporte: 0,
    jornada_diaria: 8,
    email,
    senha_hash: hashSenha(senha),
    deve_trocar_senha: false,
    status: 'ATIVO',
    data_admissao: hoje(),
    empresa_id: empresa.id
  };
  DB.funcionarios.push(adm);
  // Persistência DIRETA e aguardada: o saveDB grava a tabela inteira
  // numa fila assíncrona e falha em silêncio (a empresa nova sumia no
  // restart — 11/12/2026, duas vezes). Aqui as 4 gravações são
  // confirmadas no banco antes do 201; se alguma falhar, desfaz a
  // memória e devolve erro, em vez de fingir sucesso.
  if (USAR_SUPABASE) {
    const gravacoes = [
      ['empresas', [empresa]],
      ['unidades', [unidade]],
      ['cargos', cargosNovos],
      ['funcionarios', normalizarFuncionariosParaUpsert([adm])]
    ];
    for (const [tabela, linhas] of gravacoes) {
      const { error } = await supabase.from(tabela).upsert(linhas, { onConflict: 'id' });
      if (error) {
        console.error(`[CADASTRO-EMPRESA] Falha ao gravar ${tabela}:`, error.message);
        DB.empresas = DB.empresas.filter(e => e.id !== empresa.id);
        DB.unidades = DB.unidades.filter(u => u.id !== unidade.id);
        DB.cargos = DB.cargos.filter(c => c.empresa_id !== empresa.id);
        DB.funcionarios = DB.funcionarios.filter(f => f.id !== adm.id);
        return res.status(500).json({ sucesso: false, erro: `Não foi possível gravar a conta no banco de dados (${tabela}: ${error.message}). Tente novamente em alguns minutos.` });
      }
    }
  }
  // Estado inicial da assinatura (trial ligado ao plano escolhido).
  // Se esta gravação falhar, a conta continua válida: plano/trial já
  // estão na linha da empresa e o estado é derivado deles.
  try {
    await gravarAssinatura(empresa, {
      plano: planoEscolhido, vencimento: null, isenta: false, isenta_motivo: null,
      pagamentos: [], eventos: []
    }, matricula, { tipo: 'trial_iniciado', trial_ate: trialAte, plano: planoEscolhido });
  } catch (e) {
    console.error('[CADASTRO-EMPRESA] estado inicial da assinatura não gravado (conta criada mesmo assim):', e.message);
  }
  saveDB();
  console.log('[CADASTRO-EMPRESA] Nova empresa', empresa.id, nomeEmpresa, 'ADM', matricula, 'trial até', trialAte);
  return res.status(201).json({
    sucesso: true,
    empresa: { id: empresa.id, nome: empresa.nome, plano: empresa.plano, trial_ate: empresa.trial_ate },
    assinatura: resumoAssinatura(empresa, adm),
    matricula: adm.matricula,
    mensagem: 'Conta criada! Você tem 30 dias grátis. Entre com a matrícula e a senha que você cadastrou.'
  });
});

// Validação real da senha de confirmação (o front chamava este endpoint,
// que não existia — toda confirmação passava sem validar e o erro só
// aparecia depois, na gravação). Usado por confirmarComSenha().
app.post('/api/validar-senha', (req, res) => {
  const senha = String(req.body.senha_usuario || req.body.senha || '');
  const sessao = usuarioPorToken(req);
  const matricula = String(req.body.matricula || (sessao && (sessao.matricula || '')) || '').trim();
  if (!senha || !matricula) return res.json({ sucesso: false, erro: 'Informe a matrícula e a senha.' });
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f && String(f.matricula || '').trim().toLowerCase() === matricula.toLowerCase() && f.status !== 'INATIVO');
  if (!func) return res.json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  if (!verificarSenha(func.senha_hash, senha)) return res.json({ sucesso: false, erro: 'Senha incorreta.' });
  res.json({ sucesso: true });
});

// Multinegócio: o contador de bloqueio é por (matrícula, empresa) — errar a
// senha na empresa 2 não bloqueia a mesma matrícula na Assados. A mesma
// matrícula pode existir em empresas diferentes; quem identifica a empresa
// é a senha que confere (ver loginSeguro). Linha legada sem empresa_id
// conta como empresa 1.
function espelharSegurancaLogin(estado) {
  DB.login_security = DB.login_security || [];
  const empresa = Number(estado.empresa_id) || EMPRESA_PADRAO;
  const idx = DB.login_security.findIndex(x => x.matricula === estado.matricula && Number(x.empresa_id || EMPRESA_PADRAO) === empresa);
  if (idx >= 0) DB.login_security[idx] = estado; else DB.login_security.push(estado);
  return estado;
}
async function obterSegurancasLogin(matricula, empresas) {
  const listaEmpresas = [...new Set((empresas && empresas.length ? empresas : [EMPRESA_PADRAO]).map(e => Number(e) || EMPRESA_PADRAO))];
  const mapa = new Map();
  if (!USAR_SUPABASE) {
    DB.login_security = DB.login_security || [];
    for (const empresa of listaEmpresas) {
      let estado = DB.login_security.find(x => x.matricula === matricula && Number(x.empresa_id || EMPRESA_PADRAO) === empresa);
      if (!estado) { estado = { matricula, empresa_id: empresa, tentativas: 0, bloqueado_ate: null }; DB.login_security.push(estado); }
      mapa.set(empresa, estado);
    }
    return mapa;
  }
  const { data, error } = await supabase.from('login_security').select('*').eq('matricula', matricula);
  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01' || /login_security.*(not found|does not exist|schema cache)/i.test(error.message || '')) {
      throw new Error('Tabela public.login_security ausente. Execute sql/02-seguranca-backups.sql no SQL Editor do Supabase.');
    }
    throw error;
  }
  const linhas = data || [];
  for (const empresa of listaEmpresas) {
    const estado = linhas.find(x => Number(x.empresa_id || EMPRESA_PADRAO) === empresa)
      || { matricula, empresa_id: empresa, tentativas: 0, bloqueado_ate: null };
    mapa.set(empresa, espelharSegurancaLogin(estado));
  }
  return mapa;
}

async function guardarSegurancaLogin(estado) {
  estado.empresa_id = Number(estado.empresa_id) || EMPRESA_PADRAO;
  estado.atualizado_em = agora();
  espelharSegurancaLogin(estado);
  if (!USAR_SUPABASE) { saveDB(); return; }
  const { error } = await upsertComFallback('login_security', estado, CHAVE_CONFLITO.login_security, CHAVE_CONFLITO_LEGADO.login_security);
  if (error) throw error;
}



// ===== VERIFICAÇÃO EM 2 ETAPAS (2FA) =====
// Cada usuário/ADM ativa na própria conta (tela Verificação em 2
// etapas): app autenticador (TOTP) como principal, código por e-mail
// só quando há SMTP configurado no servidor (sem SMTP a opção aparece
// indisponível com o motivo — nunca finge envio) e códigos de
// recuperação de uso único mostrados uma vez e guardados só como hash.
// Com 2FA ativa, a senha correta NÃO cria sessão: nasce um desafio
// pendente (5 min, 5 tentativas, bloqueio temporário de 15 min ao
// estourar) e a sessão só existe depois do código certo. O desafio
// não é sessão e não abre nenhuma rota autenticada.
// O ADM pode exigir 2FA dos funcionários da empresa com prazo: antes
// do prazo é aviso na tela; depois, quem não ativou fica restrito à
// tela de ativação (portão acima) até ativar — sempre com caminho.
// Sem exigência e sem ativação, o login é exatamente o de antes
// (Casa de Assados inclusive). Regras puras em dois-fatores.js.
//
// Armazenamento: configuracoes_sistema, chave `dois_fatores_estado`
// (JSON por empresa) — persiste, sobrevive a restart, sem migração.
// O segredo TOTP fica cifrado (AES-256-GCM; material do ambiente:
// DOIS_FATORES_CHAVE dedicada ou, na falta, a chave do Supabase que já
// é segredo do servidor). Mutações passam por fila por empresa com
// upsert aguardado e rollback, padrão conector/ponte/assinatura.
function materialCifraDoisFatores() {
  return process.env.DOIS_FATORES_CHAVE || process.env.SUPABASE_KEY || '';
}
const cacheEstadoDoisFatores = new Map(); // empresaId -> { bruto, estado } (só leitura)
function lerEstadoDoisFatores(empresaId) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  const bruto = configSistema('dois_fatores_estado', id);
  const cache = cacheEstadoDoisFatores.get(id);
  if (cache && cache.bruto === bruto) return cache.estado;
  let estado;
  try { estado = doisFatores.normalizarEstado(bruto ? JSON.parse(bruto) : null); }
  catch (e) { estado = doisFatores.estadoPadrao(); }
  cacheEstadoDoisFatores.set(id, { bruto, estado });
  return estado;
}
async function gravarEstadoDoisFatores(empresaId, estado) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  const anterior = configSistema('dois_fatores_estado', id);
  const valor = JSON.stringify(estado);
  try {
    if (USAR_SUPABASE) {
      const { error } = await upsertConfigSistema('dois_fatores_estado', valor, id);
      if (error) throw error;
    }
  } catch (e) {
    if (anterior === null || anterior === undefined) {
      DB.configuracoes_sistema = (DB.configuracoes_sistema || [])
        .filter(r => !(String(r.chave || '') === 'dois_fatores_estado'
          && Number(r.empresa_id || EMPRESA_PADRAO) === id));
    } else {
      salvarConfigSistema('dois_fatores_estado', anterior, id);
    }
    cacheEstadoDoisFatores.delete(id);
    throw e;
  }
  salvarConfigSistema('dois_fatores_estado', valor, id);
  cacheEstadoDoisFatores.delete(id);
  if (!USAR_SUPABASE) saveDB(['configuracoes_sistema']);
}
const filasDoisFatores = new Map();
function mutarEstadoDoisFatores(empresaId, fn) {
  const id = Number(empresaId) || EMPRESA_PADRAO;
  const anterior = filasDoisFatores.get(id) || Promise.resolve();
  const execucao = anterior.then(async () => {
    // Estado fresco fora do cache: a mutação nunca mexe no objeto que
    // o portão/status estão lendo.
    let fresco;
    try {
      const bruto = configSistema('dois_fatores_estado', id);
      fresco = doisFatores.normalizarEstado(bruto ? JSON.parse(bruto) : null);
    } catch (e) { fresco = doisFatores.estadoPadrao(); }
    const resultado = fn(fresco);
    if (resultado && resultado.estado) await gravarEstadoDoisFatores(id, resultado.estado);
    return resultado;
  });
  filasDoisFatores.set(id, execucao.catch(() => {}));
  return execucao;
}
function atorDoisFatores(f) {
  return {
    id: f && f.id !== undefined ? String(f.id) : null,
    matricula: (f && f.matricula) || null,
    nome: (f && f.nome) || null
  };
}
// E-mail como segundo fator só existe com SMTP de verdade no servidor
// e e-mail cadastrado do funcionário. Sem isso: indisponível + motivo.
function emailDoisFatoresDe(f) {
  const email = String((f && f.email) || '').trim();
  if (!transporter) {
    return {
      disponivel: false,
      email_mascarado: email ? doisFatores.mascararEmail(email) : null,
      motivo: 'Código por e-mail indisponível: o servidor não tem SMTP configurado (SMTP_HOST, SMTP_USER e SMTP_PASS). Use o app autenticador ou um código de recuperação.'
    };
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return {
      disponivel: false,
      email_mascarado: null,
      motivo: 'Código por e-mail indisponível: seu cadastro não tem e-mail válido. Peça ao administrador para cadastrar seu e-mail, ou use o app autenticador/código de recuperação.'
    };
  }
  return { disponivel: true, email_mascarado: doisFatores.mascararEmail(email), motivo: null };
}
function statusDoisFatoresDe(f) {
  const empresaId = empresaIdDe(f);
  const estado = lerEstadoDoisFatores(empresaId);
  const registro = doisFatores.registroDe(estado, f && f.id);
  const exigencia = doisFatores.situacaoExigencia(estado);
  const ativo = !!(registro && registro.ativo);
  return {
    ativo,
    ativado_em: ativo ? registro.ativado_em : null,
    recuperacao_restantes: ativo ? registro.recuperacao_hashes.length : 0,
    email: emailDoisFatoresDe(f),
    exigencia,
    pendente_ativacao: exigencia.exigido && exigencia.prazo_vencido && !ativo,
    aviso_ativacao: exigencia.exigido && !ativo
  };
}
// Portão da exigência (middleware acima): devolve a situação quando o
// usuário está sob exigência vencida e ainda não ativou.
function pendenciaAtivacaoDoisFatores(usuario) {
  if (!usuario || usuario.id === undefined) return null;
  const estado = lerEstadoDoisFatores(empresaIdDe(usuario));
  const registro = doisFatores.registroDe(estado, usuario.id);
  if (registro && registro.ativo) return null;
  const exigencia = doisFatores.situacaoExigencia(estado);
  return (exigencia.exigido && exigencia.prazo_vencido) ? exigencia : null;
}
function funcionarioDaSessaoDoisFatores(req, res) {
  if (req.usuario && (req.usuario.tipo_usuario === 'diretoria' || req.usuario.tipo_sessao === 'diretoria')) {
    res.status(403).json({ sucesso: false, erro: 'A verificação em 2 etapas é da conta de funcionário/ADM da empresa; a diretoria de grupo não usa esta tela.' });
    return null;
  }
  const empresaId = empresaIdDe(req);
  const f = (DB.funcionarios || []).find(x => String(x.id) === String(req.usuario && req.usuario.id)
    && Number(x.empresa_id || EMPRESA_PADRAO) === empresaId
    && String(x.status || '').toUpperCase() !== 'INATIVO');
  if (!f) {
    res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada. Faça login novamente.' });
    return null;
  }
  return f;
}
function senhaConfereDoisFatores(req, f, res) {
  const senha = String((req.body || {}).senha || '');
  if (!senha || !verificarSenha(f.senha_hash, senha)) {
    res.status(401).json({ sucesso: false, erro: 'Senha incorreta — nada foi alterado.' });
    return false;
  }
  return true;
}
// Revoga as sessões de um funcionário (reset pelo ADM): quem estava
// dentro com a conta resetada precisa entrar de novo, já sem 2FA.
function revogarSessoesFuncionario(f) {
  const empresaId = empresaIdDe(f);
  for (const [token, sessao] of SESSOES) {
    if (sessao && String(sessao.funcionario_id) === String(f.id)
      && Number(sessao.empresa_id || EMPRESA_PADRAO) === empresaId) SESSOES.delete(token);
  }
  try {
    if (Array.isArray(DB.sessoes)) {
      DB.sessoes = DB.sessoes.filter(s => !(String(s.funcionario_id) === String(f.id)
        && Number(s.empresa_id || EMPRESA_PADRAO) === empresaId));
    }
    if (USAR_SUPABASE) {
      supabase.from('sessoes').delete().eq('funcionario_id', f.id).eq('empresa_id', empresaId)
        .then(({ error }) => { if (error) console.error('Não foi possível revogar sessões do funcionário:', error.message); })
        .catch(e => console.error('Não foi possível revogar sessões do funcionário:', e.message));
    } else saveDB();
  } catch (e) { console.error('Não foi possível revogar sessões do funcionário:', e.message); }
}

// Desafio pendente de login (memória, 5 min): NÃO é sessão, não abre
// rota autenticada nenhuma e expira sozinho. Restart apaga os desafios
// (a pessoa só digita matrícula e senha de novo).
const DESAFIOS_DOIS_FATORES = new Map();
const limpezaDesafiosDoisFatores = setInterval(() => {
  const agoraMs = Date.now();
  for (const [token, desafio] of DESAFIOS_DOIS_FATORES) {
    if (!desafio || desafio.expira_em <= agoraMs) DESAFIOS_DOIS_FATORES.delete(token);
  }
}, 60 * 1000);
if (typeof limpezaDesafiosDoisFatores.unref === 'function') limpezaDesafiosDoisFatores.unref();
function criarDesafioDoisFatores(f) {
  const token = '2fa-' + crypto.randomBytes(32).toString('hex');
  const desafio = {
    funcionario_id: f.id,
    empresa_id: empresaIdDe(f),
    matricula: f.matricula || null,
    expira_em: Date.now() + doisFatores.DESAFIO_TTL_MS,
    tentativas: 0,
    email: null, // { hash, expira_em }
    email_envios: 0,
    email_ultimo_envio: 0
  };
  DESAFIOS_DOIS_FATORES.set(token, desafio);
  return { token, desafio };
}
function desafioValidoDoisFatores(token) {
  const desafio = DESAFIOS_DOIS_FATORES.get(String(token || ''));
  if (!desafio) return null;
  if (desafio.expira_em <= Date.now()) {
    DESAFIOS_DOIS_FATORES.delete(String(token));
    return null;
  }
  return desafio;
}
function funcionarioDoDesafioDoisFatores(desafio) {
  return (DB.funcionarios || []).find(x => String(x.id) === String(desafio.funcionario_id)
    && Number(x.empresa_id || EMPRESA_PADRAO) === Number(desafio.empresa_id)
    && String(x.status || '').toUpperCase() !== 'INATIVO') || null;
}

// Fim do login do funcionário (sessão + resposta), compartilhado entre
// o login sem 2FA e a conclusão da 2ª etapa.
async function concluirLoginFuncionario(req, res, f, extraDoisFatores) {
  const { senha_hash, ...usuario } = f;
  // Token aleatório com expiração registrada no servidor (revogável no logout).
  const token = await criarSessao(f, req);
  const seguro = req.secure || String(req.get('x-forwarded-proto') || '').toLowerCase() === 'https';
  res.cookie('assados_session', token, { httpOnly: true, sameSite: 'lax', secure: seguro, path: '/', maxAge: SESSAO_TTL_MS });
  // Multinegócio fase 2: informa plano/trial da empresa do funcionário.
  // NÃO bloqueia login por trial vencido nesta fase (bloqueio suave e
  // limites de plano são a fase de planos/cobrança).
  const empresaDoFuncionario = (DB.empresas || []).find(e => Number(e && e.id) === empresaIdDe(f)) || null;
  let diasRestantesTrial = null;
  if (empresaDoFuncionario && empresaDoFuncionario.trial_ate) {
    const fim = new Date(String(empresaDoFuncionario.trial_ate).slice(0, 10) + 'T12:00:00Z');
    const hojeData = new Date(hoje() + 'T12:00:00Z');
    if (!Number.isNaN(fim.getTime())) diasRestantesTrial = Math.round((fim - hojeData) / 86400000);
  }
  return res.json({
    sucesso: true,
    token,
    expira_em: new Date(Date.now() + SESSAO_TTL_MS).toISOString(),
    usuario,
    deve_trocar_senha: !!f.deve_trocar_senha,
    unidade: daEmpresa(f, DB.unidades || []).find(u => u.id === f.unidade_id),
    empresa: empresaDoFuncionario ? {
      id: empresaDoFuncionario.id,
      nome: empresaDoFuncionario.nome || '',
      plano: empresaDoFuncionario.plano || '',
      status: empresaDoFuncionario.status || '',
      trial_ate: empresaDoFuncionario.trial_ate || null,
      dias_restantes_trial: diasRestantesTrial
    } : null,
    // Cobrança (item 6): situação da assinatura já no login. O login
    // em si nunca é barrado por assinatura — quem decide é o portão
    // por modo (aviso não bloqueia; total deixa o ADM restrito para
    // pagar e o usuário comum recebe 402 nas APIs).
    assinatura: resumoAssinatura(empresaDoFuncionario || empresaAssinaturaDe(empresaIdDe(f)), f),
    plataforma_admin: ehPlataformaAdmin(f),
    dois_fatores: { ...statusDoisFatoresDe(f), ...(extraDoisFatores || {}) }
  });
}

// Código errado/expirado/reusado: conta tentativa, audita e, ao
// estourar o limite, destrói o desafio e bloqueia a 2ª etapa por
// 15 minutos (a senha sozinha continua não abrindo sessão nenhuma).
async function falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, detalhe, mensagem) {
  desafio.tentativas += 1;
  const estourou = desafio.tentativas >= doisFatores.TENTATIVAS_MAX;
  const bloqueadoAte = new Date(Date.now() + doisFatores.BLOQUEIO_MS).toISOString();
  try {
    await mutarEstadoDoisFatores(desafio.empresa_id, (estado) => {
      const registro = doisFatores.registroDe(estado, f.id);
      if (registro && estourou) registro.bloqueado_ate = bloqueadoAte;
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'falha_codigo', por: atorDoisFatores(f), detalhe
      });
      if (estourou) {
        doisFatores.registrarAuditoria(estado, {
          em: agora(), acao: 'bloqueio_temporario', por: atorDoisFatores(f),
          detalhe: 'limite de tentativas da 2ª etapa'
        });
      }
      return { estado };
    });
  } catch (e) { console.error('[dois-fatores] falha ao auditar código errado:', e.message); }
  if (estourou) {
    DESAFIOS_DOIS_FATORES.delete(String(tokenDesafio));
    return res.status(423).json({
      sucesso: false, bloqueado: true,
      erro: 'Muitas tentativas de código. A verificação em 2 etapas ficou bloqueada por 15 minutos; depois entre de novo com matrícula e senha.'
    });
  }
  const restantes = doisFatores.TENTATIVAS_MAX - desafio.tentativas;
  return res.status(401).json({
    sucesso: false, tentativas_restantes: restantes,
    erro: (mensagem || 'Código inválido.') + ' Restam ' + restantes + ' tentativa(s).'
  });
}

// 2ª etapa do login: confere TOTP, código de e-mail ou código de
// recuperação do desafio pendente. Só aqui a sessão nasce.
app.post('/api/login/dois-fatores', async (req, res) => {
  const tokenDesafio = String((req.body || {}).desafio || '');
  const codigo = String((req.body || {}).codigo || '').trim();
  const metodo = String((req.body || {}).metodo || '').trim().toLowerCase();
  const desafio = desafioValidoDoisFatores(tokenDesafio);
  if (!desafio) {
    return res.status(401).json({ sucesso: false, desafio_expirado: true, erro: 'A verificação expirou ou já foi concluída. Entre de novo com matrícula e senha.' });
  }
  if (!codigo) return res.status(400).json({ sucesso: false, erro: 'Informe o código de verificação.' });
  const f = funcionarioDoDesafioDoisFatores(desafio);
  const estado = lerEstadoDoisFatores(desafio.empresa_id);
  const registro = f ? doisFatores.registroDe(estado, f.id) : null;
  if (!f || !registro || !registro.ativo) {
    DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
    return res.status(401).json({ sucesso: false, desafio_expirado: true, erro: 'A verificação não vale mais. Entre de novo com matrícula e senha.' });
  }
  if (doisFatores.bloqueadoAteMs(registro) > Date.now()) {
    DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
    const minutos = Math.ceil((doisFatores.bloqueadoAteMs(registro) - Date.now()) / 60000);
    return res.status(423).json({ sucesso: false, bloqueado: true, erro: 'Verificação em 2 etapas temporariamente bloqueada após tentativas inválidas. Tente novamente em aproximadamente ' + minutos + ' minuto(s).' });
  }
  const segredo = doisFatores.decifrarSegredo(registro.segredo_cifrado, materialCifraDoisFatores());
  if (!segredo) {
    // Chave de cifra trocada/ausente: não tranca em silêncio nem abre
    // sem código — erro claro para o ADM reconfigurar/resetar.
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível validar o código agora (configuração de segurança do servidor). Contate o administrador da empresa.' });
  }
  const querRecuperacao = metodo === 'recuperacao' || doisFatores.pareceCodigoRecuperacao(codigo);
  const querEmail = metodo === 'email';
  if (querEmail && !desafio.email) {
    return res.status(400).json({ sucesso: false, erro: 'Peça primeiro o código por e-mail no botão da tela de login.' });
  }
  // TOTP (principal): janela ±1, reuso do mesmo código recusado.
  if (!querRecuperacao && !querEmail) {
    const confere = doisFatores.verificarTotp(segredo, codigo);
    if (confere.ok && confere.contador > registro.ultimo_contador) {
      DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
      try {
        await mutarEstadoDoisFatores(desafio.empresa_id, (estadoAtual) => {
          const reg = doisFatores.registroDe(estadoAtual, f.id);
          if (reg) { reg.ultimo_contador = confere.contador; reg.bloqueado_ate = null; }
          return { estado: estadoAtual };
        });
      } catch (e) { console.error('[dois-fatores] falha ao registrar contador TOTP:', e.message); }
      return concluirLoginFuncionario(req, res, f);
    }
    if (confere.ok) {
      return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'codigo_totp_reusado',
        'Este código já foi usado. Aguarde o próximo código do aplicativo.');
    }
    // 6 dígitos também pode ser o código de e-mail já enviado.
    if (desafio.email && desafio.email.expira_em > Date.now()
      && doisFatores.conferirCodigoEmail(desafio.email.hash, codigo)) {
      DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
      try {
        await mutarEstadoDoisFatores(desafio.empresa_id, (estadoAtual) => {
          const reg = doisFatores.registroDe(estadoAtual, f.id);
          if (reg) reg.bloqueado_ate = null;
          doisFatores.registrarAuditoria(estadoAtual, {
            em: agora(), acao: 'codigo_email_usado', por: atorDoisFatores(f)
          });
          return { estado: estadoAtual };
        });
      } catch (e) { console.error('[dois-fatores] falha ao auditar código de e-mail:', e.message); }
      return concluirLoginFuncionario(req, res, f);
    }
    return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'codigo_invalido', 'Código inválido ou expirado.');
  }
  if (querEmail) {
    if (desafio.email.expira_em <= Date.now()) {
      desafio.email = null;
      return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'codigo_email_expirado',
        'O código de e-mail expirou. Peça um novo.');
    }
    if (!doisFatores.conferirCodigoEmail(desafio.email.hash, codigo)) {
      return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'codigo_email_invalido',
        'Código de e-mail inválido.');
    }
    DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
    try {
      await mutarEstadoDoisFatores(desafio.empresa_id, (estadoAtual) => {
        const reg = doisFatores.registroDe(estadoAtual, f.id);
        if (reg) reg.bloqueado_ate = null;
        doisFatores.registrarAuditoria(estadoAtual, {
          em: agora(), acao: 'codigo_email_usado', por: atorDoisFatores(f)
        });
        return { estado: estadoAtual };
      });
    } catch (e) { console.error('[dois-fatores] falha ao auditar código de e-mail:', e.message); }
    return concluirLoginFuncionario(req, res, f);
  }
  // Código de recuperação: uso único (sai da lista ao ser usado).
  const indice = doisFatores.conferirRecuperacao(registro.recuperacao_hashes, codigo);
  if (indice < 0) {
    return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'recuperacao_invalida',
      'Código de recuperação inválido ou já usado.');
  }
  let restantes = 0;
  try {
    const resultado = await mutarEstadoDoisFatores(desafio.empresa_id, (estadoAtual) => {
      const reg = doisFatores.registroDe(estadoAtual, f.id);
      const idx = reg ? doisFatores.conferirRecuperacao(reg.recuperacao_hashes, codigo) : -1;
      if (!reg || idx < 0) return { estado: null, usado: false };
      reg.recuperacao_hashes.splice(idx, 1);
      reg.bloqueado_ate = null;
      doisFatores.registrarAuditoria(estadoAtual, {
        em: agora(), acao: 'recuperacao_usada', por: atorDoisFatores(f),
        detalhe: 'restam ' + reg.recuperacao_hashes.length + ' código(s) de recuperação'
      });
      return { estado: estadoAtual, usado: true, restantes: reg.recuperacao_hashes.length };
    });
    if (!resultado.usado) {
      return falhaDesafioDoisFatores(res, tokenDesafio, desafio, f, 'recuperacao_invalida',
        'Código de recuperação inválido ou já usado.');
    }
    restantes = resultado.restantes;
  } catch (e) {
    console.error('[dois-fatores] falha ao consumir código de recuperação:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível confirmar o código agora. Tente novamente em alguns segundos.' });
  }
  DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
  return concluirLoginFuncionario(req, res, f, { recuperacao_restantes: restantes, usou_recuperacao: true });
});

// Pedir código por e-mail dentro do desafio. Sem SMTP (ou sem e-mail
// cadastrado) responde indisponível com o motivo — nada é "enviado".
app.post('/api/login/dois-fatores/email', async (req, res) => {
  const tokenDesafio = String((req.body || {}).desafio || '');
  const desafio = desafioValidoDoisFatores(tokenDesafio);
  if (!desafio) {
    return res.status(401).json({ sucesso: false, desafio_expirado: true, erro: 'A verificação expirou ou já foi concluída. Entre de novo com matrícula e senha.' });
  }
  const f = funcionarioDoDesafioDoisFatores(desafio);
  if (!f) {
    DESAFIOS_DOIS_FATORES.delete(tokenDesafio);
    return res.status(401).json({ sucesso: false, desafio_expirado: true, erro: 'A verificação não vale mais. Entre de novo com matrícula e senha.' });
  }
  const emailInfo = emailDoisFatoresDe(f);
  if (!emailInfo.disponivel) {
    return res.status(400).json({ sucesso: false, email_disponivel: false, erro: emailInfo.motivo });
  }
  if (desafio.email_envios >= 3) {
    return res.status(429).json({ sucesso: false, erro: 'Limite de envios do código por e-mail nesta verificação. Use o app autenticador ou um código de recuperação.' });
  }
  if (Date.now() - desafio.email_ultimo_envio < 60000) {
    return res.status(429).json({ sucesso: false, erro: 'Aguarde um minuto para pedir outro código por e-mail.' });
  }
  const codigo = doisFatores.gerarCodigoEmail();
  desafio.email = {
    hash: doisFatores.hashCodigoEmail(codigo),
    expira_em: Date.now() + doisFatores.EMAIL_CODIGO_TTL_MS
  };
  desafio.email_envios += 1;
  desafio.email_ultimo_envio = Date.now();
  try {
    await transporter.sendMail({
      from: SMTP_USER,
      to: String(f.email).trim(),
      subject: 'Seu código de verificação do LcA-ERP',
      text: 'Seu código de verificação em 2 etapas do LcA-ERP é: ' + codigo
        + '\nEle vale por 10 minutos e só pode ser usado uma vez.'
        + '\nSe você não tentou entrar agora, ignore este e-mail e avise o administrador da empresa.'
    });
  } catch (e) {
    desafio.email = null;
    console.error('[dois-fatores] falha ao enviar código por e-mail:', e.message);
    return res.status(502).json({ sucesso: false, erro: 'Não foi possível enviar o código por e-mail agora. Use o app autenticador ou um código de recuperação.' });
  }
  try {
    await mutarEstadoDoisFatores(desafio.empresa_id, (estado) => {
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'codigo_email_enviado', por: atorDoisFatores(f)
      });
      return { estado };
    });
  } catch (e) { console.error('[dois-fatores] falha ao auditar envio de e-mail:', e.message); }
  return res.json({
    sucesso: true,
    email_disponivel: true,
    email_mascarado: emailInfo.email_mascarado,
    mensagem: 'Código enviado para ' + emailInfo.email_mascarado + '. Ele vale por 10 minutos.'
  });
});

// Tela Verificação em 2 etapas: estado da própria conta; ADM vê
// também a lista da empresa, a exigência e a auditoria completa.
app.get('/api/dois-fatores', (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  const empresaId = empresaIdDe(f);
  const estado = lerEstadoDoisFatores(empresaId);
  const ehAdm = ehAdminTotal(f);
  const resposta = {
    sucesso: true,
    eh_adm: ehAdm,
    ...statusDoisFatoresDe(f),
    auditoria: [...estado.auditoria]
      .filter(a => ehAdm || (a.por && a.por.id === String(f.id)) || (a.alvo && a.alvo.id === String(f.id)))
      .reverse()
      .slice(0, 100)
  };
  if (ehAdm) {
    resposta.funcionarios = daEmpresa(empresaId, DB.funcionarios || [])
      .filter(x => x && String(x.status || '').toUpperCase() !== 'INATIVO')
      .slice(0, 500)
      .map(x => {
        const reg = doisFatores.registroDe(estado, x.id);
        return {
          id: String(x.id),
          matricula: x.matricula || null,
          nome: x.nome || null,
          cargo: x.cargo || x.role || null,
          eh_adm: ehAdminTotal(x),
          dois_fatores_ativo: !!(reg && reg.ativo),
          ativado_em: reg && reg.ativo ? reg.ativado_em : null,
          recuperacao_restantes: reg && reg.ativo ? reg.recuperacao_hashes.length : 0,
          bloqueado: !!(reg && doisFatores.bloqueadoAteMs(reg) > Date.now())
        };
      });
  }
  return res.json(resposta);
});

// Iniciar ativação: exige a senha, gera o segredo (guardado cifrado
// como pendente por 15 min) e devolve QR (URI otpauth) + chave manual
// uma única vez. Só ativa depois de confirmar um código do app.
app.post('/api/dois-fatores/iniciar', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  if (!senhaConfereDoisFatores(req, f, res)) return;
  const empresaId = empresaIdDe(f);
  const atual = doisFatores.registroDe(lerEstadoDoisFatores(empresaId), f.id);
  if (atual && atual.ativo) {
    return res.status(409).json({ sucesso: false, erro: 'A verificação em 2 etapas já está ativa nesta conta. Para trocar de aparelho, desative (senha + código atual) e ative de novo.' });
  }
  const material = materialCifraDoisFatores();
  if (!doisFatores.chaveMestra(material)) {
    return res.status(503).json({ sucesso: false, erro: 'Ativação indisponível: o servidor não tem chave de cifra configurada (defina DOIS_FATORES_CHAVE no ambiente). Nada foi ativado.' });
  }
  const segredo = doisFatores.gerarSegredoTotp();
  const cifrado = doisFatores.cifrarSegredo(segredo.base32, material);
  const expiraEm = new Date(Date.now() + doisFatores.PENDENTE_TTL_MS).toISOString();
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      const reg = doisFatores.registroDe(estado, f.id) || {};
      reg.ativo = false;
      reg.pendente = { segredo_cifrado: cifrado, criado_em: agora(), expira_em: expiraEm };
      reg.matricula = f.matricula || null;
      reg.nome = f.nome || null;
      estado.usuarios[String(f.id)] = reg;
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'iniciou_ativacao', por: atorDoisFatores(f)
      });
      return { estado };
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao gravar ativação pendente:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível iniciar a ativação agora. Tente novamente em alguns segundos.' });
  }
  const conta = String(f.matricula || 'usuario') + ' (' + nomePublicoEmpresa(empresaId) + ')';
  return res.json({
    sucesso: true,
    segredo_manual: doisFatores.segredoManualFormatado(segredo.base32),
    otpauth_uri: doisFatores.uriOtpauth({ emissor: 'LcA-ERP', conta, segredoBase32: segredo.base32 }),
    expira_em: expiraEm,
    mensagem: 'Escaneie o QR com o app autenticador (ou digite a chave manual) e confirme com o código de 6 dígitos gerado.'
  });
});

// Confirmar ativação com o primeiro código do app: ativa de verdade e
// mostra os códigos de recuperação uma única vez (só o hash fica).
app.post('/api/dois-fatores/confirmar', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  const codigo = String((req.body || {}).codigo || '').trim();
  const empresaId = empresaIdDe(f);
  const registro = doisFatores.registroDe(lerEstadoDoisFatores(empresaId), f.id);
  if (!registro || !registro.pendente) {
    return res.status(400).json({ sucesso: false, erro: 'Nenhuma ativação em andamento. Comece de novo informando sua senha.' });
  }
  if (registro.pendente.expira_em && new Date(registro.pendente.expira_em).getTime() <= Date.now()) {
    return res.status(400).json({ sucesso: false, erro: 'A ativação em andamento expirou. Comece de novo informando sua senha.' });
  }
  const segredo = doisFatores.decifrarSegredo(registro.pendente.segredo_cifrado, materialCifraDoisFatores());
  const confere = segredo ? doisFatores.verificarTotp(segredo, codigo) : { ok: false };
  if (!confere.ok) {
    try {
      await mutarEstadoDoisFatores(empresaId, (estado) => {
        doisFatores.registrarAuditoria(estado, {
          em: agora(), acao: 'falha_codigo', por: atorDoisFatores(f), detalhe: 'confirmacao_ativacao'
        });
        return { estado };
      });
    } catch (e) { /* auditoria não mascara o erro principal */ }
    return res.status(401).json({ sucesso: false, erro: 'Código inválido. Confira o código atual do app autenticador e tente de novo.' });
  }
  const codigosRecuperacao = doisFatores.gerarCodigosRecuperacao();
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      const reg = doisFatores.registroDe(estado, f.id);
      if (!reg || !reg.pendente) return { estado: null, ativou: false };
      reg.ativo = true;
      reg.segredo_cifrado = reg.pendente.segredo_cifrado;
      reg.pendente = null;
      reg.ativado_em = agora();
      reg.desativado_em = null;
      reg.recuperacao_hashes = codigosRecuperacao.map(c => doisFatores.hashCodigoRecuperacao(c));
      // O código da confirmação não pode ser reusado no próximo login.
      reg.ultimo_contador = confere.contador;
      reg.bloqueado_ate = null;
      reg.matricula = f.matricula || null;
      reg.nome = f.nome || null;
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'ativou', por: atorDoisFatores(f)
      });
      return { estado, ativou: true };
    }).then((resultado) => {
      if (!resultado.ativou) throw new Error('ativacao_sumiu');
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao ativar:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível confirmar a ativação agora. Tente novamente em alguns segundos.' });
  }
  return res.json({
    sucesso: true,
    ...statusDoisFatoresDe(f),
    codigos_recuperacao: codigosRecuperacao,
    mensagem: 'Verificação em 2 etapas ativada. Guarde os códigos de recuperação em lugar seguro: eles aparecem só agora e cada um vale uma vez.'
  });
});

// Desativar exige senha + código atual (app ou recuperação).
app.post('/api/dois-fatores/desativar', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  if (!senhaConfereDoisFatores(req, f, res)) return;
  const codigo = String((req.body || {}).codigo || '').trim();
  const empresaId = empresaIdDe(f);
  const registro = doisFatores.registroDe(lerEstadoDoisFatores(empresaId), f.id);
  if (!registro || !registro.ativo) {
    return res.status(400).json({ sucesso: false, erro: 'A verificação em 2 etapas não está ativa nesta conta.' });
  }
  const segredo = doisFatores.decifrarSegredo(registro.segredo_cifrado, materialCifraDoisFatores());
  const confereTotp = segredo ? doisFatores.verificarTotp(segredo, codigo) : { ok: false };
  const confereRecuperacao = doisFatores.conferirRecuperacao(registro.recuperacao_hashes, codigo) >= 0;
  if (!confereTotp.ok && !confereRecuperacao) {
    try {
      await mutarEstadoDoisFatores(empresaId, (estado) => {
        doisFatores.registrarAuditoria(estado, {
          em: agora(), acao: 'falha_codigo', por: atorDoisFatores(f), detalhe: 'desativacao'
        });
        return { estado };
      });
    } catch (e) { /* auditoria não mascara o erro principal */ }
    return res.status(401).json({ sucesso: false, erro: 'Código atual inválido — nada foi desativado. Informe o código do app autenticador ou um código de recuperação.' });
  }
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      const reg = doisFatores.registroDe(estado, f.id);
      if (reg) {
        reg.ativo = false;
        reg.segredo_cifrado = null;
        reg.pendente = null;
        reg.recuperacao_hashes = [];
        reg.ultimo_contador = -1;
        reg.bloqueado_ate = null;
        reg.desativado_em = agora();
      }
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'desativou', por: atorDoisFatores(f),
        detalhe: confereRecuperacao ? 'com código de recuperação' : null
      });
      return { estado };
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao desativar:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível desativar agora. Tente novamente em alguns segundos.' });
  }
  return res.json({
    sucesso: true,
    ...statusDoisFatoresDe(f),
    mensagem: 'Verificação em 2 etapas desativada nesta conta.'
  });
});

// Gerar códigos de recuperação novos (os antigos param de valer):
// exige senha + código atual do app.
app.post('/api/dois-fatores/recuperacao/regenerar', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  if (!senhaConfereDoisFatores(req, f, res)) return;
  const codigo = String((req.body || {}).codigo || '').trim();
  const empresaId = empresaIdDe(f);
  const registro = doisFatores.registroDe(lerEstadoDoisFatores(empresaId), f.id);
  if (!registro || !registro.ativo) {
    return res.status(400).json({ sucesso: false, erro: 'A verificação em 2 etapas não está ativa nesta conta.' });
  }
  const segredo = doisFatores.decifrarSegredo(registro.segredo_cifrado, materialCifraDoisFatores());
  const confere = segredo ? doisFatores.verificarTotp(segredo, codigo) : { ok: false };
  if (!confere.ok) {
    return res.status(401).json({ sucesso: false, erro: 'Código atual do app inválido — os códigos de recuperação continuam os mesmos.' });
  }
  const codigosRecuperacao = doisFatores.gerarCodigosRecuperacao();
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      const reg = doisFatores.registroDe(estado, f.id);
      if (reg) reg.recuperacao_hashes = codigosRecuperacao.map(c => doisFatores.hashCodigoRecuperacao(c));
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'recuperacao_regenerada', por: atorDoisFatores(f)
      });
      return { estado };
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao regenerar recuperação:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível gerar novos códigos agora. Tente novamente em alguns segundos.' });
  }
  return res.json({
    sucesso: true,
    ...statusDoisFatoresDe(f),
    codigos_recuperacao: codigosRecuperacao,
    mensagem: 'Novos códigos de recuperação gerados (os antigos não valem mais). Guarde-os em lugar seguro: eles aparecem só agora.'
  });
});

// ADM exige (ou deixa de exigir) 2FA dos funcionários da empresa,
// com prazo em dias para ativar. Exige a senha do ADM e audita.
app.post('/api/dois-fatores/exigencia', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  if (!ehAdminTotal(f)) {
    return res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa define a exigência de verificação em 2 etapas.' });
  }
  if (!senhaConfereDoisFatores(req, f, res)) return;
  const exigir = (req.body || {}).exigir === true;
  const prazoBruto = Number((req.body || {}).prazo_dias);
  const prazoDias = Number.isFinite(prazoBruto)
    ? Math.min(doisFatores.PRAZO_EXIGENCIA_MAX_DIAS, Math.max(0, Math.floor(prazoBruto)))
    : 7;
  const empresaId = empresaIdDe(f);
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      estado.exigencia = exigir
        ? { exigir: true, prazo_dias: prazoDias, definido_em: agora(), definido_por: atorDoisFatores(f) }
        : null;
      doisFatores.registrarAuditoria(estado, {
        em: agora(),
        acao: exigir ? 'exigencia_ligada' : 'exigencia_desligada',
        por: atorDoisFatores(f),
        detalhe: exigir ? ('prazo de ' + prazoDias + ' dia(s) para ativar') : null
      });
      return { estado };
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao gravar exigência:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível gravar a exigência agora. Tente novamente em alguns segundos.' });
  }
  const situacao = doisFatores.situacaoExigencia(lerEstadoDoisFatores(empresaId));
  return res.json({
    sucesso: true,
    ...statusDoisFatoresDe(f),
    mensagem: exigir
      ? 'Exigência ligada: os funcionários têm ' + prazoDias + ' dia(s) para ativar a verificação em 2 etapas. Depois do prazo, quem não ativou fica restrito à tela de ativação até ativar.'
      : 'Exigência desligada: ninguém é obrigado a ativar; quem já ativou continua com a 2ª etapa no login.'
  });
});

// ADM reseta a 2FA de um funcionário que perdeu o aparelho/códigos
// (senha do ADM + auditoria + sessões do funcionário revogadas).
// Resetar a si mesmo não vale: o próprio ADM desativa com senha +
// código atual, ou outro ADM reseta.
app.post('/api/dois-fatores/funcionarios/:id/resetar', async (req, res) => {
  const f = funcionarioDaSessaoDoisFatores(req, res);
  if (!f) return;
  if (!ehAdminTotal(f)) {
    return res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa reseta a verificação em 2 etapas de um funcionário.' });
  }
  if (!senhaConfereDoisFatores(req, f, res)) return;
  const empresaId = empresaIdDe(f);
  const alvo = daEmpresa(empresaId, DB.funcionarios || [])
    .find(x => String(x.id) === String(req.params.id));
  if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado nesta empresa.' });
  if (String(alvo.id) === String(f.id)) {
    return res.status(400).json({ sucesso: false, erro: 'Para a sua própria conta, desative com senha + código atual (ou peça a outro administrador para resetar).' });
  }
  try {
    await mutarEstadoDoisFatores(empresaId, (estado) => {
      const reg = doisFatores.registroDe(estado, alvo.id);
      if (reg) {
        reg.ativo = false;
        reg.segredo_cifrado = null;
        reg.pendente = null;
        reg.recuperacao_hashes = [];
        reg.ultimo_contador = -1;
        reg.bloqueado_ate = null;
        reg.desativado_em = agora();
      }
      doisFatores.registrarAuditoria(estado, {
        em: agora(), acao: 'resetou', por: atorDoisFatores(f), alvo: atorDoisFatores(alvo)
      });
      return { estado };
    });
  } catch (e) {
    console.error('[dois-fatores] falha ao resetar funcionário:', e.message);
    return res.status(503).json({ sucesso: false, erro: 'Não foi possível resetar agora. Tente novamente em alguns segundos.' });
  }
  revogarSessoesFuncionario(alvo);
  return res.json({
    sucesso: true,
    mensagem: 'Verificação em 2 etapas de ' + (alvo.nome || alvo.matricula || 'funcionário')
      + ' resetada. As sessões dele foram encerradas; no próximo login ele entra só com a senha e pode ativar de novo.'
  });
});

async function loginSeguro(req, res) {
  // Aceita tanto {matricula, senha} quanto {usuario:{matricula}, senha_usuario}
  const body = req.body || {};
  const matricula = String(body.matricula || body.usuario?.matricula || '').trim();
  const senha = String(body.senha || body.senha_usuario || '').trim();
  
  if (!matricula || !senha || matricula.length > 100 || senha.length > 200) {
    return res.status(400).json({ sucesso: false, erro: 'Informe matrícula e senha.' });
  }

  console.log('[LOGIN] Tentativa matricula:', matricula, 'senha recebida:', senha ? '***' : 'vazia');
  // Multinegócio: a mesma matrícula pode existir em empresas diferentes;
  // entra o funcionário cuja senha confere (sem enfraquecer a verificação).
  const candidatos = (DB.funcionarios || []).filter(x => x.matricula === matricula && x.status !== 'INATIVO'); // login busca em todas as empresas: a empresa vem do funcionário cuja senha confere
  const f = candidatos.find(x => verificarSenha(x.senha_hash, senha)) || null;
  console.log('[LOGIN] Funcionario encontrado?', !!f, f ? f.matricula : 'nenhum');
  // Diretoria de grupo (sql/25): mesma tela de login, login próprio fora
  // das empresas. A matrícula da diretoria nunca coincide com a de um
  // funcionário (validado no cadastro), então não há ambiguidade: ou é
  // funcionário, ou é diretor. Sem a migração, este ramo nem existe.
  const diretoresCandidatos = GRUPOS_MIGRACAO_OK
    ? (DB.grupo_diretores || []).filter(d => d.matricula === matricula && d.ativo !== false && grupoPorId(d.grupo_id) && grupoPorId(d.grupo_id).ativo !== false)
    : [];
  const diretor = !f ? (diretoresCandidatos.find(d => verificarSenha(d.senha_hash, senha)) || null) : null;
  if (diretor) {
    if (diretor.bloqueado_ate && new Date(diretor.bloqueado_ate).getTime() > Date.now()) {
      const minutos = Math.ceil((new Date(diretor.bloqueado_ate).getTime() - Date.now()) / 60000);
      return res.status(423).json({ sucesso: false, bloqueado: true, erro: `Acesso temporariamente bloqueado após tentativas inválidas. Tente novamente em aproximadamente ${minutos} minuto(s) ou contate o diretor do grupo.` });
    }
    diretor.tentativas_login = 0;
    diretor.bloqueado_ate = null;
    diretor.ultimo_login_em = agora();
    try { await persistirDiretor(diretor); } catch (e) { console.error('Falha ao registrar login da diretoria:', e.message); }
    const grupo = grupoPorId(diretor.grupo_id);
    const token = await criarSessaoDiretoria(diretor, req);
    const seguro = req.secure || String(req.get('x-forwarded-proto') || '').toLowerCase() === 'https';
    res.cookie('assados_session', token, { httpOnly: true, sameSite: 'lax', secure: seguro, path: '/', maxAge: SESSAO_TTL_MS });
    return res.json({
      sucesso: true,
      token,
      expira_em: new Date(Date.now() + SESSAO_TTL_MS).toISOString(),
      usuario: usuarioDiretoria(diretor, grupo),
      deve_trocar_senha: !!diretor.deve_trocar_senha,
      unidade: null,
      empresa: null,
      grupo: grupoPublico(grupo, diretor.papel === 'DIRETOR_GRUPO')
    });
  }
  if (!f && diretoresCandidatos.length && !candidatos.length) {
    // Matrícula só da diretoria com senha errada: o contador é do diretor,
    // nunca o login_security de empresa nenhuma.
    let bloqueou = false;
    let restantes = LOGIN_MAX_ATTEMPTS;
    for (const d of diretoresCandidatos) {
      d.tentativas_login = Number(d.tentativas_login || 0) + 1;
      if (d.tentativas_login >= LOGIN_MAX_ATTEMPTS) {
        d.bloqueado_ate = new Date(Date.now() + LOGIN_LOCK_HOURS * 3600000).toISOString();
        bloqueou = true;
      }
      restantes = Math.min(restantes, LOGIN_MAX_ATTEMPTS - d.tentativas_login);
      try { await persistirDiretor(d); } catch (e) { console.error('Falha ao salvar tentativa da diretoria:', e.message); }
    }
    if (bloqueou) return res.status(423).json({ sucesso: false, bloqueado: true, erro: `Acesso bloqueado por 24 horas após ${LOGIN_MAX_ATTEMPTS} tentativas.` });
    return res.status(401).json({ sucesso: false, tentativas_restantes: restantes, erro: `Matrícula ou senha inválidos. Restam ${restantes} tentativa(s).` });
  }

  // Contador de bloqueio por (matrícula, empresa): só as empresas dos
  // candidatos entram; matrícula desconhecida conta na empresa padrão,
  // como antes.
  const empresasAlvo = candidatos.length ? [...new Set(candidatos.map(x => empresaIdDe(x)))] : [EMPRESA_PADRAO];
  let estados;
  try { estados = await obterSegurancasLogin(matricula, empresasAlvo); }
  catch (e) {
    console.error('Falha ao consultar proteção de login:', e.message);
    const tabelaAusente = /public\.login_security ausente/i.test(e.message || '');
    return res.status(503).json({ sucesso: false, erro: tabelaAusente ? e.message : 'Não foi possível validar o acesso. Tente novamente mais tarde.' });
  }
  const bloqueado = (estado) => !!(estado && estado.bloqueado_ate && new Date(estado.bloqueado_ate).getTime() > Date.now());
  const respostaBloqueado = (estado) => {
    const minutos = Math.ceil((new Date(estado.bloqueado_ate).getTime() - Date.now()) / 60000);
    return res.status(423).json({ sucesso: false, bloqueado: true, erro: `Acesso temporariamente bloqueado após tentativas inválidas. Tente novamente em aproximadamente ${minutos} minuto(s) ou contate o administrador.` });
  };
  // Senha certa mas a conta daquela empresa está bloqueada: não entra.
  if (f && bloqueado(estados.get(empresaIdDe(f)))) return respostaBloqueado(estados.get(empresaIdDe(f)));
  // Todas as contas com essa matrícula bloqueadas: recusa sem queimar
  // tentativa nova (comportamento de antes para a empresa 1).
  if (!f && empresasAlvo.every(emp => bloqueado(estados.get(emp)))) return respostaBloqueado(estados.get(empresasAlvo[0]));

  if (!f) {
    // Senha não conferiu com nenhum candidato: a tentativa conta para as
    // empresas que têm essa matrícula (com um candidato só — o caso normal
    // e o da Assados — é exatamente o comportamento de antes).
    let bloqueou = false;
    let restantes = LOGIN_MAX_ATTEMPTS;
    for (const emp of empresasAlvo) {
      const estado = estados.get(emp);
      estado.tentativas = Number(estado.tentativas || 0) + 1;
      estado.ultima_tentativa = agora();
      if (estado.tentativas >= LOGIN_MAX_ATTEMPTS) {
        estado.bloqueado_ate = new Date(Date.now() + LOGIN_LOCK_HOURS * 3600000).toISOString();
        bloqueou = true;
      }
      restantes = Math.min(restantes, LOGIN_MAX_ATTEMPTS - estado.tentativas);
      try { await guardarSegurancaLogin(estado); } catch (e) { if (bloqueou) console.error('Falha ao salvar bloqueio:', e.message); }
    }
    if (bloqueou) {
      return res.status(423).json({ sucesso: false, bloqueado: true, erro: `Acesso bloqueado por 24 horas após ${LOGIN_MAX_ATTEMPTS} tentativas.` });
    }
    return res.status(401).json({ sucesso: false, tentativas_restantes: restantes, erro: `Matrícula ou senha inválidos. Restam ${restantes} tentativa(s).` });
  }

  const estado = estados.get(empresaIdDe(f));
  estado.tentativas = 0;
  estado.empresa_id = empresaIdDe(f);
  estado.bloqueado_ate = null;
  estado.ultima_tentativa = agora();
  // Se senha ainda está em texto puro, converte para hash
  if (!String(f.senha_hash).startsWith('scrypt$')) {
    f.senha_hash = hashSenha(senha);
  }
  try { await guardarSegurancaLogin(estado); } catch {}
  if (!USAR_SUPABASE) saveDB();
  else {
    try { await supabase.from('funcionarios').update({ senha_hash: f.senha_hash }).eq('id', f.id); } catch {}
  }
  // Verificação em 2 etapas ativa nesta conta: a senha correta NÃO
  // cria sessão. Nasce um desafio pendente (5 min) e a sessão só
  // existe depois do código certo em POST /api/login/dois-fatores.
  const registroDoisFatores = doisFatores.registroDe(
    lerEstadoDoisFatores(empresaIdDe(f)), f.id);
  if (registroDoisFatores && registroDoisFatores.ativo) {
    if (doisFatores.bloqueadoAteMs(registroDoisFatores) > Date.now()) {
      const minutos = Math.ceil(
        (doisFatores.bloqueadoAteMs(registroDoisFatores) - Date.now()) / 60000);
      return res.status(423).json({ sucesso: false, bloqueado: true, erro: `Verificação em 2 etapas temporariamente bloqueada após tentativas inválidas. Tente novamente em aproximadamente ${minutos} minuto(s) ou contate o administrador.` });
    }
    const { token: tokenDesafio, desafio } = criarDesafioDoisFatores(f);
    return res.json({
      sucesso: true,
      requer_dois_fatores: true,
      desafio: tokenDesafio,
      expira_em: new Date(desafio.expira_em).toISOString(),
      metodos: {
        totp: true,
        email: emailDoisFatoresDe(f),
        recuperacao: registroDoisFatores.recuperacao_hashes.length > 0
      },
      mensagem: 'Senha conferida. Informe o código de verificação em 2 etapas para entrar.'
    });
  }
  return concluirLoginFuncionario(req, res, f);
}




// ===== SENHAS: troca obrigatoria no primeiro acesso e redefinicao pelo admin =====
// Fluxo: a senha temporaria entra -> deve_trocar_senha=true obriga a troca ->
// o funcionario define a senha dele. A senha so e reinicializada quando o proprio
// funcionario abre uma solicitacao e o administrador aprova.
const SENHA_MIN = 8;
const SENHA_PADRAO = '123'; // padrao da rede: o desbloqueio volta a senha para 123
function funcionarioDaSessao(req) {
  const u = req.usuario || null;
  if (!u) return null;
  return daEmpresa(req, DB.funcionarios || []).find(f => String(f.matricula) === String(u.matricula)) || u;
}
function ehAdminERP(usuario) {
  /* Correção 09/12/2026: antes, cargo contendo "admin" na matriz (ex.:
     "Auxiliar Administrativo") ou contendo "administrador" contava como
     administrador. Usa a checagem canônica (papel de administrador ou
     nível 6). Ser da matriz não é ser administrador. */
  return ehAdminTotal(usuario);
}
function ehMatrizERP(usuario) {
  return !!usuario && (usuario.unidade_tipo === 'matriz' || Number(usuario.unidade_id) === 1);
}
// ===== ESTOQUE — visibilidade por unidade =====
// Matriz/ADM vê o estoque total e o de todas as unidades; a filial vê o
// estoque da própria unidade + o das filiais liberadas para ela no mapa
// `filiais_por_funcionario` (configuracoes_sistema). O filtro é aplicado
// aqui, na rota — a filial nunca recebe os dados das outras unidades. (O
// middleware de APIs já reforça o mesmo escopo, mas a rota não depende dele.)
function filtrarEstoquePorUsuario(lista, usuario) {
  const visiveis = unidadesVisiveisDoUsuario(usuario);
  if (visiveis === null) return lista || [];
  return (lista || []).filter(e => visiveis.includes(Number(e.unidade_id)));
}
function unidadesVisiveisEstoque(usuario) {
  const todas = daEmpresa(usuario, DB.unidades || []).filter(u => u.ativo !== false);
  const visiveis = unidadesVisiveisDoUsuario(usuario);
  if (visiveis === null) return todas;
  return todas.filter(u => visiveis.includes(Number(u.id)));
}
function resumoEstoque(linhas) {
  const por_unidade = {};
  let qtd = 0, valor = 0;
  for (const e of linhas || []) {
    const q = Number(e.qty || 0), v = q * Number(e.valor_unitario || 0);
    qtd += q; valor += v;
    const k = String(e.unidade_id);
    por_unidade[k] = por_unidade[k] || { unidade_id: e.unidade_id, unidade_nome: e.unidade_nome || nomeUnidade(e.unidade_id, e.empresa_id), itens: 0, qtd: 0, valor: 0 };
    por_unidade[k].itens += 1; por_unidade[k].qtd += q; por_unidade[k].valor += v;
  }
  return { total: { itens: (linhas || []).length, qtd, valor: Math.round(valor * 100) / 100 }, por_unidade: Object.values(por_unidade) };
}
function unidadeEstoqueEfetiva(req) {
  // Unidade que o usuário logado pode movimentar: matriz/ADM escolhe no
  // corpo da requisição; filial movimenta a própria unidade ou uma das
  // filiais liberadas para ela — qualquer outra volta para a própria.
  // Sem escolha, o padrão é a unidade do usuário ou a MATRIZ DA EMPRESA
  // dele — nunca a unidade 1 fixa (defeito: lote de empresa nova nascia
  // na unidade da Assados). A unidade 1 só é padrão da empresa 1.
  const empresaId = empresaIdDe(req);
  const padrao = Number(req.usuario?.unidade_id) || unidadeMatrizEmpresa(empresaId) || (empresaId === EMPRESA_PADRAO ? 1 : null);
  if (podeVerTodasFiliais(req.usuario)) {
    const pedido = Number(req.body?.unidade_id);
    // Só aceita unidade da própria empresa; outra empresa nunca é alvo.
    if (Number.isFinite(pedido) && pedido > 0 && daEmpresa(empresaId, DB.unidades || []).some(u => Number(u.id) === pedido)) return pedido;
    return padrao;
  }
  const pedido = Number(req.body?.unidade_id);
  if (Number.isFinite(pedido) && pedido > 0 && podeOperarUnidade(req.usuario, pedido)) return pedido;
  return padrao;
}
function problemaSenha(v) {
  const s = String(v || '');
  if (s.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) return 'A senha precisa ter letras e numeros.';
  return '';
}
async function gravarSenhaFuncionario(f) {
  try {
    if (USAR_SUPABASE) {
      await supabase.from('funcionarios').update({
        senha_hash: f.senha_hash,
        deve_trocar_senha: !!f.deve_trocar_senha,
        senha_atualizada_em: f.senha_atualizada_em || null
      }).eq('id', f.id);
    } else saveDB();
  } catch (e) { console.error('Falha ao gravar senha:', e.message); }
}

app.post('/api/senha/trocar', async (req, res) => {
  // Diretoria troca a própria senha pelo mesmo fluxo (senha temporária
  // do primeiro acesso inclusive), gravando em grupo_diretores.
  if (req.usuario && req.usuario.tipo_usuario === 'diretoria') {
    const diretor = diretorPorId(req.usuario.diretor_id);
    if (!diretor || diretor.ativo === false) return res.status(401).json({ sucesso: false, erro: 'Sessao invalida. Entre novamente.' });
    const atualDir = String(req.body?.senha_atual || '');
    const novaDir = String(req.body?.nova_senha || '');
    if (!verificarSenha(diretor.senha_hash, atualDir)) return res.status(403).json({ sucesso: false, erro: 'A senha atual nao confere.' });
    const problemaDir = problemaSenha(novaDir);
    if (problemaDir) return res.status(400).json({ sucesso: false, erro: problemaDir });
    if (atualDir === novaDir) return res.status(400).json({ sucesso: false, erro: 'A nova senha precisa ser diferente da atual.' });
    const anteriorDir = { senha_hash: diretor.senha_hash, deve_trocar_senha: diretor.deve_trocar_senha };
    diretor.senha_hash = hashSenha(novaDir);
    diretor.deve_trocar_senha = false;
    try {
      await persistirDiretor(diretor);
    } catch (e) {
      Object.assign(diretor, anteriorDir);
      return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar a nova senha: ' + e.message });
    }
    return res.json({ sucesso: true, mensagem: 'Senha alterada com sucesso.' });
  }
  const f = funcionarioDaSessao(req);
  if (!f) return res.status(401).json({ sucesso: false, erro: 'Sessao invalida. Entre novamente.' });
  const atual = String(req.body?.senha_atual || '');
  const nova = String(req.body?.nova_senha || '');
  if (!verificarSenha(f.senha_hash, atual)) return res.status(403).json({ sucesso: false, erro: 'A senha atual nao confere.' });
  const problema = problemaSenha(nova);
  if (problema) return res.status(400).json({ sucesso: false, erro: problema });
  if (atual === nova) return res.status(400).json({ sucesso: false, erro: 'A nova senha precisa ser diferente da atual.' });
  f.senha_hash = hashSenha(nova);
  f.deve_trocar_senha = false;
  f.senha_atualizada_em = agora();
  await gravarSenhaFuncionario(f);
  res.json({ sucesso: true, mensagem: 'Senha alterada com sucesso.' });
});

// Publico: o funcionario que bloqueou a senha abre a solicitacao para o administrador.
// Multinegócio: a rota é pública (sem sessão), então a empresa NÃO pode vir
// de daEmpresa(req) — sem sessão ela cai na empresa 1 e o funcionário de
// outra empresa nunca era encontrado (o pedido sumia com resposta genérica).
// A empresa é a do funcionário dono da matrícula. Se a mesma matrícula
// existir em mais de uma empresa (a sql/23 permite), o código da empresa
// informado no pedido desambigua; sem ele, nada é criado (resposta continua
// genérica, sem revelar em quais empresas a matrícula existe).
app.post('/api/senha/solicitar', async (req, res) => {
  const matricula = String(req.body?.matricula || '').trim();
  const motivo = String(req.body?.motivo || '').slice(0, 300);
  const empresaInformada = Number(req.body?.empresa_id || 0) || null;
  if (!matricula) return res.status(400).json({ sucesso: false, erro: 'Informe a matricula.' });
  const resposta = { sucesso: true, mensagem: 'Solicitacao registrada. O administrador vai redefinir sua senha.' };
  const candidatos = (DB.funcionarios || []).filter(x => String(x.matricula || '').trim() === matricula);
  const f = empresaInformada
    ? candidatos.find(x => empresaIdDe(x) === empresaInformada)
    : (candidatos.length === 1 ? candidatos[0] : null);
  if (f) {
    const empresaId = empresaIdDe(f);
    DB.solicitacoes_senha = DB.solicitacoes_senha || [];
    const aberta = daEmpresa(empresaId, DB.solicitacoes_senha || []).find(s => String(s.matricula) === matricula && s.status === 'PENDENTE');
    if (!aberta) {
      const registro = { funcionario_id: f.id, matricula, nome: f.nome || '', unidade_id: f.unidade_id || null, empresa_id: empresaId, motivo, status: 'PENDENTE', criado_em: agora() };
      if (USAR_SUPABASE) {
        try {
          const { data, error } = await supabase.from('solicitacoes_senha').insert(registro).select();
          if (error) console.error('Falha ao gravar solicitacao:', error.message);
          registro.id = data && data[0] ? data[0].id : nextId('solicitacoes_senha');
        } catch (e) { console.error('Falha ao gravar solicitacao:', e.message); registro.id = nextId('solicitacoes_senha'); }
      } else { registro.id = nextId('solicitacoes_senha'); }
      DB.solicitacoes_senha.push(carimbarEmpresa(empresaId, registro));
      if (!USAR_SUPABASE) saveDB();
    }
  }
  res.json(resposta);
});

app.get('/api/senha/solicitacoes', (req, res) => {
  if (!ehAdminERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador ve as solicitacoes.' });
  const todas = daEmpresa(req, DB.solicitacoes_senha || []).slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
  const visiveis = unidadesVisiveisSemAdmin(req.usuario);
  const lista = ehMatrizERP(req.usuario) ? todas : todas.filter(s => visiveis.includes(Number(s.unidade_id)));
  res.json({ solicitacoes: lista, pendentes: lista.filter(s => s.status === 'PENDENTE').length });
});

app.post('/api/senha/redefinir', async (req, res) => {
  // O administrador nao reseta a propria senha; ele so pode alterar (trocar) a dele.
  {
    const _alvo = req.body && (req.body.funcionario_id || req.body.id || req.body.matricula);
    const _u = req.usuario || {};
    if (_alvo !== undefined && _alvo !== null && (String(_alvo) === String(_u.id) || String(_alvo) === String(_u.matricula))) {
      return res.status(403).json({ sucesso: false, erro: 'O administrador nao pode resetar a propria senha. Use Alterar senha.' });
    }
  }
  if (!ehAdminERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador redefine senhas.' });
  const id = req.body?.solicitacao_id;
  const temporaria = String(req.body?.senha_temporaria || '').trim() || SENHA_PADRAO;
  const s = daEmpresa(req, DB.solicitacoes_senha || []).find(x => String(x.id) === String(id));
  if (!s) return res.status(404).json({ sucesso: false, erro: 'Solicitacao nao encontrada.' });
  if (s.status !== 'PENDENTE') return res.status(409).json({ sucesso: false, erro: 'Essa solicitacao ja foi atendida.' });
  if (!ehMatrizERP(req.usuario) && !unidadesVisiveisSemAdmin(req.usuario).includes(Number(s.unidade_id))) {
    return res.status(403).json({ sucesso: false, erro: 'Voce so pode desbloquear solicitacoes da sua unidade.' });
  }
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.id) === String(s.funcionario_id) || String(x.matricula) === String(s.matricula));
  if (!f) return res.status(404).json({ sucesso: false, erro: 'Funcionario nao encontrado.' });
  f.senha_hash = hashSenha(temporaria);
  f.deve_trocar_senha = true;
  f.senha_atualizada_em = agora();
  s.status = 'ATENDIDA';
  s.resolvido_em = agora();
  s.resolvido_por = (req.usuario && req.usuario.matricula) || 'admin';
  await gravarSenhaFuncionario(f);
  if (USAR_SUPABASE) { try { await supabase.from('solicitacoes_senha').upsert(s, { onConflict: 'id' }); } catch (e) { console.error('Falha ao atualizar solicitacao:', e.message); } }
  else saveDB();
  res.json({ sucesso: true, mensagem: `Senha desbloqueada: voltou para ${temporaria}. O funcionario entra com ela e troca no primeiro acesso.`, matricula: f.matricula, senha_padrao: temporaria });
});

// ===== GRUPOS DE EMPRESAS E DIRETORIA (sql/25) =====
// Camada acima do condomínio: plataforma -> GRUPO -> região -> empresa
// -> filial. Fundação somente leitura para a diretoria:
// - ADM de uma empresa forma o grupo (vira DIRETOR_GRUPO com login
//   próprio) ou entra num grupo existente pelo código, com opt-in dele.
// - Diretor (grupo/regional/CEO/CFO/conselheiro) entra pela mesma tela
//   de login, com sessão de diretoria: vê o consolidado do grupo (o
//   regional, só a região dele) e NÃO opera dentro das empresas — o
//   middleware de permissoes.js barra qualquer outra API para ele.
// - Empresa sem grupo (grupo_id null) se comporta exatamente como hoje.
const PAPEIS_DIRETORIA = ['DIRETOR_GRUPO', 'DIRETOR_REGIONAL', 'CEO', 'VICE_PRESIDENTE', 'CFO', 'CONSELHEIRO'];
const ROTULOS_PAPEL_DIRETORIA = {
  DIRETOR_GRUPO: 'Diretor do grupo',
  DIRETOR_REGIONAL: 'Diretor regional',
  CEO: 'CEO',
  VICE_PRESIDENTE: 'Vice-presidente',
  CFO: 'CFO',
  CONSELHEIRO: 'Conselheiro'
};
const ERRO_GRUPOS_MIGRACAO = 'Grupos de empresas ainda não ativados neste servidor: rode a migração sql/25-grupos.sql no SQL Editor do Supabase. O restante do ERP segue funcionando normalmente.';

function gruposIndisponiveis(res) {
  if (GRUPOS_MIGRACAO_OK) return false;
  res.status(503).json({ sucesso: false, disponivel: false, erro: ERRO_GRUPOS_MIGRACAO });
  return true;
}
function grupoPorId(id) {
  return (DB.grupos || []).find(g => Number(g.id) === Number(id)) || null;
}
function diretorPorId(id) {
  return (DB.grupo_diretores || []).find(d => Number(d.id) === Number(id)) || null;
}
function empresasDoGrupo(grupoId) {
  return (DB.empresas || []).filter(e => Number(e.grupo_id) === Number(grupoId));
}
function normalizarTextoGrupo(valor, max) {
  return String(valor == null ? '' : valor).trim().replace(/\s+/g, ' ').slice(0, max || 120);
}
function chaveRegiao(regiao) {
  return String(regiao || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
function mesmaRegiao(a, b) {
  const ka = chaveRegiao(a);
  return !!ka && ka === chaveRegiao(b);
}
function gerarCodigoGrupo() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    let sufixo = '';
    for (let i = 0; i < 6; i++) sufixo += alfabeto[crypto.randomInt(alfabeto.length)];
    const codigo = 'GRP-' + sufixo;
    if (!(DB.grupos || []).some(g => String(g.codigo || '').toUpperCase() === codigo)) return codigo;
  }
  return 'GRP-' + Date.now().toString(36).toUpperCase().slice(-6);
}
function gerarSenhaTemporariaDiretoria() {
  return 'Temp' + String(crypto.randomInt(100000, 1000000)) + 'A1';
}
// A matrícula da diretoria entra na MESMA tela de login do funcionário:
// para o login nunca ficar ambíguo, ela não pode coincidir com matrícula
// de funcionário nem de outro diretor (a unicidade no grupo é o mínimo;
// aqui vale a plataforma inteira, que é o que a tela única exige).
function problemaMatriculaDiretoria(matricula, ignorarDiretorId) {
  const m = String(matricula || '').trim();
  if (m.length < 3 || m.length > 60) return 'A matrícula da diretoria precisa ter de 3 a 60 caracteres.';
  if (!/^[A-Za-z0-9._-]+$/.test(m)) return 'A matrícula da diretoria só pode ter letras, números, ponto, hífen e sublinhado.';
  const chave = m.toLowerCase();
  if ((DB.funcionarios || []).some(f => String(f.matricula || '').trim().toLowerCase() === chave)) {
    return 'Essa matrícula já é de um funcionário. A diretoria tem login próprio: escolha outra matrícula (ex.: DIR-NOME).';
  }
  if ((DB.grupo_diretores || []).some(d => String(d.matricula || '').trim().toLowerCase() === chave && String(d.id) !== String(ignorarDiretorId))) {
    return 'Essa matrícula de diretoria já existe. Escolha outra.';
  }
  return '';
}
function linhaGrupo(grupo) {
  return {
    id: grupo.id, nome: grupo.nome, codigo: grupo.codigo,
    dono_empresa_id: Number(grupo.dono_empresa_id), ativo: grupo.ativo !== false,
    criado_em: grupo.criado_em || agora(), atualizado_em: grupo.atualizado_em || agora()
  };
}
function linhaDiretor(diretor) {
  return {
    id: diretor.id, grupo_id: Number(diretor.grupo_id), nome: diretor.nome,
    matricula: diretor.matricula, senha_hash: diretor.senha_hash, papel: diretor.papel,
    regiao: diretor.regiao || null, ativo: diretor.ativo !== false,
    deve_trocar_senha: !!diretor.deve_trocar_senha,
    tentativas_login: Number(diretor.tentativas_login || 0),
    bloqueado_ate: diretor.bloqueado_ate || null,
    ultimo_login_em: diretor.ultimo_login_em || null,
    criado_em: diretor.criado_em || agora(), atualizado_em: diretor.atualizado_em || agora()
  };
}
async function persistirDiretor(diretor) {
  const atualizadoAnterior = diretor.atualizado_em || null;
  diretor.atualizado_em = agora();
  if (!USAR_SUPABASE) { saveDB(); return; }
  // Trava otimista (item 5): update só vale se o atualizado_em no
  // banco ainda é o que esta instância leu. Outra instância/tela
  // gravou antes = 0 linhas: adota a versão do banco e recusa com
  // conflito claro, em vez de sobrescrever (ex.: senha/papel).
  let consulta = supabase.from('grupo_diretores').update(linhaDiretor(diretor)).eq('id', diretor.id);
  if (atualizadoAnterior) consulta = consulta.eq('atualizado_em', atualizadoAnterior);
  const { data, error } = await consulta.select('id');
  if (error) throw error;
  if (Array.isArray(data) && data.length) return;
  const { data: atual } = await supabase.from('grupo_diretores').select('*').eq('id', diretor.id).maybeSingle();
  if (!atual) {
    const { error: erroInsert } = await supabase.from('grupo_diretores').upsert(linhaDiretor(diretor), { onConflict: 'id' });
    if (erroInsert) throw erroInsert;
    return;
  }
  Object.assign(diretor, atual);
  const conflito = new Error('Este diretor foi alterado por outra pessoa ou tela enquanto você editava. Recarregue e confira antes de salvar de novo.');
  conflito.statusCode = 409;
  throw conflito;
}
async function persistirVinculoEmpresa(empresa) {
  if (!USAR_SUPABASE) { saveDB(); return; }
  const { error } = await supabase.from('empresas').update({
    grupo_id: empresa.grupo_id || null,
    regiao: empresa.regiao || null,
    grupo_entrou_em: empresa.grupo_entrou_em || null,
    grupo_entrou_por: empresa.grupo_entrou_por || null
  }).eq('id', empresa.id);
  if (error) throw error;
}
function registroEmpresaGrupo(empresaId) {
  let empresa = (DB.empresas || []).find(e => Number(e.id) === Number(empresaId)) || null;
  if (!empresa && Number(empresaId) === EMPRESA_PADRAO) {
    // Instalação local antiga sem linha da empresa 1: sintetiza em memória
    // (no Supabase a linha sempre existe — sql/22). Sem grupo, como hoje.
    DB.empresas = DB.empresas || [];
    empresa = { id: EMPRESA_PADRAO, nome: 'Assados Nobre', plano: 'full', status: 'ativa', grupo_id: null, regiao: null };
    DB.empresas.push(empresa);
  }
  return empresa;
}
function grupoPublico(grupo, mostrarCodigo) {
  if (!grupo) return null;
  const saida = {
    id: grupo.id, nome: grupo.nome, dono_empresa_id: Number(grupo.dono_empresa_id),
    ativo: grupo.ativo !== false, criado_em: grupo.criado_em || null,
    total_empresas: empresasDoGrupo(grupo.id).length
  };
  if (mostrarCodigo) saida.codigo = grupo.codigo;
  return saida;
}
function diretorPublico(diretor) {
  return {
    id: diretor.id, grupo_id: Number(diretor.grupo_id), nome: diretor.nome,
    matricula: diretor.matricula, papel: diretor.papel,
    papel_rotulo: ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel,
    regiao: diretor.regiao || null, ativo: diretor.ativo !== false,
    deve_trocar_senha: !!diretor.deve_trocar_senha,
    ultimo_login_em: diretor.ultimo_login_em || null,
    criado_em: diretor.criado_em || null
  };
}
function usuarioDiretoria(diretor, grupo) {
  return {
    id: diretor.id,
    diretor_id: diretor.id,
    matricula: diretor.matricula,
    nome: diretor.nome,
    cargo: ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel,
    role: 'diretoria_grupo',
    nivel_permissao: 0,
    tipo_usuario: 'diretoria',
    grupo_id: Number(diretor.grupo_id),
    grupo_nome: grupo ? grupo.nome : '',
    papel_grupo: diretor.papel,
    papel_grupo_rotulo: ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel,
    regiao: diretor.regiao || null,
    empresa_id: null,
    unidade_id: null,
    unidade_tipo: '',
    deve_trocar_senha: !!diretor.deve_trocar_senha
  };
}
function exigirAdminEmpresaGrupo(req, res) {
  if (req.usuario && req.usuario.tipo_usuario === 'diretoria') {
    res.status(403).json({ sucesso: false, erro: 'A diretoria não altera o vínculo das empresas; quem forma, entra ou sai do grupo é o ADM de cada empresa.' });
    return null;
  }
  if (!ehAdminTotal(req.usuario)) {
    res.status(403).json({ sucesso: false, erro: 'Somente o administrador da empresa gerencia o grupo de empresas.' });
    return null;
  }
  const empresa = registroEmpresaGrupo(empresaIdDe(req));
  if (!empresa) {
    res.status(404).json({ sucesso: false, erro: 'Empresa da sessão não encontrada.' });
    return null;
  }
  return empresa;
}
function exigirDiretorGrupo(req, res) {
  const u = req.usuario || {};
  if (u.tipo_usuario !== 'diretoria') {
    res.status(403).json({ sucesso: false, erro: 'A visão consolidada é da diretoria do grupo. Entre com o login de diretoria.' });
    return null;
  }
  // Papel/região valem do cadastro atual, não da sessão antiga.
  const diretor = diretorPorId(u.diretor_id);
  const grupo = diretor ? grupoPorId(diretor.grupo_id) : null;
  if (!diretor || diretor.ativo === false || !grupo || grupo.ativo === false || Number(diretor.grupo_id) !== Number(u.grupo_id)) {
    res.status(403).json({ sucesso: false, erro: 'Acesso de diretoria inativo ou grupo desativado. Contate o diretor do grupo.' });
    return null;
  }
  return { diretor, grupo };
}
function periodoConsolidado(req) {
  const fimPadrao = hoje();
  const inicioPadrao = fimPadrao.slice(0, 8) + '01';
  // dataISOValida e booleana: valida e usa a string, nunca o retorno.
  const inicioBruto = String((req.query && req.query.inicio) || '').trim();
  const fimBruto = String((req.query && req.query.fim) || '').trim();
  const inicio = dataISOValida(inicioBruto) ? inicioBruto : inicioPadrao;
  const fim = dataISOValida(fimBruto) ? fimBruto : fimPadrao;
  if (inicio > fim) return null;
  return { inicio, fim };
}
// ===== PAINEL DO GRUPO: FOTO DE CADA EMPRESA =====
// Saúde financeira (semáforo) e valor da marca calculados dos dados
// reais da empresa, com critério simples e transparente:
// - resultado_periodo = vendas do período − contas a pagar baixadas
//   no período (regime de caixa simples, pelos registros do ERP).
// - posicao_aberta = contas a receber abertas − contas a pagar abertas.
// - Semáforo: "sem_dados" (nada lançado) · "deficit" (resultado
//   negativo, ou a pagar aberto maior que a receber aberto + vendas
//   do período) · "atencao" (posição aberta negativa, conta a pagar
//   vencida, ou margem do período abaixo de 5%) · "superavit" (o
//   resto: resultado positivo, posição aberta não negativa e nenhuma
//   conta a pagar vencida).
// - Valor da marca (ESTIMATIVA interna de referência, não é avaliação
//   formal): max(0, (0,4 × faturamento anualizado + 2,5 × resultado
//   anualizado positivo) × fator de saúde × fator de crescimento
//   + posição aberta). Anualização: valor do período × 365/dias do
//   período. Fator de saúde: superávit 1,1 · atenção 1,0 · déficit
//   0,7 · sem dados 0. Fator de crescimento: 1 + variação das vendas
//   contra o período anterior de mesmo tamanho, limitada a ±20%
//   (sem período anterior comparável, 1). Sem histórico gravado: o
//   valor é calculado na leitura; guardar a série para ver a marca
//   subindo/caindo pede tabela própria numa próxima rodada.
const FATOR_SAUDE_MARCA = { superavit: 1.1, atencao: 1.0, deficit: 0.7, sem_dados: 0 };
function diasDoPeriodoGrupo(periodo) {
  const ini = new Date(periodo.inicio + 'T12:00:00Z');
  const fim = new Date(periodo.fim + 'T12:00:00Z');
  const dias = Math.round((fim - ini) / 86400000) + 1;
  return dias > 0 ? dias : 1;
}
function periodoAnteriorGrupo(periodo) {
  const dias = diasDoPeriodoGrupo(periodo);
  const fim = new Date(periodo.inicio + 'T12:00:00Z');
  fim.setUTCDate(fim.getUTCDate() - 1);
  const ini = new Date(fim.getTime());
  ini.setUTCDate(ini.getUTCDate() - (dias - 1));
  const fmt = (d) => d.toISOString().slice(0, 10);
  return { inicio: fmt(ini), fim: fmt(fim) };
}
// Presença online (mesma janela de 120s do meeting): funcionário casa
// por matrícula dentro da empresa dele; diretoria, por matrícula única
// na plataforma (presença gravada na empresa dona do grupo).
function presencasOnlineGrupo() {
  const limite = Date.now() - 120000;
  return (DB.meeting_presenca || []).filter(r => new Date(r.ultimo_sinal || 0).getTime() >= limite);
}
function funcionariosOnlineEmpresaGrupo(empresaId, presencas) {
  const matriculas = new Set(daEmpresa(empresaId, DB.funcionarios || [])
    .filter(f => f.ativo !== false && String(f.status || '').toUpperCase() !== 'INATIVO')
    .map(f => String(f.matricula || '').trim().toUpperCase()).filter(Boolean));
  return presencas.filter(r => Number(r.empresa_id || EMPRESA_PADRAO) === Number(empresaId)
    && matriculas.has(String(r.matricula || '').trim().toUpperCase())).length;
}
function diretoriaOnlineGrupo(grupoId, presencas) {
  return (DB.grupo_diretores || [])
    .filter(d => Number(d.grupo_id) === Number(grupoId) && d.ativo !== false)
    .filter(d => presencas.some(r => String(r.matricula || '').trim().toUpperCase() === String(d.matricula || '').trim().toUpperCase()))
    .map(d => ({
      nome: d.nome || '', papel: d.papel,
      papel_rotulo: ROTULOS_PAPEL_DIRETORIA[d.papel] || d.papel,
      regiao: d.regiao || null
    }));
}
function resumoEmpresaGrupo(empresa, periodo, presencas) {
  const empresaId = Number(empresa.id);
  const vendaValida = (v) => {
    const status = String(v.status || '').toUpperCase();
    return !status.includes('CANCEL') && !status.includes('ESTORN');
  };
  const totalVendas = (per) => arred2(daEmpresa(empresaId, DB.vendas || [])
    .filter(v => {
      if (!vendaValida(v)) return false;
      const dia = dataSP(v.data || v.criado_em || v.created_at);
      return dia >= per.inicio && dia <= per.fim;
    })
    .reduce((s, v) => s + Number(v.total ?? v.valor_total ?? v.valor ?? 0), 0));
  const vendas = daEmpresa(empresaId, DB.vendas || []).filter(v => {
    if (!vendaValida(v)) return false;
    const dia = dataSP(v.data || v.criado_em || v.created_at);
    return dia >= periodo.inicio && dia <= periodo.fim;
  });
  const vendasPeriodo = arred2(vendas.reduce((s, v) => s + Number(v.total ?? v.valor_total ?? v.valor ?? 0), 0));
  const vendasPeriodoAnterior = totalVendas(periodoAnteriorGrupo(periodo));
  const contasEmpresa = daEmpresa(empresaId, DB.contas || []);
  const contasAbertas = contasEmpresa.filter(c =>
    ['ABERTO', 'ABERTA', 'PENDENTE', 'AGUARDANDO_CAIXA', 'VENCIDO', 'VENCIDA'].includes(String(c.status || '').toUpperCase()));
  const somaContas = (tipos) => arred2(contasAbertas
    .filter(c => tipos.includes(String(c.tipo || '').toUpperCase()))
    .reduce((s, c) => s + Number(c.valor_aberto ?? c.valor ?? 0), 0));
  const receberAbertas = somaContas(['RECEBER', 'RECEITA', 'CREDITO', 'CRÉDITO']);
  const pagarAbertas = somaContas(['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO']);
  // Despesas do período: contas a pagar baixadas com data de pagamento
  // dentro do período (sem data de pagamento, vale o vencimento).
  const despesasPeriodo = arred2(contasEmpresa.filter(c => {
    if (!['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO'].includes(String(c.tipo || '').toUpperCase())) return false;
    if (!['PAGO', 'BAIXADO', 'BAIXADA', 'QUITADO', 'QUITADA'].includes(String(c.status || '').toUpperCase())) return false;
    const dia = dataSP(c.data_pagamento || c.pago_em || c.vencimento);
    return dia >= periodo.inicio && dia <= periodo.fim;
  }).reduce((s, c) => s + Number(c.valor_pago ?? c.valor ?? 0), 0));
  const resultadoPeriodo = arred2(vendasPeriodo - despesasPeriodo);
  const posicaoAberta = arred2(receberAbertas - pagarAbertas);
  const pagarVencidas = arred2(contasAbertas.filter(c =>
    ['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO'].includes(String(c.tipo || '').toUpperCase())
    && String(c.vencimento || '').slice(0, 10) && String(c.vencimento).slice(0, 10) < hoje())
    .reduce((s, c) => s + Number(c.valor_aberto ?? c.valor ?? 0), 0));
  const margemPct = vendasPeriodo > 0 ? arred2(resultadoPeriodo / vendasPeriodo * 100) : null;
  let saude;
  if (vendasPeriodo === 0 && despesasPeriodo === 0 && receberAbertas === 0 && pagarAbertas === 0) saude = 'sem_dados';
  else if (resultadoPeriodo < 0 || pagarAbertas > receberAbertas + vendasPeriodo) saude = 'deficit';
  else if (posicaoAberta < 0 || pagarVencidas > 0 || (margemPct !== null && margemPct < 5)) saude = 'atencao';
  else saude = 'superavit';
  const diasPeriodo = diasDoPeriodoGrupo(periodo);
  const faturamentoAnualizado = arred2(vendasPeriodo * 365 / diasPeriodo);
  const resultadoAnualizado = arred2(resultadoPeriodo * 365 / diasPeriodo);
  const crescimentoPct = vendasPeriodoAnterior > 0
    ? arred2((vendasPeriodo / vendasPeriodoAnterior - 1) * 100) : null;
  const fatorCrescimento = crescimentoPct === null ? 1
    : arred2(1 + Math.max(-0.2, Math.min(0.2, crescimentoPct / 100)));
  const fatorSaude = FATOR_SAUDE_MARCA[saude];
  const valorMarca = saude === 'sem_dados' ? 0 : Math.max(0, arred2(
    (0.4 * faturamentoAnualizado + 2.5 * Math.max(0, resultadoAnualizado))
    * fatorSaude * fatorCrescimento + posicaoAberta));
  let diasTrial = null;
  if (empresa.trial_ate) {
    const fim = new Date(String(empresa.trial_ate).slice(0, 10) + 'T12:00:00Z');
    const hojeData = new Date(hoje() + 'T12:00:00Z');
    if (!Number.isNaN(fim.getTime())) diasTrial = Math.round((fim - hojeData) / 86400000);
  }
  return {
    empresa_id: empresaId,
    nome: nomePublicoEmpresa(empresaId),
    regiao: empresa.regiao || null,
    plano: empresa.plano || '',
    status: empresa.status || '',
    trial_ate: empresa.trial_ate || null,
    dias_restantes_trial: diasTrial,
    grupo_entrou_em: empresa.grupo_entrou_em || null,
    unidades: daEmpresa(empresaId, DB.unidades || []).filter(u => u.ativo !== false).length,
    funcionarios: daEmpresa(empresaId, DB.funcionarios || []).filter(f => f.ativo !== false && String(f.status || '').toUpperCase() !== 'INATIVO').length,
    produtos: daEmpresa(empresaId, DB.produtos || []).filter(p => !p.arquivado && !['INATIVO', 'ARQUIVADO'].includes(String(p.status || '').toUpperCase())).length,
    clientes: daEmpresa(empresaId, DB.clientes || []).filter(c => c.ativo !== false && String(c.status || '').toUpperCase() !== 'INATIVO').length,
    vendas_periodo: vendasPeriodo,
    qtd_vendas_periodo: vendas.length,
    contas_receber_abertas: receberAbertas,
    contas_pagar_abertas: pagarAbertas,
    // Foto da empresa: saúde financeira, valor da marca e online.
    despesas_periodo: despesasPeriodo,
    resultado_periodo: resultadoPeriodo,
    margem_pct: margemPct,
    posicao_aberta: posicaoAberta,
    contas_pagar_vencidas: pagarVencidas,
    saude,
    saude_rotulo: { superavit: 'Superávit', atencao: 'Atenção', deficit: 'Déficit', sem_dados: 'Sem dados' }[saude],
    valor_marca: valorMarca,
    valor_marca_detalhe: {
      estimativa: true,
      base: '0,4 × faturamento anualizado + 2,5 × resultado anualizado positivo, × fator de saúde × fator de crescimento, + posição aberta (a receber − a pagar)',
      dias_periodo: diasPeriodo,
      faturamento_anualizado: faturamentoAnualizado,
      resultado_anualizado: resultadoAnualizado,
      vendas_periodo_anterior: vendasPeriodoAnterior,
      crescimento_pct: crescimentoPct,
      fator_saude: fatorSaude,
      fator_crescimento: fatorCrescimento,
      posicao_aberta: posicaoAberta
    },
    online_agora: funcionariosOnlineEmpresaGrupo(empresaId, presencas || [])
  };
}
function consolidadoGrupo(diretor, grupo, periodo) {
  let empresas = empresasDoGrupo(grupo.id);
  if (diretor.papel === 'DIRETOR_REGIONAL') {
    empresas = empresas.filter(e => mesmaRegiao(e.regiao, diretor.regiao));
  }
  const presencas = presencasOnlineGrupo();
  const resumos = empresas.map(e => resumoEmpresaGrupo(e, periodo, presencas))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  // Histórico do valor da marca (sql/28): série + variação por empresa.
  // Sem a migração, disponivel:false e o cartão fica como hoje.
  resumos.forEach(e => { e.valor_marca_historico = historicoValorMarcaEmpresa(e.empresa_id); });
  const variacaoMarcas = variacaoValorMarcaEscopo(resumos);
  const diretoriaOnline = diretoriaOnlineGrupo(grupo.id, presencas);
  const totalVendas = arred2(resumos.reduce((s, e) => s + e.vendas_periodo, 0));
  resumos.forEach(e => { e.participacao_vendas_pct = totalVendas > 0 ? arred2(e.vendas_periodo / totalVendas * 100) : 0; });
  const somar = (campo) => arred2(resumos.reduce((s, e) => s + Number(e[campo] || 0), 0));
  const porRegiao = {};
  for (const e of resumos) {
    const regiao = e.regiao || 'Sem região';
    porRegiao[regiao] = porRegiao[regiao] || { regiao, empresas: 0, vendas_periodo: 0, contas_receber_abertas: 0, contas_pagar_abertas: 0, valor_marca: 0 };
    porRegiao[regiao].empresas += 1;
    porRegiao[regiao].vendas_periodo = arred2(porRegiao[regiao].vendas_periodo + e.vendas_periodo);
    porRegiao[regiao].contas_receber_abertas = arred2(porRegiao[regiao].contas_receber_abertas + e.contas_receber_abertas);
    porRegiao[regiao].contas_pagar_abertas = arred2(porRegiao[regiao].contas_pagar_abertas + e.contas_pagar_abertas);
    porRegiao[regiao].valor_marca = arred2(porRegiao[regiao].valor_marca + e.valor_marca);
  }
  return {
    sucesso: true,
    grupo: grupoPublico(grupo, diretor.papel === 'DIRETOR_GRUPO'),
    diretor: diretorPublico(diretor),
    periodo,
    escopo: diretor.papel === 'DIRETOR_REGIONAL'
      ? { tipo: 'regiao', regiao: diretor.regiao || null }
      : { tipo: 'grupo', regiao: null },
    totais: {
      empresas: resumos.length,
      unidades: somar('unidades'),
      funcionarios: somar('funcionarios'),
      produtos: somar('produtos'),
      clientes: somar('clientes'),
      vendas_periodo: totalVendas,
      qtd_vendas_periodo: somar('qtd_vendas_periodo'),
      contas_receber_abertas: somar('contas_receber_abertas'),
      contas_pagar_abertas: somar('contas_pagar_abertas'),
      despesas_periodo: somar('despesas_periodo'),
      resultado_periodo: somar('resultado_periodo'),
      posicao_aberta: somar('posicao_aberta'),
      valor_marca: somar('valor_marca'),
      valor_marca_variacao_pct: variacaoMarcas.variacao_pct,
      valor_marca_variacao_desde: variacaoMarcas.variacao_desde,
      historico_valor_marca_disponivel: GRUPO_SQL28_OK,
      empresas_superavit: resumos.filter(e => e.saude === 'superavit').length,
      empresas_atencao: resumos.filter(e => e.saude === 'atencao').length,
      empresas_deficit: resumos.filter(e => e.saude === 'deficit').length,
      empresas_sem_dados: resumos.filter(e => e.saude === 'sem_dados').length
    },
    // Status online do grupo no escopo de quem pede: diretoria online
    // (toda ela, como no meeting) + empresas do escopo com gente
    // operando agora. Regional não vê empresa de outra região aqui.
    online_grupo: {
      diretoria: diretoriaOnline,
      diretoria_online: diretoriaOnline.length,
      empresas_operando: resumos.filter(e => e.online_agora > 0).length,
      funcionarios_online: somar('online_agora'),
      pessoas_online: diretoriaOnline.length + somar('online_agora')
    },
    empresas: resumos,
    comparativo: resumos.slice().sort((a, b) => b.vendas_periodo - a.vendas_periodo),
    por_regiao: Object.values(porRegiao).sort((a, b) => b.vendas_periodo - a.vendas_periodo),
    diretores: (DB.grupo_diretores || [])
      .filter(d => Number(d.grupo_id) === Number(grupo.id))
      .map(diretorPublico)
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
  };
}


// ===== HISTÓRICO DO VALOR DA MARCA + PRESTAÇÃO DE CONTAS (sql/28) =====
// Histórico: snapshot do valor da marca no máximo 1x/dia por empresa,
// gravado automaticamente quando a diretoria lê o consolidado (sem job
// externo), sempre com o período canônico (mês corrente, do dia 1 até
// hoje) para os valores serem comparáveis entre dias — independente do
// período que o leitor escolheu na tela. Só empresas do escopo de quem
// lê ganham snapshot (regional não grava dado de outra região).
// Prestação de contas: resumo mensal gerado dos dados reais; o ADM da
// empresa envia (registro, não se edita), a diretoria vê por escopo e
// marca vista; correção só com reabertura do diretor do grupo + novo
// envio, tudo auditado (quem/quando, nº de envios).
// Janela pré-sql/28: consolidado funciona como hoje, sem histórico;
// prestação responde indisponível com aviso claro. Rodar a sql/28
// liga tudo sem restart (detecção refeita aqui, com trava de 1 min).
const ERRO_GRUPO_SQL28 = 'Histórico do valor da marca e prestação de contas ainda não ativados neste servidor: rode a migração sql/28-valor-marca-historico.sql no SQL Editor do Supabase. O painel do grupo segue funcionando normalmente.';
async function garantirTabelasGrupo28() {
  if (GRUPO_SQL28_OK) return true;
  if (process.env.GRUPO_SQL28_DESLIGADO === '1') return false;
  if (!USAR_SUPABASE) { GRUPO_SQL28_OK = true; return true; }
  if (Date.now() - grupoSql28UltimaTentativa < 60000) return false;
  grupoSql28UltimaTentativa = Date.now();
  try {
    const h = await supabase.from('grupo_valor_marca_historico').select('*');
    const p = await supabase.from('grupo_prestacoes').select('*');
    if (h.error || p.error) return false;
    DB.grupo_valor_marca_historico = h.data || [];
    DB.grupo_prestacoes = p.data || [];
    GRUPO_SQL28_OK = true;
    console.log('[grupos] sql/28 detectada — histórico do valor da marca e prestação de contas ativados.');
    return true;
  } catch (e) { return false; }
}
function periodoMesCorrenteGrupo() {
  const fim = hoje();
  return { inicio: fim.slice(0, 8) + '01', fim };
}
function periodoDoMesGrupo(periodo) {
  // 'AAAA-MM' -> { inicio, fim } do mês (mês corrente corta em hoje).
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodo || '').trim());
  if (!m) return null;
  const ano = Number(m[1]); const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const inicio = m[1] + '-' + m[2] + '-01';
  let fim = m[1] + '-' + m[2] + '-' + String(ultimoDia).padStart(2, '0');
  if (fim > hoje()) fim = hoje();
  if (inicio > hoje()) return null;
  return { inicio, fim };
}
async function snapshotValorMarcaGrupo(grupo, empresasEscopo) {
  if (!(await garantirTabelasGrupo28())) return;
  const data = hoje();
  const periodo = periodoMesCorrenteGrupo();
  DB.grupo_valor_marca_historico = DB.grupo_valor_marca_historico || [];
  let gravou = false;
  for (const empresa of empresasEscopo) {
    const empresaId = Number(empresa.id);
    const jaTem = DB.grupo_valor_marca_historico.some(s =>
      Number(s.empresa_id) === empresaId && String(s.data).slice(0, 10) === data);
    if (jaTem) continue;
    const resumo = resumoEmpresaGrupo(empresa, periodo, []);
    const snapshot = {
      grupo_id: Number(grupo.id), empresa_id: empresaId, data,
      valor: resumo.valor_marca, semaforo: resumo.saude,
      resultado_periodo: resumo.resultado_periodo,
      vendas_periodo: resumo.vendas_periodo,
      criado_em: agora()
    };
    try {
      if (USAR_SUPABASE) {
        const { data: inserido, error } = await supabase
          .from('grupo_valor_marca_historico').insert(snapshot).select().single();
        if (error) {
          // Corrida com outra leitura simultânea: o único empresa+data
          // barra o segundo insert — não é erro para o painel.
          if (/duplicate|unique/i.test(String(error.message || ''))) continue;
          throw error;
        }
        snapshot.id = inserido.id;
      } else {
        snapshot.id = nextId('grupo_valor_marca_historico');
      }
      DB.grupo_valor_marca_historico.push(snapshot);
      gravou = true;
    } catch (e) {
      // Histórico nunca derruba o consolidado: registra e segue.
      console.warn('[grupos] falha ao gravar snapshot do valor da marca:', e.message);
      if (/grupo_valor_marca_historico|schema cache|PGRST|42P01/i.test(String(e.message || ''))) {
        GRUPO_SQL28_OK = false;
        grupoSql28UltimaTentativa = Date.now();
      }
      return;
    }
  }
  if (gravou && !USAR_SUPABASE) saveDB();
}
function historicoValorMarcaEmpresa(empresaId) {
  if (!GRUPO_SQL28_OK) return { disponivel: false, serie: [], variacao_pct: null, variacao_desde: null, valor_anterior: null };
  const serie = (DB.grupo_valor_marca_historico || [])
    .filter(s => Number(s.empresa_id) === Number(empresaId))
    .sort((a, b) => String(a.data).localeCompare(String(b.data)))
    .map(s => ({ data: String(s.data).slice(0, 10), valor: Number(s.valor || 0), semaforo: s.semaforo || null }));
  const atual = serie[serie.length - 1] || null;
  const anterior = serie.length > 1 ? serie[serie.length - 2] : null;
  return {
    disponivel: true,
    serie: serie.slice(-12),
    variacao_pct: (atual && anterior && anterior.valor > 0)
      ? arred2((atual.valor / anterior.valor - 1) * 100) : null,
    variacao_desde: anterior ? anterior.data : null,
    valor_anterior: anterior ? anterior.valor : null
  };
}
// Variação do total do escopo: soma o snapshot mais recente de cada
// empresa contra o anterior dela (só empresas com os dois entram,
// para a comparação ser do mesmo conjunto).
function variacaoValorMarcaEscopo(resumos) {
  let totalAtual = 0; let totalAnterior = 0; let desde = null; let comparadas = 0;
  for (const e of resumos) {
    const h = e.valor_marca_historico;
    if (!h || !h.disponivel || h.valor_anterior === null || !h.serie.length) continue;
    totalAtual += h.serie[h.serie.length - 1].valor;
    totalAnterior += h.valor_anterior;
    comparadas += 1;
    if (!desde || h.variacao_desde < desde) desde = h.variacao_desde;
  }
  return {
    variacao_pct: (comparadas && totalAnterior > 0) ? arred2((totalAtual / totalAnterior - 1) * 100) : null,
    variacao_desde: comparadas ? desde : null,
    empresas_comparadas: comparadas
  };
}

// ----- Prestação de contas mensal -----
function resumoPrestacaoGrupo(empresa, periodoMes) {
  const periodo = periodoDoMesGrupo(periodoMes);
  const r = resumoEmpresaGrupo(empresa, periodo, []);
  return {
    periodo: periodoMes,
    periodo_inicio: periodo.inicio,
    periodo_fim: periodo.fim,
    vendas: r.vendas_periodo,
    qtd_vendas: r.qtd_vendas_periodo,
    despesas_pagas: r.despesas_periodo,
    resultado: r.resultado_periodo,
    margem_pct: r.margem_pct,
    // Abertos são a foto do momento do envio (não há como reconstruir
    // o aberto histórico) — rotulado assim na tela.
    contas_receber_abertas: r.contas_receber_abertas,
    contas_pagar_abertas: r.contas_pagar_abertas,
    contas_pagar_vencidas: r.contas_pagar_vencidas,
    posicao_aberta: r.posicao_aberta,
    valor_marca: r.valor_marca,
    saude: r.saude,
    saude_rotulo: r.saude_rotulo,
    funcionarios: r.funcionarios,
    unidades: r.unidades,
    gerado_em: agora()
  };
}
function prestacaoPublica(p) {
  if (!p) return null;
  return {
    id: p.id, grupo_id: Number(p.grupo_id), empresa_id: Number(p.empresa_id),
    periodo: p.periodo, status: p.status || 'PENDENTE',
    resumo: p.resumo || null, observacao: p.observacao || null,
    enviada_por: p.enviada_por || null, enviada_em: p.enviada_em || null,
    vista_por: p.vista_por || null, vista_em: p.vista_em || null,
    reaberta_por: p.reaberta_por || null, reaberta_em: p.reaberta_em || null,
    envios: Number(p.envios || 0)
  };
}
function prestacaoDaEmpresaPeriodo(empresaId, periodo) {
  return (DB.grupo_prestacoes || []).find(p =>
    Number(p.empresa_id) === Number(empresaId) && String(p.periodo) === String(periodo)) || null;
}
async function persistirPrestacao(prestacao) {
  const atualizadoAnterior = prestacao.atualizado_em || null;
  prestacao.atualizado_em = agora();
  if (!USAR_SUPABASE) { saveDB(); return; }
  const linha = {
    grupo_id: Number(prestacao.grupo_id), empresa_id: Number(prestacao.empresa_id),
    periodo: prestacao.periodo, status: prestacao.status, resumo: prestacao.resumo || null,
    observacao: prestacao.observacao || null,
    enviada_por: prestacao.enviada_por || null, enviada_em: prestacao.enviada_em || null,
    vista_por: prestacao.vista_por || null, vista_em: prestacao.vista_em || null,
    reaberta_por: prestacao.reaberta_por || null, reaberta_em: prestacao.reaberta_em || null,
    envios: Number(prestacao.envios || 0),
    criado_em: prestacao.criado_em || agora(), atualizado_em: prestacao.atualizado_em
  };
  if (prestacao.id) {
    // Trava otimista por atualizado_em (mesmo desenho de persistirDiretor).
    let consulta = supabase.from('grupo_prestacoes').update(linha).eq('id', prestacao.id);
    if (atualizadoAnterior) consulta = consulta.eq('atualizado_em', atualizadoAnterior);
    const { data, error } = await consulta.select('id');
    if (error) throw error;
    if (!Array.isArray(data) || !data.length) {
      const { data: atual } = await supabase.from('grupo_prestacoes').select('*').eq('id', prestacao.id).maybeSingle();
      if (atual) Object.assign(prestacao, atual);
      const conflito = new Error('Esta prestação foi alterada por outra pessoa ou tela enquanto você editava. Recarregue e confira antes de salvar de novo.');
      conflito.statusCode = 409;
      throw conflito;
    }
  } else {
    const { data, error } = await supabase.from('grupo_prestacoes').insert(linha).select().single();
    if (error) throw error;
    prestacao.id = data.id;
  }
}
function empresasEscopoDiretor(diretor, grupo) {
  let empresas = empresasDoGrupo(grupo.id);
  if (diretor.papel === 'DIRETOR_REGIONAL') {
    empresas = empresas.filter(e => mesmaRegiao(e.regiao, diretor.regiao));
  }
  return empresas;
}

// ===== FAIXA DE MERCADO DA DIRETORIA (só CEO e vice-presidente) =====
// Dólar, Ibovespa e maiores altas/quedas das ações mais líquidas do
// índice, buscados pelo SERVIDOR em fontes públicas sem chave:
// - Dólar comercial: AwesomeAPI; PTAX oficial: Banco Central (Olinda).
// - Ibovespa e ações: Yahoo Finance (chart/spark), em lote.
// Cache em memória de 12 min; falha de fonte serve o último dado bom
// marcado como desatualizado — o painel nunca quebra por causa disso.
// Fim de semana/feriado mostra o último fechamento, com a data dele.
const PAPEIS_MERCADO_GRUPO = ['CEO', 'VICE_PRESIDENTE'];
const MERCADO_CACHE_MS = Math.max(1000, Number(process.env.MERCADO_CACHE_MS || 12 * 60 * 1000));
const MERCADO_URLS = {
  dolar: process.env.MERCADO_DOLAR_URL || 'https://economia.awesomeapi.com.br/last/USD-BRL',
  ptax: process.env.MERCADO_PTAX_URL || 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo',
  yahoo: process.env.MERCADO_YAHOO_URL || 'https://query1.finance.yahoo.com'
};
const ACOES_IBOVESPA_MERCADO = [
  ['PETR4', 'Petrobras PN'], ['PETR3', 'Petrobras ON'], ['VALE3', 'Vale'],
  ['ITUB4', 'Itaú Unibanco'], ['BBDC4', 'Bradesco'], ['BBAS3', 'Banco do Brasil'],
  ['ABEV3', 'Ambev'], ['WEGE3', 'WEG'], ['RENT3', 'Localiza'],
  ['MGLU3', 'Magazine Luiza'], ['LREN3', 'Lojas Renner'], ['HAPV3', 'Hapvida'],
  ['YDUQ3', 'Yduqs'], ['CURY3', 'Cury'], ['AXIA3', 'Axia Energia'],
  ['EMBJ3', 'Embraer'], ['PRIO3', 'PRIO'], ['B3SA3', 'B3'],
  ['SUZB3', 'Suzano'], ['GGBR4', 'Gerdau'], ['CSAN3', 'Cosan'],
  ['EQTL3', 'Equatorial'], ['RADL3', 'RaiaDrogasil'], ['VBBR3', 'Vibra'],
  ['BPAC11', 'BTG Pactual'], ['SANB11', 'Santander'], ['ITSA4', 'Itaúsa'],
  ['BBSE3', 'BB Seguridade'], ['CMIG4', 'Cemig'], ['SBSP3', 'Sabesp'],
  ['RAIL3', 'Rumo']
];
let mercadoCache = null; // { dados, buscadoEm }
let mercadoBuscaEmAndamento = null;

async function fetchJsonMercado(url) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), 8000);
  try {
    const resposta = await fetch(url, {
      method: 'GET', signal: controle.signal,
      headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (LcA-ERP mercado)' }
    });
    if (!resposta.ok) throw new Error('HTTP ' + resposta.status);
    return await resposta.json();
  } finally { clearTimeout(timer); }
}
function numeroMercado(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
async function buscarDolarMercado() {
  const [comercial, ptax] = await Promise.allSettled([
    fetchJsonMercado(MERCADO_URLS.dolar),
    (async () => {
      const fim = new Date(hoje() + 'T12:00:00Z');
      const inicio = new Date(fim.getTime() - 10 * 86400000);
      const fmt = (d) => String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0') + '-' + d.getUTCFullYear();
      const url = MERCADO_URLS.ptax + "(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='" + fmt(inicio) + "'&@dataFinalCotacao='" + fmt(fim) + "'&$format=json";
      const dados = await fetchJsonMercado(url);
      const valores = (dados && dados.value) || [];
      if (!valores.length) throw new Error('PTAX sem cotações no período');
      const ultima = valores[valores.length - 1];
      const anterior = valores.length > 1 ? valores[valores.length - 2] : null;
      const venda = numeroMercado(ultima.cotacaoVenda);
      const vendaAnterior = anterior ? numeroMercado(anterior.cotacaoVenda) : null;
      return {
        valor: venda,
        variacao_pct: (venda && vendaAnterior) ? arred2((venda / vendaAnterior - 1) * 100) : null,
        referencia: String(ultima.dataHoraCotacao || '').slice(0, 10) || null
      };
    })()
  ]);
  let dolar = null;
  if (comercial.status === 'fulfilled') {
    const u = (comercial.value && comercial.value.USDBRL) || {};
    const bid = numeroMercado(u.bid);
    if (bid) {
      dolar = {
        valor: bid,
        variacao_pct: numeroMercado(u.pctChange),
        maxima: numeroMercado(u.high),
        minima: numeroMercado(u.low),
        fonte: 'comercial',
        referencia: String(u.create_date || '').slice(0, 10) || null,
        referencia_hora: String(u.create_date || '').slice(11, 16) || null
      };
    }
  }
  const ptaxOk = ptax.status === 'fulfilled' && ptax.value && ptax.value.valor ? ptax.value : null;
  if (!dolar && ptaxOk) {
    dolar = { valor: ptaxOk.valor, variacao_pct: ptaxOk.variacao_pct, maxima: null, minima: null, fonte: 'PTAX', referencia: ptaxOk.referencia, referencia_hora: null };
  }
  if (!dolar) throw new Error('dólar indisponível nas fontes');
  dolar.ptax = ptaxOk ? ptaxOk.valor : null;
  dolar.ptax_referencia = ptaxOk ? ptaxOk.referencia : null;
  return dolar;
}
function metaYahooMercado(meta) {
  if (!meta) return null;
  const preco = numeroMercado(meta.regularMarketPrice);
  if (preco === null) return null;
  return {
    valor: preco,
    variacao_pct: numeroMercado(meta.regularMarketChangePercent),
    referencia: meta.regularMarketTime ? dataSP(new Date(meta.regularMarketTime * 1000)) : null,
    referencia_hora: meta.regularMarketTime ? horaSP(new Date(meta.regularMarketTime * 1000)) : null
  };
}
async function buscarIbovespaMercado() {
  const dados = await fetchJsonMercado(MERCADO_URLS.yahoo + '/v8/finance/chart/%5EBVSP?range=5d&interval=1d');
  const resultado = dados && dados.chart && dados.chart.result && dados.chart.result[0];
  const ibov = metaYahooMercado(resultado && resultado.meta);
  if (!ibov) throw new Error('Ibovespa indisponível na fonte');
  return ibov;
}
async function buscarAcoesMercado() {
  const nomes = Object.fromEntries(ACOES_IBOVESPA_MERCADO);
  const simbolos = ACOES_IBOVESPA_MERCADO.map(a => a[0] + '.SA');
  const cotacoes = [];
  // Spark em lotes de 15 (lote maior volta vazio); se o spark falhar,
  // cai para o chart individual de cada ação.
  const lotes = [];
  for (let i = 0; i < simbolos.length; i += 15) lotes.push(simbolos.slice(i, i + 15));
  const respostas = await Promise.allSettled(lotes.map(lote =>
    fetchJsonMercado(MERCADO_URLS.yahoo + '/v7/finance/spark?symbols=' + lote.join(',') + '&range=2d&interval=1d')));
  for (const r of respostas) {
    if (r.status !== 'fulfilled') continue;
    for (const item of ((r.value && r.value.spark && r.value.spark.result) || [])) {
      const meta = item && item.response && item.response[0] && item.response[0].meta;
      const cotacao = metaYahooMercado(meta);
      const codigo = String(item.symbol || '').replace(/\.SA$/, '');
      if (cotacao && nomes[codigo]) cotacoes.push({ codigo, nome: nomes[codigo], preco: cotacao.valor, variacao_pct: cotacao.variacao_pct, referencia: cotacao.referencia });
    }
  }
  if (cotacoes.length < 10) {
    const individuais = await Promise.allSettled(simbolos.map(simbolo =>
      fetchJsonMercado(MERCADO_URLS.yahoo + '/v8/finance/chart/' + encodeURIComponent(simbolo) + '?range=5d&interval=1d')));
    cotacoes.length = 0;
    individuais.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      const resultado = r.value && r.value.chart && r.value.chart.result && r.value.chart.result[0];
      const cotacao = metaYahooMercado(resultado && resultado.meta);
      const codigo = simbolos[i].replace(/\.SA$/, '');
      if (cotacao) cotacoes.push({ codigo, nome: nomes[codigo], preco: cotacao.valor, variacao_pct: cotacao.variacao_pct, referencia: cotacao.referencia });
    });
  }
  if (!cotacoes.length) throw new Error('ações indisponíveis na fonte');
  const comVariacao = cotacoes.filter(c => c.variacao_pct !== null);
  const ordenadas = comVariacao.slice().sort((a, b) => b.variacao_pct - a.variacao_pct);
  return {
    altas: ordenadas.filter(c => c.variacao_pct > 0).slice(0, 5),
    quedas: ordenadas.filter(c => c.variacao_pct < 0).slice(-5).reverse(),
    total_acompanhadas: cotacoes.length,
    referencia: cotacoes.map(c => c.referencia).filter(Boolean).sort().pop() || null
  };
}
async function buscarMercadoGrupo() {
  const [dolar, ibovespa, acoes] = await Promise.allSettled([
    buscarDolarMercado(), buscarIbovespaMercado(), buscarAcoesMercado()
  ]);
  const anterior = mercadoCache ? mercadoCache.dados : null;
  const secao = (resultado, chave) => resultado.status === 'fulfilled'
    ? resultado.value
    : (anterior ? anterior[chave] : null);
  const dados = {
    dolar: secao(dolar, 'dolar'),
    ibovespa: secao(ibovespa, 'ibovespa'),
    acoes: secao(acoes, 'acoes'),
    atualizado_em: agora(),
    desatualizado: [dolar, ibovespa, acoes].some(r => r.status !== 'fulfilled')
  };
  if (!dados.dolar && !dados.ibovespa && !dados.acoes) {
    // Nenhuma fonte respondeu e não há cache: painel mostra o aviso,
    // sem quebrar. Não grava cache para tentar de novo na próxima.
    return { ...dados, disponivel: false };
  }
  dados.disponivel = true;
  mercadoCache = { dados, buscadoEm: Date.now() };
  return dados;
}
async function mercadoGrupo() {
  if (mercadoCache && Date.now() - mercadoCache.buscadoEm < MERCADO_CACHE_MS) {
    return mercadoCache.dados;
  }
  if (!mercadoBuscaEmAndamento) {
    mercadoBuscaEmAndamento = buscarMercadoGrupo()
      .catch(() => mercadoCache
        ? { ...mercadoCache.dados, desatualizado: true }
        : { dolar: null, ibovespa: null, acoes: null, atualizado_em: agora(), desatualizado: true, disponivel: false })
      .finally(() => { mercadoBuscaEmAndamento = null; });
  }
  return mercadoBuscaEmAndamento;
}
function erroCadastroVice(e, papel) {
  // Janela pré-sql/26: o CHECK de papéis ainda não conhece o vice.
  if (papel === 'VICE_PRESIDENTE' && /check|constraint|papel/i.test(String(e && e.message || ''))) {
    return 'O papel vice-presidente ainda não foi ativado neste servidor: rode a migração sql/26-vice-presidente.sql no SQL Editor do Supabase. Os demais papéis seguem funcionando.';
  }
  return null;
}

app.get('/api/grupo/minha-empresa', (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  res.json({
    sucesso: true,
    disponivel: true,
    empresa: {
      id: Number(empresa.id), nome: nomePublicoEmpresa(empresa.id),
      grupo_id: empresa.grupo_id || null, regiao: empresa.regiao || null,
      grupo_entrou_em: empresa.grupo_entrou_em || null,
      grupo_entrou_por: empresa.grupo_entrou_por || null
    },
    grupo: grupoPublico(grupo, !!grupo && Number(grupo.dono_empresa_id) === Number(empresa.id)),
    empresas_grupo: grupo ? empresasDoGrupo(grupo.id).map(e => ({
      empresa_id: Number(e.id), nome: nomePublicoEmpresa(e.id), regiao: e.regiao || null
    })).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')) : []
  });
});

app.post('/api/grupo/criar', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  // Limite suave de plano: grupo/diretoria é do Completo.
  const recusaGrupo = recusaLimitePlano(req, 'grupo', {});
  if (recusaGrupo) return res.status(403).json({ sucesso: false, plano_limite: true, erro: recusaGrupo });
  const b = req.body || {};
  const nome = normalizarTextoGrupo(b.nome, 120);
  const matricula = String(b.matricula_diretoria || '').trim();
  const nomeDiretor = normalizarTextoGrupo(b.nome_diretor || req.usuario.nome || '', 120);
  const regiao = normalizarTextoGrupo(b.regiao, 80) || null;
  const senhaDefinida = String(b.senha_diretoria || '').trim();
  if (empresa.grupo_id) return res.status(409).json({ sucesso: false, erro: 'Sua empresa já faz parte de um grupo. Saia do grupo atual antes de formar outro.' });
  if (nome.length < 2) return res.status(400).json({ sucesso: false, erro: 'Informe o nome do grupo de empresas.' });
  if (!nomeDiretor) return res.status(400).json({ sucesso: false, erro: 'Informe o nome do diretor do grupo.' });
  const problemaMatricula = problemaMatriculaDiretoria(matricula);
  if (problemaMatricula) return res.status(400).json({ sucesso: false, erro: problemaMatricula });
  if (senhaDefinida) {
    const problema = problemaSenha(senhaDefinida);
    if (problema) return res.status(400).json({ sucesso: false, erro: problema });
  }
  const senhaTemporaria = senhaDefinida ? null : gerarSenhaTemporariaDiretoria();
  const grupo = {
    nome, codigo: gerarCodigoGrupo(), dono_empresa_id: Number(empresa.id),
    ativo: true, criado_em: agora(), atualizado_em: agora()
  };
  const diretor = {
    grupo_id: null, nome: nomeDiretor, matricula,
    senha_hash: hashSenha(senhaDefinida || senhaTemporaria),
    papel: 'DIRETOR_GRUPO', regiao: null, ativo: true,
    deve_trocar_senha: !senhaDefinida, tentativas_login: 0,
    bloqueado_ate: null, ultimo_login_em: null,
    criado_em: agora(), atualizado_em: agora()
  };
  const vinculoAnterior = { grupo_id: empresa.grupo_id || null, regiao: empresa.regiao || null, grupo_entrou_em: empresa.grupo_entrou_em || null, grupo_entrou_por: empresa.grupo_entrou_por || null };
  try {
    if (USAR_SUPABASE) {
      const { data, error } = await supabase.from('grupos').insert({
        nome: grupo.nome, codigo: grupo.codigo, dono_empresa_id: grupo.dono_empresa_id,
        ativo: true, criado_em: grupo.criado_em, atualizado_em: grupo.atualizado_em
      }).select().single();
      if (error) throw error;
      grupo.id = data.id;
    } else {
      grupo.id = nextId('grupos');
    }
    DB.grupos = DB.grupos || [];
    DB.grupos.push(grupo);
    diretor.grupo_id = Number(grupo.id);
    if (USAR_SUPABASE) {
      const { data, error } = await supabase.from('grupo_diretores').insert({
        grupo_id: diretor.grupo_id, nome: diretor.nome, matricula: diretor.matricula,
        senha_hash: diretor.senha_hash, papel: diretor.papel, regiao: null, ativo: true,
        deve_trocar_senha: diretor.deve_trocar_senha, criado_em: diretor.criado_em, atualizado_em: diretor.atualizado_em
      }).select().single();
      if (error) throw error;
      diretor.id = data.id;
    } else {
      diretor.id = nextId('grupo_diretores');
    }
    DB.grupo_diretores = DB.grupo_diretores || [];
    DB.grupo_diretores.push(diretor);
    empresa.grupo_id = Number(grupo.id);
    empresa.regiao = regiao;
    empresa.grupo_entrou_em = agora();
    empresa.grupo_entrou_por = req.usuario.matricula || String(req.usuario.id || '');
    await persistirVinculoEmpresa(empresa);
    if (!USAR_SUPABASE) saveDB();
  } catch (e) {
    // Desfaz o que entrou: grupo sem diretor ou empresa vinculada a grupo
    // que não existe seriam estados piores que o erro.
    Object.assign(empresa, vinculoAnterior);
    DB.grupos = (DB.grupos || []).filter(g => g !== grupo);
    DB.grupo_diretores = (DB.grupo_diretores || []).filter(d => d !== diretor);
    if (USAR_SUPABASE && grupo.id) {
      try { await supabase.from('grupo_diretores').delete().eq('grupo_id', grupo.id); } catch {}
      try { await supabase.from('grupos').delete().eq('id', grupo.id); } catch {}
    }
    console.error('Falha ao formar grupo de empresas:', e.message);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível formar o grupo: ' + e.message });
  }
  res.status(201).json({
    sucesso: true,
    grupo: grupoPublico(grupo, true),
    diretor: diretorPublico(diretor),
    senha_temporaria: senhaTemporaria,
    mensagem: senhaTemporaria
      ? 'Grupo formado. Guarde o código do grupo e a senha temporária da diretoria — ela só aparece agora e será trocada no primeiro acesso.'
      : 'Grupo formado. Guarde o código do grupo para convidar as outras empresas; o login de diretoria já vale na tela de login.'
  });
});

app.post('/api/grupo/entrar', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  // Limite suave de plano: grupo/diretoria é do Completo.
  const recusaGrupo = recusaLimitePlano(req, 'grupo', {});
  if (recusaGrupo) return res.status(403).json({ sucesso: false, plano_limite: true, erro: recusaGrupo });
  const b = req.body || {};
  const codigo = String(b.codigo || '').trim().toUpperCase();
  const regiao = normalizarTextoGrupo(b.regiao, 80) || null;
  if (b.confirmacao !== true) return res.status(400).json({ sucesso: false, erro: 'Confirme a entrada da sua empresa no grupo (opt-in do administrador).' });
  if (!codigo) return res.status(400).json({ sucesso: false, erro: 'Informe o código do grupo.' });
  if (empresa.grupo_id) return res.status(409).json({ sucesso: false, erro: 'Sua empresa já faz parte de um grupo. Saia do grupo atual antes de entrar em outro.' });
  const grupo = (DB.grupos || []).find(g => String(g.codigo || '').toUpperCase() === codigo && g.ativo !== false);
  if (!grupo) return res.status(404).json({ sucesso: false, erro: 'Código de grupo não encontrado ou grupo desativado. Confira o código com o diretor do grupo.' });
  const anterior = { grupo_id: empresa.grupo_id || null, regiao: empresa.regiao || null, grupo_entrou_em: empresa.grupo_entrou_em || null, grupo_entrou_por: empresa.grupo_entrou_por || null };
  empresa.grupo_id = Number(grupo.id);
  empresa.regiao = regiao;
  empresa.grupo_entrou_em = agora();
  empresa.grupo_entrou_por = req.usuario.matricula || String(req.usuario.id || '');
  try {
    await persistirVinculoEmpresa(empresa);
  } catch (e) {
    Object.assign(empresa, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível entrar no grupo: ' + e.message });
  }
  res.json({ sucesso: true, grupo: grupoPublico(grupo, false), regiao: empresa.regiao, mensagem: 'Sua empresa entrou no grupo ' + grupo.nome + '. A diretoria passa a ver o consolidado; sua operação continua isolada.' });
});

app.post('/api/grupo/sair', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  if ((req.body || {}).confirmacao !== true) return res.status(400).json({ sucesso: false, erro: 'Confirme a saída da sua empresa do grupo.' });
  if (!empresa.grupo_id) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum.' });
  const grupo = grupoPorId(empresa.grupo_id);
  const anterior = { grupo_id: empresa.grupo_id, regiao: empresa.regiao || null, grupo_entrou_em: empresa.grupo_entrou_em || null, grupo_entrou_por: empresa.grupo_entrou_por || null };
  empresa.grupo_id = null;
  empresa.regiao = null;
  empresa.grupo_entrou_em = null;
  empresa.grupo_entrou_por = null;
  try {
    await persistirVinculoEmpresa(empresa);
  } catch (e) {
    Object.assign(empresa, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível sair do grupo: ' + e.message });
  }
  res.json({ sucesso: true, mensagem: 'Sua empresa saiu do grupo' + (grupo ? ' ' + grupo.nome : '') + '. A diretoria não vê mais os dados dela.' });
});

app.post('/api/grupo/minha-empresa/regiao', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  if (!empresa.grupo_id) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum.' });
  const anterior = empresa.regiao || null;
  empresa.regiao = normalizarTextoGrupo((req.body || {}).regiao, 80) || null;
  try {
    await persistirVinculoEmpresa(empresa);
  } catch (e) {
    empresa.regiao = anterior;
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar a região: ' + e.message });
  }
  res.json({ sucesso: true, regiao: empresa.regiao });
});

app.get('/api/grupo/consolidado', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const periodo = periodoConsolidado(req);
  if (!periodo) return res.status(400).json({ sucesso: false, erro: 'Período inválido: a data inicial precisa ser anterior à final.' });
  // Snapshot diário do valor da marca (sql/28) das empresas do escopo
  // de quem lê, antes de montar a resposta — a série já inclui hoje.
  // Falha aqui nunca derruba o consolidado.
  try { await snapshotValorMarcaGrupo(ctx.grupo, empresasEscopoDiretor(ctx.diretor, ctx.grupo)); } catch (e) { /* histórico é acessório */ }
  res.json(consolidadoGrupo(ctx.diretor, ctx.grupo, periodo));
});


app.get('/api/grupo/mercado', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (!PAPEIS_MERCADO_GRUPO.includes(ctx.diretor.papel)) {
    return res.status(403).json({ sucesso: false, erro: 'A faixa de mercado é exclusiva do CEO e do vice-presidente do grupo.' });
  }
  if (gruposIndisponiveis(res)) return;
  const mercado = await mercadoGrupo();
  res.json({ sucesso: true, mercado });
});

app.get('/api/grupo/diretores', (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  res.json({
    sucesso: true,
    diretores: (DB.grupo_diretores || [])
      .filter(d => Number(d.grupo_id) === Number(ctx.grupo.id))
      .map(diretorPublico)
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
  });
});

function exigirDiretorDoGrupoGestao(req, res) {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return null;
  if (ctx.diretor.papel !== 'DIRETOR_GRUPO') {
    res.status(403).json({ sucesso: false, erro: 'Somente o diretor do grupo cadastra diretores e define regiões das empresas.' });
    return null;
  }
  return ctx;
}
function validarPapelRegiaoDiretor(papel, regiao) {
  if (!PAPEIS_DIRETORIA.includes(papel)) return 'Papel de diretoria inválido.';
  if (papel === 'DIRETOR_REGIONAL' && !regiao) return 'Diretor regional precisa de uma região.';
  return '';
}

app.post('/api/grupo/diretores', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const b = req.body || {};
  const nome = normalizarTextoGrupo(b.nome, 120);
  const matricula = String(b.matricula || '').trim();
  const papel = String(b.papel || '').trim().toUpperCase();
  const regiao = papel === 'DIRETOR_REGIONAL' ? (normalizarTextoGrupo(b.regiao, 80) || null) : null;
  const senhaDefinida = String(b.senha_temporaria || '').trim();
  if (!nome) return res.status(400).json({ sucesso: false, erro: 'Informe o nome do diretor.' });
  const problemaMatricula = problemaMatriculaDiretoria(matricula);
  if (problemaMatricula) return res.status(400).json({ sucesso: false, erro: problemaMatricula });
  const problemaPapel = validarPapelRegiaoDiretor(papel, regiao);
  if (problemaPapel) return res.status(400).json({ sucesso: false, erro: problemaPapel });
  if (senhaDefinida) {
    const problema = problemaSenha(senhaDefinida);
    if (problema) return res.status(400).json({ sucesso: false, erro: problema });
  }
  const senhaTemporaria = senhaDefinida || gerarSenhaTemporariaDiretoria();
  const diretor = {
    grupo_id: Number(ctx.grupo.id), nome, matricula,
    senha_hash: hashSenha(senhaTemporaria), papel, regiao, ativo: true,
    deve_trocar_senha: true, tentativas_login: 0, bloqueado_ate: null,
    ultimo_login_em: null, criado_em: agora(), atualizado_em: agora()
  };
  try {
    if (USAR_SUPABASE) {
      const { data, error } = await supabase.from('grupo_diretores').insert({
        grupo_id: diretor.grupo_id, nome, matricula, senha_hash: diretor.senha_hash,
        papel, regiao, ativo: true, deve_trocar_senha: true,
        criado_em: diretor.criado_em, atualizado_em: diretor.atualizado_em
      }).select().single();
      if (error) throw error;
      diretor.id = data.id;
    } else {
      diretor.id = nextId('grupo_diretores');
    }
    DB.grupo_diretores = DB.grupo_diretores || [];
    DB.grupo_diretores.push(diretor);
    if (!USAR_SUPABASE) saveDB();
  } catch (e) {
    const erroVice = erroCadastroVice(e, papel);
    if (erroVice) return res.status(503).json({ sucesso: false, erro: erroVice });
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível cadastrar o diretor: ' + e.message });
  }
  res.status(201).json({
    sucesso: true, diretor: diretorPublico(diretor), senha_temporaria: senhaTemporaria,
    mensagem: 'Diretor cadastrado. Entregue a matrícula e a senha temporária — ela só aparece agora e será trocada no primeiro acesso.'
  });
});

app.post('/api/grupo/diretores/:id/editar', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const diretor = diretorPorId(req.params.id);
  if (!diretor || Number(diretor.grupo_id) !== Number(ctx.grupo.id)) {
    return res.status(404).json({ sucesso: false, erro: 'Diretor não encontrado neste grupo.' });
  }
  const b = req.body || {};
  const anterior = { ...diretor };
  if (b.nome !== undefined) diretor.nome = normalizarTextoGrupo(b.nome, 120) || diretor.nome;
  if (b.papel !== undefined) diretor.papel = String(b.papel || '').trim().toUpperCase();
  diretor.regiao = diretor.papel === 'DIRETOR_REGIONAL'
    ? (normalizarTextoGrupo(b.regiao !== undefined ? b.regiao : diretor.regiao, 80) || null)
    : null;
  if (b.ativo !== undefined) diretor.ativo = b.ativo !== false;
  const problemaPapel = validarPapelRegiaoDiretor(diretor.papel, diretor.regiao);
  if (problemaPapel) { Object.assign(diretor, anterior); return res.status(400).json({ sucesso: false, erro: problemaPapel }); }
  const souEu = String(diretor.id) === String(ctx.diretor.id);
  if (souEu && (diretor.papel !== 'DIRETOR_GRUPO' || diretor.ativo === false)) {
    Object.assign(diretor, anterior);
    return res.status(409).json({ sucesso: false, erro: 'Você não pode rebaixar nem desativar o seu próprio acesso de diretor do grupo.' });
  }
  if (anterior.papel === 'DIRETOR_GRUPO' && anterior.ativo !== false && (diretor.papel !== 'DIRETOR_GRUPO' || diretor.ativo === false)) {
    const outros = (DB.grupo_diretores || []).filter(d => Number(d.grupo_id) === Number(ctx.grupo.id) && d.papel === 'DIRETOR_GRUPO' && d.ativo !== false && String(d.id) !== String(diretor.id));
    if (!outros.length) {
      Object.assign(diretor, anterior);
      return res.status(409).json({ sucesso: false, erro: 'O grupo precisa de pelo menos um diretor do grupo ativo.' });
    }
  }
  try {
    await persistirDiretor(diretor);
  } catch (e) {
    Object.assign(diretor, anterior);
    const erroVice = erroCadastroVice(e, diretor.papel);
    if (erroVice) return res.status(503).json({ sucesso: false, erro: erroVice });
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar o diretor: ' + e.message });
  }
  if (diretor.ativo === false) revogarSessoesDiretor(diretor.id);
  res.json({ sucesso: true, diretor: diretorPublico(diretor) });
});

app.post('/api/grupo/diretores/:id/desativar', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const diretor = diretorPorId(req.params.id);
  if (!diretor || Number(diretor.grupo_id) !== Number(ctx.grupo.id)) {
    return res.status(404).json({ sucesso: false, erro: 'Diretor não encontrado neste grupo.' });
  }
  if (String(diretor.id) === String(ctx.diretor.id)) {
    return res.status(409).json({ sucesso: false, erro: 'Você não pode desativar o seu próprio acesso.' });
  }
  if (diretor.papel === 'DIRETOR_GRUPO' && diretor.ativo !== false) {
    const outros = (DB.grupo_diretores || []).filter(d => Number(d.grupo_id) === Number(ctx.grupo.id) && d.papel === 'DIRETOR_GRUPO' && d.ativo !== false && String(d.id) !== String(diretor.id));
    if (!outros.length) return res.status(409).json({ sucesso: false, erro: 'O grupo precisa de pelo menos um diretor do grupo ativo.' });
  }
  const anterior = diretor.ativo;
  diretor.ativo = false;
  try {
    await persistirDiretor(diretor);
  } catch (e) {
    diretor.ativo = anterior;
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível desativar o diretor: ' + e.message });
  }
  revogarSessoesDiretor(diretor.id);
  res.json({ sucesso: true, diretor: diretorPublico(diretor), mensagem: 'Acesso de diretoria desativado e sessões encerradas.' });
});

app.post('/api/grupo/diretores/:id/redefinir-senha', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const diretor = diretorPorId(req.params.id);
  if (!diretor || Number(diretor.grupo_id) !== Number(ctx.grupo.id)) {
    return res.status(404).json({ sucesso: false, erro: 'Diretor não encontrado neste grupo.' });
  }
  const senhaDefinida = String((req.body || {}).senha_temporaria || '').trim();
  if (senhaDefinida) {
    const problema = problemaSenha(senhaDefinida);
    if (problema) return res.status(400).json({ sucesso: false, erro: problema });
  }
  const senhaTemporaria = senhaDefinida || gerarSenhaTemporariaDiretoria();
  const anterior = { senha_hash: diretor.senha_hash, deve_trocar_senha: diretor.deve_trocar_senha, tentativas_login: diretor.tentativas_login, bloqueado_ate: diretor.bloqueado_ate };
  diretor.senha_hash = hashSenha(senhaTemporaria);
  diretor.deve_trocar_senha = true;
  diretor.tentativas_login = 0;
  diretor.bloqueado_ate = null;
  try {
    await persistirDiretor(diretor);
  } catch (e) {
    Object.assign(diretor, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível redefinir a senha: ' + e.message });
  }
  revogarSessoesDiretor(diretor.id);
  res.json({ sucesso: true, senha_temporaria: senhaTemporaria, mensagem: 'Senha temporária gerada — ela só aparece agora e será trocada no próximo acesso do diretor.' });
});

app.post('/api/grupo/empresas/:id/regiao', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const empresa = (DB.empresas || []).find(e => Number(e.id) === Number(req.params.id));
  if (!empresa || Number(empresa.grupo_id) !== Number(ctx.grupo.id)) {
    return res.status(404).json({ sucesso: false, erro: 'Empresa não encontrada neste grupo.' });
  }
  const anterior = empresa.regiao || null;
  empresa.regiao = normalizarTextoGrupo((req.body || {}).regiao, 80) || null;
  try {
    await persistirVinculoEmpresa(empresa);
  } catch (e) {
    empresa.regiao = anterior;
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar a região: ' + e.message });
  }
  res.json({ sucesso: true, empresa_id: Number(empresa.id), regiao: empresa.regiao });
});

// ----- Prestação de contas mensal ao grupo (sql/28) -----
// ADM da empresa (em grupo) vê o resumo gerado do mês e envia com
// observação opcional. Enviada não se edita: correção só com
// reabertura do diretor do grupo + novo envio (auditado). Diretoria
// vê por escopo (regional só a região dele); marcar vista vale para
// diretor do grupo, CEO, vice e regional (na região dele); CFO e
// conselheiro só leem. Quem não enviou aparece como PENDENTE.
const PAPEIS_VISTA_PRESTACAO = ['DIRETOR_GRUPO', 'CEO', 'VICE_PRESIDENTE', 'DIRETOR_REGIONAL'];
function periodoPrestacaoPedido(req) {
  const bruto = String((req.query && req.query.periodo) || (req.body && req.body.periodo) || '').trim();
  const periodo = bruto || hoje().slice(0, 7);
  return periodoDoMesGrupo(periodo) ? periodo : null;
}

app.get('/api/grupo/minha-empresa/prestacao', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const periodo = periodoPrestacaoPedido(req);
  if (!periodo) return res.status(400).json({ sucesso: false, erro: 'Período inválido: use AAAA-MM, sem mês futuro.' });
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.json({ sucesso: true, disponivel: false, em_grupo: false, periodo, erro: 'Sua empresa não faz parte de grupo nenhum.' });
  if (!(await garantirTabelasGrupo28())) {
    return res.json({ sucesso: true, disponivel: false, em_grupo: true, periodo, grupo: grupoPublico(grupo, false), erro: ERRO_GRUPO_SQL28 });
  }
  const prestacao = prestacaoDaEmpresaPeriodo(empresa.id, periodo);
  const historico = (DB.grupo_prestacoes || [])
    .filter(p => Number(p.empresa_id) === Number(empresa.id) && String(p.periodo) !== periodo)
    .sort((a, b) => String(b.periodo).localeCompare(String(a.periodo)))
    .slice(0, 12).map(prestacaoPublica);
  res.json({
    sucesso: true, disponivel: true, em_grupo: true, periodo,
    grupo: grupoPublico(grupo, false),
    status: prestacao ? prestacao.status : 'PENDENTE',
    prestacao: prestacaoPublica(prestacao),
    // Resumo ao vivo só enquanto não enviou; depois vale o registro.
    resumo_atual: (!prestacao || prestacao.status === 'PENDENTE')
      ? resumoPrestacaoGrupo(empresa, periodo) : null,
    historico
  });
});

app.post('/api/grupo/minha-empresa/prestacao/enviar', async (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const periodo = periodoPrestacaoPedido(req);
  if (!periodo) return res.status(400).json({ sucesso: false, erro: 'Período inválido: use AAAA-MM, sem mês futuro.' });
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum — não há a quem prestar contas.' });
  if (!(await garantirTabelasGrupo28())) {
    return res.status(503).json({ sucesso: false, disponivel: false, erro: ERRO_GRUPO_SQL28 });
  }
  let prestacao = prestacaoDaEmpresaPeriodo(empresa.id, periodo);
  if (prestacao && prestacao.status !== 'PENDENTE') {
    return res.status(409).json({ sucesso: false, erro: 'A prestação de ' + periodo + ' já foi enviada e não se edita. Para corrigir, peça a reabertura ao diretor do grupo.' });
  }
  const observacao = String((req.body || {}).observacao || '').trim().slice(0, 2000) || null;
  const anterior = prestacao ? { ...prestacao } : null;
  if (!prestacao) {
    prestacao = {
      grupo_id: Number(grupo.id), empresa_id: Number(empresa.id), periodo,
      status: 'PENDENTE', resumo: null, observacao: null,
      enviada_por: null, enviada_em: null, vista_por: null, vista_em: null,
      reaberta_por: null, reaberta_em: null, envios: 0, criado_em: agora()
    };
    DB.grupo_prestacoes = DB.grupo_prestacoes || [];
    if (!USAR_SUPABASE) prestacao.id = nextId('grupo_prestacoes');
    DB.grupo_prestacoes.push(prestacao);
  }
  prestacao.grupo_id = Number(grupo.id);
  prestacao.status = 'ENVIADA';
  prestacao.resumo = resumoPrestacaoGrupo(empresa, periodo);
  prestacao.observacao = observacao;
  prestacao.enviada_por = (req.usuario.nome || '') + (req.usuario.matricula ? ' (' + req.usuario.matricula + ')' : '');
  prestacao.enviada_em = agora();
  prestacao.vista_por = null;
  prestacao.vista_em = null;
  prestacao.envios = Number(prestacao.envios || 0) + 1;
  try {
    await persistirPrestacao(prestacao);
    if (!USAR_SUPABASE) saveDB();
  } catch (e) {
    if (anterior) Object.assign(prestacao, anterior);
    else DB.grupo_prestacoes = (DB.grupo_prestacoes || []).filter(p => p !== prestacao);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível enviar a prestação de contas: ' + e.message });
  }
  res.json({ sucesso: true, prestacao: prestacaoPublica(prestacao), mensagem: 'Prestação de contas de ' + periodo + ' enviada ao grupo ' + grupo.nome + '.' });
});

app.get('/api/grupo/prestacoes', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const periodo = periodoPrestacaoPedido(req);
  if (!periodo) return res.status(400).json({ sucesso: false, erro: 'Período inválido: use AAAA-MM, sem mês futuro.' });
  if (!(await garantirTabelasGrupo28())) {
    return res.json({ sucesso: true, disponivel: false, periodo, prestacoes: [], erro: ERRO_GRUPO_SQL28 });
  }
  const empresas = empresasEscopoDiretor(ctx.diretor, ctx.grupo)
    .sort((a, b) => String(nomePublicoEmpresa(a.id)).localeCompare(String(nomePublicoEmpresa(b.id)), 'pt-BR'));
  const prestacoes = empresas.map(empresa => {
    const p = prestacaoDaEmpresaPeriodo(empresa.id, periodo);
    return {
      empresa_id: Number(empresa.id),
      nome: nomePublicoEmpresa(empresa.id),
      regiao: empresa.regiao || null,
      periodo,
      status: p ? p.status : 'PENDENTE',
      prestacao: prestacaoPublica(p)
    };
  });
  res.json({
    sucesso: true, disponivel: true, periodo,
    escopo: ctx.diretor.papel === 'DIRETOR_REGIONAL'
      ? { tipo: 'regiao', regiao: ctx.diretor.regiao || null }
      : { tipo: 'grupo', regiao: null },
    pode_marcar_vista: PAPEIS_VISTA_PRESTACAO.includes(ctx.diretor.papel),
    pode_reabrir: ctx.diretor.papel === 'DIRETOR_GRUPO',
    prestacoes
  });
});

function prestacaoNoEscopoDiretor(ctx, id) {
  const p = (DB.grupo_prestacoes || []).find(x => Number(x.id) === Number(id));
  if (!p || Number(p.grupo_id) !== Number(ctx.grupo.id)) return null;
  const noEscopo = empresasEscopoDiretor(ctx.diretor, ctx.grupo)
    .some(e => Number(e.id) === Number(p.empresa_id));
  return noEscopo ? p : null;
}

app.post('/api/grupo/prestacoes/:id/vista', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  if (!PAPEIS_VISTA_PRESTACAO.includes(ctx.diretor.papel)) {
    return res.status(403).json({ sucesso: false, erro: 'Quem marca a prestação como vista é o diretor do grupo, o CEO, o vice-presidente ou o diretor regional da região.' });
  }
  if (!(await garantirTabelasGrupo28())) {
    return res.status(503).json({ sucesso: false, disponivel: false, erro: ERRO_GRUPO_SQL28 });
  }
  const prestacao = prestacaoNoEscopoDiretor(ctx, req.params.id);
  if (!prestacao) return res.status(404).json({ sucesso: false, erro: 'Prestação de contas não encontrada neste escopo.' });
  if (prestacao.status === 'PENDENTE') {
    return res.status(409).json({ sucesso: false, erro: 'A empresa ainda não enviou a prestação deste período.' });
  }
  if (prestacao.status === 'VISTA') {
    return res.json({ sucesso: true, prestacao: prestacaoPublica(prestacao), mensagem: 'Prestação já estava marcada como vista.' });
  }
  const anterior = { status: prestacao.status, vista_por: prestacao.vista_por, vista_em: prestacao.vista_em };
  prestacao.status = 'VISTA';
  prestacao.vista_por = ctx.diretor.nome + ' (' + (ROTULOS_PAPEL_DIRETORIA[ctx.diretor.papel] || ctx.diretor.papel) + ')';
  prestacao.vista_em = agora();
  try {
    await persistirPrestacao(prestacao);
    if (!USAR_SUPABASE) saveDB();
  } catch (e) {
    Object.assign(prestacao, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível marcar como vista: ' + e.message });
  }
  res.json({ sucesso: true, prestacao: prestacaoPublica(prestacao), mensagem: 'Prestação de contas marcada como vista.' });
});

app.post('/api/grupo/prestacoes/:id/reabrir', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  if (ctx.diretor.papel !== 'DIRETOR_GRUPO') {
    return res.status(403).json({ sucesso: false, erro: 'Somente o diretor do grupo reabre uma prestação de contas enviada.' });
  }
  if (!(await garantirTabelasGrupo28())) {
    return res.status(503).json({ sucesso: false, disponivel: false, erro: ERRO_GRUPO_SQL28 });
  }
  const prestacao = prestacaoNoEscopoDiretor(ctx, req.params.id);
  if (!prestacao) return res.status(404).json({ sucesso: false, erro: 'Prestação de contas não encontrada neste escopo.' });
  if (prestacao.status === 'PENDENTE') {
    return res.status(409).json({ sucesso: false, erro: 'Esta prestação já está pendente de envio.' });
  }
  const anterior = { ...prestacao };
  prestacao.status = 'PENDENTE';
  prestacao.vista_por = null;
  prestacao.vista_em = null;
  prestacao.reaberta_por = ctx.diretor.nome + ' (' + (ROTULOS_PAPEL_DIRETORIA[ctx.diretor.papel] || ctx.diretor.papel) + ')';
  prestacao.reaberta_em = agora();
  try {
    await persistirPrestacao(prestacao);
    if (!USAR_SUPABASE) saveDB();
  } catch (e) {
    Object.assign(prestacao, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível reabrir a prestação: ' + e.message });
  }
  res.json({ sucesso: true, prestacao: prestacaoPublica(prestacao), mensagem: 'Prestação reaberta: o ADM da empresa pode corrigir a observação e enviar de novo. O envio anterior fica auditado.' });
});

// ===== GRUPO: CAMADAS SEGUINTES (projeção, estratégias, análise
// matinal, compra/venda de marcas, eleição de CEO, permissões) =====
// Sem migração nova: projeção/estratégias/análise são calculadas dos
// dados reais na leitura; análise registrada, propostas de marca,
// eleições e auditoria ficam em JSON em `configuracoes_sistema`
// (chave grupo_camadas_<grupo_id>, ancorada na empresa dona do grupo —
// mesmo padrão grade/lotes/garantias; /api/status segue 95/95 e a
// sql/33 continua reservada para a cobrança). Nada aqui opera dentro
// das empresas: diretoria lê o consolidado do escopo dela (regional só
// a região), ADM decide pela própria empresa (opt-in), e nenhum papel
// ou dono muda automaticamente — eleição apurada e proposta aceita só
// viram efeito com confirmação registrada de quem tem autoridade.
// Empresa sem grupo não vê nada disso; a Casa de Assados não muda.

// ----- Armazenamento das camadas (JSON por grupo) -----
function chaveCamadasGrupo(grupoId) { return 'grupo_camadas_' + Number(grupoId); }
function lerCamadasGrupo(grupo) {
  const padrao = { analises: [], propostas_marca: [], eleicoes: [], auditoria: [] };
  try {
    const bruto = configSistema(chaveCamadasGrupo(grupo.id), grupo.dono_empresa_id);
    if (!bruto) return padrao;
    const v = JSON.parse(bruto);
    if (!v || typeof v !== 'object') return padrao;
    return {
      analises: Array.isArray(v.analises) ? v.analises : [],
      propostas_marca: Array.isArray(v.propostas_marca) ? v.propostas_marca : [],
      eleicoes: Array.isArray(v.eleicoes) ? v.eleicoes : [],
      auditoria: Array.isArray(v.auditoria) ? v.auditoria : []
    };
  } catch (e) { return padrao; }
}
function salvarCamadasGrupo(grupo, camadas) {
  // Tetos de sanidade: o JSON não cresce sem limite (análises diárias
  // e auditoria são as listas que mais crescem).
  camadas.analises = (camadas.analises || []).slice(-90);
  camadas.auditoria = (camadas.auditoria || []).slice(-500);
  salvarConfigSistema(chaveCamadasGrupo(grupo.id), JSON.stringify(camadas), grupo.dono_empresa_id);
  saveDB(['configuracoes_sistema']);
}
function auditarCamadaGrupo(camadas, ator, acao, detalhe) {
  camadas.auditoria = camadas.auditoria || [];
  camadas.auditoria.push({ em: agora(), ator: String(ator || ''), acao, detalhe: String(detalhe || '').slice(0, 500) });
}
function proximoIdCamada(lista) {
  return (lista || []).reduce((m, r) => Math.max(m, Number(r && r.id) || 0), 0) + 1;
}
function atorDiretoria(diretor) {
  return diretor.nome + ' (' + (ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel) + ')';
}
function atorAdmEmpresa(req, empresa) {
  return (req.usuario.nome || 'ADM') + ' — ADM de ' + nomePublicoEmpresa(empresa.id)
    + (req.usuario.matricula ? ' (' + req.usuario.matricula + ')' : '');
}

// ----- 1) Projeção de lucro/prejuízo (estimativa, método aberto) -----
// Método (documentado também na tela): para cada empresa, olha os
// últimos 6 meses fechados + mês corrente parcial, mês a mês
// (resultado = vendas − contas a pagar baixadas, mesmo critério do
// semáforo). Base = média mensal ponderada (peso maior para os meses
// recentes: 1,2,3...). Tendência = variação média mês a mês dos
// últimos meses com dado, limitada a ±15% ao mês. Sazonalidade: só
// entra se houver o mesmo mês do ano anterior com dado (fator =
// vendas daquele mês ÷ média mensal de vendas, limitado a 0,7–1,3);
// sem esse dado, fator 1 e a tela diz que não há sazonalidade.
// Horizonte: próximos 3 meses. Ajuste de caixa conhecido: contas
// abertas com vencimento dentro do horizonte entram como linha
// separada (a receber − a pagar), sem misturar com o resultado
// projetado. Sem nenhum mês com lançamento = "sem dados
// suficientes", sem número inventado. É ESTIMATIVA para decisão,
// não promessa nem contabilidade.
const PROJECAO_MESES_HISTORICO = 6;
const PROJECAO_HORIZONTE_MESES = 3;
function mesRelativoGrupo(baseMes, deslocamento) {
  const ano = Number(baseMes.slice(0, 4)); const mes = Number(baseMes.slice(5, 7));
  const d = new Date(Date.UTC(ano, mes - 1 + deslocamento, 1));
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
function rotuloMesGrupo(mes) {
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return nomes[Number(mes.slice(5, 7)) - 1] + '/' + mes.slice(0, 4);
}
function resultadoMensalEmpresaGrupo(empresa, mes) {
  const periodo = periodoDoMesGrupo(mes);
  if (!periodo) return null;
  const r = resumoEmpresaGrupo(empresa, periodo, []);
  return {
    mes, rotulo: rotuloMesGrupo(mes),
    vendas: r.vendas_periodo, despesas_pagas: r.despesas_periodo,
    resultado: r.resultado_periodo,
    tem_dado: r.vendas_periodo !== 0 || r.despesas_periodo !== 0
  };
}
function projecaoEmpresaGrupo(empresa) {
  const mesAtual = hoje().slice(0, 7);
  const historico = [];
  for (let i = PROJECAO_MESES_HISTORICO; i >= 1; i--) {
    const linha = resultadoMensalEmpresaGrupo(empresa, mesRelativoGrupo(mesAtual, -i));
    if (linha) historico.push(linha);
  }
  const comDado = historico.filter(h => h.tem_dado);
  const atual = resultadoMensalEmpresaGrupo(empresa, mesAtual);
  const base = {
    empresa_id: Number(empresa.id),
    nome: nomePublicoEmpresa(empresa.id),
    regiao: empresa.regiao || null,
    estimativa: true,
    horizonte_meses: PROJECAO_HORIZONTE_MESES,
    historico,
    mes_corrente_parcial: atual
  };
  if (!comDado.length) {
    return {
      ...base, disponivel: false,
      motivo: 'Sem dados suficientes: nenhum lançamento de venda ou despesa paga nos últimos ' + PROJECAO_MESES_HISTORICO + ' meses fechados. A projeção aparece quando houver histórico real.',
      meses: [], total_projetado: null
    };
  }
  // Média ponderada (mês mais recente pesa mais).
  let somaPesos = 0; let somaResultado = 0; let somaVendas = 0;
  comDado.forEach((h, i) => {
    const peso = i + 1;
    somaPesos += peso;
    somaResultado += h.resultado * peso;
    somaVendas += h.vendas * peso;
  });
  const mediaResultado = somaResultado / somaPesos;
  const mediaVendas = somaVendas / somaPesos;
  // Tendência: variação média mês a mês (só pares com vendas > 0 no
  // mês base, para não dividir por zero), limitada a ±15%/mês.
  const variacoes = [];
  for (let i = 1; i < comDado.length; i++) {
    if (comDado[i - 1].vendas > 0) variacoes.push(comDado[i].vendas / comDado[i - 1].vendas - 1);
  }
  const tendenciaBruta = variacoes.length
    ? variacoes.reduce((s, v) => s + v, 0) / variacoes.length : 0;
  const tendencia = Math.max(-0.15, Math.min(0.15, tendenciaBruta));
  // Contas abertas com vencimento no horizonte (ajuste de caixa).
  const empresaId = Number(empresa.id);
  const fimHorizonte = mesRelativoGrupo(mesAtual, PROJECAO_HORIZONTE_MESES) + '-31';
  const abertas = daEmpresa(empresaId, DB.contas || []).filter(c =>
    ['ABERTO', 'ABERTA', 'PENDENTE', 'AGUARDANDO_CAIXA', 'VENCIDO', 'VENCIDA'].includes(String(c.status || '').toUpperCase()));
  const somaAbertasAte = (tipos, ate) => arred2(abertas
    .filter(c => tipos.includes(String(c.tipo || '').toUpperCase())
      && String(c.vencimento || '').slice(0, 10) && String(c.vencimento).slice(0, 10) <= ate)
    .reduce((s, c) => s + Number(c.valor_aberto ?? c.valor ?? 0), 0));
  const receberHorizonte = somaAbertasAte(['RECEBER', 'RECEITA', 'CREDITO', 'CRÉDITO'], fimHorizonte);
  const pagarHorizonte = somaAbertasAte(['PAGAR', 'DESPESA', 'DEBITO', 'DÉBITO'], fimHorizonte);
  const meses = [];
  for (let i = 1; i <= PROJECAO_HORIZONTE_MESES; i++) {
    const mes = mesRelativoGrupo(mesAtual, i);
    // Sazonalidade só com o mesmo mês do ano anterior lançado.
    const mesmoMesAnoAnterior = resultadoMensalEmpresaGrupo(empresa, mesRelativoGrupo(mes, -12));
    let fatorSazonal = 1; let sazonalidadeAplicada = false;
    if (mesmoMesAnoAnterior && mesmoMesAnoAnterior.tem_dado && mediaVendas > 0) {
      fatorSazonal = Math.max(0.7, Math.min(1.3, mesmoMesAnoAnterior.vendas / mediaVendas));
      sazonalidadeAplicada = true;
    }
    const resultado = arred2(mediaResultado * Math.pow(1 + tendencia, i) * fatorSazonal);
    meses.push({
      mes, rotulo: rotuloMesGrupo(mes), resultado_projetado: resultado,
      fator_sazonal: arred2(fatorSazonal * 100) / 100,
      sazonalidade_aplicada: sazonalidadeAplicada
    });
  }
  const totalProjetado = arred2(meses.reduce((s, m) => s + m.resultado_projetado, 0));
  return {
    ...base, disponivel: true, motivo: null,
    meses_com_dado: comDado.length,
    media_mensal_resultado: arred2(mediaResultado),
    media_mensal_vendas: arred2(mediaVendas),
    tendencia_mensal_pct: arred2(tendencia * 100),
    meses,
    total_projetado: totalProjetado,
    caixa_conhecido_horizonte: {
      receber_aberto_ate_fim_horizonte: receberHorizonte,
      pagar_aberto_ate_fim_horizonte: pagarHorizonte,
      saldo: arred2(receberHorizonte - pagarHorizonte)
    },
    metodo: 'Média mensal ponderada do resultado (vendas − despesas pagas) dos últimos ' + PROJECAO_MESES_HISTORICO
      + ' meses fechados com dado, tendência média das vendas limitada a ±15%/mês, sazonalidade só quando há o mesmo mês do ano anterior lançado. Contas abertas vencendo no horizonte entram como ajuste de caixa separado.'
  };
}
function projecaoEscopoGrupo(diretor, grupo) {
  const empresas = empresasEscopoDiretor(diretor, grupo)
    .sort((a, b) => String(nomePublicoEmpresa(a.id)).localeCompare(String(nomePublicoEmpresa(b.id)), 'pt-BR'));
  const projecoes = empresas.map(projecaoEmpresaGrupo);
  const comProjecao = projecoes.filter(p => p.disponivel);
  const mesesGrupo = [];
  for (let i = 0; i < PROJECAO_HORIZONTE_MESES; i++) {
    const referencia = comProjecao.length ? comProjecao[0].meses[i] : null;
    mesesGrupo.push({
      mes: referencia ? referencia.mes : mesRelativoGrupo(hoje().slice(0, 7), i + 1),
      rotulo: referencia ? referencia.rotulo : rotuloMesGrupo(mesRelativoGrupo(hoje().slice(0, 7), i + 1)),
      resultado_projetado: arred2(comProjecao.reduce((s, p) => s + p.meses[i].resultado_projetado, 0))
    });
  }
  return {
    empresas: projecoes,
    grupo: {
      disponivel: comProjecao.length > 0,
      empresas_com_projecao: comProjecao.length,
      empresas_sem_dados: projecoes.length - comProjecao.length,
      meses: mesesGrupo,
      total_projetado: comProjecao.length ? arred2(mesesGrupo.reduce((s, m) => s + m.resultado_projetado, 0)) : null,
      caixa_conhecido_saldo: arred2(comProjecao.reduce((s, p) => s + p.caixa_conhecido_horizonte.saldo, 0))
    }
  };
}

app.get('/api/grupo/projecao', (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const projecao = projecaoEscopoGrupo(ctx.diretor, ctx.grupo);
  res.json({
    sucesso: true, estimativa: true,
    aviso: 'Projeção é estimativa calculada dos lançamentos reais — não é promessa de resultado nem substitui a contabilidade.',
    escopo: ctx.diretor.papel === 'DIRETOR_REGIONAL'
      ? { tipo: 'regiao', regiao: ctx.diretor.regiao || null } : { tipo: 'grupo', regiao: null },
    ...projecao
  });
});

// ----- 2) Estratégias para déficit/superávit (regras abertas) -----
// Biblioteca de regras transparente: cada sugestão carrega o código e
// o texto da regra que disparou e os números que a acionaram. Sem
// caixa-preta: a lista inteira vai na resposta e na tela.
const REGRAS_ESTRATEGIA_GRUPO = [
  { codigo: 'DEF-01', quando: 'Semáforo em déficit (resultado negativo ou a pagar aberto maior que a receber + vendas)', sugestao: 'Plano de caixa de 30 dias: listar tudo que vence, renegociar prazos com fornecedores e congelar gasto não essencial até o semáforo sair do vermelho.' },
  { codigo: 'DEF-02', quando: 'Contas a pagar vencidas acima de zero', sugestao: 'Regularizar as contas vencidas primeiro (juros e protesto custam mais que o desconto de antecipar recebíveis) e negociar parcelamento do restante.' },
  { codigo: 'DEF-03', quando: 'Posição aberta negativa (a pagar aberto maior que a receber aberto)', sugestao: 'Antecipar recebíveis ou alongar o prazo de compra: o buraco é de prazo, não necessariamente de margem — casar vencimento de compra com recebimento.' },
  { codigo: 'DEF-04', quando: 'Margem do período abaixo de 5% com vendas no período', sugestao: 'Revisar preço e custo dos itens que mais vendem: margem abaixo de 5% não absorve um mês fraco. Conferir custo cadastrado e desconto dado no balcão.' },
  { codigo: 'DEF-05', quando: 'Projeção de 3 meses negativa', sugestao: 'A tendência aponta prejuízo no trimestre: cortar custo fixo agora e/ou reforçar venda (campanha, loja online) antes que o caixa aperte — rever a projeção no mês que vem.' },
  { codigo: 'ATE-01', quando: 'Semáforo em atenção', sugestao: 'Acompanhar semanalmente: conferir vencimentos dos próximos 15 dias e a margem das vendas recentes para não escorregar para déficit.' },
  { codigo: 'SUP-01', quando: 'Semáforo em superávit e posição aberta positiva', sugestao: 'Superávit com caixa folgado: formar reserva de 1 a 3 meses de custo fixo antes de expandir; depois, avaliar reinvestir (estoque, equipamento, nova unidade).' },
  { codigo: 'SUP-02', quando: 'Superávit com crescimento de vendas acima de 10% contra o período anterior', sugestao: 'Crescimento forte: garantir estoque e equipe para não perder venda, e travar preço de compra dos itens principais enquanto o volume sobe.' },
  { codigo: 'SUP-03', quando: 'Projeção de 3 meses positiva e maior que a média mensal histórica × 3', sugestao: 'Tendência de alta: planejar o uso do excedente projetado (reserva, quitar dívida cara ou investir) em vez de deixar parado.' },
  { codigo: 'GOV-01', quando: 'Prestação de contas do mês pendente', sugestao: 'Cobrar o envio da prestação de contas do mês: sem o resumo registrado, a diretoria decide no escuro.' },
  { codigo: 'GOV-02', quando: 'Empresa sem dados no período (semáforo sem dados)', sugestao: 'Sem lançamentos não há diagnóstico: confirmar se a empresa está operando no ERP e lançar vendas/despesas — ou registrar a pausa.' }
];
function estrategiasEmpresaGrupo(resumo, projecao, prestacaoStatus) {
  const regra = (codigo) => REGRAS_ESTRATEGIA_GRUPO.find(r => r.codigo === codigo);
  const disparadas = [];
  const disparar = (codigo, numeros) => {
    const r = regra(codigo);
    if (r) disparadas.push({ regra: r.codigo, quando: r.quando, sugestao: r.sugestao, numeros });
  };
  if (resumo.saude === 'deficit') disparar('DEF-01', { resultado_periodo: resumo.resultado_periodo, contas_pagar_abertas: resumo.contas_pagar_abertas, contas_receber_abertas: resumo.contas_receber_abertas });
  if (resumo.contas_pagar_vencidas > 0) disparar('DEF-02', { contas_pagar_vencidas: resumo.contas_pagar_vencidas });
  if (resumo.posicao_aberta < 0) disparar('DEF-03', { posicao_aberta: resumo.posicao_aberta });
  if (resumo.vendas_periodo > 0 && resumo.margem_pct !== null && resumo.margem_pct < 5) disparar('DEF-04', { margem_pct: resumo.margem_pct, vendas_periodo: resumo.vendas_periodo });
  if (projecao && projecao.disponivel && projecao.total_projetado < 0) disparar('DEF-05', { total_projetado_3_meses: projecao.total_projetado });
  if (resumo.saude === 'atencao') disparar('ATE-01', { saude: resumo.saude_rotulo, margem_pct: resumo.margem_pct });
  if (resumo.saude === 'superavit' && resumo.posicao_aberta > 0) disparar('SUP-01', { resultado_periodo: resumo.resultado_periodo, posicao_aberta: resumo.posicao_aberta });
  const crescimento = resumo.valor_marca_detalhe ? resumo.valor_marca_detalhe.crescimento_pct : null;
  if (resumo.saude === 'superavit' && crescimento !== null && crescimento > 10) disparar('SUP-02', { crescimento_pct: crescimento });
  if (projecao && projecao.disponivel && projecao.total_projetado > 0
    && projecao.media_mensal_resultado > 0
    && projecao.total_projetado > projecao.media_mensal_resultado * PROJECAO_HORIZONTE_MESES) {
    disparar('SUP-03', { total_projetado_3_meses: projecao.total_projetado, media_mensal_resultado: projecao.media_mensal_resultado });
  }
  if (prestacaoStatus === 'PENDENTE') disparar('GOV-01', { prestacao: 'PENDENTE' });
  if (resumo.saude === 'sem_dados') disparar('GOV-02', { saude: resumo.saude_rotulo });
  return disparadas;
}
function estrategiasEscopoGrupo(diretor, grupo) {
  const periodo = periodoMesCorrenteGrupo();
  const mes = hoje().slice(0, 7);
  const empresas = empresasEscopoDiretor(diretor, grupo)
    .sort((a, b) => String(nomePublicoEmpresa(a.id)).localeCompare(String(nomePublicoEmpresa(b.id)), 'pt-BR'));
  return empresas.map(empresa => {
    const resumo = resumoEmpresaGrupo(empresa, periodo, []);
    const projecao = projecaoEmpresaGrupo(empresa);
    const prestacao = GRUPO_SQL28_OK ? prestacaoDaEmpresaPeriodo(empresa.id, mes) : null;
    const prestacaoStatus = GRUPO_SQL28_OK ? (prestacao ? prestacao.status : 'PENDENTE') : null;
    return {
      empresa_id: Number(empresa.id), nome: resumo.nome, regiao: resumo.regiao,
      saude: resumo.saude, saude_rotulo: resumo.saude_rotulo,
      resultado_periodo: resumo.resultado_periodo, margem_pct: resumo.margem_pct,
      contas_pagar_vencidas: resumo.contas_pagar_vencidas,
      posicao_aberta: resumo.posicao_aberta,
      projecao_total_3_meses: projecao.disponivel ? projecao.total_projetado : null,
      prestacao_status: prestacaoStatus,
      estrategias: estrategiasEmpresaGrupo(resumo, projecao, prestacaoStatus)
    };
  });
}

app.get('/api/grupo/estrategias', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  await garantirTabelasGrupo28();
  res.json({
    sucesso: true,
    aviso: 'Sugestões geradas por regras fixas e abertas (lista abaixo), a partir dos números reais de cada empresa. Não é consultoria automática: a decisão é da diretoria e do ADM de cada empresa.',
    regras: REGRAS_ESTRATEGIA_GRUPO,
    escopo: ctx.diretor.papel === 'DIRETOR_REGIONAL'
      ? { tipo: 'regiao', regiao: ctx.diretor.regiao || null } : { tipo: 'grupo', regiao: null },
    empresas: estrategiasEscopoGrupo(ctx.diretor, ctx.grupo)
  });
});

// ----- 3) Análise matinal do grupo (resumo dos dados, registrado) -----
// Resumo gerado por regras dos dados reais (sem IA externa): semáforos,
// vencidos, prestação pendente, variação da marca, projeção e
// destaques. Gerável sob demanda pela diretoria e registrado com
// data/autor; o painel mostra a última. Envio agendado NÃO existe:
// nenhum canal (e-mail/WhatsApp da diretoria) está configurado para a
// diretoria — quando houver canal, o registro aqui é a fonte.
function gerarAnaliseMatinalGrupo(diretor, grupo) {
  const periodo = periodoMesCorrenteGrupo();
  const mes = hoje().slice(0, 7);
  const empresas = empresasEscopoDiretor(diretor, grupo);
  const resumos = empresas.map(e => resumoEmpresaGrupo(e, periodo, []));
  resumos.forEach(e => { e.valor_marca_historico = historicoValorMarcaEmpresa(e.empresa_id); });
  const variacao = variacaoValorMarcaEscopo(resumos);
  const projecao = projecaoEscopoGrupo(diretor, grupo);
  const estrategias = estrategiasEscopoGrupo(diretor, grupo);
  const prestacoesPendentes = GRUPO_SQL28_OK
    ? empresas.filter(e => {
        const p = prestacaoDaEmpresaPeriodo(e.id, mes);
        return !p || p.status === 'PENDENTE';
      }).map(e => nomePublicoEmpresa(e.id))
    : null;
  const porSaude = (s) => resumos.filter(e => e.saude === s);
  const totalVencidas = arred2(resumos.reduce((s, e) => s + e.contas_pagar_vencidas, 0));
  const totalResultado = arred2(resumos.reduce((s, e) => s + e.resultado_periodo, 0));
  const totalMarca = arred2(resumos.reduce((s, e) => s + e.valor_marca, 0));
  const destaques = [];
  porSaude('deficit').forEach(e => destaques.push('🔴 ' + e.nome + ' em déficit (resultado do mês ' + e.resultado_periodo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ').'));
  resumos.filter(e => e.contas_pagar_vencidas > 0)
    .sort((a, b) => b.contas_pagar_vencidas - a.contas_pagar_vencidas)
    .slice(0, 3)
    .forEach(e => destaques.push('⚠️ ' + e.nome + ' com ' + e.contas_pagar_vencidas.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' em contas a pagar vencidas.'));
  if (prestacoesPendentes && prestacoesPendentes.length) {
    destaques.push('📋 Prestação de contas de ' + mes + ' pendente: ' + prestacoesPendentes.join(', ') + '.');
  }
  if (variacao.variacao_pct !== null) {
    destaques.push((variacao.variacao_pct >= 0 ? '▲' : '▼') + ' Valor das marcas do escopo ' + (variacao.variacao_pct >= 0 ? 'subiu ' : 'caiu ') + Math.abs(variacao.variacao_pct).toLocaleString('pt-BR') + '% desde ' + String(variacao.variacao_desde || '').split('-').reverse().join('/') + '.');
  }
  if (projecao.grupo.disponivel) {
    destaques.push('🔮 Projeção (estimativa) dos próximos 3 meses: ' + projecao.grupo.total_projetado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' somando ' + projecao.grupo.empresas_com_projecao + ' empresa(s) com histórico.');
  } else if (resumos.length) {
    destaques.push('🔮 Sem histórico suficiente para projetar o trimestre — a projeção aparece com lançamentos reais.');
  }
  const melhor = resumos.filter(e => e.saude !== 'sem_dados').sort((a, b) => b.resultado_periodo - a.resultado_periodo)[0];
  if (melhor && melhor.resultado_periodo > 0) {
    destaques.push('🟢 Melhor resultado do mês até aqui: ' + melhor.nome + ' (' + melhor.resultado_periodo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ').');
  }
  if (!destaques.length) destaques.push('Nenhum alerta hoje: sem déficit, sem vencidos e sem pendências no escopo.');
  const sugestoes = [];
  estrategias.forEach(e => e.estrategias.slice(0, 2).forEach(s => {
    sugestoes.push({ empresa: e.nome, regra: s.regra, sugestao: s.sugestao });
  }));
  return {
    data: hoje(),
    gerada_em: agora(),
    gerada_por: atorDiretoria(diretor),
    escopo: diretor.papel === 'DIRETOR_REGIONAL'
      ? { tipo: 'regiao', regiao: diretor.regiao || null } : { tipo: 'grupo', regiao: null },
    grupo_nome: grupo.nome,
    resumo: {
      empresas: resumos.length,
      superavit: porSaude('superavit').length,
      atencao: porSaude('atencao').length,
      deficit: porSaude('deficit').length,
      sem_dados: porSaude('sem_dados').length,
      resultado_mes: totalResultado,
      contas_pagar_vencidas: totalVencidas,
      valor_marcas: totalMarca,
      valor_marcas_variacao_pct: variacao.variacao_pct,
      prestacoes_pendentes: prestacoesPendentes,
      projecao_3_meses: projecao.grupo.total_projetado,
      projecao_disponivel: projecao.grupo.disponivel
    },
    destaques,
    sugestoes: sugestoes.slice(0, 8),
    metodo: 'Resumo gerado por regras fixas dos lançamentos reais (semáforo, vencidos, prestação, histórico da marca e projeção). Sem IA externa e sem envio agendado: nenhum canal da diretoria está configurado.'
  };
}

app.get('/api/grupo/analise-matinal', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  await garantirTabelasGrupo28();
  const camadas = lerCamadasGrupo(ctx.grupo);
  // Regional só relê análise do escopo dele (a do grupo todo mostraria
  // números de outras regiões).
  const visiveis = camadas.analises.filter(a => ctx.diretor.papel !== 'DIRETOR_REGIONAL'
    || (a.escopo && a.escopo.tipo === 'regiao' && mesmaRegiao(a.escopo.regiao, ctx.diretor.regiao)));
  res.json({
    sucesso: true,
    ultima: visiveis.length ? visiveis[visiveis.length - 1] : null,
    historico: visiveis.slice(-14).reverse().map(a => ({
      data: a.data, gerada_em: a.gerada_em, gerada_por: a.gerada_por, escopo: a.escopo
    })),
    envio_agendado: false,
    aviso_envio: 'Análise gerada sob demanda e registrada aqui. Envio agendado não está ativo: nenhum canal (e-mail/WhatsApp) da diretoria está configurado.'
  });
});

app.post('/api/grupo/analise-matinal/gerar', async (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  await garantirTabelasGrupo28();
  const analise = gerarAnaliseMatinalGrupo(ctx.diretor, ctx.grupo);
  const camadas = lerCamadasGrupo(ctx.grupo);
  camadas.analises.push(analise);
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'analise_matinal_gerada',
    'Análise de ' + analise.data + ' (' + (analise.escopo.tipo === 'regiao' ? 'região ' + analise.escopo.regiao : 'grupo todo') + ')');
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.status(201).json({ sucesso: true, analise, mensagem: 'Análise matinal gerada dos dados reais e registrada.' });
});


// ----- 4) Compra/venda de marcas dentro do grupo -----
// Registro de proposta/transação entre empresas do grupo: valor de
// referência = valor da marca calculado (estimativa do painel),
// valor acordado livre entre as partes. Fluxo com opt-in dos dois
// lados: quem propõe é o ADM da empresa compradora ou vendedora; a
// outra empresa aceita/recusa pelo ADM dela; concluir exige as duas
// confirmações registradas. Nada muda sozinho: não move dado
// operacional, não troca dono, não mexe no vínculo com o grupo — é o
// registro auditado do negócio para as partes formalizarem fora.
const STATUS_PROPOSTA_MARCA = ['PROPOSTA', 'ACEITA', 'RECUSADA', 'CONCLUIDA', 'CANCELADA'];
function propostaMarcaPublica(p) {
  return {
    id: p.id, grupo_id: Number(p.grupo_id),
    empresa_marca_id: Number(p.empresa_marca_id),
    empresa_marca_nome: nomePublicoEmpresa(p.empresa_marca_id),
    empresa_compradora_id: Number(p.empresa_compradora_id),
    empresa_compradora_nome: nomePublicoEmpresa(p.empresa_compradora_id),
    valor_referencia: p.valor_referencia,
    valor_acordado: p.valor_acordado,
    observacao: p.observacao || null,
    status: p.status,
    proposta_por: p.proposta_por, proposta_em: p.proposta_em,
    resposta_por: p.resposta_por || null, resposta_em: p.resposta_em || null,
    conclusao_compradora_por: p.conclusao_compradora_por || null,
    conclusao_compradora_em: p.conclusao_compradora_em || null,
    conclusao_vendedora_por: p.conclusao_vendedora_por || null,
    conclusao_vendedora_em: p.conclusao_vendedora_em || null,
    historico: p.historico || []
  };
}
function empresasGrupoPorId(grupoId, empresaId) {
  return empresasDoGrupo(grupoId).find(e => Number(e.id) === Number(empresaId)) || null;
}

app.get('/api/grupo/marcas/propostas', (req, res) => {
  // Diretoria lê (regional: só propostas com alguma parte na região
  // dele); ADM lê as que envolvem a empresa dele.
  if (req.usuario && req.usuario.tipo_usuario === 'diretoria') {
    const ctx = exigirDiretorGrupo(req, res);
    if (!ctx) return;
    if (gruposIndisponiveis(res)) return;
    const camadas = lerCamadasGrupo(ctx.grupo);
    let propostas = camadas.propostas_marca;
    if (ctx.diretor.papel === 'DIRETOR_REGIONAL') {
      const idsRegiao = new Set(empresasEscopoDiretor(ctx.diretor, ctx.grupo).map(e => Number(e.id)));
      propostas = propostas.filter(p => idsRegiao.has(Number(p.empresa_marca_id)) || idsRegiao.has(Number(p.empresa_compradora_id)));
    }
    return res.json({ sucesso: true, propostas: propostas.slice().reverse().map(propostaMarcaPublica) });
  }
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.json({ sucesso: true, em_grupo: false, propostas: [], empresas_grupo: [] });
  const camadas = lerCamadasGrupo(grupo);
  const minhas = camadas.propostas_marca.filter(p =>
    Number(p.empresa_marca_id) === Number(empresa.id) || Number(p.empresa_compradora_id) === Number(empresa.id));
  res.json({
    sucesso: true, em_grupo: true,
    propostas: minhas.slice().reverse().map(propostaMarcaPublica),
    empresas_grupo: empresasDoGrupo(grupo.id)
      .filter(e => Number(e.id) !== Number(empresa.id))
      .map(e => {
        const resumo = resumoEmpresaGrupo(e, periodoMesCorrenteGrupo(), []);
        return { empresa_id: Number(e.id), nome: resumo.nome, regiao: e.regiao || null, valor_marca: resumo.valor_marca, saude_rotulo: resumo.saude_rotulo };
      }),
    meu_valor_marca: resumoEmpresaGrupo(empresa, periodoMesCorrenteGrupo(), []).valor_marca
  });
});

app.post('/api/grupo/marcas/propostas', (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum — compra/venda de marca é entre empresas do grupo.' });
  const b = req.body || {};
  if (b.confirmacao !== true) return res.status(400).json({ sucesso: false, erro: 'Confirme a proposta (opt-in do administrador da sua empresa).' });
  const papel = String(b.papel || '').trim().toLowerCase();
  if (!['compradora', 'vendedora'].includes(papel)) {
    return res.status(400).json({ sucesso: false, erro: 'Informe o seu papel na proposta: compradora (quer comprar a marca da outra) ou vendedora (quer vender a sua marca).' });
  }
  const outra = empresasGrupoPorId(grupo.id, b.empresa_contraparte_id);
  if (!outra || Number(outra.id) === Number(empresa.id)) {
    return res.status(400).json({ sucesso: false, erro: 'Escolha a outra empresa do grupo (contraparte) — ela precisa fazer parte do mesmo grupo.' });
  }
  const dados = { valor_acordado: b.valor_acordado };
  const problemaValor = validarNumero(dados, 'valor_acordado', 'Valor acordado', { obrigatorio: true, maiorQue: 0, max: VALOR_MAX * 100 });
  if (problemaValor) return res.status(400).json({ sucesso: false, erro: problemaValor });
  const empresaMarca = papel === 'vendedora' ? empresa : outra;
  const empresaCompradora = papel === 'vendedora' ? outra : empresa;
  const camadas = lerCamadasGrupo(grupo);
  const abertaIgual = camadas.propostas_marca.some(p =>
    ['PROPOSTA', 'ACEITA'].includes(p.status)
    && Number(p.empresa_marca_id) === Number(empresaMarca.id)
    && Number(p.empresa_compradora_id) === Number(empresaCompradora.id));
  if (abertaIgual) {
    return res.status(409).json({ sucesso: false, erro: 'Já existe proposta aberta desta marca para esta compradora. Responda ou cancele a existente antes de abrir outra.' });
  }
  const referencia = resumoEmpresaGrupo(empresaMarca, periodoMesCorrenteGrupo(), []).valor_marca;
  const proposta = {
    id: proximoIdCamada(camadas.propostas_marca),
    grupo_id: Number(grupo.id),
    empresa_marca_id: Number(empresaMarca.id),
    empresa_compradora_id: Number(empresaCompradora.id),
    valor_referencia: referencia,
    valor_acordado: arred2(dados.valor_acordado),
    observacao: String(b.observacao || '').trim().slice(0, 1000) || null,
    status: 'PROPOSTA',
    proposta_por: atorAdmEmpresa(req, empresa),
    proposta_por_empresa_id: Number(empresa.id),
    proposta_em: agora(),
    resposta_por: null, resposta_em: null,
    conclusao_compradora_por: null, conclusao_compradora_em: null,
    conclusao_vendedora_por: null, conclusao_vendedora_em: null,
    historico: [{ em: agora(), ator: atorAdmEmpresa(req, empresa), acao: 'proposta_criada', detalhe: 'Valor acordado proposto: ' + arred2(dados.valor_acordado) + ' (referência do painel: ' + referencia + ')' }]
  };
  camadas.propostas_marca.push(proposta);
  auditarCamadaGrupo(camadas, atorAdmEmpresa(req, empresa), 'proposta_marca_criada',
    nomePublicoEmpresa(empresaCompradora.id) + ' x marca de ' + nomePublicoEmpresa(empresaMarca.id));
  salvarCamadasGrupo(grupo, camadas);
  res.status(201).json({
    sucesso: true, proposta: propostaMarcaPublica(proposta),
    mensagem: 'Proposta registrada. A outra empresa aceita ou recusa pelo ADM dela — nada muda até as duas confirmarem.'
  });
});

app.post('/api/grupo/marcas/propostas/:id/responder', (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum.' });
  const b = req.body || {};
  const decisao = String(b.decisao || '').trim().toLowerCase();
  if (!['aceitar', 'recusar', 'cancelar'].includes(decisao)) {
    return res.status(400).json({ sucesso: false, erro: 'Informe a decisão: aceitar, recusar ou cancelar.' });
  }
  if (b.confirmacao !== true) return res.status(400).json({ sucesso: false, erro: 'Confirme a decisão (opt-in do administrador da sua empresa).' });
  const camadas = lerCamadasGrupo(grupo);
  const proposta = camadas.propostas_marca.find(p => Number(p.id) === Number(req.params.id));
  if (!proposta) return res.status(404).json({ sucesso: false, erro: 'Proposta de marca não encontrada neste grupo.' });
  const souMarca = Number(proposta.empresa_marca_id) === Number(empresa.id);
  const souCompradora = Number(proposta.empresa_compradora_id) === Number(empresa.id);
  if (!souMarca && !souCompradora) {
    return res.status(403).json({ sucesso: false, erro: 'Sua empresa não é parte desta proposta.' });
  }
  const ator = atorAdmEmpresa(req, empresa);
  if (decisao === 'cancelar') {
    if (!['PROPOSTA', 'ACEITA'].includes(proposta.status)) {
      return res.status(409).json({ sucesso: false, erro: 'Proposta ' + proposta.status.toLowerCase() + ' não pode ser cancelada.' });
    }
    proposta.status = 'CANCELADA';
    proposta.historico.push({ em: agora(), ator, acao: 'proposta_cancelada', detalhe: '' });
  } else {
    if (proposta.status !== 'PROPOSTA') {
      return res.status(409).json({ sucesso: false, erro: 'Esta proposta já foi respondida (' + proposta.status.toLowerCase() + ').' });
    }
    // Quem propôs não responde a própria proposta: responde a outra parte.
    const propusEu = Number(proposta.proposta_por_empresa_id) === Number(empresa.id);
    if (propusEu) {
      return res.status(403).json({ sucesso: false, erro: 'Quem fez a proposta não responde a ela — a decisão é do ADM da outra empresa. Para desistir, cancele.' });
    }
    proposta.status = decisao === 'aceitar' ? 'ACEITA' : 'RECUSADA';
    proposta.resposta_por = ator;
    proposta.resposta_em = agora();
    proposta.historico.push({ em: agora(), ator, acao: decisao === 'aceitar' ? 'proposta_aceita' : 'proposta_recusada', detalhe: '' });
  }
  auditarCamadaGrupo(camadas, ator, 'proposta_marca_' + decisao, 'Proposta #' + proposta.id + ' -> ' + proposta.status);
  salvarCamadasGrupo(grupo, camadas);
  res.json({ sucesso: true, proposta: propostaMarcaPublica(proposta), mensagem: 'Decisão registrada: proposta ' + proposta.status.toLowerCase() + '.' });
});

app.post('/api/grupo/marcas/propostas/:id/concluir', (req, res) => {
  const empresa = exigirAdminEmpresaGrupo(req, res);
  if (!empresa) return;
  if (gruposIndisponiveis(res)) return;
  const grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  if (!grupo) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum.' });
  if ((req.body || {}).confirmacao !== true) {
    return res.status(400).json({ sucesso: false, erro: 'Confirme a conclusão pela sua empresa (opt-in do administrador).' });
  }
  const camadas = lerCamadasGrupo(grupo);
  const proposta = camadas.propostas_marca.find(p => Number(p.id) === Number(req.params.id));
  if (!proposta) return res.status(404).json({ sucesso: false, erro: 'Proposta de marca não encontrada neste grupo.' });
  const souMarca = Number(proposta.empresa_marca_id) === Number(empresa.id);
  const souCompradora = Number(proposta.empresa_compradora_id) === Number(empresa.id);
  if (!souMarca && !souCompradora) {
    return res.status(403).json({ sucesso: false, erro: 'Sua empresa não é parte desta proposta.' });
  }
  if (proposta.status === 'CONCLUIDA') {
    return res.json({ sucesso: true, proposta: propostaMarcaPublica(proposta), mensagem: 'Transação já estava concluída e registrada.' });
  }
  if (proposta.status !== 'ACEITA') {
    return res.status(409).json({ sucesso: false, erro: 'Só proposta aceita pode ser concluída (atual: ' + proposta.status.toLowerCase() + ').' });
  }
  const ator = atorAdmEmpresa(req, empresa);
  if (souCompradora && !proposta.conclusao_compradora_em) {
    proposta.conclusao_compradora_por = ator;
    proposta.conclusao_compradora_em = agora();
    proposta.historico.push({ em: agora(), ator, acao: 'conclusao_confirmada_compradora', detalhe: '' });
  }
  if (souMarca && !proposta.conclusao_vendedora_em) {
    proposta.conclusao_vendedora_por = ator;
    proposta.conclusao_vendedora_em = agora();
    proposta.historico.push({ em: agora(), ator, acao: 'conclusao_confirmada_vendedora', detalhe: '' });
  }
  const concluida = !!(proposta.conclusao_compradora_em && proposta.conclusao_vendedora_em);
  if (concluida) {
    proposta.status = 'CONCLUIDA';
    proposta.historico.push({ em: agora(), ator, acao: 'transacao_concluida', detalhe: 'Registro concluído pelas duas empresas. Nenhum dado operacional foi movido e o dono não muda automaticamente — formalize fora do sistema.' });
  }
  auditarCamadaGrupo(camadas, ator, 'proposta_marca_concluir', 'Proposta #' + proposta.id + ' -> ' + proposta.status);
  salvarCamadasGrupo(grupo, camadas);
  res.json({
    sucesso: true, proposta: propostaMarcaPublica(proposta),
    mensagem: concluida
      ? 'Transação registrada como concluída pelas duas empresas. Nenhum dado foi movido — a formalização (contrato/pagamento) é fora do sistema.'
      : 'Confirmação da sua empresa registrada. Falta a confirmação da outra empresa para concluir.'
  });
});


// ----- 5) Eleição para CEO do grupo -----
// Regra documentada (também na tela): vota 1 voto por empresa do
// grupo (pelo ADM dela) + 1 voto por diretor ativo da diretoria.
// Candidatos: diretores ativos do grupo (qualquer papel) que se
// candidatam, ou indicados pelo diretor do grupo com aceite do
// candidato registrado na candidatura. Período de votação definido
// na abertura (início/fim). Apuração transparente: contagem aberta
// por candidato, quem votou (empresa/diretor) sem expor voto de
// ninguém além do total — na verdade o registro guarda o voto para
// auditoria do diretor do grupo; a tela mostra totais e lista de
// votantes. Mandato com início/fim definido na abertura. Resultado
// NÃO troca papel sozinho: o diretor do grupo confirma a posse, e
// só então o vencedor vira CEO (papel anterior fica no histórico).
function eleicaoPublica(e, grupo, incluirVotos) {
  const apuracao = {};
  (e.candidatos || []).forEach(c => { apuracao[c.diretor_id] = 0; });
  (e.votos || []).forEach(v => {
    if (apuracao[v.candidato_diretor_id] !== undefined) apuracao[v.candidato_diretor_id] += 1;
  });
  const candidatos = (e.candidatos || []).map(c => {
    const diretor = diretorPorId(c.diretor_id);
    return {
      diretor_id: Number(c.diretor_id),
      nome: diretor ? diretor.nome : c.nome,
      papel_atual: diretor ? diretor.papel : null,
      papel_atual_rotulo: diretor ? (ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel) : null,
      proposta: c.proposta || null,
      candidatou_em: c.candidatou_em,
      votos: apuracao[c.diretor_id] || 0
    };
  }).sort((a, b) => b.votos - a.votos);
  const totalEleitores = empresasDoGrupo(grupo.id).length
    + (DB.grupo_diretores || []).filter(d => Number(d.grupo_id) === Number(grupo.id) && d.ativo !== false).length;
  const saida = {
    id: e.id, grupo_id: Number(e.grupo_id),
    titulo: e.titulo, status: e.status,
    votacao_inicio: e.votacao_inicio, votacao_fim: e.votacao_fim,
    mandato_inicio: e.mandato_inicio, mandato_fim: e.mandato_fim,
    regra: '1 voto por empresa do grupo (pelo ADM dela) + 1 voto por diretor ativo. Candidatos são diretores ativos do grupo. Vencedor é o mais votado; empate decide o diretor do grupo na confirmação da posse. A posse só vale após confirmação do diretor do grupo — o papel não troca sozinho.',
    candidatos,
    total_votos: (e.votos || []).length,
    total_eleitores: totalEleitores,
    votantes: (e.votos || []).map(v => ({ tipo: v.tipo, rotulo: v.rotulo, em: v.em })),
    vencedor_diretor_id: e.vencedor_diretor_id || null,
    empate: !!e.empate,
    apurada_em: e.apurada_em || null, apurada_por: e.apurada_por || null,
    posse_confirmada_em: e.posse_confirmada_em || null,
    posse_confirmada_por: e.posse_confirmada_por || null,
    historico: e.historico || []
  };
  if (incluirVotos) saida.votos = e.votos || [];
  return saida;
}
function statusEleicaoAtual(e) {
  // Status derivado do relógio para ABERTA: antes do início é
  // AGENDADA, depois do fim aguarda apuração (ENCERRADA).
  if (e.status !== 'ABERTA') return e.status;
  const agoraISO = agora();
  if (agoraISO < e.votacao_inicio) return 'AGENDADA';
  if (agoraISO > e.votacao_fim) return 'ENCERRADA';
  return 'ABERTA';
}
function eleicaoComStatus(e) {
  return { ...e, status: statusEleicaoAtual(e) };
}

app.get('/api/grupo/eleicoes', (req, res) => {
  let grupo = null; let ehDiretorGrupo = false;
  if (req.usuario && req.usuario.tipo_usuario === 'diretoria') {
    const ctx = exigirDiretorGrupo(req, res);
    if (!ctx) return;
    grupo = ctx.grupo;
    ehDiretorGrupo = ctx.diretor.papel === 'DIRETOR_GRUPO';
  } else {
    const empresa = exigirAdminEmpresaGrupo(req, res);
    if (!empresa) return;
    grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
    if (!grupo) return res.json({ sucesso: true, em_grupo: false, eleicoes: [] });
  }
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(grupo);
  res.json({
    sucesso: true, em_grupo: true,
    eleicoes: camadas.eleicoes.slice().reverse().map(e => eleicaoPublica(eleicaoComStatus(e), grupo, ehDiretorGrupo))
  });
});

app.post('/api/grupo/eleicoes', (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const b = req.body || {};
  const titulo = normalizarTextoGrupo(b.titulo, 160) || 'Eleição para CEO do grupo';
  const votacaoInicio = String(b.votacao_inicio || '').trim();
  const votacaoFim = String(b.votacao_fim || '').trim();
  const mandatoInicio = String(b.mandato_inicio || '').trim();
  const mandatoFim = String(b.mandato_fim || '').trim();
  const dataHoraValida = (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && !Number.isNaN(Date.parse(s));
  const dataValida = (s) => dataISOValida(s);
  if (!dataHoraValida(votacaoInicio) || !dataHoraValida(votacaoFim)) {
    return res.status(400).json({ sucesso: false, erro: 'Informe início e fim da votação (data e hora).' });
  }
  if (Date.parse(votacaoFim) <= Date.parse(votacaoInicio)) {
    return res.status(400).json({ sucesso: false, erro: 'O fim da votação precisa ser depois do início.' });
  }
  if (!dataValida(mandatoInicio) || !dataValida(mandatoFim) || mandatoFim <= mandatoInicio) {
    return res.status(400).json({ sucesso: false, erro: 'Informe o mandato (início e fim, fim depois do início).' });
  }
  const camadas = lerCamadasGrupo(ctx.grupo);
  const aberta = camadas.eleicoes.some(e => ['ABERTA', 'AGENDADA'].includes(statusEleicaoAtual(e)));
  if (aberta) {
    return res.status(409).json({ sucesso: false, erro: 'Já existe eleição aberta/agendada neste grupo. Apure ou cancele a atual antes de abrir outra.' });
  }
  const eleicao = {
    id: proximoIdCamada(camadas.eleicoes),
    grupo_id: Number(ctx.grupo.id), titulo, status: 'ABERTA',
    votacao_inicio: new Date(votacaoInicio).toISOString(),
    votacao_fim: new Date(votacaoFim).toISOString(),
    mandato_inicio: mandatoInicio, mandato_fim: mandatoFim,
    candidatos: [], votos: [],
    vencedor_diretor_id: null, apurada_em: null, apurada_por: null,
    posse_confirmada_em: null, posse_confirmada_por: null,
    historico: [{ em: agora(), ator: atorDiretoria(ctx.diretor), acao: 'eleicao_aberta', detalhe: titulo }]
  };
  camadas.eleicoes.push(eleicao);
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'eleicao_aberta', titulo);
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.status(201).json({
    sucesso: true, eleicao: eleicaoPublica(eleicaoComStatus(eleicao), ctx.grupo, true),
    mensagem: 'Eleição aberta. Diretores ativos podem se candidatar; vota 1 por empresa (ADM) + 1 por diretor ativo.'
  });
});

app.post('/api/grupo/eleicoes/:id/candidatar', (req, res) => {
  const ctx = exigirDiretorGrupo(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(ctx.grupo);
  const eleicao = camadas.eleicoes.find(e => Number(e.id) === Number(req.params.id));
  if (!eleicao) return res.status(404).json({ sucesso: false, erro: 'Eleição não encontrada neste grupo.' });
  if (!['ABERTA', 'AGENDADA'].includes(statusEleicaoAtual(eleicao))) {
    return res.status(409).json({ sucesso: false, erro: 'Candidatura só em eleição aberta ou agendada (atual: ' + statusEleicaoAtual(eleicao).toLowerCase() + ').' });
  }
  if ((eleicao.candidatos || []).some(c => Number(c.diretor_id) === Number(ctx.diretor.id))) {
    return res.status(409).json({ sucesso: false, erro: 'Você já é candidato nesta eleição.' });
  }
  eleicao.candidatos = eleicao.candidatos || [];
  eleicao.candidatos.push({
    diretor_id: Number(ctx.diretor.id), nome: ctx.diretor.nome,
    proposta: String((req.body || {}).proposta || '').trim().slice(0, 1000) || null,
    candidatou_em: agora()
  });
  eleicao.historico.push({ em: agora(), ator: atorDiretoria(ctx.diretor), acao: 'candidatura', detalhe: ctx.diretor.nome + ' se candidatou a CEO.' });
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'eleicao_candidatura', 'Eleição #' + eleicao.id);
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.status(201).json({ sucesso: true, eleicao: eleicaoPublica(eleicaoComStatus(eleicao), ctx.grupo, false), mensagem: 'Candidatura registrada.' });
});

app.post('/api/grupo/eleicoes/:id/votar', (req, res) => {
  const b = req.body || {};
  const candidatoId = Number(b.candidato_diretor_id);
  if (!candidatoId) return res.status(400).json({ sucesso: false, erro: 'Escolha o candidato.' });
  let grupo = null; let eleitor = null;
  if (req.usuario && req.usuario.tipo_usuario === 'diretoria') {
    const ctx = exigirDiretorGrupo(req, res);
    if (!ctx) return;
    grupo = ctx.grupo;
    eleitor = { tipo: 'diretor', chave: 'diretor:' + ctx.diretor.id, rotulo: ctx.diretor.nome + ' (' + (ROTULOS_PAPEL_DIRETORIA[ctx.diretor.papel] || ctx.diretor.papel) + ')', ator: atorDiretoria(ctx.diretor) };
  } else {
    const empresa = exigirAdminEmpresaGrupo(req, res);
    if (!empresa) return;
    grupo = empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
    if (!grupo) return res.status(409).json({ sucesso: false, erro: 'Sua empresa não faz parte de grupo nenhum.' });
    eleitor = { tipo: 'empresa', chave: 'empresa:' + empresa.id, rotulo: nomePublicoEmpresa(empresa.id) + ' (ADM)', ator: atorAdmEmpresa(req, empresa) };
  }
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(grupo);
  const eleicao = camadas.eleicoes.find(e => Number(e.id) === Number(req.params.id));
  if (!eleicao) return res.status(404).json({ sucesso: false, erro: 'Eleição não encontrada neste grupo.' });
  const status = statusEleicaoAtual(eleicao);
  if (status !== 'ABERTA') {
    return res.status(409).json({ sucesso: false, erro: status === 'AGENDADA' ? 'A votação ainda não começou.' : 'A votação não está aberta (atual: ' + status.toLowerCase() + ').' });
  }
  if (!(eleicao.candidatos || []).some(c => Number(c.diretor_id) === candidatoId)) {
    return res.status(400).json({ sucesso: false, erro: 'Candidato não está nesta eleição.' });
  }
  eleicao.votos = eleicao.votos || [];
  if (eleicao.votos.some(v => v.eleitor_chave === eleitor.chave)) {
    return res.status(409).json({ sucesso: false, erro: 'Voto já registrado para ' + eleitor.rotulo + ' — 1 voto por empresa e 1 por diretor.' });
  }
  eleicao.votos.push({
    eleitor_chave: eleitor.chave, tipo: eleitor.tipo, rotulo: eleitor.rotulo,
    candidato_diretor_id: candidatoId, em: agora()
  });
  auditarCamadaGrupo(camadas, eleitor.ator, 'eleicao_voto', 'Eleição #' + eleicao.id + ' (voto registrado)');
  salvarCamadasGrupo(grupo, camadas);
  res.status(201).json({
    sucesso: true,
    eleicao: eleicaoPublica(eleicaoComStatus(eleicao), grupo, false),
    mensagem: 'Voto registrado para ' + eleitor.rotulo + '.'
  });
});

app.post('/api/grupo/eleicoes/:id/apurar', (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(ctx.grupo);
  const eleicao = camadas.eleicoes.find(e => Number(e.id) === Number(req.params.id));
  if (!eleicao) return res.status(404).json({ sucesso: false, erro: 'Eleição não encontrada neste grupo.' });
  const status = statusEleicaoAtual(eleicao);
  if (eleicao.status === 'APURADA' || eleicao.status === 'POSSE_CONFIRMADA') {
    return res.json({ sucesso: true, eleicao: eleicaoPublica(eleicao, ctx.grupo, true), mensagem: 'Eleição já apurada.' });
  }
  if (status === 'AGENDADA') return res.status(409).json({ sucesso: false, erro: 'A votação ainda nem começou.' });
  if (status === 'ABERTA' && (req.body || {}).encerrar_agora !== true) {
    return res.status(409).json({ sucesso: false, erro: 'A votação ainda está aberta. Aguarde o fim ou confirme encerrar agora para apurar.' });
  }
  if (!(eleicao.candidatos || []).length) {
    return res.status(409).json({ sucesso: false, erro: 'Nenhum candidato nesta eleição — nada para apurar.' });
  }
  const contagem = {};
  eleicao.candidatos.forEach(c => { contagem[c.diretor_id] = 0; });
  (eleicao.votos || []).forEach(v => {
    if (contagem[v.candidato_diretor_id] !== undefined) contagem[v.candidato_diretor_id] += 1;
  });
  const ordenados = Object.entries(contagem)
    .map(([diretorId, votos]) => ({ diretor_id: Number(diretorId), votos }))
    .sort((a, b) => b.votos - a.votos);
  const empate = ordenados.length > 1 && ordenados[0].votos === ordenados[1].votos;
  eleicao.status = 'APURADA';
  eleicao.vencedor_diretor_id = empate ? null : ordenados[0].diretor_id;
  eleicao.empate = empate;
  eleicao.apurada_em = agora();
  eleicao.apurada_por = atorDiretoria(ctx.diretor);
  const nomeVencedor = empate ? 'empate' : ((diretorPorId(ordenados[0].diretor_id) || {}).nome || '');
  eleicao.historico.push({
    em: agora(), ator: atorDiretoria(ctx.diretor), acao: 'eleicao_apurada',
    detalhe: empate
      ? 'Empate com ' + ordenados[0].votos + ' voto(s) — o diretor do grupo decide na confirmação da posse.'
      : nomeVencedor + ' venceu com ' + ordenados[0].votos + ' voto(s). Posse aguarda confirmação do diretor do grupo.'
  });
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'eleicao_apurada', 'Eleição #' + eleicao.id + ': ' + nomeVencedor);
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.json({
    sucesso: true, eleicao: eleicaoPublica(eleicao, ctx.grupo, true),
    mensagem: empate
      ? 'Apuração registrada com empate. Na confirmação da posse, escolha o CEO entre os empatados.'
      : 'Apuração registrada. O papel de CEO só muda após a sua confirmação da posse.'
  });
});

app.post('/api/grupo/eleicoes/:id/confirmar-posse', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  if ((req.body || {}).confirmacao !== true) {
    return res.status(400).json({ sucesso: false, erro: 'Confirme a posse do CEO eleito.' });
  }
  const camadas = lerCamadasGrupo(ctx.grupo);
  const eleicao = camadas.eleicoes.find(e => Number(e.id) === Number(req.params.id));
  if (!eleicao) return res.status(404).json({ sucesso: false, erro: 'Eleição não encontrada neste grupo.' });
  if (eleicao.status === 'POSSE_CONFIRMADA') {
    return res.json({ sucesso: true, eleicao: eleicaoPublica(eleicao, ctx.grupo, true), mensagem: 'Posse já confirmada.' });
  }
  if (eleicao.status !== 'APURADA') {
    return res.status(409).json({ sucesso: false, erro: 'Apure a eleição antes de confirmar a posse (atual: ' + statusEleicaoAtual(eleicao).toLowerCase() + ').' });
  }
  let vencedorId = eleicao.vencedor_diretor_id;
  if (!vencedorId) {
    // Empate: o diretor do grupo escolhe entre os candidatos.
    vencedorId = Number((req.body || {}).candidato_diretor_id);
    if (!vencedorId || !(eleicao.candidatos || []).some(c => Number(c.diretor_id) === vencedorId)) {
      return res.status(400).json({ sucesso: false, erro: 'Houve empate: escolha o CEO entre os candidatos para confirmar a posse.' });
    }
  }
  const vencedor = diretorPorId(vencedorId);
  if (!vencedor || Number(vencedor.grupo_id) !== Number(ctx.grupo.id) || vencedor.ativo === false) {
    return res.status(409).json({ sucesso: false, erro: 'O vencedor não é mais diretor ativo deste grupo.' });
  }
  const papelAnterior = vencedor.papel;
  const regiaoAnterior = vencedor.regiao;
  vencedor.papel = 'CEO';
  vencedor.regiao = null;
  try {
    await persistirDiretor(vencedor);
  } catch (e) {
    vencedor.papel = papelAnterior;
    vencedor.regiao = regiaoAnterior;
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível confirmar a posse: ' + e.message });
  }
  eleicao.vencedor_diretor_id = Number(vencedor.id);
  eleicao.status = 'POSSE_CONFIRMADA';
  eleicao.posse_confirmada_em = agora();
  eleicao.posse_confirmada_por = atorDiretoria(ctx.diretor);
  eleicao.historico.push({
    em: agora(), ator: atorDiretoria(ctx.diretor), acao: 'posse_confirmada',
    detalhe: vencedor.nome + ' assume como CEO (mandato ' + eleicao.mandato_inicio + ' a ' + eleicao.mandato_fim + '); papel anterior: ' + (ROTULOS_PAPEL_DIRETORIA[papelAnterior] || papelAnterior) + '.'
  });
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'eleicao_posse', vencedor.nome + ' CEO, mandato ' + eleicao.mandato_inicio + ' a ' + eleicao.mandato_fim);
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.json({
    sucesso: true, eleicao: eleicaoPublica(eleicao, ctx.grupo, true),
    diretor: diretorPublico(vencedor),
    mensagem: vencedor.nome + ' confirmado como CEO do grupo (mandato ' + eleicao.mandato_inicio + ' a ' + eleicao.mandato_fim + ').'
  });
});

app.post('/api/grupo/eleicoes/:id/cancelar', (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(ctx.grupo);
  const eleicao = camadas.eleicoes.find(e => Number(e.id) === Number(req.params.id));
  if (!eleicao) return res.status(404).json({ sucesso: false, erro: 'Eleição não encontrada neste grupo.' });
  if (['APURADA', 'POSSE_CONFIRMADA', 'CANCELADA'].includes(eleicao.status)) {
    return res.status(409).json({ sucesso: false, erro: 'Eleição ' + eleicao.status.toLowerCase() + ' não pode ser cancelada.' });
  }
  eleicao.status = 'CANCELADA';
  eleicao.historico.push({ em: agora(), ator: atorDiretoria(ctx.diretor), acao: 'eleicao_cancelada', detalhe: '' });
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'eleicao_cancelada', 'Eleição #' + eleicao.id);
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.json({ sucesso: true, eleicao: eleicaoPublica(eleicao, ctx.grupo, true), mensagem: 'Eleição cancelada e registrada.' });
});

// ----- 6) Permissões por nível (grupo → região → empresa → filial) -----
// O que já valia e continua: diretoria somente leitura consolidada
// (middleware barra API operacional), regional só a região dele em
// TODAS as leituras do grupo (consolidado, prestações, projeção,
// estratégias, análise, propostas), CEO/vice faixa de mercado, ADM
// decide pela empresa dele, funcionário de filial só a própria
// unidade + liberadas (filiais_por_funcionario). O que faltava:
// revogar acesso de diretoria já existia (desativar); faltava o
// diretor do grupo REMOVER uma empresa do grupo (revogação do nível
// grupo) e a empresa saber disso — feito aqui, auditado, sem tocar
// na operação da empresa. E a auditoria das camadas fica legível
// para o diretor do grupo.
app.post('/api/grupo/empresas/:id/desvincular', async (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  if ((req.body || {}).confirmacao !== true) {
    return res.status(400).json({ sucesso: false, erro: 'Confirme a remoção da empresa do grupo.' });
  }
  const empresa = empresasGrupoPorId(ctx.grupo.id, req.params.id);
  if (!empresa) return res.status(404).json({ sucesso: false, erro: 'Empresa não encontrada neste grupo.' });
  if (Number(empresa.id) === Number(ctx.grupo.dono_empresa_id)) {
    return res.status(409).json({ sucesso: false, erro: 'A empresa que formou o grupo não pode ser removida pelo diretor. Ela sai pelo ADM dela, se quiser.' });
  }
  const anterior = { grupo_id: empresa.grupo_id, regiao: empresa.regiao || null, grupo_entrou_em: empresa.grupo_entrou_em || null, grupo_entrou_por: empresa.grupo_entrou_por || null };
  empresa.grupo_id = null;
  empresa.regiao = null;
  empresa.grupo_entrou_em = null;
  empresa.grupo_entrou_por = null;
  try {
    await persistirVinculoEmpresa(empresa);
  } catch (e) {
    Object.assign(empresa, anterior);
    return res.status(500).json({ sucesso: false, erro: 'Não foi possível remover a empresa do grupo: ' + e.message });
  }
  const camadas = lerCamadasGrupo(ctx.grupo);
  auditarCamadaGrupo(camadas, atorDiretoria(ctx.diretor), 'empresa_removida_grupo',
    nomePublicoEmpresa(empresa.id) + ' removida do grupo pelo diretor (revogação registrada; operação da empresa intacta).');
  salvarCamadasGrupo(ctx.grupo, camadas);
  res.json({
    sucesso: true,
    mensagem: nomePublicoEmpresa(empresa.id) + ' foi removida do grupo. A diretoria não vê mais os números dela; a operação da empresa não muda.'
  });
});

app.get('/api/grupo/auditoria', (req, res) => {
  const ctx = exigirDiretorDoGrupoGestao(req, res);
  if (!ctx) return;
  if (gruposIndisponiveis(res)) return;
  const camadas = lerCamadasGrupo(ctx.grupo);
  res.json({ sucesso: true, auditoria: camadas.auditoria.slice(-100).reverse() });
});



// ===== SEGURANCA / PANICO =====
// Filial aciona, matriz atende. Filial so ve os alertas da propria unidade.
function nomeUnidade(id, empresaId) { const u = (empresaId === undefined ? (DB.unidades || []) : daEmpresa(empresaId, DB.unidades || [])).find(x => String(x.id) === String(id)); return u ? u.nome : ''; }
function alertasOrdenados(empresaId) {
  return daEmpresa(empresaId, DB.alertas_seguranca || []).slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
}
app.get('/api/seguranca/alertas', (req, res) => {
  const u = req.usuario || {};
  const todas = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const lista = alertasOrdenados(empresaIdDe(req)).filter(a => todas || visiveis.includes(Number(a.unidade_id)));
  res.json({ alertas: lista, abertos: lista.filter(a => a.status === 'ABERTO').length, matriz: todas });
});
app.post('/api/seguranca/panico', async (req, res) => {
  const u = req.usuario || {};
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.matricula) === String(u.matricula)) || u;
  const registro = {
    unidade_id: f.unidade_id || null,
    unidade_nome: nomeUnidade(f.unidade_id, empresaIdDe(req)),
    funcionario_id: f.id || null,
    funcionario_nome: f.nome || '',
    matricula: f.matricula || '',
    tipo: String(req.body?.tipo || 'PANICO').toUpperCase(),
    mensagem: String(req.body?.mensagem || '').slice(0, 300),
    status: 'ABERTO',
    criado_em: agora()
  };
  DB.alertas_seguranca = DB.alertas_seguranca || [];
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('alertas_seguranca').insert(registro).select();
      if (error) console.error('Falha ao gravar alerta:', error.message);
      registro.id = data && data[0] ? data[0].id : nextId('alertas_seguranca');
    } catch (e) { console.error('Falha ao gravar alerta:', e.message); registro.id = nextId('alertas_seguranca'); }
  } else { registro.id = nextId('alertas_seguranca'); }
  DB.alertas_seguranca.push(carimbarEmpresa(req, registro));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true, alerta: registro, mensagem: 'Alerta enviado para a matriz.' });
});
app.post('/api/seguranca/alertas/:id/resolver', async (req, res) => {
  if (!ehMatrizERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz atende os alertas.' });
  const a = daEmpresa(req, DB.alertas_seguranca || []).find(x => String(x.id) === String(req.params.id));
  if (!a) return res.status(404).json({ sucesso: false, erro: 'Alerta nao encontrado.' });
  if (a.status !== 'ABERTO') return res.status(409).json({ sucesso: false, erro: 'Esse alerta ja foi atendido.' });
  a.status = 'ATENDIDO';
  a.atendido_em = agora();
  a.atendido_por = (req.usuario && req.usuario.matricula) || 'matriz';
  if (USAR_SUPABASE) { try { await supabase.from('alertas_seguranca').update({ status: a.status, atendido_em: a.atendido_em, atendido_por: a.atendido_por }).eq('id', a.id); } catch (e) { console.error('Falha ao atender alerta:', e.message); } }
  else saveDB();
  res.json({ sucesso: true, alerta: a });
});





// ===== CT-e: CHAVE DE ACESSO, XML 4.00 E FILA DE EMISSAO =====
// A transmissao real a SEFAZ depende de certificado digital A1 (e-CNPJ) e da
// inscricao estadual habilitada. Sem isso o documento fica na fila como
// PENDENTE_CERTIFICADO / PENDENTE_CONFIG, nunca como autorizado.
function configFiscal(empresaId) {
  const registro = daEmpresa(empresaId, DB.bot_config || []).find(x => x.nome === 'fiscal_config');
  let base = {};
  try { base = registro ? JSON.parse(registro.valor || '{}') : {}; } catch (e) { base = {}; }
  return Object.assign({ uf: '', cuf: '', cnpj: '', ie: '', cidade: '', cMun: '', ambiente: 2, serie: 1, cfop: '5353', certificado: false, certificado_nome: '', certificado_base64: '', certificado_senha: '', url_teste: 'https://brasilapi.com.br/api/feriados/v1/2026', ecac_usuario: '', ecac_senha: '', esocial_ambiente: 2, esocial_mesmo_certificado: true }, base);
}
// Dados da empresa/matriz (Configurações do ADM, item 4) + config fiscal:
// o emitente da NF-e e do CT-e. A matriz cadastrada manda; a config
// fiscal e a unidade 1 completam o que faltar. Nada é inventado: sem
// dado cadastrado o campo fica vazio e a emissão avisa o que falta.
function dadosEmitente(empresaId){
  let matriz = {};
  try { matriz = JSON.parse(configSistema('empresa_matriz', empresaId) || '{}') || {}; } catch (e) { matriz = {}; }
  const fiscal = configFiscal(empresaId);
  const unidadesEmpresa = daEmpresa(empresaId, DB.unidades || []);
  const un1 = unidadesEmpresa.find(u => u.e_matriz === true || String(u.tipo || '').toLowerCase() === 'matriz') || unidadesEmpresa[0] || {};
  return {
    razao_social: matriz.razao_social || un1.nome || '',
    nome_fantasia: matriz.nome_fantasia || '',
    cnpj: (matriz.cnpj || fiscal.cnpj || un1.cnpj || '').replace(/\D/g, ''),
    ie: matriz.ie || fiscal.ie || '',
    endereco: matriz.endereco || un1.endereco || '',
    telefone: matriz.telefone || un1.telefone || '',
    email: matriz.email || '',
    uf: fiscal.uf || '', cidade: fiscal.cidade || '', cMun: fiscal.cMun || '', cuf: fiscal.cuf || ''
  };
}
function dvMod11(chave43) {
  let soma = 0, peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += Number(chave43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = 11 - resto;
  return dv >= 10 ? 0 : dv;
}
function montarChaveCte(cfg, numero, serie, cNF) {
  const aamm = aammSP();
  const cnpj = String(cfg.cnpj || '').replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const cuf = String(cfg.cuf || '').padStart(2, '0').slice(0, 2);
  const base = cuf + aamm + cnpj + '57' + String(serie).padStart(3, '0') + String(numero).padStart(9, '0') + '1' + String(cNF).padStart(8, '0');
  return base + dvMod11(base);
}
function cteXml(o, cfg, numero, chave, protocolo) {
  const p = daEmpresa(o, DB.produtos || []).find(x => String(x.id) === String(o.produto_id)) || {};
  const emit = daEmpresa(o, DB.unidades || []).find(u => String(u.id) === String(o.unidade_origem)) || {};
  const dest = daEmpresa(o, DB.unidades || []).find(u => String(u.id) === String(o.unidade_destino)) || {};
  const emitente = dadosEmitente(empresaIdDe(o));
  const nomeEmit = emitente.razao_social || emit.nome || '';
  const endEmit = emitente.endereco || emit.endereco || 'NAO INFORMADO';
  const qtd = Number(o.quantidade || 0);
  const valorCarga = qtd * Number(p.custo || 0);
  const frete = Number(o.custo_frete || 0);
  const dh = dataHoraSPISO(o.recebido_em || o.criado_em || agora());
  const L = [];
  L.push('<?xml version="1.0" encoding="UTF-8"?>');
  L.push('<CTe xmlns="http://www.portalfiscal.inf.br/cte">');
  L.push('  <infCte versao="4.00" Id="CTe' + chave + '">');
  L.push('    <ide>');
  L.push('      <cUF>' + xmlEscape(cfg.cuf || '') + '</cUF>');
  L.push('      <cCT>' + String(numero).padStart(8, '0') + '</cCT>');
  L.push('      <CFOP>' + xmlEscape(cfg.cfop || '5353') + '</CFOP>');
  L.push('      <natOp>PRESTACAO DE SERVICO DE TRANSPORTE</natOp>');
  L.push('      <mod>57</mod><serie>' + Number(cfg.serie || 1) + '</serie><nCT>' + numero + '</nCT>');
  L.push('      <dhEmi>' + xmlEscape(dh) + '</dhEmi><tpImp>1</tpImp><tpEmis>1</tpEmis>');
  L.push('      <cDV>' + chave.slice(-1) + '</cDV><tpAmb>' + Number(cfg.ambiente || 2) + '</tpAmb>');
  L.push('      <tpCTe>0</tpCTe><procEmi>0</procEmi><verProc>Assados 1.0</verProc>');
  L.push('      <cMunEnv>' + xmlEscape(cfg.cMun || '') + '</cMunEnv><xMunEnv>' + xmlEscape(cfg.cidade || '') + '</xMunEnv><UFEnv>' + xmlEscape(cfg.uf || '') + '</UFEnv>');
  L.push('      <modal>RODOVIARIO</modal><tpServ>0</tpServ>');
  L.push('      <cMunIni>' + xmlEscape(cfg.cMun || '') + '</cMunIni><xMunIni>' + xmlEscape(cfg.cidade || '') + '</xMunIni><UFIni>' + xmlEscape(cfg.uf || '') + '</UFIni>');
  L.push('      <cMunFim>' + xmlEscape(cfg.cMun || '') + '</cMunFim><xMunFim>' + xmlEscape(cfg.cidade || '') + '</xMunFim><UFFim>' + xmlEscape(cfg.uf || '') + '</UFFim>');
  L.push('      <retira>1</retira><indIEToma>9</indIEToma><toma3><toma>3</toma></toma3>');
  L.push('    </ide>');
  L.push('    <emit><CNPJ>' + xmlEscape((cfg.cnpj || '').replace(/\D/g, '')) + '</CNPJ><IE>' + xmlEscape(cfg.ie || '') + '</IE><xNome>' + xmlEscape(nomeEmit) + '</xNome>');
  L.push('      <enderEmit><xLgr>' + xmlEscape(endEmit) + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>' + xmlEscape(cfg.cMun || '') + '</cMun><xMun>' + xmlEscape(cfg.cidade || '') + '</xMun><UF>' + xmlEscape(cfg.uf || '') + '</UF><CEP>00000000</CEP></enderEmit></emit>');
  L.push('    <rem><CNPJ>' + xmlEscape((cfg.cnpj || '').replace(/\D/g, '')) + '</CNPJ><IE>' + xmlEscape(cfg.ie || '') + '</IE><xNome>' + xmlEscape(nomeEmit) + '</xNome>');
  L.push('      <enderReme><xLgr>' + xmlEscape(endEmit) + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>' + xmlEscape(cfg.cMun || '') + '</cMun><xMun>' + xmlEscape(cfg.cidade || '') + '</xMun><UF>' + xmlEscape(cfg.uf || '') + '</UF><CEP>00000000</CEP></enderReme></rem>');
  L.push('    <dest><CNPJ>' + xmlEscape((dest.cnpj || cfg.cnpj || '').replace(/\D/g, '')) + '</CNPJ><IE>' + xmlEscape(dest.ie || '') + '</IE><xNome>' + xmlEscape(dest.nome || '') + '</xNome>');
  L.push('      <enderDest><xLgr>' + xmlEscape(dest.endereco || 'NAO INFORMADO') + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>' + xmlEscape(cfg.cMun || '') + '</cMun><xMun>' + xmlEscape(cfg.cidade || '') + '</xMun><UF>' + xmlEscape(cfg.uf || '') + '</UF><CEP>00000000</CEP></enderDest></dest>');
  L.push('    <vPrest><vTPrest>' + frete.toFixed(2) + '</vTPrest><vRec>' + frete.toFixed(2) + '</vRec>');
  L.push('      <Comp><xNome>FRETE PESO</xNome><vComp>' + frete.toFixed(2) + '</vComp></Comp></vPrest>');
  L.push('    <imp><ICMS><ICMS00><CST>00</CST><vBC>0.00</vBC><pICMS>0.00</pICMS><vICMS>0.00</vICMS></ICMS00></ICMS>');
  L.push('      <infAdFisco>DOCUMENTO DE TRANSPORTE ENTRE UNIDADES DA MESMA EMPRESA</infAdFisco></imp>');
  L.push('    <infCTeNorm><infCarga><vCarga>' + valorCarga.toFixed(2) + '</vCarga><proPred>' + xmlEscape(p.nome || '') + '</proPred>');
  L.push('      <infQ><cUnid>01</cUnid><tpMed>UNIDADE</tpMed><qCarga>' + qtd + '</qCarga></infQ></infCarga>');
  L.push('      <infDoc><infOutros><tpDoc>99</tpDoc><descOutros>ORDEM DE TRANSPORTE INTERNA ' + xmlEscape(o.id) + '</descOutros><nDoc>' + xmlEscape(o.id) + '</nDoc><vDocFisc>' + valorCarga.toFixed(2) + '</vDocFisc></infOutros></infDoc>');
  L.push('    </infCTeNorm>');
  if (protocolo) L.push('    <infCteSupl><qrcode><![CDATA[' + protocolo + ']]></qrcode></infCteSupl>');
  L.push('  </infCte>');
  L.push('</CTe>');
  return L.join('\n');
}
app.get('/api/fiscal/config', (req, res) => {
  const cfg = configFiscal(empresaIdDe(req));
  // Nunca devolve a senha nem o conteudo do certificado: so se estao preenchidos.
  const seguro = Object.assign({}, cfg);
  seguro.certificado_preenchido = !!cfg.certificado_base64;
  seguro.certificado_senha_preenchida = !!cfg.certificado_senha;
  seguro.ecac_senha_preenchida = !!cfg.ecac_senha;
  delete seguro.certificado_base64;
  delete seguro.certificado_senha;
  delete seguro.ecac_senha;
  res.json({ config: Object.assign(seguro, { certificado: !!cfg.certificado }) });
});
app.post('/api/fiscal/testar-comunicacao', async (req, res) => {
  if (!ehMatrizERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz testa a comunicacao.' });
  const cfg = configFiscal(empresaIdDe(req));
  const alvo = String(req.body?.url || cfg.url_teste || 'https://brasilapi.com.br/api/feriados/v1/2026');
  const inicio = Date.now();
  try {
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), 12000);
    const resposta = await fetch(alvo, { method: 'GET', signal: controle.signal, headers: { 'Accept': 'application/json' } });
    clearTimeout(timer);
    const latencia = Date.now() - inicio;
    const texto = await resposta.text().catch(() => '');
    res.json({ sucesso: resposta.ok, url: alvo, status: resposta.status, latencia_ms: latencia, amostra: String(texto).slice(0, 160), mensagem: resposta.ok ? 'Comunicacao funcionando.' : 'A API respondeu com erro.' });
  } catch (e) {
    res.json({ sucesso: false, url: alvo, status: 0, latencia_ms: Date.now() - inicio, erro: e.name === 'AbortError' ? 'Tempo esgotado (12s).' : e.message, mensagem: 'Nao foi possivel comunicar.' });
  }
});
app.post('/api/fiscal/config', (req, res) => {
  if (!ehMatrizERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz configura o fiscal.' });
  const atual = configFiscal(empresaIdDe(req));
  const novo = Object.assign(atual, {
    uf: String(req.body?.uf || atual.uf || '').toUpperCase().slice(0, 2),
    cuf: String(req.body?.cuf || atual.cuf || '').slice(0, 2),
    cnpj: String(req.body?.cnpj || atual.cnpj || '').replace(/\D/g, '').slice(0, 14),
    ie: String(req.body?.ie || atual.ie || '').slice(0, 20),
    cidade: String(req.body?.cidade || atual.cidade || '').slice(0, 60),
    cMun: String(req.body?.cMun || atual.cMun || '').slice(0, 7),
    ambiente: Number(req.body?.ambiente || atual.ambiente || 2) === 1 ? 1 : 2,
    serie: Number(req.body?.serie || atual.serie || 1),
    certificado: req.body?.certificado !== undefined ? !!req.body.certificado : atual.certificado,
    ecac_usuario: String(req.body?.ecac_usuario || atual.ecac_usuario || '').trim().slice(0, 120),
    esocial_ambiente: Number(req.body?.esocial_ambiente || atual.esocial_ambiente || 2) === 1 ? 1 : 2,
    esocial_mesmo_certificado: req.body?.esocial_mesmo_certificado !== undefined ? !!req.body.esocial_mesmo_certificado : (atual.esocial_mesmo_certificado !== false),
    url_teste: String(req.body?.url_teste || atual.url_teste || '').slice(0, 300)
  });
  // Campos do certificado so mudam quando vem conteudo novo; em branco preserva o que ja existe.
  if (req.body?.certificado_nome !== undefined) novo.certificado_nome = String(req.body.certificado_nome || '').slice(0, 120);
  if (req.body?.certificado_base64) novo.certificado_base64 = String(req.body.certificado_base64).slice(0, 20000);
  if (req.body?.certificado_senha) novo.certificado_senha = String(req.body.certificado_senha).slice(0, 200);
  // A senha gov.br (eCAC) segue o mesmo padrão: só muda quando vem nova.
  if (req.body?.ecac_senha) novo.ecac_senha = String(req.body.ecac_senha).slice(0, 200);
  if (req.body?.limpar_certificado === true) { novo.certificado_base64 = ''; novo.certificado_senha = ''; novo.certificado_nome = ''; novo.certificado = false; }
  DB.bot_config = DB.bot_config || [];
  let reg = daEmpresa(req, DB.bot_config || []).find(x => x.nome === 'fiscal_config');
  if (!reg) { reg = { id: nextId('bot_config'), nome: 'fiscal_config', valor: '{}' }; DB.bot_config.push(carimbarEmpresa(req, reg)); }
  reg.valor = JSON.stringify(novo);
  saveDB();
  res.json({ sucesso: true, config: novo });
});
// ===== INTEGRAÇÕES FISCAIS (eCAC / e-Social) =====
// Resumo do que falta para transmitir de verdade. Sem o certificado A1
// do dono e sem a credencial gov.br não há transmissão real à SEFAZ:
// as notas ficam geradas com XML, aguardando transmissão.
app.get('/api/fiscal/integracoes', (req, res) => {
  const cfg = configFiscal(empresaIdDe(req));
  const emit = dadosEmitente(empresaIdDe(req));
  const faltando = [];
  if (!emit.cnpj) faltando.push('CNPJ da matriz');
  if (!emit.ie) faltando.push('inscrição estadual');
  if (!emit.razao_social) faltando.push('razão social da matriz');
  if (!emit.uf || !emit.cMun) faltando.push('UF/código IBGE do município');
  if (!cfg.certificado_base64) faltando.push('certificado digital A1 (e-CNPJ)');
  if (!cfg.ecac_usuario) faltando.push('usuário gov.br (eCAC)');
  if (!cfg.ecac_senha) faltando.push('senha gov.br (eCAC)');
  res.json({
    sucesso: true,
    ambiente: Number(cfg.ambiente || 2),
    ambiente_rotulo: Number(cfg.ambiente) === 1 ? 'Produção' : 'Homologação',
    certificado_presente: !!cfg.certificado_base64,
    certificado_nome: cfg.certificado_nome || '',
    ecac_usuario: cfg.ecac_usuario || '',
    ecac_configurado: !!(cfg.ecac_usuario && cfg.ecac_senha),
    esocial_ambiente: Number(cfg.esocial_ambiente || 2),
    esocial_ambiente_rotulo: Number(cfg.esocial_ambiente) === 1 ? 'Produção' : 'Homologação',
    esocial_mesmo_certificado: cfg.esocial_mesmo_certificado !== false,
    emitente: { razao_social: emit.razao_social, cnpj: emit.cnpj, ie: emit.ie },
    faltando,
    mensagem: faltando.length
      ? ('Falta configurar: ' + faltando.join(', ') + '. Sem o certificado A1 e a credencial gov.br não há transmissão real à SEFAZ — as notas ficam geradas com XML, aguardando transmissão.')
      : 'Configuração completa. A transmissão real ainda depende da homologação na SEFAZ.'
  });
});
app.get('/api/cte', (req, res) => {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const lista = daEmpresa(req, DB.cte_emissoes || []).slice()
    .filter(c => {
      if (matriz) return true;
      const o = daEmpresa(req, DB.ordens_transporte || []).find(x => String(x.id) === String(c.ordem_id));
      return o && visiveis.includes(Number(o.unidade_destino));
    })
    .sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))
    .map(c => ({ id: c.id, ordem_id: c.ordem_id, numero: c.numero, serie: c.serie, chave: c.chave, status: c.status, ambiente: c.ambiente, criado_em: c.criado_em, mensagem: c.mensagem }));
  res.json({ ctes: lista, matriz, configurado: !!(configFiscal(empresaIdDe(req)).cnpj && configFiscal(empresaIdDe(req)).uf) });
});
app.post('/api/cte/emitir', async (req, res) => {
  const u = req.usuario || {};
  if (!ehMatrizERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz emite o CT-e.' });
  const o = daEmpresa(req, DB.ordens_transporte || []).find(x => String(x.id) === String(req.body?.ordem_id));
  if (!o) return res.status(404).json({ sucesso: false, erro: 'Ordem de transporte nao encontrada.' });
  if (o.status !== 'RECEBIDA') return res.status(409).json({ sucesso: false, erro: 'O CT-e e emitido depois do recebimento na filial.' });
  const jaTem = daEmpresa(req, DB.cte_emissoes || []).find(c => String(c.ordem_id) === String(o.id) && c.status !== 'CANCELADO');
  if (jaTem) return res.status(409).json({ sucesso: false, erro: 'Essa ordem ja tem CT-e emitido.', cte: jaTem });
  const cfg = configFiscal(empresaIdDe(req));
  DB.cte_emissoes = DB.cte_emissoes || [];
  const numero = Number(req.body?.numero || (DB.cte_emissoes.reduce((m, c) => Math.max(m, Number(c.numero || 0)), 0) + 1));
  const cNF = String(Math.floor(Math.random() * 99999999)).padStart(8, '0');
  const chave = montarChaveCte(cfg, numero, cfg.serie || 1, cNF);
  const faltando = [];
  if (!cfg.cnpj) faltando.push('CNPJ');
  if (!cfg.uf || !cfg.cuf || !cfg.cMun) faltando.push('UF/codigo IBGE');
  if (!cfg.ie) faltando.push('inscricao estadual');
  const status = faltando.length ? 'PENDENTE_CONFIG' : (cfg.certificado ? 'PENDENTE_TRANSMISSAO' : 'PENDENTE_CERTIFICADO');
  const registro = {
    ordem_id: o.id, numero, serie: Number(cfg.serie || 1), chave, status, ambiente: Number(cfg.ambiente || 2),
    xml: cteXml(o, cfg, numero, chave, null), criado_em: agora(),
    mensagem: faltando.length ? ('Falta configurar: ' + faltando.join(', ')) : (cfg.certificado ? 'Pronto para transmitir a SEFAZ.' : 'Falta o certificado digital A1 para transmitir a SEFAZ.')
  };
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('cte_emissoes').insert({ empresa_id: registro.empresa_id || EMPRESA_PADRAO, ordem_id: registro.ordem_id, numero: registro.numero, serie: registro.serie, chave: registro.chave, status: registro.status, ambiente: registro.ambiente, xml: registro.xml, mensagem: registro.mensagem }).select();
      if (error) console.error('Falha ao gravar CT-e:', error.message);
      registro.id = data && data[0] ? data[0].id : nextId('cte_emissoes');
    } catch (e) { console.error('Falha ao gravar CT-e:', e.message); registro.id = nextId('cte_emissoes'); }
  } else { registro.id = nextId('cte_emissoes'); }
  DB.cte_emissoes.push(carimbarEmpresa(req, registro));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true, cte: { id: registro.id, numero, chave, status, mensagem: registro.mensagem } });
});
app.get('/api/cte/:id/xml', (req, res) => {
  const u = req.usuario || {};
  const c = daEmpresa(req, DB.cte_emissoes || []).find(x => String(x.id) === String(req.params.id));
  if (!c) return res.status(404).json({ sucesso: false, erro: 'CT-e nao encontrado.' });
  const o = daEmpresa(req, DB.ordens_transporte || []).find(x => String(x.id) === String(c.ordem_id));
  if (!ehMatrizERP(u) && (!o || !unidadesVisiveisSemAdmin(u).includes(Number(o.unidade_destino)))) return res.status(403).json({ sucesso: false, erro: 'CT-e de outra unidade.' });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="cte-' + c.chave + '.xml"');
  res.send(c.xml || '');
});

// ===== AVALIACOES DE PRODUTO NO SITE =====
app.get('/api/site/produto/:id/avaliacoes', (req, res) => {
  const lista = daEmpresa(req, DB.avaliacoes_produto || [])
    .filter(a => String(a.produto_id) === String(req.params.id) && a.status === 'PUBLICADO')
    .sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))
    .slice(0, 50)
    .map(a => ({ id: a.id, nome: a.cliente_nome, nota: Number(a.nota || 5), comentario: a.comentario, criado_em: a.criado_em }));
  const media = lista.length ? Number((lista.reduce((s, a) => s + a.nota, 0) / lista.length).toFixed(1)) : 0;
  res.json({ avaliacoes: lista, media, total: lista.length });
});
app.post('/api/site/produto/:id/avaliacao', async (req, res) => {
  const prod = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(req.params.id));
  if (!prod) return res.status(404).json({ sucesso: false, erro: 'Produto nao encontrado.' });
  const nota = Math.min(5, Math.max(1, Number(req.body?.nota || 5)));
  const comentario = String(req.body?.comentario || '').trim().slice(0, 600);
  const nome = String(req.body?.nome || '').trim().slice(0, 80);
  if (!nome) return res.status(400).json({ sucesso: false, erro: 'Informe seu nome.' });
  if (!comentario) return res.status(400).json({ sucesso: false, erro: 'Escreva seu comentario.' });
  const clienteIdInformado = Number(req.body?.cliente_id || 0) || null;
  const clienteDaLoja = clienteIdInformado
    ? daEmpresa(req, DB.site_clientes || []).find(c => String(c.id) === String(clienteIdInformado))
    : null;
  const registro = { produto_id: prod.id, cliente_id: clienteDaLoja ? clienteDaLoja.id : null, cliente_nome: nome, nota, comentario, status: 'PUBLICADO', criado_em: agora(), empresa_id: empresaIdDe(req) };
  DB.avaliacoes_produto = DB.avaliacoes_produto || [];
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('avaliacoes_produto').insert(registro).select();
      if (error) console.error('Falha ao gravar avaliacao:', error.message);
      registro.id = data && data[0] ? data[0].id : nextId('avaliacoes_produto');
    } catch (e) { console.error('Falha ao gravar avaliacao:', e.message); registro.id = nextId('avaliacoes_produto'); }
  } else { registro.id = nextId('avaliacoes_produto'); }
  DB.avaliacoes_produto.push(carimbarEmpresa(req, registro));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true, avaliacao: registro, mensagem: 'Obrigado pelo seu comentario!' });
});
app.get('/api/avaliacoes', (req, res) => {
  if (!ehAdminERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a administracao ve as avaliacoes.' });
  res.json({ avaliacoes: daEmpresa(req, DB.avaliacoes_produto || []).slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em))).slice(0, 200) });
});
app.post('/api/avaliacoes/:id/status', (req, res) => {
  if (!ehAdminERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a administracao modera.' });
  const a = daEmpresa(req, DB.avaliacoes_produto || []).find(x => String(x.id) === String(req.params.id));
  if (!a) return res.status(404).json({ sucesso: false, erro: 'Avaliacao nao encontrada.' });
  a.status = String(req.body?.status || 'OCULTO').toUpperCase() === 'PUBLICADO' ? 'PUBLICADO' : 'OCULTO';
  saveDB();
  res.json({ sucesso: true, avaliacao: a });
});

// ===== RELATORIO E XML DE TRANSPORTE =====
function xmlEscape(v) {
  return String(v === null || v === undefined ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function notaTransporteXml(o) {
  const p = daEmpresa(o, DB.produtos || []).find(x => String(x.id) === String(o.produto_id)) || {};
  const qtd = Number(o.quantidade || 0);
  const unit = Number(p.custo || 0);
  const totalProd = qtd * unit;
  const frete = Number(o.custo_frete || 0);
  const emit = daEmpresa(o, DB.unidades || []).find(u => String(u.id) === String(o.unidade_origem)) || {};
  const dest = daEmpresa(o, DB.unidades || []).find(u => String(u.id) === String(o.unidade_destino)) || {};
  return [
    '  <nota numero="' + xmlEscape(o.id) + '" serie="TR">',
    '    <emitente><nome>' + xmlEscape(emit.nome || 'Matriz') + '</nome><cnpj>' + xmlEscape(emit.cnpj || '') + '</cnpj></emitente>',
    '    <destinatario><nome>' + xmlEscape(dest.nome || ('Unidade ' + o.unidade_destino)) + '</nome></destinatario>',
    '    <dataEmissao>' + xmlEscape(o.criado_em || '') + '</dataEmissao>',
    '    <itens><item><sku>' + xmlEscape(o.sku || p.sku || '') + '</sku><descricao>' + xmlEscape(o.produto_nome || p.nome || '') + '</descricao><quantidade>' + qtd + '</quantidade><valorUnitario>' + unit.toFixed(2) + '</valorUnitario><valorTotal>' + totalProd.toFixed(2) + '</valorTotal></item></itens>',
    '    <frete><modal>RODOVIARIO</modal><valor>' + frete.toFixed(2) + '</valor><responsavel>DESTINATARIO</responsavel></frete>',
    '    <totais><quantidade>' + qtd + '</quantidade><valorProdutos>' + totalProd.toFixed(2) + '</valorProdutos><valorFrete>' + frete.toFixed(2) + '</valorFrete><valorTotal>' + (totalProd + frete).toFixed(2) + '</valorTotal></totais>',
    '    <situacao>' + xmlEscape(o.status) + '</situacao>',
    '  </nota>'
  ].join('\n');
}
function ordensDoPeriodo(req) {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const unidade = matriz ? (req.query.unidade_id || null) : null;
  const inicio = req.query.inicio ? String(req.query.inicio).slice(0, 10) : null;
  const fim = req.query.fim ? String(req.query.fim).slice(0, 10) : null;
  return daEmpresa(req, DB.ordens_transporte || []).filter(o => {
    if (unidade && String(o.unidade_destino) !== String(unidade)) return false;
    if (!matriz && !visiveis.includes(Number(o.unidade_destino))) return false;
    const dia = dataSP(o.criado_em);
    if (inicio && dia < inicio) return false;
    if (fim && dia > fim) return false;
    return true;
  }).sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em)));
}
app.get('/api/transporte/relatorio', (req, res) => {
  const lista = ordensDoPeriodo(req);
  const porUnidade = {};
  let qtdTotal = 0, freteTotal = 0, valorProdutos = 0;
  lista.forEach(o => {
    const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(o.produto_id)) || {};
    const valor = Number(o.quantidade || 0) * Number(p.custo || 0);
    const frete = Number(o.custo_frete || 0);
    qtdTotal += Number(o.quantidade || 0); freteTotal += frete; valorProdutos += valor;
    const k = String(o.unidade_destino);
    porUnidade[k] = porUnidade[k] || { unidade_id: o.unidade_destino, unidade_nome: nomeUnidade(o.unidade_destino, empresaIdDe(req)), ordens: 0, quantidade: 0, valor_produtos: 0, frete: 0 };
    porUnidade[k].ordens++; porUnidade[k].quantidade += Number(o.quantidade || 0);
    porUnidade[k].valor_produtos += valor; porUnidade[k].frete += frete;
  });
  res.json({
    resumo: { ordens: lista.length, quantidade: qtdTotal, valor_produtos: Number(valorProdutos.toFixed(2)), frete: Number(freteTotal.toFixed(2)), total: Number((valorProdutos + freteTotal).toFixed(2)) },
    por_unidade: Object.values(porUnidade),
    ordens: lista.map(o => ({ ...o, origem_nome: nomeUnidade(o.unidade_origem, empresaIdDe(req)), destino_nome: nomeUnidade(o.unidade_destino, empresaIdDe(req)), valor_produtos: Number((Number(o.quantidade || 0) * Number((daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(o.produto_id)) || {}).custo || 0)).toFixed(2)) }))
  });
});
function entregaTransporteXml(l) {
  return [
    '  <entrega id="' + xmlEscape(l.id) + '" tipo="' + xmlEscape(l.tipo || 'ENTREGA') + '">',
    '    <pedido>' + xmlEscape(l.produto_nome || '') + '</pedido>',
    '    <quantidade>' + Number(l.qty || 0) + '</quantidade>',
    '    <destino>' + xmlEscape(l.destino || '') + '</destino>',
    '    <entregador>' + xmlEscape(l.motorista || '') + '</entregador>',
    '    <placa>' + xmlEscape(l.placa || '') + '</placa>',
    '    <dataCriacao>' + xmlEscape(l.created_at || '') + '</dataCriacao>',
    '    <situacao>' + xmlEscape(l.status || '') + '</situacao>',
    '  </entrega>'
  ].join('\n');
}
app.get('/api/transporte/relatorio/xml', (req, res) => {
  const lista = ordensDoPeriodo(req);
  // O lote também traz as entregas (Logística): antes só vinham as ordens
  // de transporte matriz→filial, por isso o XML saía vazio.
  const inicio = req.query.inicio ? String(req.query.inicio).slice(0, 10) : null;
  const fim = req.query.fim ? String(req.query.fim).slice(0, 10) : null;
  const entregas = daEmpresa(req, DB.logistica || []).filter(l => { const dia = dataSP(l.created_at); if (inicio && dia < inicio) return false; if (fim && dia > fim) return false; return true; }).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const corpo = ['<?xml version="1.0" encoding="UTF-8"?>', '<loteTransporte versao="1.0" geradoEm="' + xmlEscape(agora()) + '">']
    .concat(lista.map(notaTransporteXml)).concat(entregas.map(entregaTransporteXml)).concat(['</loteTransporte>']).join('\n');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="transportes-' + hoje() + '.xml"');
  res.send(corpo);
});
app.get('/api/transporte/ordens/:id/xml', (req, res) => {
  const u = req.usuario || {};
  const o = daEmpresa(req, DB.ordens_transporte || []).find(x => String(x.id) === String(req.params.id));
  if (!o) return res.status(404).json({ sucesso: false, erro: 'Ordem nao encontrada.' });
  if (!ehMatrizERP(u) && !unidadesVisiveisSemAdmin(u).includes(Number(o.unidade_destino))) return res.status(403).json({ sucesso: false, erro: 'Ordem de outra unidade.' });
  const corpo = ['<?xml version="1.0" encoding="UTF-8"?>', '<notaFiscalTransporte versao="1.0">', notaTransporteXml(o).split('\n').map(l => l.replace(/^  /, '')).join('\n'), '</notaFiscalTransporte>'].join('\n');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="transporte-' + o.id + '.xml"');
  res.send(corpo);
});

// ===== ACESSOS DO SITE (visitas, cadastros, carrinho) =====
app.post('/api/site/evento', async (req, res) => {
  const tipo = String(req.body?.tipo || '').toUpperCase().slice(0, 40);
  if (!tipo) return res.status(400).json({ sucesso: false, erro: 'Informe o tipo do evento.' });
  const unidadeInformada = Number(req.body?.unidade_id || 0);
  const unidadeEvento = daEmpresa(req, DB.unidades || []).some(u => Number(u.id) === unidadeInformada)
    ? unidadeInformada
    : unidadeMatrizEmpresa(req);
  const registro = {
    tipo, sessao: String(req.body?.sessao || '').slice(0, 60), pagina: String(req.body?.pagina || '').slice(0, 120),
    dados_json: JSON.stringify(req.body?.dados || {}).slice(0, 1000), unidade_id: unidadeEvento, criado_em: agora(), empresa_id: empresaIdDe(req)
  };
  DB.site_eventos = DB.site_eventos || [];
  if (USAR_SUPABASE) { try { await supabase.from('site_eventos').insert(registro); } catch (e) { console.error('Falha ao gravar evento:', e.message); } }
  DB.site_eventos.push(carimbarEmpresa(req, { id: nextId('site_eventos'), ...registro }));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true });
});
app.get('/api/site/eventos/resumo', (req, res) => {
  if (!ehAdminERP(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente a administracao ve os acessos.' });
  const dias = Number(req.query.dias || 7);
  const limite = new Date(Date.now() - dias * 86400000).toISOString();
  const lista = daEmpresa(req, DB.site_eventos || []).filter(e => String(e.criado_em || '') >= limite);
  const porTipo = {};
  lista.forEach(e => { porTipo[e.tipo] = (porTipo[e.tipo] || 0) + 1; });
  const sessoes = new Set(lista.map(e => e.sessao).filter(Boolean));
  const comCarrinho = new Set(lista.filter(e => e.tipo === 'CARRINHO_ADD').map(e => e.sessao).filter(Boolean));
  const comPedido = new Set(lista.filter(e => e.tipo === 'PEDIDO_CRIADO').map(e => e.sessao).filter(Boolean));
  const abandonados = [...comCarrinho].filter(s => !comPedido.has(s)).length;
  res.json({
    dias, total_eventos: lista.length, por_tipo: porTipo,
    sessoes: sessoes.size, sessoes_com_carrinho: comCarrinho.size, sessoes_com_pedido: comPedido.size,
    carrinhos_abandonados: abandonados,
    taxa_abandono: comCarrinho.size ? Number(((abandonados / comCarrinho.size) * 100).toFixed(1)) : 0,
    conversao: sessoes.size ? Number(((comPedido.size / sessoes.size) * 100).toFixed(1)) : 0
  });
});

// ===== MOVIMENTO DE ESTOQUE (rastro de saida/entrada) =====
function registrarMovimento(tipo, linha, qtd, origem) {
  if (!linha || !(qtd > 0)) return;
  DB.mov_estoque = DB.mov_estoque || [];
  // Colunas do schema vivo (sql/01): motivo, sem origem/saldo_apos —
  // campo fora do schema envenenava a fila de persistência (2026-12-12).
  DB.mov_estoque.push(carimbarEmpresa(linha, {
    id: nextId('mov_estoque'), tipo, produto_id: linha.produto_id, produto_nome: linha.produto_nome,
    sku: linha.sku, qty: Number(qtd), unidade_id: linha.unidade_id, motivo: origem,
    created_at: agora()
  }));
}

// ===== ORDEM DE PRODUCAO: filial pede, matriz produz e o item sai para a filial =====
app.get('/api/producao/ordens', (req, res) => {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const lista = daEmpresa(req, DB.ordens_producao || []).slice()
    .filter(o => matriz || visiveis.includes(Number(o.unidade_solicitante)))
    .sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))
    .map(o => ({ ...o, solicitante_nome: nomeUnidade(o.unidade_solicitante, empresaIdDe(req)) }));
  res.json({ ordens: lista, matriz });
});
app.post('/api/producao/ordens', async (req, res) => {
  const u = req.usuario || {};
  const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(req.body?.produto_id));
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Produto nao encontrado.' });
  const qtd = Number(req.body?.quantidade || 0);
  if (!(qtd > 0)) return res.status(400).json({ sucesso: false, erro: 'Informe a quantidade a produzir.' });
  const visiveisProd = unidadesVisiveisSemAdmin(u);
  const solicitado = Number(req.body?.unidade_solicitante);
  const solicitante = ehMatrizERP(u) ? Number(req.body?.unidade_solicitante || u.unidade_id || 1) : (Number.isFinite(solicitado) && visiveisProd.includes(solicitado) ? solicitado : Number(u.unidade_id));
  const registro = { produto_id: p.id, produto_nome: p.nome, sku: p.sku, quantidade: qtd, unidade_solicitante: solicitante, unidade_producao: 1, status: 'PENDENTE', criado_em: agora(), criado_por: u.matricula || '' };
  DB.ordens_producao = DB.ordens_producao || [];
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('ordens_producao').insert(registro).select();
      if (error) console.error('Falha ao gravar ordem de producao:', error.message);
      registro.id = data && data[0] ? data[0].id : nextId('ordens_producao');
    } catch (e) { console.error('Falha ao gravar ordem de producao:', e.message); registro.id = nextId('ordens_producao'); }
  } else { registro.id = nextId('ordens_producao'); }
  DB.ordens_producao.push(carimbarEmpresa(req, registro));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true, ordem: registro });
});
app.post('/api/producao/ordens/:id/concluir', async (req, res) => {
  const u = req.usuario || {};
  if (!ehMatrizERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz conclui a producao.' });
  const o = daEmpresa(req, DB.ordens_producao || []).find(x => String(x.id) === String(req.params.id));
  if (!o) return res.status(404).json({ sucesso: false, erro: 'Ordem de producao nao encontrada.' });
  if (o.status === 'CONCLUIDA') return res.status(409).json({ sucesso: false, erro: 'Essa ordem ja foi concluida.' });
  const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(o.produto_id));
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Produto da ordem nao encontrado.' });
  const qtd = Number(o.quantidade || 0);
  const linha = garantirLinhaEstoque(p, 1);
  linha.qty = Number(linha.qty || 0) + qtd;
  registrarMovimento('ENTRADA', linha, qtd, 'PRODUCAO');
  o.status = 'CONCLUIDA';
  o.concluido_em = agora();
  o.concluido_por = u.matricula || '';
  if (USAR_SUPABASE) {
    try {
      await supabase.from('ordens_producao').update({ status: o.status, concluido_em: o.concluido_em, concluido_por: o.concluido_por }).eq('id', o.id);
      await supabase.from('estoque').upsert(linha, { onConflict: 'id' });
      await supabase.from('mov_estoque').insert(DB.mov_estoque[DB.mov_estoque.length - 1]);
    } catch (e) { console.error('Falha ao concluir producao:', e.message); }
  } else saveDB();
  res.json({ sucesso: true, ordem: o, estoque_matriz: linha.qty });
});

// ===== APROVACAO DE PRODUTO POR FILIAL + ORDEM DE TRANSPORTE ======
// Regra: o produto nasce na matriz (estoque central). Cada filial precisa aprovar
// com a matricula do administrador dela para poder vender/estoquear. A saida da
// matriz para a filial acontece por ordem de transporte com recebimento na filial.
function linhaEstoque(produto_id, unidade_id) {
  return daEmpresa(empresaDaUnidade(unidade_id), DB.estoque || []).find(e => String(e.produto_id) === String(produto_id) && String(e.unidade_id) === String(unidade_id));
}
function garantirLinhaEstoque(produto, unidade_id) {
  let est = linhaEstoque(produto.id, unidade_id);
  if (!est) {
    est = { id: nextId('estoque'), produto_id: produto.id, produto_nome: produto.nome, sku: produto.sku, qty: 0, valor_unitario: produto.custo || 0, unidade_id: Number(unidade_id), lote: 'LOTE-' + hoje(), data_validade: null };
    DB.estoque = DB.estoque || [];
    DB.estoque.push(carimbarEmpresa(produto, est));
  }
  return est;
}
function aprovacaoDe(produto_id, unidade_id) {
  return daEmpresa(empresaDaUnidade(unidade_id), DB.produto_aprovacoes || []).find(a => String(a.produto_id) === String(produto_id) && String(a.unidade_id) === String(unidade_id));
}
async function gravarAprovacao(registro) {
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('produto_aprovacoes').upsert(registro, { onConflict: 'produto_id,unidade_id' }).select();
      if (error) console.error('Falha ao gravar aprovacao:', error.message);
      if (data && data[0]) registro.id = data[0].id;
    } catch (e) { console.error('Falha ao gravar aprovacao:', e.message); }
  }
  if (!USAR_SUPABASE) saveDB();
  return registro;
}
app.get('/api/produtos/aprovacoes', (req, res) => {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const unidadeAlvo = matriz ? (req.query.unidade_id || null) : u.unidade_id;
  const produtos = daEmpresa(req, DB.produtos || []).filter(p => p.status !== 'INATIVO' && !p.arquivado);
  const unidades = matriz
    ? (unidadeAlvo ? daEmpresa(req, DB.unidades || []).filter(x => String(x.id) === String(unidadeAlvo)) : daEmpresa(req, DB.unidades || []))
    : daEmpresa(req, DB.unidades || []).filter(x => visiveis.includes(Number(x.id)));
  const linhas = [];
  produtos.forEach(p => {
    unidades.forEach(un => {
      const a = aprovacaoDe(p.id, un.id);
      linhas.push({
        produto_id: p.id, produto_nome: p.nome, sku: p.sku,
        unidade_id: un.id, unidade_nome: un.nome,
        status: a ? a.status : 'PENDENTE', matricula: a ? a.matricula : null,
        decidido_em: a ? a.decidido_em : null, observacao: a ? a.observacao : '',
        estoque_matriz: Number((linhaEstoque(p.id, 1) || {}).qty || 0),
        estoque_filial: Number((linhaEstoque(p.id, un.id) || {}).qty || 0)
      });
    });
  });
  res.json({ aprovacoes: linhas, matriz, unidade_id: unidadeAlvo || null });
});
app.post('/api/produtos/:id/aprovar', async (req, res) => {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const decisao = String(req.body?.decisao || '').toUpperCase();
  if (!['APROVAR', 'RECUSAR'].includes(decisao)) return res.status(400).json({ sucesso: false, erro: 'Informe APROVAR ou RECUSAR.' });
  const visiveisAprov = unidadesVisiveisSemAdmin(u);
  const unidadePedida = Number(req.body?.unidade_id);
  const unidadeId = matriz ? (req.body?.unidade_id || u.unidade_id) : (Number.isFinite(unidadePedida) && visiveisAprov.includes(unidadePedida) ? unidadePedida : u.unidade_id);
  if (!ehAdminERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador da unidade aprova.' });
  const confirmacao = String(req.body?.matricula || '').trim();
  if (confirmacao !== String(u.matricula || '')) return res.status(400).json({ sucesso: false, erro: 'Confirme com a sua matricula para aprovar.' });
  const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(req.params.id));
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Produto nao encontrado.' });
  DB.produto_aprovacoes = DB.produto_aprovacoes || [];
  let registro = aprovacaoDe(p.id, unidadeId);
  if (!registro) { registro = { produto_id: p.id, unidade_id: Number(unidadeId) }; DB.produto_aprovacoes.push(carimbarEmpresa(req, registro)); }
  registro.status = decisao === 'APROVAR' ? 'APROVADO' : 'RECUSADO';
  registro.matricula = u.matricula || '';
  registro.nome = u.nome || '';
  registro.observacao = String(req.body?.observacao || '').slice(0, 300);
  registro.decidido_em = agora();
  await gravarAprovacao(registro);
  if (decisao === 'APROVAR') garantirLinhaEstoque(p, unidadeId);
  res.json({ sucesso: true, aprovacao: registro });
});
app.get('/api/transporte/ordens', (req, res) => {
  const u = req.usuario || {};
  const matriz = ehMatrizERP(u);
  const visiveis = unidadesVisiveisSemAdmin(u);
  const lista = daEmpresa(req, DB.ordens_transporte || []).slice()
    .filter(o => matriz || visiveis.includes(Number(o.unidade_destino)))
    .sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))
    .map(o => ({ ...o, origem_nome: nomeUnidade(o.unidade_origem, empresaIdDe(req)), destino_nome: nomeUnidade(o.unidade_destino, empresaIdDe(req)) }));
  res.json({ ordens: lista, matriz });
});
app.post('/api/transporte/ordens', async (req, res) => {
  const u = req.usuario || {};
  if (!ehMatrizERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a matriz cria ordem de transporte.' });
  const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(req.body?.produto_id));
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Produto nao encontrado.' });
  const destino = req.body?.unidade_destino;
  if (!destino || String(destino) === '1') return res.status(400).json({ sucesso: false, erro: 'Escolha a filial de destino.' });
  const qtd = Number(req.body?.quantidade || 0);
  if (!(qtd > 0)) return res.status(400).json({ sucesso: false, erro: 'Informe a quantidade.' });
  const aprov = aprovacaoDe(p.id, destino);
  if (!aprov || aprov.status !== 'APROVADO') return res.status(409).json({ sucesso: false, erro: 'A filial precisa aprovar o produto antes do transporte.' });
  const registro = { produto_id: p.id, produto_nome: p.nome, sku: p.sku, quantidade: qtd, unidade_origem: 1, unidade_destino: Number(destino), custo_frete: Number(req.body?.custo_frete || 0), status: 'PENDENTE', criado_em: agora(), criado_por: u.matricula || '' };
  DB.ordens_transporte = DB.ordens_transporte || [];
  if (USAR_SUPABASE) {
    try {
      const { data, error } = await supabase.from('ordens_transporte').insert(registro).select();
      if (error) console.error('Falha ao gravar ordem:', error.message);
      registro.id = data && data[0] ? data[0].id : nextId('ordens_transporte');
    } catch (e) { console.error('Falha ao gravar ordem:', e.message); registro.id = nextId('ordens_transporte'); }
  } else { registro.id = nextId('ordens_transporte'); }
  DB.ordens_transporte.push(carimbarEmpresa(req, registro));
  if (!USAR_SUPABASE) saveDB();
  res.json({ sucesso: true, ordem: registro });
});
app.post('/api/transporte/ordens/:id/receber', async (req, res) => {
  const u = req.usuario || {};
  const o = daEmpresa(req, DB.ordens_transporte || []).find(x => String(x.id) === String(req.params.id));
  if (!o) return res.status(404).json({ sucesso: false, erro: 'Ordem nao encontrada.' });
  if (!ehMatrizERP(u) && !unidadesVisiveisSemAdmin(u).includes(Number(o.unidade_destino))) return res.status(403).json({ sucesso: false, erro: 'Essa ordem nao e da sua unidade.' });
  if (o.status === 'RECEBIDA') return res.status(409).json({ sucesso: false, erro: 'Essa ordem ja foi recebida.' });
  const p = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(o.produto_id));
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Produto da ordem nao encontrado.' });
  const qtd = Number(o.quantidade || 0);
  const central = garantirLinhaEstoque(p, 1);
  if (Number(central.qty || 0) < qtd) return res.status(409).json({ sucesso: false, erro: `Estoque da matriz insuficiente (tem ${central.qty || 0}, precisa ${qtd}).` });
  central.qty = Number(central.qty || 0) - qtd;
  registrarMovimento('SAIDA', central, qtd, 'TRANSPORTE');
  const filial = garantirLinhaEstoque(p, o.unidade_destino);
  filial.qty = Number(filial.qty || 0) + qtd;
  const _frete = Number(o.custo_frete || 0);
  if (qtd > 0) filial.valor_unitario = Number((((Number(p.custo || 0) * qtd) + _frete) / qtd).toFixed(4));
  registrarMovimento('ENTRADA', filial, qtd, _frete > 0 ? 'TRANSPORTE_COM_FRETE' : 'TRANSPORTE');
  o.status = 'RECEBIDA';
  o.recebido_em = agora();
  o.recebido_por = u.matricula || '';
  if (USAR_SUPABASE) {
    try {
      await supabase.from('ordens_transporte').update({ status: o.status, recebido_em: o.recebido_em, recebido_por: o.recebido_por }).eq('id', o.id);
      await supabase.from('estoque').upsert(central, { onConflict: 'id' });
      await supabase.from('estoque').upsert(filial, { onConflict: 'id' });
    } catch (e) { console.error('Falha ao receber ordem:', e.message); }
  } else saveDB();
  res.json({ sucesso: true, ordem: o, estoque_matriz: central.qty, estoque_filial: filial.qty });
});

// ===== PERFIS DE PERMISSÃO =====
function perfisPermissaoNormalize(lista){
  return (lista||[]).map(p => ({ id:p.id, nome:p.nome, descricao:p.descricao||'', modulos:(typeof p.modulos==='string'?(()=>{try{return JSON.parse(p.modulos||'[]')}catch(e){return []}})():(p.modulos||[])) }));
}
app.get('/api/perfis-permissao', (req, res) => {
  const perfis = perfisPermissaoNormalize(daEmpresa(req, DB.perfis_permissao || []));
  // Correção 09/12/2026: antes qualquer usuário autenticado recebia a
  // lista completa de perfis — era assim que a tela Permissões carregava
  // os dados mesmo para não-ADM. O front precisa do próprio perfil para
  // resolver as telas permitidas, então o não-ADM recebe só o perfil
  // dele; a lista completa é só do ADM.
  if (ehAdminTotal(req.usuario)) return res.json({ perfis, total: perfis.length });
  const meu = String((req.usuario && req.usuario.role) || '').trim().toLowerCase();
  const proprios = perfis.filter(p => String(p.nome || '').trim().toLowerCase() === meu);
  res.json({ perfis: proprios, total: proprios.length });
});
app.post('/api/perfis-permissao', (req, res) => {
  const nome = (req.body.nome||'').trim();
  if (!nome) return res.json({ sucesso:false, erro:'Informe o nome do perfil.' });
  DB.perfis_permissao = DB.perfis_permissao || [];
  let perfil;
  if (req.body.id) {
    perfil = daEmpresa(req, DB.perfis_permissao || []).find(p => p.id == req.body.id);
    if (!perfil) return res.json({ sucesso:false, erro:'Perfil não encontrado.' });
  } else {
    if (DB.perfis_permissao.some(p => (p.nome||'').toLowerCase() === nome.toLowerCase())) return res.json({ sucesso:false, erro:'Já existe um perfil com esse nome.' });
    perfil = { id: nextId('perfis_permissao'), nome };
    DB.perfis_permissao.push(carimbarEmpresa(req, perfil));
  }
  perfil.nome = nome;
  perfil.descricao = req.body.descricao || '';
  perfil.modulos = Array.isArray(req.body.modulos) ? req.body.modulos : [];
  perfil.atualizado_em = agora();
  saveDB();
  res.json({ sucesso:true, perfil });
});
app.post('/api/perfis-permissao/excluir', (req, res) => {
  DB.perfis_permissao = DB.perfis_permissao || [];
  const antes = DB.perfis_permissao.length;
  DB.perfis_permissao = DB.perfis_permissao.filter(p => p.id != req.body.id || !pertenceEmpresa(req, p));
  if (DB.perfis_permissao.length === antes) return res.json({ sucesso:false, erro:'Perfil não encontrado.' });
  saveDB();
  res.json({ sucesso:true });
});

// ===== AGENDA (compromissos por usuário) =====
app.get('/api/agenda', (req, res) => {
  const usuario = req.query.usuario || req.query.matricula || '';
  let itens = daEmpresa(req, DB.agenda || []);
  if (usuario) itens = itens.filter(c => c.usuario === usuario);
  res.json({ compromissos: itens });
});
app.post('/api/agenda', (req, res) => {
  const titulo = (req.body.titulo||'').trim();
  const data_hora = req.body.data_hora;
  if (!titulo || !data_hora) return res.json({ sucesso:false, erro:'Informe título e data/horário.' });
  DB.agenda = DB.agenda || [];
  const item = { id: nextId('agenda'), usuario: req.body.usuario || req.body.matricula || '', titulo, data_hora, descricao: req.body.descricao || '', criado_em: agora() };
  DB.agenda.push(carimbarEmpresa(req, item));
  saveDB();
  res.json({ sucesso:true, compromisso: item });
});
app.post('/api/agenda/excluir', (req, res) => {
  DB.agenda = DB.agenda || [];
  const antes = DB.agenda.length;
  DB.agenda = DB.agenda.filter(c => String(c.id) !== String(req.body.id) || !pertenceEmpresa(req, c));
  if (DB.agenda.length === antes) return res.json({ sucesso:false, erro:'Compromisso não encontrado.' });
  saveDB();
  res.json({ sucesso:true });
});

// ===== POST-ITS (anotações por usuário) =====
app.get('/api/post-its', (req, res) => {
  const usuario = req.query.usuario || req.query.matricula || '';
  let itens = daEmpresa(req, DB.post_its || []);
  if (usuario) itens = itens.filter(n => n.usuario === usuario);
  res.json({ notas: itens });
});
app.post('/api/post-its', (req, res) => {
  const titulo = (req.body.titulo||'').trim();
  const texto = req.body.texto;
  if (!titulo || !texto) return res.json({ sucesso:false, erro:'Informe título e anotação.' });
  DB.post_its = DB.post_its || [];
  const item = { id: nextId('post_its'), usuario: req.body.usuario || req.body.matricula || '', titulo, texto, cor: req.body.cor || 'amarelo', criado_em: agora() };
  DB.post_its.push(carimbarEmpresa(req, item));
  saveDB();
  res.json({ sucesso:true, nota: item });
});
app.post('/api/post-its/excluir', (req, res) => {
  DB.post_its = DB.post_its || [];
  const antes = DB.post_its.length;
  DB.post_its = DB.post_its.filter(n => String(n.id) !== String(req.body.id) || !pertenceEmpresa(req, n));
  if (DB.post_its.length === antes) return res.json({ sucesso:false, erro:'Anotação não encontrada.' });
  saveDB();
  res.json({ sucesso:true });
});

// ===== INTEGRAÇÕES PERSONALIZADAS =====
app.get('/api/integracoes/personalizadas', (req, res) => {
  res.json({ integracoes: daEmpresa(req, DB.integracoes_personalizadas || []) });
});
app.post('/api/integracoes/personalizadas', (req, res) => {
  const nome = (req.body.nome||'').trim();
  if (!nome) return res.json({ sucesso:false, erro:'Informe o nome da integração.' });
  DB.integracoes_personalizadas = DB.integracoes_personalizadas || [];
  const item = { id: nextId('integracoes_personalizadas'), nome, categoria: req.body.categoria || 'Outra', descricao: req.body.descricao || '', url: req.body.url || '', criado_em: agora() };
  DB.integracoes_personalizadas.push(carimbarEmpresa(req, item));
  saveDB();
  res.json({ sucesso:true, integracao: item });
});
app.post('/api/integracoes/personalizadas/excluir', (req, res) => {
  DB.integracoes_personalizadas = DB.integracoes_personalizadas || [];
  const antes = DB.integracoes_personalizadas.length;
  DB.integracoes_personalizadas = DB.integracoes_personalizadas.filter(i => String(i.id) !== String(req.body.id) || !pertenceEmpresa(req, i));
  if (DB.integracoes_personalizadas.length === antes) return res.json({ sucesso:false, erro:'Integração não encontrada.' });
  saveDB();
  res.json({ sucesso:true });
});

// ===== ARQUIVAR CADASTRO =====
const COLECOES_ARQUIVAVEIS = ['produtos','clientes','fornecedores','funcionarios','patrimonio','imoveis','fichas_tecnicas','eventos'];
app.post('/api/registros/arquivar', (req, res) => {
  const colecao = req.body.colecao, id = req.body.id;
  if (!COLECOES_ARQUIVAVEIS.includes(colecao)) return res.json({ sucesso:false, erro:'Coleção não arquivável.' });
  const registro = daEmpresa(req, DB[colecao] || []).find(r => String(r.id) === String(id));
  if (!registro) return res.json({ sucesso:false, erro:'Registro não encontrado.' });
  registro.status = 'ARQUIVADO';
  registro.arquivado_em = agora();
  saveDB();
  res.json({ sucesso:true });
});

// ===== DASHBOARD =====
app.get('/api/dashboard/resumo', (req, res) => {
  const vendasHoje = daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === hoje());
  const totalHoje = vendasHoje.reduce((s, v) => s + Number(v.total || 0), 0);
  const vendasMes = daEmpresa(req, DB.vendas || []).filter(v => mesSP(v.data) === mesSP());
  const totalMes = vendasMes.reduce((s, v) => s + Number(v.total || 0), 0);
  const picoles = vendasHoje.flatMap(v => v.itens || []).filter(i => (i.produto_nome || '').toLowerCase().includes('picolé')).reduce((s, i) => s + Number(i.qty || 0), 0);
  const receber = daEmpresa(req, DB.contas || []).filter(c => c.tipo === 'RECEBER' && c.status === 'ABERTO' && c.vencimento <= hoje()).reduce((s, c) => s + Number(c.valor || 0), 0);
  const pagar = daEmpresa(req, DB.contas || []).filter(c => c.tipo === 'PAGAR' && c.status === 'ABERTO' && c.vencimento <= hoje()).reduce((s, c) => s + Number(c.valor || 0), 0);
  const vendas7d = [];
  for (let i = 6; i >= 0; i--) {
    const ds = deslocarDataSP(hoje(), -i);
    vendas7d.push({ dia: ds, valor: daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === ds).reduce((s, v) => s + Number(v.total || 0), 0) });
  }
  res.json({ saldo_bancos: 5000, receber_hoje: receber, pagar_hoje: pagar, vendas_hoje: totalHoje, vendas_mes: totalMes, picoles_hoje: picoles, vendas_7d: vendas7d });
});

app.get('/api/gerente/alertas', (req, res) => {
  const alertas = [];
  const estoqueBaixo = filtrarEstoquePorUsuario(daEmpresa(req, DB.estoque || []), req.usuario).filter(e => Number(e.qty || 0) < Number(e.estoque_minimo || 20));
  if (estoqueBaixo.length) alertas.push({ nivel: 'critico', mensagem: `${estoqueBaixo.length} produto(s) com estoque baixo` });
  const contasVencidas = daEmpresa(req, DB.contas || []).filter(c => c.status === 'ABERTO' && c.vencimento < hoje());
  if (contasVencidas.length) alertas.push({ nivel: 'alerta', mensagem: `${contasVencidas.length} conta(s) vencida(s)` });
  const emergPend = daEmpresa(req, DB.pdv_emergencial || []).filter(p => !p.sincronizado);
  if (emergPend.length) alertas.push({ nivel: 'alerta', mensagem: `${emergPend.length} registro(s) emergencial(is) pendente(s) de sincronização` });
  const pontoIncompleto = daEmpresa(req, DB.ponto || []).filter(p => p.situacao === 'incompleto');
  if (pontoIncompleto.length) alertas.push({ nivel: 'alerta', mensagem: `${pontoIncompleto.length} ponto(s) incompleto(s)` });
  res.json({ alertas });
});

// ===== CONTROLE SISTEMA (Matriz) =====
// Uma linha por empresa: abrir/fechar/mensagem valem só para a empresa da
// sessão (sem sessão = empresa 1, como antes). O admin da empresa 2 não
// fecha mais a Assados, e vice-versa.
app.get('/api/controle-sistema/estado', (req, res) => {
  const estado = controleSistemaDe(req);
  res.json({
    matriz_aberta: estado.matriz_aberta ?? true,
    status_geral: estado.status_geral || 'aberta',
    permite_pdv_emergencial: estado.permite_pdv_emergencial ?? true,
    mensagem_aviso: estado.mensagem_aviso || 'Sistema operando normalmente',
    updated_at: estado.updated_at || null
  });
});
app.post('/api/controle-sistema/abrir', (req, res) => {
  const { unidade_id, mensagem_aviso } = req.body;
  const unidade = daEmpresa(req, DB.unidades || []).find(u => u.id == unidade_id);
  if (!unidade || !unidade.e_matriz) return res.json({ erro: 'Apenas Matriz pode abrir o sistema' });
  Object.assign(controleSistemaDe(req), { matriz_aberta: true, status_geral: 'aberta', data_abertura: agora(), aberta_por: req.body.funcionario_id || 1, mensagem_aviso: mensagem_aviso || 'Sistema operando normalmente', updated_at: agora() });
  saveDB();
  res.json({ sucesso: true, mensagem: 'Sistema aberto! Filiais liberadas.' });
});
app.post('/api/controle-sistema/fechar', (req, res) => {
  const { unidade_id, mensagem_aviso } = req.body;
  // Fechar a rede inteira exige sessão de administrador e a unidade matriz explícita.
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador da matriz pode fechar o sistema.' });
  if (unidade_id === undefined || unidade_id === null || unidade_id === '') return res.status(400).json({ sucesso: false, erro: 'Informe a unidade matriz que está fechando o sistema.' });
  const unidade = daEmpresa(req, DB.unidades || []).find(u => u.id == unidade_id);
  if (!unidade || !unidade.e_matriz) return res.status(403).json({ sucesso: false, erro: 'Apenas Matriz pode fechar o sistema' });
  Object.assign(controleSistemaDe(req), { matriz_aberta: false, status_geral: 'fechada', data_fechamento: agora(), fechada_por: req.body.funcionario_id || 1, mensagem_aviso: mensagem_aviso || 'Matriz fechada - aguarde reabertura', updated_at: agora() });
  saveDB();
  res.json({ sucesso: true, mensagem: 'Sistema fechado! Filiais bloqueadas.' });
});
app.post('/api/controle-sistema/mensagem', (req, res) => {
  const controle = controleSistemaDe(req);
  controle.mensagem_aviso = req.body.mensagem_aviso;
  controle.updated_at = agora();
  saveDB();
  res.json({ sucesso: true });
});
app.get('/api/controle-sistema/log-bloqueios', (req, res) => {
  const logs = daEmpresa(req, DB.log_bloqueio || []).slice(-50).reverse().map(l => ({ ...l, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === l.unidade_id) || {}).nome }));
  res.json({ logs });
});

// ===== PDV EMERGENCIAL =====
app.get('/api/pdv-emergencial/pendentes', (req, res) => {
  const registros = daEmpresa(req, DB.pdv_emergencial || []).slice(-50).reverse().map(r => ({ ...r, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === r.unidade_id) || {}).nome }));
  res.json({ total: registros.filter(r => !r.sincronizado).length, registros });
});
app.post('/api/pdv-emergencial/registrar', (req, res) => {
  const codigo = 'EMERG-' + hoje().replace(/-/g, '') + '-' + String(daEmpresa(req, DB.pdv_emergencial || []).length + 1).padStart(3, '0');
  const reg = { id: nextId('pdv_emergencial'), codigo, unidade_id: req.body.unidade_id || 2, funcionario_id: req.body.funcionario_id || 2, tipo_registro: 'venda', dados_json: req.body, valor_total: req.body.valor_total || 0, sincronizado: false, created_at: agora() };
  DB.pdv_emergencial.push(carimbarEmpresa(req, reg));
  saveDB();
  res.json({ sucesso: true, codigo, registro: reg });
});
app.post('/api/pdv-emergencial/sincronizar', (req, res) => {
  // A venda emergencial também passa pelo caixa: cada registro vira um
  // pedido (AGUARDANDO_CAIXA) e só vira venda depois da autenticação
  // do caixa — aí baixa o estoque e lança no caixa/tesouraria.
  let sincronizados = 0;
  const pedidos = [];
  daEmpresa(req, DB.pdv_emergencial || []).filter(p => !p.sincronizado).forEach(p => {
    const dados = p.dados_json || {};
    const unidadeId = Number(dados.unidade_id || 1);
    const caixa = caixaAbertoDaUnidade(unidadeId);
    if (!caixa) { p.erro_sincronizacao = 'Nenhum caixa aberto na unidade.'; return; }
    const r = criarPedidoFinanceiro({ tipo: 'VENDA', origem: 'emergencial', unidade_id: unidadeId, cliente_nome: dados.cliente_nome || 'Emergencial', itens: dados.itens || [], total: Number(p.valor_total||0), forma_pagamento: dados.forma_pagamento || 'DINHEIRO', caixa_id: caixa.id, criado_por: req.body.funcionario_id || 1, criado_por_nome: 'EMERG' });
    if (!r.ok) { p.erro_sincronizacao = r.erro; return; }
    p.sincronizado = true; p.sincronizado_em = agora(); p.sincronizado_por = req.body.funcionario_id || 1; p.pedido_id = r.pedido.id;
    pedidos.push({ codigo: r.pedido.codigo, pedido_id: r.pedido.id });
    sincronizados++;
  });
  saveDB();
  res.json({ sucesso: true, sincronizados, aguardando_caixa: true, pedidos });
});

// ===== UNIDADES =====
app.get('/api/unidades', (req, res) => res.json({ unidades: daEmpresa(req, DB.unidades || []) }));

// Unidades que o funcionário logado pode ver (operação por voz: buscar
// filial e destinatários de comunicado). Mesma regra do estoque —
// matriz/admin total vê todas as da empresa; filial vê a própria + as
// liberadas em `filiais_por_funcionario`. Só campos de consulta: nada de
// CNPJ/telefone/responsável nesta rota.
app.get('/api/unidades/visiveis', (req, res) => {
  if (!req.usuario) return res.status(401).json({ sucesso: false, erro: 'Sessão necessária.' });
  const visiveis = unidadesVisiveisDoUsuario(req.usuario);
  const lista = daEmpresa(req, DB.unidades || [])
    .filter(u => visiveis === null || visiveis.includes(Number(u.id)))
    .map(u => ({
      id: u.id, nome: u.nome || ('Unidade ' + u.id), tipo: u.tipo || 'filial',
      cidade: u.cidade || '', ativo: u.ativo !== false
    }));
  res.json({ sucesso: true, unidades: lista, ve_todas: visiveis === null });
});

// ===== FINANCEIRO / CAIXA / TESOURARIA / CONTABILIDADE =====
// Regras aprovadas em 2026-12-08: toda movimentação financeira passa
// pelo caixa (PDV) e pela tesouraria; a venda só nasce depois da
// autenticação do caixa; o fechamento do caixa credita a tesouraria;
// o fechamento da tesouraria gera o relatório diário e os lançamentos
// contábeis (partidas dobradas, conciliados); a Contabilidade só lê
// esses dados e não aceita lançamento manual com a tesouraria aberta.
// A integração com a API do banco (Pix) é FUTURA: por enquanto a
// confirmação de Pix/cartão/transferência é visual (ver
// confirmarPagamentoBanco); a configuração já pode ser cadastrada em
// banco_api_config (seção "Banco / API Pix").
// O caixa só guarda DINHEIRO (numerário): Pix/cartão/transferência
// NÃO somam no saldo do caixa, mas DEVEM aparecer no movimento.

const TIPOS_CREDITO_MOV = ['ENTRADA','SUPRIMENTO','VENDA','RECEBIMENTO'];
function naturezaDe(tipo){ return TIPOS_CREDITO_MOV.includes(String(tipo||'').toUpperCase()) ? 'CREDITO' : 'DEBITO'; }

function meioPagamentoDe(forma){
  const f = String(forma||'DINHEIRO').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  if (f.includes('DINHEIRO')) return 'DINHEIRO';
  if (f.includes('PIX')) return 'PIX';
  if (f.includes('CARTAO') || f.includes('CARD')) return 'CARTAO';
  if (f.includes('TRANSF')) return 'TRANSFERENCIA';
  if (f.includes('LINK')) return 'LINK';
  if (f.includes('BOLETO')) return 'BOLETO';
  return 'OUTRO';
}
const ehMeioDinheiro = meio => String(meio||'').toUpperCase() === 'DINHEIRO';

function registrarMovCaixa(o){
  const tipo = String(o.tipo||'ENTRADA').toUpperCase();
  const meio = o.meio_pagamento || meioPagamentoDe(o.forma_pagamento);
  const m = {
    id: nextId('mov_caixa'), unidade_id: Number(o.unidade_id||1), caixa_id: o.caixa_id || null,
    tipo, natureza: o.natureza || naturezaDe(tipo), valor: arred2(Number(o.valor||0)),
    descricao: o.descricao || tipo, meio_pagamento: meio,
    conta_bancaria: !!o.conta_bancaria, conciliado: !!o.conciliado,
    referencia: o.referencia || null, responsavel: o.responsavel || 'sistema',
    origem: o.origem || 'caixa', created_at: agora()
  };
  DB.mov_caixa.push(carimbarEmpresa(Number(o.empresa_id) || empresaDaUnidade(o.unidade_id), m));
  return m;
}

function caixaAbertoDaUnidade(unidade_id){
  const u = Number(unidade_id||1);
  return daEmpresa(empresaDaUnidade(u), DB.caixas || []).find(c => c && (Number(c.unidade_id||1)===u || c.unidade_id==null) && c.status === 'aberto') || null;
}
// Normaliza um item de venda/comanda (o PDV manda product_id/qty;
// o pedido do site manda produto_id/quantidade).
function normItem(it){
  return { produto_id: Number(it.produto_id||it.produtoId||it.product_id||it.id||0), qty: Number(it.quantidade||it.qty||it.qtd||0), total: Number(it.total||0), nome: it.nome||it.produto_nome||'' };
}

// Recebimento: dinheiro soma no caixa; Pix/cartão/transferência vai
// para a conta bancária (não soma no caixa) e fica para conciliar.
function aplicarRecebimento(caixa, total, meio){
  if (ehMeioDinheiro(meio) && caixa) caixa.saldo_atual = arred2((caixa.saldo_atual||0) + total);
}
function aplicarPagamento(caixa, total, meio){
  if (ehMeioDinheiro(meio) && caixa) caixa.saldo_atual = arred2((caixa.saldo_atual||0) - total);
}

// Autenticação do caixa de plantão: matrícula + senha do funcionário
// que está operando o caixa (caixa, operador, vendedor ou admin).
async function autenticarCaixa(req){
  const d = dadosConfirmacao(req);
  const matricula = String(d.matricula||'').trim();
  const senha = d.senha || '';
  if (!matricula || !senha) return null;
  const f = daEmpresa(req, DB.funcionarios || []).find(x => x && String(x.matricula||'').trim().toUpperCase() === matricula.toUpperCase() && (x.status||'ativo').toLowerCase() !== 'inativo');
  if (!f || !f.senha_hash) return null;
  if (!(await verificarSenha(String(f.senha_hash), String(senha)))) return null;
  const role = String(f.role||'').toLowerCase();
  if (!['caixa','operador','vendedor','admin','adm','administrador'].includes(role) && Number(f.nivel_permissao||0) < 3) return null;
  return f;
}
// Verifica a senha de um administrador (para o "pagar fornecedor").
async function adminPorSenha(req){
  const senha = senhaAdministradorDe(req);
  if (!senha) return null;
  for (const f of daEmpresa(req, DB.funcionarios || [])){
    if (!f || !f.senha_hash) continue;
    const role = String(f.role||'').toLowerCase();
    const ehAdm = ['admin','adm','administrador'].includes(role) || Number(f.nivel_permissao||0) >= 6;
    if (ehAdm && (f.status||'ativo').toLowerCase() !== 'inativo' && (await verificarSenha(String(f.senha_hash), String(senha)))) return f;
  }
  return null;
}

// ===== BAIXA AUTOMÁTICA NA VENDA — GRADE (vestuário) E LOTES FEFO (farmácia) =====
// Regras (item 1 do roteiro, 2026-12-12):
// - Vestuário: produto COM grade só vende com a variação escolhida
//   (variacao_id ou tamanho+cor no item); sem variação, recusa clara.
//   A baixa tira da variação E do estoque geral, na mesma quantidade.
// - Farmácia: produto COM lotes só vende de lote dentro da validade,
//   na unidade da venda, consumindo FEFO (primeiro que vence). Lote
//   vencido nunca é vendido; se o saldo válido não cobre, recusa clara
//   citando o vencido. Produto sem lote cadastrado vende como hoje.
// - Sem o segmento publicado (ex.: Casa de Assados), nada muda: grade e
//   lotes nem são consultados.
// - O item vendido guarda variacao_id/variacao_rotulo e lotes_baixados,
//   para o estorno/devolução devolver exatamente o que saiu.
// - Grade/lotes são lidos com a empresa da unidade da venda: variação
//   ou lote de outra empresa nunca é baixado.
function rotuloVariacao(v) { return String(v.tamanho || '') + (v.cor ? ' / ' + v.cor : ''); }
function variacaoDoItem(it, grade) {
  const id = it.variacao_id ?? it.variacaoId ?? it.grade_id;
  if (id !== null && id !== undefined && id !== '') return grade.find(v => String(v.id) === String(id)) || null;
  const tam = String(it.tamanho || '').trim().toLowerCase();
  const cor = String(it.cor || '').trim().toLowerCase();
  if (tam) return grade.find(v => String(v.tamanho || '').trim().toLowerCase() === tam && String(v.cor || '').trim().toLowerCase() === cor) || null;
  return null;
}
// Planeja a baixa de grade/lotes sem mexer em nada (validação pura,
// usada na criação da venda e de novo na autenticação do caixa).
function planejarBaixaSegmento(itens, unidadeId) {
  const u = Number(unidadeId || 1);
  const empresaId = empresaDaUnidade(u);
  const plano = { ok: true, erros: [], grade: new Map(), lotes: new Map() };
  const gradeOn = recursoHabilitado('grade', empresaId);
  const lotesOn = recursoHabilitado('lotes', empresaId);
  if (!gradeOn && !lotesOn) return plano;
  const porProduto = new Map();
  for (const it of (itens || [])) {
    const n = normItem(it);
    if (!n.produto_id || n.qty <= 0) continue;
    if (!porProduto.has(n.produto_id)) porProduto.set(n.produto_id, []);
    porProduto.get(n.produto_id).push({ it, n });
  }
  for (const [produtoId, lista] of porProduto) {
    const produto = daEmpresa(empresaId, DB.produtos || []).find(p => String(p.id) === String(produtoId));
    const nome = (produto && produto.nome) || lista[0].n.nome || ('#' + produtoId);
    const qtdTotal = lista.reduce((s, x) => s + x.n.qty, 0);
    if (gradeOn) {
      const grade = lerGrade(produtoId, empresaId);
      if (grade.length) {
        const baixas = new Map();
        const itensPlano = [];
        for (const { it, n } of lista) {
          const v = variacaoDoItem(it, grade);
          if (!v) { plano.erros.push('Escolha a variação (tamanho/cor) do produto ' + nome + ' — ele tem grade e a venda precisa dizer qual variação sai.'); continue; }
          baixas.set(v.id, (baixas.get(v.id) || 0) + n.qty);
          itensPlano.push({ it, variacao: v });
        }
        for (const [vid, q] of baixas) {
          const v = grade.find(x => x.id === vid);
          if (Number(v.estoque || 0) < q) plano.erros.push('Sem estoque na variação ' + rotuloVariacao(v) + ' de ' + nome + ': pede ' + q + ', tem ' + Number(v.estoque || 0) + '.');
        }
        plano.grade.set(produtoId, { grade, baixas, itens: itensPlano });
      }
    }
    if (lotesOn) {
      const todos = lerLotes(produtoId, empresaId);
      if (todos.length) {
        const hojeStr = hoje();
        const daUnidade = todos.filter(l => Number(l.unidade_id) === u);
        const validos = ordenarLotesFEFO(daUnidade.filter(l => Number(l.quantidade || 0) > 0 && !(l.validade && l.validade < hojeStr)));
        const dispValido = validos.reduce((s, l) => s + Number(l.quantidade || 0), 0);
        const vencidoQtd = daUnidade.filter(l => l.validade && l.validade < hojeStr).reduce((s, l) => s + Number(l.quantidade || 0), 0);
        if (dispValido < qtdTotal) {
          plano.erros.push('Sem lote válido suficiente de ' + nome + ' nesta unidade: pede ' + qtdTotal + ', tem ' + dispValido + ' em lotes dentro da validade' + (vencidoQtd > 0 ? ' (' + vencidoQtd + ' un. em lote vencido não pode ser vendido)' : '') + '.');
        } else {
          const saldo = new Map(validos.map(l => [l.id, Number(l.quantidade || 0)]));
          const consumo = new Map();
          const porItem = new Map();
          for (const { it, n } of lista) {
            let falta = n.qty;
            const usados = [];
            for (const lote of validos) {
              if (falta <= 0) break;
              const s = saldo.get(lote.id) || 0;
              if (s <= 0) continue;
              const usar = Math.min(s, falta);
              saldo.set(lote.id, s - usar);
              falta -= usar;
              consumo.set(lote.id, (consumo.get(lote.id) || 0) + usar);
              usados.push({ lote_id: lote.id, numero: lote.numero, validade: lote.validade, quantidade: usar, unidade_id: u });
            }
            porItem.set(it, usados);
          }
          plano.lotes.set(produtoId, { todos, consumo, porItem });
        }
      }
    }
  }
  plano.ok = plano.erros.length === 0;
  return plano;
}
// Aplica o plano já validado: baixa variação/lotes, carimba o item com
// o que saiu (para o estorno devolver igual) e persiste a config.
function aplicarBaixaSegmento(plano, unidadeId) {
  const u = Number(unidadeId || 1);
  const empresaId = empresaDaUnidade(u);
  for (const [produtoId, g] of plano.grade) {
    for (const [vid, q] of g.baixas) {
      const v = g.grade.find(x => x.id === vid);
      if (v) v.estoque = Number(v.estoque || 0) - q;
    }
    for (const { it, variacao } of g.itens) { it.variacao_id = variacao.id; it.variacao_rotulo = rotuloVariacao(variacao); }
    salvarJSONConfig(chaveGrade(produtoId), g.grade, empresaId);
  }
  for (const [produtoId, l] of plano.lotes) {
    for (const lote of l.todos) {
      const q = l.consumo.get(lote.id);
      if (q && Number(lote.unidade_id) === u) lote.quantidade = Number(lote.quantidade || 0) - q;
    }
    for (const [it, usados] of l.porItem) it.lotes_baixados = usados;
    salvarJSONConfig(chaveLotes(produtoId), l.todos, empresaId);
  }
}

// Baixa de estoque de uma lista de itens, SOMENTE na unidade da venda.
// Regra aprovada em 2026-12-08: a filial só vende o que tem no próprio
// estoque — nunca cai para a matriz. Não baixa nada se algum item não
// tiver estoque suficiente na unidade (geral, variação ou lote válido:
// a validação é toda antes, a baixa é atômica). O estoque usa a
// coluna qty e registrarMovimento recebe a linha do estoque.
function baixarEstoqueItens(itens, unidadeId, motivo){
  const u = Number(unidadeId||1);
  const empresaId = empresaDaUnidade(u);
  const plano = planejarBaixaSegmento(itens, u);
  const porProduto = new Map();
  for (const it of (itens||[])){
    const n = normItem(it);
    if (!n.produto_id || n.qty <= 0) continue;
    const atual = porProduto.get(n.produto_id) || { qty: 0, nome: n.nome || '' };
    atual.qty += n.qty;
    if (!atual.nome && n.nome) atual.nome = n.nome;
    porProduto.set(n.produto_id, atual);
  }
  const faltas = [];
  for (const [produtoId, agg] of porProduto){
    const est = daEmpresa(empresaId, DB.estoque || []).find(e => e && String(e.produto_id)===String(produtoId) && Number(e.unidade_id)===u);
    if (!est || (est.qty||0) < agg.qty) faltas.push({ produto_id: produtoId, nome: agg.nome || (daEmpresa(empresaId, DB.produtos || []).find(p => String(p.id)===String(produtoId))||{}).nome || '', pedido: agg.qty, disponivel: est ? (est.qty||0) : 0 });
  }
  if (faltas.length || !plano.ok) return { ok: false, faltas, erros: plano.erros };
  for (const [produtoId, agg] of porProduto){
    const est = daEmpresa(empresaId, DB.estoque || []).find(e => e && String(e.produto_id)===String(produtoId) && Number(e.unidade_id)===u);
    if (est){ const antes = Number(est.qty||0); est.qty = Math.max(0, antes - agg.qty); registrarMovimento('SAIDA', est, antes - est.qty, motivo||'venda'); }
  }
  aplicarBaixaSegmento(plano, u);
  return { ok: true };
}
// Mensagem de erro da baixa de estoque: cita a unidade e, quando o
// produto não existe nela, diz que não há estoque nesta unidade.
// Erros de grade/lote (variação não escolhida, lote vencido etc.)
// entram na mesma mensagem, em português.
function erroFaltaEstoque(baixa, unidadeId){
  const partes = [];
  if (baixa.faltas && baixa.faltas.length) {
    const un = nomeUnidade(unidadeId, empresaDaUnidade(unidadeId)) || ('unidade ' + unidadeId);
    partes.push('Sem estoque suficiente na ' + un + ': ' + baixa.faltas.map(f => 'produto ' + (f.nome || f.produto_id) + ' (pede ' + f.pedido + ', tem ' + f.disponivel + (f.disponivel === 0 ? ' — sem estoque nesta unidade' : '') + ')').join('; '));
  }
  if (baixa.erros && baixa.erros.length) partes.push(baixa.erros.join(' '));
  return partes.join(' ') || 'Sem estoque suficiente para concluir a venda.';
}
// Devolução: volta o estoque para a unidade de origem da venda. O
// fallback para a matriz (unidade 1) fica SÓ aqui e só vale para vendas
// antigas — antes da regra "filial só vende o próprio estoque", a
// filial podia consumir estoque da matriz, e nesses casos a devolução
// volta para onde o estoque foi de fato retirado. Venda nova da filial
// só existe se a linha da filial existir, então o fallback nunca
// dispara para ela.
function devolverEstoqueItens(itens, unidadeId, motivo){
  const u = Number(unidadeId||1);
  const empresaId = empresaDaUnidade(u);
  // Grade/lotes voltam pelo carimbo do item vendido (variacao_id /
  // lotes_baixados), mesmo se o segmento tiver mudado depois da venda.
  // Sem carimbo (venda antiga), volta só o estoque geral, como hoje.
  const gradesSujas = new Map();
  const lotesSujos = new Map();
  for (const it of (itens||[])){
    const n = normItem(it);
    if (!n.produto_id || n.qty <= 0) continue;
    const est = daEmpresa(empresaId, DB.estoque || []).find(e => e && String(e.produto_id)===String(n.produto_id) && Number(e.unidade_id)===u)
      || daEmpresa(empresaId, DB.estoque || []).find(e => e && String(e.produto_id)===String(n.produto_id) && Number(e.unidade_id)===1);
    if (est){ const antes = Number(est.qty||0); est.qty = antes + n.qty; registrarMovimento('ENTRADA', est, n.qty, motivo||'estorno'); }
    if (it.variacao_id !== null && it.variacao_id !== undefined && it.variacao_id !== '') {
      if (!gradesSujas.has(n.produto_id)) gradesSujas.set(n.produto_id, lerGrade(n.produto_id, empresaId));
      const grade = gradesSujas.get(n.produto_id);
      const v = grade.find(x => String(x.id) === String(it.variacao_id));
      if (v) v.estoque = Number(v.estoque || 0) + n.qty;
    }
    if (Array.isArray(it.lotes_baixados) && it.lotes_baixados.length) {
      if (!lotesSujos.has(n.produto_id)) lotesSujos.set(n.produto_id, lerLotes(n.produto_id, empresaId));
      const lotes = lotesSujos.get(n.produto_id);
      for (const b of it.lotes_baixados) {
        const qtd = Number(b.quantidade || 0);
        if (!(qtd > 0)) continue;
        const unidadeLote = Number(b.unidade_id || u);
        let lote = lotes.find(l => String(l.id) === String(b.lote_id) && Number(l.unidade_id) === unidadeLote && String(l.numero || '') === String(b.numero || ''));
        if (!lote) {
          // Lote excluído depois da venda: recria com número/validade
          // originais para a devolução não sumir (id novo se o antigo
          // já tiver sido reusado por outro lote).
          const idLivre = !lotes.some(l => String(l.id) === String(b.lote_id));
          lote = { id: idLivre ? b.lote_id : (lotes.reduce((m, l) => Math.max(m, Number(l.id) || 0), 0) + 1), numero: b.numero || '', validade: b.validade || null, quantidade: 0, unidade_id: unidadeLote, criado_em: agora(), criado_por: 'estorno' };
          lotes.push(lote);
        }
        lote.quantidade = Number(lote.quantidade || 0) + qtd;
      }
    }
  }
  for (const [produtoId, grade] of gradesSujas) salvarJSONConfig(chaveGrade(produtoId), grade, empresaId);
  for (const [produtoId, lotes] of lotesSujos) salvarJSONConfig(chaveLotes(produtoId), lotes, empresaId);
}

// Regra de comprovante: todo pagamento precisa de nota fiscal,
// recibo ou comprovante; despesa eventual sem comprovante abre
// autorização para o administrador justificar.
function validarComprovante(d){
  const tipo = String(d.tipo||'');
  const ehPagamento = ['CONTA_PAGAR','PAGAMENTO_FORNECEDOR'].includes(tipo);
  if (!ehPagamento) return { ok: true };
  if (d.despesa_eventual){
    if (!String(d.justificativa||'').trim()) return { ok: false, erro: 'Despesa eventual precisa da justificativa (o que é) para o administrador autorizar.' };
    return { ok: true };
  }
  if (!String(d.comprovante_tipo||'').trim() && !String(d.comprovante_ref||'').trim())
    return { ok: false, erro: 'Pagamento precisa de nota fiscal, recibo ou comprovante de pagamento — ou lance como despesa eventual (com justificativa).' };
  return { ok: true };
}

// Cria um pedido Financeiro → Caixa (status AGUARDANDO_CAIXA).
function criarPedidoFinanceiro(d){
  const vc = validarComprovante(d);
  if (!vc.ok) return { ok: false, erro: vc.erro };
  if (!DB.pedidos_financeiro) return { ok: false, erro: 'Tabela pedidos_financeiro não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' };
  const id = nextId('pedidos_financeiro');
  const p = {
    id, codigo: 'PF-' + String(id).padStart(6,'0'),
    unidade_id: Number(d.unidade_id||1), tipo: String(d.tipo||'VENDA'), status: 'AGUARDANDO_CAIXA',
    origem: d.origem || 'financeiro', cliente_nome: d.cliente_nome || null,
    fornecedor_id: d.fornecedor_id || null, fornecedor_nome: d.fornecedor_nome || null,
    conta_id: d.conta_id || null, venda_id: d.venda_id || null, comanda_id: d.comanda_id || null,
    devolucao_id: d.devolucao_id || null, boleto_id: d.boleto_id || null, pedido_site_id: d.pedido_site_id || null,
    itens: Array.isArray(d.itens) ? d.itens : [],
    total: arred2(Number(d.total ?? d.valor ?? d.valor_total ?? 0)), forma_pagamento: d.forma_pagamento || 'DINHEIRO',
    meio_pagamento: d.meio_pagamento || meioPagamentoDe(d.forma_pagamento),
    comprovante_tipo: d.comprovante_tipo || null, comprovante_ref: d.comprovante_ref || null,
    despesa_eventual: !!d.despesa_eventual, despesa_autorizada: false,
    justificativa: d.justificativa || null, caixa_id: d.caixa_id || null,
    criado_por: d.criado_por || null, criado_por_nome: d.criado_por_nome || null,
    criado_em: agora()
  };
  DB.pedidos_financeiro.push(carimbarEmpresa(Number(d.empresa_id) || empresaDaUnidade(d.unidade_id), p));
  // Despesa eventual: abre autorização para o administrador.
  if (p.despesa_eventual){
    DB.autorizacoes.push(carimbarEmpresa(p, { id: nextId('autorizacoes'), tipo_acao: 'despesa_eventual', motivo: 'Despesa eventual sem comprovante: ' + (p.justificativa||''), status: 'pendente', dados_acao: { pedido_id: p.id, valor: p.total, justificativa: p.justificativa }, criado_em: agora() }));
  }
  return { ok: true, pedido: p };
}

// Executa um pedido já autenticado pelo caixa. Devolve {sucesso, erro}.
function executarPedidoFinanceiro(pedido, caixa, autenticador){
  const meio = pedido.meio_pagamento || meioPagamentoDe(pedido.forma_pagamento);
  const u = Number(pedido.unidade_id||1);
  const resp = autenticador ? (autenticador.nome||autenticador.matricula) : 'caixa';
  if (pedido.tipo === 'VENDA_SITE') return liberarPedidoSiteParaEntrega(pedido);
  if (pedido.tipo === 'VENDA') return efetivarVendaPedido(pedido, caixa, meio, resp, u);
  if (pedido.tipo === 'ESTORNO') return efetivarEstorno(pedido, caixa, meio, resp, u);
  if (pedido.tipo === 'DEVOLUCAO') return efetivarDevolucao(pedido, caixa, meio, resp, u);
  if (pedido.tipo === 'CONTA_PAGAR') return efetivarBaixaConta(pedido, caixa, meio, resp, u, 'PAGAR');
  if (pedido.tipo === 'CONTA_RECEBER') return efetivarBaixaConta(pedido, caixa, meio, resp, u, 'RECEBER');
  if (pedido.tipo === 'PAGAMENTO_FORNECEDOR') return efetivarPagamentoFornecedor(pedido, caixa, meio, resp, u);
  return { sucesso: false, erro: 'Tipo de pedido desconhecido: ' + pedido.tipo };
}

function efetivarVendaPedido(pedido, caixa, meio, resp, u){
  const baixa = baixarEstoqueItens(pedido.itens, u, 'venda pedido ' + pedido.codigo);
  if (!baixa.ok) return { sucesso: false, erro: erroFaltaEstoque(baixa, u) };
  // Colunas do schema vivo (sql/01): cliente_nome/operador_matricula —
  // cliente/meio_pagamento/responsavel/pedido_id/desconto/taxa_entrega
  // não existem em vendas e envenenavam a fila (2026-12-12). O meio de
  // pagamento fica no mov_caixa; o pedido, na observação.
  const venda = { id: nextId('vendas'), unidade_id: u, cliente_nome: pedido.cliente_nome || 'balcao', itens: pedido.itens, total: pedido.total, forma_pagamento: pedido.forma_pagamento, operador_matricula: resp, data: agora(), status: 'CONCLUIDA', origem: pedido.origem || 'pdv', comanda_id: pedido.comanda_id || null, observacao: 'Pedido ' + pedido.codigo };
  DB.vendas.push(carimbarEmpresa(pedido, venda));
  if (pedido.comanda_id){ const c = daEmpresa(pedido, DB.comandas||[]).find(x => x && Number(x.id)===Number(pedido.comanda_id)); if (c) { c.status = 'FECHADA'; c.fechada_em = agora(); } }
  registrarMovCaixa({ unidade_id: u, caixa_id: caixa ? caixa.id : null, tipo: 'VENDA', valor: pedido.total, descricao: 'Venda ' + pedido.codigo + ' (' + (pedido.cliente_nome||'balcão') + ')', meio_pagamento: meio, conta_bancaria: !ehMeioDinheiro(meio), referencia: pedido.codigo, responsavel: resp, origem: pedido.origem || 'pdv' });
  aplicarRecebimento(caixa, pedido.total, meio);
  // Fidelidade (mesma regra do PDV direto).
  if (pedido.cliente_nome){
    const cli = daEmpresa(pedido, DB.clientes||[]).find(c => c && c.nome === pedido.cliente_nome);
    if (cli) {
      const fid = daEmpresa(pedido, DB.fidelidade || []).find(f => f.cliente_id === cli.id);
      if (fid) { const pts = Math.floor(pedido.total); fid.pontos_total += pts; fid.pontos_disponiveis += pts; fid.valor_total_gasto += pedido.total; cli.pontos_disponiveis = fid.pontos_disponiveis; cli.valor_total_gasto = fid.valor_total_gasto; }
    }
  }
  return { sucesso: true, venda };
}

function efetivarEstorno(pedido, caixa, meio, resp, u){
  const venda = daEmpresa(pedido, DB.vendas || []).find(v => v && Number(v.id)===Number(pedido.venda_id));
  if (!venda) return { sucesso: false, erro: 'Venda não encontrada.' };
  if (venda.status === 'ESTORNADA') return { sucesso: false, erro: 'Venda já estornada.' };
  devolverEstoqueItens(venda.itens, u, 'estorno venda ' + venda.id);
  venda.status = 'ESTORNADA';
  const valor = arred2(Number(pedido.total||venda.total||0));
  registrarMovCaixa({ unidade_id: u, caixa_id: caixa ? caixa.id : null, tipo: 'ESTORNO', valor, descricao: 'Estorno da venda ' + venda.id + ' (' + pedido.codigo + ')', meio_pagamento: meio, conta_bancaria: !ehMeioDinheiro(meio), referencia: pedido.codigo, responsavel: resp, origem: pedido.origem || 'pdv' });
  aplicarPagamento(caixa, valor, meio);
  return { sucesso: true, venda };
}

function efetivarDevolucao(pedido, caixa, meio, resp, u){
  const dev = daEmpresa(pedido, DB.devolucoes || []).find(d => d && Number(d.id)===Number(pedido.devolucao_id||0));
  if (!dev) return { sucesso: false, erro: 'Devolução não encontrada.' };
  if (dev.status === 'concluida') return { sucesso: false, erro: 'Devolução já concluída.' };
  devolverEstoqueItens(dev.itens, u, 'devolução ' + (dev.protocolo||dev.id));
  dev.status = 'concluida';
  const valor = arred2(Number(pedido.total||dev.valor||0));
  registrarMovCaixa({ unidade_id: u, caixa_id: caixa ? caixa.id : null, tipo: 'DEVOLUCAO', valor, descricao: 'Devolução ' + (dev.protocolo||dev.id) + ' (' + pedido.codigo + ')', meio_pagamento: meio, conta_bancaria: !ehMeioDinheiro(meio), referencia: pedido.codigo, responsavel: resp, origem: pedido.origem || 'pdv' });
  aplicarPagamento(caixa, valor, meio);
  return { sucesso: true, devolucao: dev };
}

function efetivarBaixaConta(pedido, caixa, meio, resp, u, direcao){
  const conta = daEmpresa(pedido, DB.contas || []).find(c => c && Number(c.id)===Number(pedido.conta_id||0));
  if (!conta) return { sucesso: false, erro: 'Conta não encontrada.' };
  const valor = arred2(Number(pedido.total||conta.valor||0));
  const ehPagar = direcao === 'PAGAR';
  conta.status = ehPagar ? 'PAGO' : 'RECEBIDO';
  conta.data_pagamento = agora();
  if (pedido.boleto_id){ const b = daEmpresa(pedido, DB.boletos || []).find(x => x && Number(x.id)===Number(pedido.boleto_id)); if (b) b.status = 'pago'; }
  registrarMovCaixa({ unidade_id: u, caixa_id: caixa ? caixa.id : null, tipo: ehPagar ? 'PAGAMENTO' : 'RECEBIMENTO', valor, descricao: (ehPagar ? 'Pagamento: ' : 'Recebimento: ') + (conta.descricao||conta.titulo||('conta ' + conta.id)) + ' (' + pedido.codigo + ')', meio_pagamento: meio, conta_bancaria: !ehMeioDinheiro(meio), conciliado: false, referencia: pedido.codigo, responsavel: resp, origem: 'financeiro' });
  if (ehPagar) aplicarPagamento(caixa, valor, meio); else aplicarRecebimento(caixa, valor, meio);
  return { sucesso: true, conta };
}

function efetivarPagamentoFornecedor(pedido, caixa, meio, resp, u){
  const valor = arred2(Number(pedido.total||0));
  registrarMovCaixa({ unidade_id: u, caixa_id: caixa ? caixa.id : null, tipo: 'PAGAMENTO_FORNECEDOR', valor, descricao: 'Pagamento fornecedor ' + (pedido.fornecedor_nome||'') + ' (' + pedido.codigo + ')', meio_pagamento: meio, conta_bancaria: !ehMeioDinheiro(meio), conciliado: false, referencia: pedido.codigo, responsavel: resp, origem: 'financeiro' });
  aplicarPagamento(caixa, valor, meio);
  return { sucesso: true };
}

// Apuração do dia do caixa: soma créditos e débitos de mov_caixa
// (sem FECHAMENTO_CAIXA, que é a transferência e não um movimento).
function apurarDiaCaixa(unidadeId, caixaId, dataStr){
  const movs = daEmpresa(empresaDaUnidade(unidadeId), DB.mov_caixa || []).filter(m => m && Number(m.unidade_id||1)===Number(unidadeId||1) && (!caixaId || Number(m.caixa_id||0)===Number(caixaId)) && dataSP(m.created_at) === dataStr && String(m.tipo||'') !== 'FECHAMENTO_CAIXA');
  const porTipo = {};
  let creditos = 0, debitos = 0;
  for (const m of movs){
    const v = Number(m.valor||0);
    porTipo[m.tipo] = arred2((porTipo[m.tipo]||0) + v);
    if (m.natureza === 'CREDITO') creditos = arred2(creditos + v); else debitos = arred2(debitos + v);
  }
  return { movimentos: movs, porTipo, creditos, debitos, saldo: arred2(creditos - debitos) };
}

// CMV do dia: soma qty × custo dos produtos das vendas concluídas.
function cmvDoDia(unidadeId, dataStr){
  let cmv = 0;
  for (const v of daEmpresa(empresaDaUnidade(unidadeId), DB.vendas || [])){
    if (!v || v.status !== 'CONCLUIDA') continue;
    if (Number(v.unidade_id||1) !== Number(unidadeId||1)) continue;
    if (dataSP(v.data) !== dataStr) continue;
    for (const it of (v.itens||[])){
      const n = normItem(it);
      const prod = daEmpresa(empresaDaUnidade(unidadeId), DB.produtos || []).find(p => p && Number(p.id)===n.produto_id);
      cmv += n.qty * Number(prod && prod.custo != null ? prod.custo : 0);
    }
  }
  return arred2(cmv);
}

// Posição contábil do dia a partir dos mov_caixa (caixa = dinheiro,
// bancos = Pix/cartão/transferência; receitas e CMV).
function posicaoContabilDoDia(unidadeId, dataStr, movsDia){
  const cash = { cred: 0, deb: 0 }, banco = { cred: 0, deb: 0 };
  let receitas = 0;
  for (const m of movsDia){
    const alvo = ehMeioDinheiro(m.meio_pagamento) ? cash : banco;
    if (m.natureza === 'CREDITO') alvo.cred = arred2(alvo.cred + Number(m.valor||0)); else alvo.deb = arred2(alvo.deb + Number(m.valor||0));
    if (m.natureza === 'CREDITO' && ['VENDA','RECEBIMENTO'].includes(String(m.tipo||''))) receitas = arred2(receitas + Number(m.valor||0));
  }
  const cmv = cmvDoDia(unidadeId, dataStr);
  return {
    caixa_1_1_01: arred2(cash.cred - cash.deb),
    bancos_1_1_02: arred2(banco.cred - banco.deb),
    receitas_4_1: receitas,
    cmv_5_1_01: cmv,
    resultado: arred2(receitas - cmv)
  };
}

// Gera os lançamentos em partidas dobradas do fechamento da
// tesouraria a partir dos mov_caixa do dia, marcando tudo
// conciliado. A receita das vendas do site já é lançada na criação
// do pedido (origem 'site'); aqui entram só o CMV dela — as demais
// vendas (PDV/comanda/emergencial) entram completas. Marca também
// os lançamentos do site do dia como conciliados.
function gerarLancamentosFechamento(unidadeId, dataStr, movsDia){
  if (!DB.gestao_lancamentos_contabeis) return { criados: [], aviso: 'Tabela gestao_lancamentos_contabeis não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' };
  const comp = String(dataStr).slice(0,7) + '-01';
  const criados = [];
  function lancar(categoria, descricao, contaDeb, contaCred, valor, tipo){
    if (!valor || valor <= 0) return;
    const l = { id: novoIdLegado('gestao_lancamentos_contabeis'), unidade_id: Number(unidadeId||1), competencia: comp, data_lancamento: dataStr, tipo: tipo||'receita', categoria, descricao, documento_ref: 'fechamento_' + dataStr, centro_custo: 'tesouraria', conta_financeira: contaCred, conta_debito: contaDeb, conta_credito: contaCred, valor: arred2(valor), status: 'confirmado', conciliado: true, origem: 'fechamento_tesouraria', usuario_id: 'fechamento_tesouraria', criado_em: agora(), atualizado_em: agora() };
    DB.gestao_lancamentos_contabeis.push(carimbarEmpresa(empresaDaUnidade(unidadeId), l));
    criados.push(l);
  }
  const soma = {};
  for (const m of movsDia){
    const chave = String(m.tipo||'') + '|' + (ehMeioDinheiro(m.meio_pagamento) ? 'DINHEIRO' : 'BANCO') + '|' + (String(m.origem||'').toLowerCase() === 'site' ? 'site' : 'pdv');
    soma[chave] = arred2((soma[chave]||0) + Number(m.valor||0));
  }
  const v = (tipo, meio, origem) => soma[tipo + '|' + meio + '|' + origem] || 0;
  lancar('vendas', 'Vendas PDV em dinheiro — ' + dataStr, '1.1.01', '4.1.01', v('VENDA','DINHEIRO','pdv'), 'receita');
  lancar('vendas', 'Vendas PDV Pix/cartão/transferência — ' + dataStr, '1.1.02', '4.1.01', v('VENDA','BANCO','pdv'), 'receita');
  lancar('recebimentos', 'Recebimentos de contas em dinheiro — ' + dataStr, '1.1.01', '4.1.03', v('RECEBIMENTO','DINHEIRO','pdv'), 'receita');
  lancar('recebimentos', 'Recebimentos de contas Pix/cartão/transferência — ' + dataStr, '1.1.02', '4.1.03', v('RECEBIMENTO','BANCO','pdv'), 'receita');
  lancar('suprimentos', 'Suprimentos/entradas em dinheiro — ' + dataStr, '1.1.01', '2.1.08', v('ENTRADA','DINHEIRO','pdv') + v('SUPRIMENTO','DINHEIRO','pdv'), 'receita');
  lancar('suprimentos', 'Suprimentos/entradas na conta — ' + dataStr, '1.1.02', '2.1.08', v('ENTRADA','BANCO','pdv') + v('SUPRIMENTO','BANCO','pdv'), 'receita');
  lancar('pagamentos', 'Pagamentos de contas em dinheiro — ' + dataStr, '2.1.07', '1.1.01', v('PAGAMENTO','DINHEIRO','pdv'), 'despesa');
  lancar('pagamentos', 'Pagamentos de contas Pix/cartão/transferência — ' + dataStr, '2.1.07', '1.1.02', v('PAGAMENTO','BANCO','pdv'), 'despesa');
  lancar('pagamentos', 'Pagamentos a fornecedores em dinheiro — ' + dataStr, '2.1.01', '1.1.01', v('PAGAMENTO_FORNECEDOR','DINHEIRO','pdv'), 'despesa');
  lancar('pagamentos', 'Pagamentos a fornecedores Pix/cartão/transferência — ' + dataStr, '2.1.01', '1.1.02', v('PAGAMENTO_FORNECEDOR','BANCO','pdv'), 'despesa');
  lancar('saidas', 'Saídas/sangrias em dinheiro — ' + dataStr, '5.1.07', '1.1.01', v('SAIDA','DINHEIRO','pdv') + v('SANGRIA','DINHEIRO','pdv'), 'despesa');
  lancar('estornos', 'Estornos/devoluções em dinheiro — ' + dataStr, '4.1.01', '1.1.01', v('ESTORNO','DINHEIRO','pdv') + v('DEVOLUCAO','DINHEIRO','pdv'), 'despesa');
  lancar('estornos', 'Estornos/devoluções Pix/cartão/transferência — ' + dataStr, '4.1.01', '1.1.02', v('ESTORNO','BANCO','pdv') + v('DEVOLUCAO','BANCO','pdv'), 'despesa');
  const cmv = cmvDoDia(unidadeId, dataStr);
  lancar('cmv', 'CMV das vendas do dia — ' + dataStr, '5.1.01', '1.1.04', cmv, 'despesa');
  for (const l of daEmpresa(empresaDaUnidade(unidadeId), DB.gestao_lancamentos_contabeis || [])){
    if (l && l.origem === 'site' && Number(l.unidade_id) === Number(unidadeId) && String(l.data_lancamento||'').slice(0,10) === dataStr) l.conciliado = true;
  }
  return { criados };
}

// ===== INTEGRAÇÃO COM A API DO BANCO (FUTURA) =====
// Hoje a confirmação de Pix/transferência/cartão é VISUAL (o caixa
// confere e dá OK; o cartão confirma pela autenticação da
// maquininha). Quando a API chegar, plugar aqui:
//   - criarCobrancaPix(pedido) → POST {url_base}/pix/cobranças
//   - confirmar por webhook → POST /api/banco/webhook (a confirmar)
//   - pagarComAutorizacao(pedido) → POST {url_base}/pagamentos
// A configuração já pode ser cadastrada (tabela banco_api_config,
// seção "Banco / API Pix") — os segredos ficam só no servidor e
// nunca voltam inteiros para o navegador (ver mascararSegredo).
function confirmarPagamentoBanco(forma, dados){
  const meio = meioPagamentoDe(forma);
  if (meio === 'DINHEIRO') return { modo: 'visual', confirmado: true, observacao: 'Dinheiro conferido no caixa.' };
  if (meio === 'CARTAO') return { modo: 'maquininha', confirmado: !!String((dados && dados.autenticacao_maquininha) || '').trim(), observacao: 'Cartão: confirmação pela autenticação da maquininha.' };
  return { modo: 'visual', confirmado: !!String((dados && dados.confirmacao_visual) || '').trim(), observacao: 'Pix/transferência: confirmação visual no caixa.' };
}
function mascararSegredo(valor){
  if (valor == null || String(valor) === '') return '';
  return '••••••••';
}
function mascararClientId(valor){
  if (!valor) return '';
  const s = String(valor);
  return s.length > 4 ? '••••' + s.slice(-4) : '••••';
}
function bancoApiConfigurada(empresaId){
  const cfg = daEmpresa(empresaId, DB.banco_api_config || [])[0] || null;
  if (!cfg) return { configurada: false };
  return { configurada: !!(cfg.banco && cfg.url_base && cfg.client_id), banco: cfg.banco || null, ambiente: cfg.ambiente || 'sandbox', tem_chave_pix: !!cfg.chave_pix, tem_webhook: !!cfg.webhook_url };
}
function bancoApiConfigPublica(empresaId){
  const cfg = daEmpresa(empresaId, DB.banco_api_config || [])[0] || null;
  if (!cfg) return null;
  return { id: cfg.id, unidade_id: cfg.unidade_id, banco: cfg.banco || '', ambiente: cfg.ambiente || 'sandbox', url_base: cfg.url_base || '', client_id: mascararClientId(cfg.client_id), client_secret: mascararSegredo(cfg.client_secret), token: mascararSegredo(cfg.token), chave_pix: cfg.chave_pix || '', webhook_url: cfg.webhook_url || '', certificado_ref: cfg.certificado_ref || '', atualizado_em: cfg.atualizado_em || null };
}

// ===== CAIXA / PDV =====
app.get('/api/caixa/status-online', (req, res) => {
  // Só os caixas das unidades que o usuário pode ver (antes somava os
  // caixas abertos de todas as unidades para qualquer usuário).
  const visiveis = unidadesVisiveisDoUsuario(req.usuario);
  const abertos = daEmpresa(req, DB.caixas || []).filter(c => c.status === 'aberto' && (visiveis === null || visiveis.includes(Number(c.unidade_id))));
  const saldo = abertos.reduce((s, c) => s + Number(c.saldo_atual || 0), 0);
  const autPend = daEmpresa(req, DB.autorizacoes || []).filter(a => a.status === 'pendente' && (visiveis === null || visiveis.includes(Number((a.dados_acao || {}).unidade_id)))).length;
  res.json({ caixas_abertos: comVersaoRegistro(req, 'caixas', abertos), saldo_atual: saldo, autorizacoes_pendentes: autPend });
});
app.post('/api/caixa/abrir', verificarEstado, (req, res) => {
  // Unidade obrigatória: a do usuário, uma das filiais liberadas para ele,
  // ou qualquer uma (matriz/admin).
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 0);
  if (!Number.isFinite(unidadeId) || unidadeId <= 0) return res.status(400).json({ sucesso: false, erro: 'Informe a unidade do caixa.' });
  if (!podeOperarUnidade(req.usuario, unidadeId)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode abrir o caixa da sua unidade.' });
  }
  const tesAberta = daEmpresa(req, DB.tesouraria || []).some(t => t.status === 'aberta' && diaDe(t.data) === hoje() && (podeVerTodasFiliais(req.usuario) || Number(t.unidade_id || 1) === unidadeId));
  if (!tesAberta) return res.json({ erro: 'Tesouraria fechada! Abra a tesouraria primeiro.' });
  DB.caixas = DB.caixas || [];
  let cx = daEmpresa(req, DB.caixas || []).find(c => Number(c.unidade_id) === unidadeId);
  // Filial sem caixa cadastrado ganha o seu na primeira abertura (o seed so cria o da matriz).
  if (!cx) {
    cx = { id: nextId('caixas'), nome: 'Caixa Unidade ' + unidadeId, status: 'fechado', saldo_inicial: 0, saldo_atual: 0, unidade_id: unidadeId, ativo: true };
    DB.caixas.push(carimbarEmpresa(req, cx));
  }
  // Reabrir caixa já aberto zerava o saldo sem movimento (diagnóstico
  // 2026-12-12): clique duplo/duas telas faziam o dinheiro sumir.
  if (!conferirVersaoRegistro(req, res, 'caixas', cx)) return;
  if (cx.status === 'aberto') {
    return res.status(409).json({ sucesso: false, erro: 'O caixa desta unidade já está aberto. O saldo atual foi preservado — feche o caixa antes de abrir de novo.', caixa_id: cx.id, unidade_id: unidadeId, saldo_atual: arred2(Number(cx.saldo_atual || 0)) });
  }
  const fundo = numeroFlexivel(req.body.fundo_inicial);
  if (fundo.erro || (fundo.presente && (fundo.valor < 0 || fundo.valor > VALOR_MAX))) {
    return res.status(400).json({ sucesso: false, erro: 'Fundo inicial inválido — informe um valor entre 0 e ' + VALOR_MAX.toLocaleString('pt-BR') + '.' });
  }
  cx.status = 'aberto'; cx.saldo_inicial = fundo.presente ? fundo.valor : 0; cx.saldo_atual = cx.saldo_inicial;
  cx.aberta_por = (req.usuario && req.usuario.id) || req.body.funcionario_id || 1; cx.aberta_em = agora();
  DB.log_caixa.push(carimbarEmpresa(req, { id: nextId('log_caixa'), unidade_id: unidadeId, caixa_id: cx.id, evento: 'ABERTURA_CAIXA', matricula: (req.usuario && req.usuario.matricula) || req.body.matricula || '-', created_at: agora() }));
  const versaoCaixaAberto = avancarVersaoRegistro(req, 'caixas', cx.id);
  saveDB();
  res.json({ sucesso: true, caixa_id: cx.id, versao_registro: versaoCaixaAberto });
});
app.post('/api/caixa/fechar', verificarEstado, (req, res) => {
  // Fecha o caixa da unidade informada (nunca "o primeiro da lista").
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 0);
  if (!podeOperarUnidade(req.usuario, unidadeId)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode fechar o caixa da sua unidade.' });
  }
  const lista = daEmpresa(req, DB.caixas || []);
  let cx = null;
  if (req.body.caixa_id !== undefined && req.body.caixa_id !== null && req.body.caixa_id !== '') cx = lista.find(c => String(c.id) === String(req.body.caixa_id)) || null;
  if (!cx && unidadeId > 0) cx = lista.find(c => Number(c.unidade_id) === unidadeId && c.status === 'aberto') || lista.find(c => Number(c.unidade_id) === unidadeId) || null;
  if (!cx) return res.status(404).json({ sucesso: false, erro: 'Nenhum caixa encontrado para a unidade informada.' });
  if (!podeOperarUnidade(req.usuario, cx.unidade_id)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode fechar o caixa da sua unidade.' });
  }
  // Fechar de novo gerava um segundo fechamento/movimento (2026-12-12).
  if (!conferirVersaoRegistro(req, res, 'caixas', cx)) return;
  if (cx.status !== 'aberto') {
    return res.status(409).json({ sucesso: false, erro: 'O caixa desta unidade já está fechado. Nenhum novo fechamento foi registrado.', caixa_id: cx.id, unidade_id: cx.unidade_id });
  }
  cx.status = 'fechado'; cx.fechada_por = (req.usuario && req.usuario.id) || req.body.funcionario_id || 1; cx.fechada_em = agora();
  DB.log_caixa.push(carimbarEmpresa(req, { id: nextId('log_caixa'), unidade_id: cx.unidade_id, caixa_id: cx.id, evento: 'FECHAMENTO_CAIXA', matricula: req.body.matricula || '-', created_at: agora() }));
  // Fechamento do caixa: apura o dia (créditos e débitos de mov_caixa,
  // por tipo) e credita o saldo em dinheiro na tesouraria. O que não é
  // dinheiro (Pix/cartão/transferência) já está na conta bancária e
  // não entra no saldo do caixa.
  const dataStr = hoje();
  const apuracao = apurarDiaCaixa(cx.unidade_id, cx.id, dataStr);
  const valorFechamento = arred2(Number(cx.saldo_atual || 0));
  const tes = daEmpresa(req, DB.tesouraria || []).find(t => t.status === 'aberta' && diaDe(t.data) === dataStr && Number(t.unidade_id || 1) === Number(cx.unidade_id || 1));
  if (tes) tes.saldo_atual = arred2((tes.saldo_atual || 0) + valorFechamento);
  cx.saldo_atual = 0;
  registrarMovCaixa({ unidade_id: cx.unidade_id, caixa_id: cx.id, tipo: 'FECHAMENTO_CAIXA', valor: valorFechamento, descricao: 'Fechamento do caixa ' + (cx.nome || cx.id) + ' — crédito na tesouraria', meio_pagamento: 'DINHEIRO', responsavel: req.body.matricula || '-', origem: 'caixa' });
  saveDB();
  res.json({ sucesso: true, caixa_id: cx.id, unidade_id: cx.unidade_id, versao_registro: avancarVersaoRegistro(req, 'caixas', cx.id), apuracao: { creditos: apuracao.creditos, debitos: apuracao.debitos, saldo: apuracao.saldo, por_tipo: apuracao.porTipo }, valor_fechamento: valorFechamento, tesouraria_creditada: !!tes });
});
app.post('/api/caixa/movimento', verificarEstado, (req, res) => {
  // Validação (2026-12-12): sem ela, {} virava ENTRADA 0, tipo "XYZ"
  // virava débito, valor negativo/"abc" gravava e 1e15 creditou
  // R$ 1 quatrilhão que foi parar na tesouraria. Tipo só do conjunto
  // manual da tela, valor numérico positivo com teto — recusa não grava.
  const TIPOS_MOV_MANUAL = ['ENTRADA', 'SAIDA', 'SUPRIMENTO', 'SANGRIA', 'REMESSA', 'RECOLHIMENTO'];
  const tipo = String((req.body && req.body.tipo) || '').trim().toUpperCase();
  if (!TIPOS_MOV_MANUAL.includes(tipo)) {
    return res.status(400).json({ sucesso: false, erro: 'Tipo de movimento inválido — informe um destes: ' + TIPOS_MOV_MANUAL.join(', ') + '.' });
  }
  const valorMov = numeroFlexivel(req.body && req.body.valor);
  if (valorMov.erro || !valorMov.presente || !(valorMov.valor > 0) || valorMov.valor > VALOR_MAX) {
    return res.status(400).json({ sucesso: false, erro: 'Valor do movimento inválido — informe um valor maior que zero e até ' + VALOR_MAX.toLocaleString('pt-BR') + '.' });
  }
  const valor = arred2(valorMov.valor);
  if (req.body.descricao !== null && req.body.descricao !== undefined && typeof req.body.descricao !== 'string') {
    return res.status(400).json({ sucesso: false, erro: 'Descrição inválida — informe um texto.' });
  }
  const descricao = String(req.body.descricao || '').trim().slice(0, 500);
  // Movimento no caixa da unidade informada (nao no primeiro caixa aberto da lista).
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 0);
  if (!podeOperarUnidade(req.usuario, unidadeId)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode movimentar o caixa da sua unidade.' });
  }
  const lista = daEmpresa(req, DB.caixas || []);
  let cx = null;
  if (req.body.caixa_id !== undefined && req.body.caixa_id !== null && req.body.caixa_id !== '') cx = lista.find(c => String(c.id) === String(req.body.caixa_id)) || null;
  if (!cx && unidadeId > 0) cx = lista.find(c => c.status === 'aberto' && Number(c.unidade_id) === unidadeId) || null;
  if (!cx && unidadeId <= 0) cx = lista.find(c => c.status === 'aberto') || null;
  if (!cx) return res.status(404).json({ sucesso: false, erro: 'Nenhum caixa aberto para a unidade informada.' });
  if (!podeOperarUnidade(req.usuario, cx.unidade_id)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode movimentar o caixa da sua unidade.' });
  }
  if (!conferirVersaoRegistro(req, res, 'caixas', cx)) return;
  const precisaAut = ['REMESSA', 'RECOLHIMENTO', 'SANGRIA'].includes(tipo);
  if (precisaAut && !senhaAdministradorDe(req)) {
    const aut = { id: nextId('autorizacoes'), codigo: 'AUT-' + Date.now(), tipo_acao: tipo.toLowerCase(), solicitante_id: req.body.funcionario_id || 2, dados_acao: { valor, descricao, caixa_id: cx.id, unidade_id: cx.unidade_id }, status: 'pendente', data_solicitacao: agora() };
    DB.autorizacoes.push(carimbarEmpresa(req, aut)); saveDB();
    return res.json({ autorizacao_pendente: true, autorizacao_id: aut.id });
  }
  // Movimento manual é em dinheiro: soma/subtrai só o saldo do caixa.
  registrarMovCaixa({ unidade_id: cx.unidade_id, caixa_id: cx.id, tipo, valor, descricao, meio_pagamento: 'DINHEIRO', responsavel: (req.usuario && req.usuario.matricula) || req.body.matricula || '-', origem: 'caixa' });
  if (['ENTRADA', 'SUPRIMENTO'].includes(tipo)) aplicarRecebimento(cx, valor, 'DINHEIRO'); else aplicarPagamento(cx, valor, 'DINHEIRO');
  const versaoCaixaMov = avancarVersaoRegistro(req, 'caixas', cx.id);
  saveDB();
  res.json({ sucesso: true, caixa_id: cx.id, saldo_atual: arred2(Number(cx.saldo_atual || 0)), versao_registro: versaoCaixaMov });
});
app.get('/api/caixa/movimentos', (req, res) => res.json({ movimentos: daEmpresa(req, DB.mov_caixa || []).slice(-50).reverse() }));
app.get('/api/log-caixa', (req, res) => res.json({ log: daEmpresa(req, DB.log_caixa || []).slice(-100).reverse() }));

// ===== VENDAS =====
app.post('/api/venda/criar', verificarEstado, (req, res) => {
  // O vendedor fecha a venda, mas quem recebe é sempre o caixa: aqui
  // só nasce o pedido (AGUARDANDO_CAIXA). A venda só existe depois
  // da autenticação do caixa em /api/caixa/autenticar-pedido — aí
  // baixa o estoque, grava o mov_caixa e soma na tesouraria.
  // Repetição com a mesma chave devolve o pedido já criado (antes a
  // venda ignorava a idempotência e duplicava no retry/clique duplo).
  const repetida = idempotenciaBuscar(req, 'vendas');
  if (repetida) {
    const jaCriado = daEmpresa(req, DB.pedidos_financeiro || []).find(x => String(x.id) === String(repetida.id));
    if (jaCriado) return res.json({ sucesso: true, aguardando_caixa: jaCriado.status === 'AGUARDANDO_CAIXA', pedido_id: jaCriado.id, codigo: jaCriado.codigo, status: jaCriado.status, total: jaCriado.total, repetido: true, mensagem: 'Pedido ' + jaCriado.codigo + ' já criado — repetição ignorada.' });
  }
  const { itens, forma_pagamento, comanda_id, cliente_nome } = req.body;
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  if (!Array.isArray(itens) || !itens.length) return res.status(400).json({ sucesso: false, erro: 'Venda sem itens.' });
  if (itens.length > 200) return res.status(400).json({ sucesso: false, erro: 'Venda com itens demais — máximo de 200 itens por venda.' });
  if (itens.some(i => !i || typeof i !== 'object' || Array.isArray(i))) return res.status(400).json({ sucesso: false, erro: 'Itens da venda inválidos.' });
  if (cliente_nome !== null && cliente_nome !== undefined && (typeof cliente_nome !== 'string' || cliente_nome.length > 200)) {
    return res.status(400).json({ sucesso: false, erro: 'Nome do cliente inválido.' });
  }
  // Itens validados (2026-12-12): produto inexistente e quantidade
  // negativa criavam pedido financeiro normalmente. Produto precisa
  // existir na empresa e estar vendável; quantidade positiva (peso em
  // kg pode ser decimal); preço/total coerentes com qtd x preço.
  let total = 0;
  for (const item of itens) {
    const produtoId = item.produto_id ?? item.produtoId ?? item.product_id ?? item.id;
    const produto = (produtoId !== null && produtoId !== undefined && produtoId !== '')
      ? daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(produtoId)) : null;
    if (!produto) return res.status(400).json({ sucesso: false, erro: 'Item da venda com produto inexistente nesta empresa — recarregue os produtos e tente de novo.' });
    if (['ARQUIVADO', 'INATIVO'].includes(String(produto.status || '').toUpperCase()) || produto.arquivado) {
      return res.status(400).json({ sucesso: false, erro: 'O produto ' + (produto.nome || produto.id) + ' está arquivado/inativo e não pode ser vendido.' });
    }
    const qtd = numeroFlexivel(item.quantidade ?? item.qty ?? item.qtd);
    if (qtd.erro || !qtd.presente || !(qtd.valor > 0) || qtd.valor > 100000) {
      return res.status(400).json({ sucesso: false, erro: 'Quantidade inválida no item ' + (produto.nome || produto.id) + ' — informe uma quantidade maior que zero.' });
    }
    const precoBruto = item.unit_price ?? item.preco_unitario ?? item.preco ?? item.valor_unitario;
    const preco = numeroFlexivel(precoBruto);
    if (preco.erro || (preco.presente && (preco.valor < 0 || preco.valor > VALOR_MAX))) {
      return res.status(400).json({ sucesso: false, erro: 'Preço inválido no item ' + (produto.nome || produto.id) + '.' });
    }
    const precoUnit = preco.presente ? preco.valor : Number(produto.preco_venda || produto.preco_por_kg || 0);
    const totalItemBruto = numeroFlexivel(item.total);
    if (totalItemBruto.erro || (totalItemBruto.presente && (totalItemBruto.valor < 0 || totalItemBruto.valor > VALOR_MAX))) {
      return res.status(400).json({ sucesso: false, erro: 'Total inválido no item ' + (produto.nome || produto.id) + '.' });
    }
    const esperado = arred2(qtd.valor * precoUnit);
    const totalItem = totalItemBruto.presente ? arred2(totalItemBruto.valor) : esperado;
    if (!(totalItem > 0)) return res.status(400).json({ sucesso: false, erro: 'Total do item ' + (produto.nome || produto.id) + ' precisa ser maior que zero.' });
    if (preco.presente && Math.abs(totalItem - esperado) > Math.max(0.05, esperado * 0.01)) {
      return res.status(400).json({ sucesso: false, erro: 'Total do item ' + (produto.nome || produto.id) + ' não confere com quantidade x preço — confira a venda.' });
    }
    item.total = totalItem;
    total = arred2(total + totalItem);
  }
  if (!(total > 0) || total > VALOR_MAX) return res.status(400).json({ sucesso: false, erro: 'Total da venda inválido.' });
  if (comanda_id !== null && comanda_id !== undefined && comanda_id !== '') {
    const cmdExiste = daEmpresa(req, DB.comandas || []).some(x => x && String(x.id) === String(comanda_id));
    if (!cmdExiste) return res.status(404).json({ sucesso: false, erro: 'Comanda não encontrada nesta empresa.' });
  }
  const caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de fechar a venda.' });
  // Grade/lotes validados já na criação (recusa clara antes de o pedido
  // nascer); a baixa de verdade, atômica, é na autenticação do caixa.
  const planoSegmento = planejarBaixaSegmento(itens, unidadeId);
  if (!planoSegmento.ok) return res.status(400).json({ sucesso: false, erro: planoSegmento.erros.join(' ') });
  const r = criarPedidoFinanceiro({ tipo: 'VENDA', origem: comanda_id ? 'comanda' : 'balcao', unidade_id: unidadeId, cliente_nome: cliente_nome || 'Balcão', itens, total, forma_pagamento: forma_pagamento || 'DINHEIRO', comanda_id: comanda_id || null, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  // A comanda passa a carregar os itens e o total da venda do PDV — antes
  // ficava com total 0 até a autenticação (e o caixa via R$ 0,00 nela).
  if (comanda_id) { const cmd = daEmpresa(req, DB.comandas || []).find(x => x && String(x.id) === String(comanda_id)); if (cmd) { cmd.itens = itens; cmd.total = total; } }
  idempotenciaRegistrar(req, 'vendas', 'pedidos_financeiro', r.pedido.id);
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', total, mensagem: 'Pedido ' + r.pedido.codigo + ' criado — aguardando autenticação do caixa.' });
});
app.post('/api/venda/estornar', (req, res) => {
  // O estorno também passa pelo caixa: aqui só nasce o pedido de
  // ajuste (AGUARDANDO_CAIXA). Depois da autenticação do caixa em
  // /api/caixa/autenticar-pedido, os itens voltam ao estoque e o
  // mov_caixa de débito é gerado.
  const v = daEmpresa(req, DB.vendas || []).find(x => x.id == req.body.venda_id);
  if (!v) return res.json({ erro: 'Venda não encontrada' });
  if (v.status === 'ESTORNADA') return res.json({ erro: 'Venda já estornada' });
  if (v.unidade_id && !podeOperarUnidade(req.usuario, v.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Venda de outra unidade.' });
  const unidadeId = Number(req.body.unidade_id || v.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  const caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de estornar.' });
  const r = criarPedidoFinanceiro({ tipo: 'ESTORNO', origem: v.origem || 'pdv', unidade_id: unidadeId, cliente_nome: v.cliente_nome || v.cliente || 'Balcão', venda_id: v.id, itens: v.itens || [], total: Number(v.total||0), forma_pagamento: v.forma_pagamento || 'DINHEIRO', caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  v.motivo_estorno = req.body.motivo; v.estorno_pedido_id = r.pedido.id;
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', mensagem: 'Estorno ' + r.pedido.codigo + ' criado — aguardando autenticação do caixa.' });
});
app.get('/api/venda/cupom', (req, res) => {
  const v = daEmpresa(req, DB.vendas || []).find(x => x.id == req.query.id);
  if (!v) return res.json({ erro: 'Não encontrada' });
  res.json({ venda: v, itens: v.itens || [] });
});
app.get('/api/vendas', (req, res) => res.json({ vendas: daEmpresa(req, DB.vendas || []).slice(-100).reverse() }));

// ===== PRODUTOS =====
app.get('/api/produtos', (req, res) => {
  // Sem sessao (loja publica) devolve so os campos publicos e sem os itens
  // de teste (SKU TST-*); com sessao devolve tudo (uso interno/estoque).
  // Com ?loja= é sempre vitrine pública, mesmo logado no painel de outra
  // empresa — nunca expõe custo/fornecedor da loja visitada.
  if (!req.usuario || req.loja_empresa_id) return res.json({ produtos: daEmpresa(req, DB.produtos || []).filter(p => p.status === 'ATIVO' && p.categoria !== 'Insumos' && !ehProdutoTeste(p)).map(produtoPublico) });
  const incluirArquivados = String(req.query.incluir_arquivados || '') === '1';
  const listaProdutos = daEmpresa(req, DB.produtos || []).filter(p => incluirArquivados || (String(p.status || '').toUpperCase() !== 'ARQUIVADO' && !p.arquivado));
  // Autopeças: a listagem já traz aplicação/códigos (só neste segmento;
  // nos outros a resposta é exatamente a de hoje).
  if (recursoHabilitado('autopecas', empresaIdDe(req))) {
    const comAplicacao = listaProdutos.map(p => {
      const aplicacao = lerAplicacao(p.id, empresaIdDe(req));
      return { ...p, autopecas: aplicacao, resumo_aplicacao: resumoAplicacao(aplicacao) };
    });
    return res.json({ produtos: comVersaoRegistro(req, 'produtos', comAplicacao) });
  }
  res.json({ produtos: comVersaoRegistro(req, 'produtos', listaProdutos) });
});
app.post('/api/produtos/salvar', (req, res) => {
  const dados = corpoSemChaves(req.body);
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados)
    || validarTexto(dados, 'nome', 'Nome do produto', { obrigatorio: true })
    || validarTexto(dados, 'sku', 'SKU', { max: 60 })
    || validarTexto(dados, 'categoria', 'Categoria', { max: 80 })
    || validarTexto(dados, 'sabor', 'Sabor', { max: 80 })
    || validarNumero(dados, 'preco_venda', 'Preço de venda', { min: 0, max: VALOR_MAX })
    || validarNumero(dados, 'preco_por_kg', 'Preço por kg', { min: 0, max: VALOR_MAX })
    || validarNumero(dados, 'custo', 'Custo', { min: 0, max: VALOR_MAX })
    || validarNumero(dados, 'estoque_minimo', 'Estoque mínimo', { min: 0, max: ESTOQUE_MAX })
    || validarNumero(dados, 'estoque', 'Estoque', { min: 0, max: ESTOQUE_MAX })
    || validarNumero(dados, 'qtd', 'Quantidade em estoque', { min: 0, max: ESTOQUE_MAX })
    || validarNumero(dados, 'quantidade', 'Quantidade', { min: 0, max: ESTOQUE_MAX });
  if (erro) return responderErro(res, 400, erro);
  if (!((Number(dados.preco_venda) > 0) || (Number(dados.preco_por_kg) > 0) || (Number(dados.custo) > 0))) {
    return responderErro(res, 400, 'Informe o preço do produto (preço de venda, preço por kg ou custo maior que zero).');
  }
  const idInformado = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  const existente = idInformado !== null
    ? daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(idInformado))
    : null;
  if (idInformado !== null && !existente) return responderErro(res, 404, 'Produto não encontrado — recarregue a lista e tente de novo.');
  // Retry da mesma submissão devolve o produto já criado (antes do
  // cheque de SKU, senão a repetição esbarraria no próprio registro).
  if (idInformado === null) {
    const repetidoAntes = idempotenciaBuscar(req, 'produtos');
    if (repetidoAntes) {
      const jaCriado = daEmpresa(req, DB.produtos || []).find(x => String(x.id) === String(repetidoAntes.id));
      if (jaCriado) return res.json({ sucesso: true, id: jaCriado.id, versao_registro: versaoAtualRegistro(req, 'produtos', jaCriado.id), repetido: true });
    }
  }
  // SKU único por empresa de verdade: sem unidade_id não fura a regra
  // (antes NULL não colidia no índice do banco e o mesmo SKU duplicava).
  const skuNorm = String(dados.sku || '').trim().toUpperCase();
  if (skuNorm) {
    const dup = daEmpresa(req, DB.produtos || []).find(x =>
      String(x.sku || '').trim().toUpperCase() === skuNorm
      && String(x.id) !== String(idInformado)
      && !['ARQUIVADO', 'INATIVO'].includes(String(x.status || '').toUpperCase()));
    if (dup) return responderErro(res, 409, 'Já existe um produto com o SKU "' + dados.sku + '" (' + (dup.nome || 'sem nome') + '). Use outro SKU ou edite o produto existente.');
  }
  if (existente) {
    if (!conferirVersaoRegistro(req, res, 'produtos', existente)) return;
    Object.assign(existente, dados);
    const versao = avancarVersaoRegistro(req, 'produtos', existente.id);
    saveDB();
    return res.json({ sucesso: true, id: existente.id, versao_registro: versao });
  }
  const novo = carimbarEmpresa(req, { ...dados, id: nextId('produtos'), status: dados.status || 'ATIVO' });
  DB.produtos.push(novo);
  idempotenciaRegistrar(req, 'produtos', 'produtos', novo.id);
  saveDB();
  res.json({ sucesso: true, id: novo.id, versao_registro: 1 });
});

// ===== MÓDULOS ESSENCIAIS POR SEGMENTO (grade / lotes / garantia / autopeças) =====
// Armazenamento: JSON em `configuracoes_sistema` (chaves abaixo) — zero
// migração, nenhuma tabela nova, /api/status continua 95/95. O dado só
// vale para o segmento correspondente; sem o segmento publicado, os
// endpoints recusam (400) e o front nem mostra as telas. Outros segmentos
// não mudam: sem grade/lote/garantia, o produto e a venda funcionam como
// hoje. Escopo por unidade/filial igual ao restante (unidadesVisiveisDoUsuario
// / podeOperarUnidade): a filial só vê e opera os dados da própria unidade
// + das liberadas no mapa `filiais_por_funcionario`.
function lerJSONConfig(chave, padrao, empresaId) {
  try {
    const raw = configSistema(chave, empresaId);
    if (raw === null || raw === undefined || raw === '') return padrao;
    const v = JSON.parse(raw);
    return v === null || v === undefined ? padrao : v;
  } catch (e) { return padrao; }
}
function salvarJSONConfig(chave, valor, empresaId) {
  salvarConfigSistema(chave, JSON.stringify(valor), empresaId);
  saveDB();
}
function segmentoEmpresa(empresaId) { return String(configSistema('empresa_segmento', empresaId) || '').trim(); }
// Recurso -> segmentos que o habilitam. Grade só no vestuário, lotes só
// na farmácia, aplicação veicular só em autopeças e garantia em
// eletrônicos E autopeças (peça vendida com série/lote e prazo — nos
// demais segmentos o módulo continua recusando, sem afrouxar).
const SEGMENTOS_DO_RECURSO = { grade: ['vestuario'], lotes: ['farmacia'], garantia: ['eletronicos', 'autopecas'], autopecas: ['autopecas'] };
function recursoHabilitado(recurso, empresaId) { return (SEGMENTOS_DO_RECURSO[recurso] || []).includes(segmentoEmpresa(empresaId)); }
function exigirRecurso(recurso, res, req) {
  if (recursoHabilitado(recurso, req ? empresaIdDe(req) : undefined)) return true;
  const nomes = (SEGMENTOS_DO_RECURSO[recurso] || []).map(x => SEGMENTOS_EMPRESA[x] || x).join(' ou ');
  res.status(400).json({ sucesso: false, erro: 'Este recurso só vale para o segmento ' + nomes + '. Publique o segmento em Configurações > Segmento.' });
  return false;
}
function dataISOValida(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function somarMesesISO(dataISO, meses) {
  const d = new Date(dataISO + 'T00:00:00Z');
  const dia = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + meses);
  // Se o mês de destino não tem o dia (ex.: 31/01 + 1 mês), volta ao último dia do mês.
  if (d.getUTCDate() !== dia) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
function diasAte(dataISO) {
  if (!dataISOValida(dataISO)) return null;
  const hojeMs = Date.parse(hoje() + 'T00:00:00Z');
  return Math.round((Date.parse(dataISO + 'T00:00:00Z') - hojeMs) / 86400000);
}
// Ajusta o estoque "oficial" (tabela estoque, que o PDV consulta) quando
// um lote entra/sai: o lote é o detalhamento e o estoque é o total. Se a
// linha não existir e o delta for positivo, ela é criada.
function sincronizarEstoqueLote(produto, unidadeId, delta) {
  if (!delta) return;
  DB.estoque = DB.estoque || [];
  let est = daEmpresa(produto, DB.estoque || []).find(e => String(e.produto_id) === String(produto.id) && Number(e.unidade_id) === Number(unidadeId));
  if (!est) {
    if (delta <= 0) return;
    est = { id: nextId('estoque'), produto_id: produto.id, produto_nome: produto.nome, sku: produto.sku, qty: 0, valor_unitario: produto.custo || 0, unidade_id: Number(unidadeId), lote: '', data_validade: null };
    DB.estoque.push(carimbarEmpresa(produto, est));
  }
  est.qty = Math.max(0, Number(est.qty || 0) + Number(delta));
  est.atualizado_em = agora();
}
// Estoque geral coerente com a grade: a soma das linhas de estoque do
// produto (todas as unidades da empresa) acompanha o total da grade.
// A linha da unidade de quem salvou absorve a diferença; linhas de
// outras unidades não são tocadas. Sem isso, produto com grade nascia
// com estoque geral 0 e a venda era recusada por falta de estoque.
function sincronizarEstoqueGrade(produto, unidadeId, totalGrade) {
  const empresaId = empresaIdDe(produto);
  DB.estoque = DB.estoque || [];
  const linhas = daEmpresa(empresaId, DB.estoque || []).filter(e => String(e.produto_id) === String(produto.id));
  const outras = linhas.filter(e => Number(e.unidade_id) !== Number(unidadeId)).reduce((s, e) => s + Number(e.qty || 0), 0);
  const alvo = Math.max(0, Number(totalGrade || 0) - outras);
  let est = linhas.find(e => Number(e.unidade_id) === Number(unidadeId));
  if (!est) {
    if (alvo <= 0) return;
    est = { id: nextId('estoque'), produto_id: produto.id, produto_nome: produto.nome, sku: produto.sku, qty: 0, valor_unitario: produto.custo || 0, unidade_id: Number(unidadeId), lote: '', data_validade: null };
    DB.estoque.push(carimbarEmpresa(produto, est));
  }
  est.qty = alvo;
  est.atualizado_em = agora();
}
function chaveGrade(produtoId) { return 'grade_produto_' + produtoId; }
function chaveLotes(produtoId) { return 'lotes_produto_' + produtoId; }
function lerGrade(produtoId, empresaId) {
  const g = lerJSONConfig(chaveGrade(produtoId), [], empresaId);
  return Array.isArray(g) ? g : [];
}
function lerLotes(produtoId, empresaId) {
  const l = lerJSONConfig(chaveLotes(produtoId), [], empresaId);
  return Array.isArray(l) ? l : [];
}
function lerGarantias(empresaId) {
  const g = lerJSONConfig('garantias', [], empresaId);
  return Array.isArray(g) ? g : [];
}
function statusGarantia(g) {
  if (String(g.status || '') === 'ACIONADA') return 'ACIONADA';
  if (g.fim && dataISOValida(g.fim) && g.fim < hoje()) return 'EXPIRADA';
  return 'ATIVA';
}

// --- Grade de tamanhos/cor (vestuário) ---
app.get('/api/produtos/:id/grade', (req, res) => {
  if (!exigirRecurso('grade', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const grade = lerGrade(produto.id, empresaIdDe(req));
  res.json({ sucesso: true, produto_id: produto.id, grade, total_estoque: grade.reduce((s, v) => s + Number(v.estoque || 0), 0) });
});
app.post('/api/produtos/:id/grade', (req, res) => {
  if (!exigirRecurso('grade', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  if (!podeOperarUnidade(req.usuario, produto.unidade_id || unidadeMatrizEmpresa(empresaIdDe(req)) || 1)) return res.status(403).json({ sucesso: false, erro: 'Produto de outra unidade.' });
  const entrada = (req.body && Array.isArray(req.body.grade)) ? req.body.grade : null;
  if (!entrada) return res.status(400).json({ sucesso: false, erro: 'Envie a grade (lista de variações).' });
  if (entrada.length > 100) return res.status(400).json({ sucesso: false, erro: 'A grade aceita no máximo 100 variações.' });
  // Id da variação é preservado (mesmo tamanho+cor) para venda antiga
  // estornada devolver na variação certa mesmo após editar a grade.
  const gradeAnterior = lerGrade(produto.id, empresaIdDe(req));
  const idAnterior = new Map(gradeAnterior.map(v => [(String(v.tamanho || '') + '|' + String(v.cor || '')).toLowerCase(), v.id]));
  const vistas = new Set();
  const grade = [];
  let proximoId = gradeAnterior.reduce((m, v) => Math.max(m, Number(v.id) || 0), 0) + 1;
  for (const v of entrada) {
    const tamanho = String((v && v.tamanho) || '').trim().slice(0, 20);
    const cor = String((v && v.cor) || '').trim().slice(0, 30);
    if (!tamanho) return res.status(400).json({ sucesso: false, erro: 'Toda variação precisa de um tamanho (ex.: P, M, G, 42).' });
    const chave = (tamanho + '|' + cor).toLowerCase();
    if (vistas.has(chave)) return res.status(400).json({ sucesso: false, erro: 'Variação duplicada: ' + tamanho + (cor ? ' / ' + cor : '') + '.' });
    vistas.add(chave);
    const estoque = Number(v.estoque);
    if (!Number.isFinite(estoque) || estoque < 0) return res.status(400).json({ sucesso: false, erro: 'Estoque inválido na variação ' + tamanho + (cor ? ' / ' + cor : '') + '.' });
    const preco = (v.preco_venda === undefined || v.preco_venda === null || v.preco_venda === '') ? null : Number(v.preco_venda);
    if (preco !== null && (!Number.isFinite(preco) || preco < 0)) return res.status(400).json({ sucesso: false, erro: 'Preço inválido na variação ' + tamanho + (cor ? ' / ' + cor : '') + '.' });
    grade.push({ id: idAnterior.has(chave) ? idAnterior.get(chave) : proximoId++, tamanho, cor, estoque, preco_venda: preco });
  }
  salvarJSONConfig(chaveGrade(produto.id), grade, empresaIdDe(req));
  const totalGrade = grade.reduce((s, v) => s + Number(v.estoque || 0), 0);
  sincronizarEstoqueGrade(produto, unidadeEstoqueEfetiva(req), totalGrade);
  saveDB();
  res.json({ sucesso: true, grade, total_estoque: totalGrade });
});
app.post('/api/produtos/:id/grade/ajuste', (req, res) => {
  if (!exigirRecurso('grade', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  if (!podeOperarUnidade(req.usuario, produto.unidade_id || unidadeMatrizEmpresa(empresaIdDe(req)) || 1)) return res.status(403).json({ sucesso: false, erro: 'Produto de outra unidade.' });
  const grade = lerGrade(produto.id, empresaIdDe(req));
  const variacao = grade.find(v => String(v.id) === String(req.body && req.body.variacao_id));
  if (!variacao) return res.status(404).json({ sucesso: false, erro: 'Variação não encontrada.' });
  const delta = Number(req.body && req.body.delta);
  if (!Number.isFinite(delta) || delta === 0 || !Number.isInteger(delta)) return res.status(400).json({ sucesso: false, erro: 'Informe a quantidade a ajustar (número inteiro diferente de zero).' });
  if (Number(variacao.estoque || 0) + delta < 0) return res.status(400).json({ sucesso: false, erro: 'Ajuste maior que o estoque da variação.' });
  variacao.estoque = Number(variacao.estoque || 0) + delta;
  salvarJSONConfig(chaveGrade(produto.id), grade, empresaIdDe(req));
  const totalGrade = grade.reduce((s, v) => s + Number(v.estoque || 0), 0);
  sincronizarEstoqueGrade(produto, unidadeEstoqueEfetiva(req), totalGrade);
  saveDB();
  res.json({ sucesso: true, variacao, total_estoque: totalGrade });
});

// --- Lotes e validade (farmácia) ---
function ordenarLotesFEFO(lotes) {
  return (lotes || []).slice().sort((a, b) => {
    const va = a.validade || '', vb = b.validade || '';
    if (!va && !vb) return 0;
    if (!va) return 1;
    if (!vb) return -1;
    return va < vb ? -1 : (va > vb ? 1 : 0);
  });
}
app.get('/api/produtos/:id/lotes', (req, res) => {
  if (!exigirRecurso('lotes', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const lotes = ordenarLotesFEFO(lerLotes(produto.id, empresaIdDe(req)));
  const vencidos = lotes.filter(l => l.validade && l.validade < hoje() && Number(l.quantidade || 0) > 0);
  const vencendo = lotes.filter(l => { const d = diasAte(l.validade); return d !== null && d >= 0 && d <= 30 && Number(l.quantidade || 0) > 0; });
  res.json({ sucesso: true, produto_id: produto.id, lotes, total: lotes.reduce((s, l) => s + Number(l.quantidade || 0), 0), vencidos: vencidos.length, vencendo_30d: vencendo.length });
});
app.post('/api/produtos/:id/lotes', (req, res) => {
  if (!exigirRecurso('lotes', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const unidadeId = unidadeEstoqueEfetiva(req);
  const numero = String((req.body && req.body.numero) || '').trim().slice(0, 60);
  const validade = String((req.body && req.body.validade) || '').trim();
  const quantidade = Number(req.body && req.body.quantidade);
  if (!numero) return res.status(400).json({ sucesso: false, erro: 'Informe o número do lote.' });
  if (!dataISOValida(validade)) return res.status(400).json({ sucesso: false, erro: 'Informe a validade no formato AAAA-MM-DD.' });
  if (!Number.isFinite(quantidade) || quantidade <= 0 || !Number.isInteger(quantidade)) return res.status(400).json({ sucesso: false, erro: 'Informe a quantidade (número inteiro maior que zero).' });
  const lotes = lerLotes(produto.id, empresaIdDe(req));
  if (lotes.some(l => String(l.numero || '').trim().toLowerCase() === numero.toLowerCase() && Number(l.unidade_id) === Number(unidadeId))) {
    return res.status(400).json({ sucesso: false, erro: 'Já existe um lote com esse número nesta unidade.' });
  }
  const novo = { id: (lotes.reduce((m, l) => Math.max(m, Number(l.id) || 0), 0)) + 1, numero, validade, quantidade, unidade_id: Number(unidadeId), criado_em: agora(), criado_por: (req.usuario && req.usuario.matricula) || '' };
  lotes.push(novo);
  salvarJSONConfig(chaveLotes(produto.id), lotes, empresaIdDe(req));
  sincronizarEstoqueLote(produto, unidadeId, quantidade);
  saveDB();
  res.json({ sucesso: true, lote: novo, total: lotes.reduce((s, l) => s + Number(l.quantidade || 0), 0) });
});
// Baixa por FEFO: consome primeiro os lotes que vencem antes. Não usa
// lote vencido se houver lote válido com saldo (o vencido só é consumido
// quando não há outro — e o alerta de vencidos continua visível).
app.post('/api/produtos/:id/lotes/baixa', (req, res) => {
  if (!exigirRecurso('lotes', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const unidadeId = unidadeEstoqueEfetiva(req);
  const quantidade = Number(req.body && req.body.quantidade);
  if (!Number.isFinite(quantidade) || quantidade <= 0 || !Number.isInteger(quantidade)) return res.status(400).json({ sucesso: false, erro: 'Informe a quantidade a baixar (número inteiro maior que zero).' });
  const lotes = lerLotes(produto.id, empresaIdDe(req)).filter(l => Number(l.unidade_id) === Number(unidadeId));
  const disponivel = lotes.reduce((s, l) => s + Number(l.quantidade || 0), 0);
  if (disponivel < quantidade) return res.status(400).json({ sucesso: false, erro: 'Lotes insuficientes nesta unidade: tem ' + disponivel + ', pede ' + quantidade + '.' });
  const hojeStr = hoje();
  const ordenados = ordenarLotesFEFO(lotes).sort((a, b) => {
    const av = (a.validade && a.validade < hojeStr) ? 1 : 0;
    const bv = (b.validade && b.validade < hojeStr) ? 1 : 0;
    return av - bv;
  });
  let falta = quantidade;
  const baixados = [];
  for (const lote of ordenados) {
    if (falta <= 0) break;
    const saldo = Number(lote.quantidade || 0);
    if (saldo <= 0) continue;
    const usar = Math.min(saldo, falta);
    lote.quantidade = saldo - usar;
    falta -= usar;
    baixados.push({ lote_id: lote.id, numero: lote.numero, validade: lote.validade, quantidade: usar });
  }
  // Grava o mapa completo (inclui lotes de outras unidades, sem mexer neles).
  const todos = lerLotes(produto.id, empresaIdDe(req)).map(l => {
    const alt = baixados.find(b => b.lote_id === l.id && Number(l.unidade_id) === Number(unidadeId));
    return alt ? { ...l, quantidade: Number(l.quantidade || 0) - Number(alt.quantidade) } : l;
  });
  salvarJSONConfig(chaveLotes(produto.id), todos, empresaIdDe(req));
  sincronizarEstoqueLote(produto, unidadeId, -quantidade);
  saveDB();
  res.json({ sucesso: true, baixados, restante: disponivel - quantidade });
});
app.delete('/api/produtos/:id/lotes/:loteId', (req, res) => {
  if (!exigirRecurso('lotes', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const lotes = lerLotes(produto.id, empresaIdDe(req));
  const lote = lotes.find(l => String(l.id) === String(req.params.loteId));
  if (!lote) return res.status(404).json({ sucesso: false, erro: 'Lote não encontrado.' });
  if (!podeOperarUnidade(req.usuario, lote.unidade_id || 1)) return res.status(403).json({ sucesso: false, erro: 'Lote de outra unidade.' });
  const restantes = lotes.filter(l => String(l.id) !== String(req.params.loteId));
  salvarJSONConfig(chaveLotes(produto.id), restantes, empresaIdDe(req));
  sincronizarEstoqueLote(produto, lote.unidade_id, -Number(lote.quantidade || 0));
  saveDB();
  res.json({ sucesso: true, total: restantes.reduce((s, l) => s + Number(l.quantidade || 0), 0) });
});
app.get('/api/farmacia/alertas-lotes', (req, res) => {
  if (!exigirRecurso('lotes', res, req)) return;
  const dias = Math.max(1, Math.min(180, Number(req.query.dias) || 30));
  const visiveis = unidadesVisiveisDoUsuario(req.usuario);
  const vencidos = [], vencendo = [];
  for (const produto of daEmpresa(req, DB.produtos || [])) {
    for (const lote of lerLotes(produto.id, empresaIdDe(req))) {
      if (Number(lote.quantidade || 0) <= 0) continue;
      if (visiveis !== null && !visiveis.includes(Number(lote.unidade_id))) continue;
      const d = diasAte(lote.validade);
      if (d === null) continue;
      const item = { produto_id: produto.id, produto_nome: produto.nome, sku: produto.sku, lote_id: lote.id, numero: lote.numero, validade: lote.validade, quantidade: Number(lote.quantidade || 0), unidade_id: lote.unidade_id, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === lote.unidade_id) || {}).nome || '', dias_restantes: d };
      if (d < 0) vencidos.push(item);
      else if (d <= dias) vencendo.push(item);
    }
  }
  vencidos.sort((a, b) => String(a.validade).localeCompare(String(b.validade)));
  vencendo.sort((a, b) => a.dias_restantes - b.dias_restantes);
  res.json({ sucesso: true, dias, vencidos, vencendo });
});

// --- Autopeças: aplicação veicular + códigos + busca ---
// Mesmo armazenamento JSON em configuracoes_sistema (chave por produto,
// como grade/lotes): zero migração e o dado persiste desde o deploy.
// Estrutura: { fabricante, codigo_fabricante, codigos_alternativos: [],
// aplicacoes: [{ montadora, modelo, ano_inicio, ano_fim, motor }] }.
function chaveAutopecas(produtoId) { return 'autopecas_produto_' + produtoId; }
function aplicacaoVazia() { return { fabricante: '', codigo_fabricante: '', codigos_alternativos: [], aplicacoes: [] }; }
function lerAplicacao(produtoId, empresaId) {
  const a = lerJSONConfig(chaveAutopecas(produtoId), null, empresaId);
  if (!a || typeof a !== 'object' || Array.isArray(a)) return aplicacaoVazia();
  return {
    fabricante: String(a.fabricante || ''),
    codigo_fabricante: String(a.codigo_fabricante || ''),
    codigos_alternativos: Array.isArray(a.codigos_alternativos) ? a.codigos_alternativos.map(x => String(x)) : [],
    aplicacoes: Array.isArray(a.aplicacoes) ? a.aplicacoes : []
  };
}
function normalizarBuscaAutopecas(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
function normalizarCodigoAutopecas(v) { return normalizarBuscaAutopecas(v).replace(/[^a-z0-9]/g, ''); }
function resumoAplicacao(a) {
  const partes = (a.aplicacoes || []).map(x => {
    const anos = (x.ano_inicio || x.ano_fim) ? ' ' + (x.ano_inicio || '...') + '-' + (x.ano_fim || '...') : '';
    return [x.montadora, x.modelo].filter(Boolean).join(' ') + anos + (x.motor ? ' ' + x.motor : '');
  }).filter(Boolean);
  return partes.join('; ');
}
function estoqueProdutoVisivel(req, produto) {
  const visiveis = unidadesVisiveisDoUsuario(req.usuario);
  return daEmpresa(req, DB.estoque || [])
    .filter(e => (String(e.produto_id) === String(produto.id)
      // Linha antiga só com SKU (entrada WMS): conta para a peça do SKU.
      || (!e.produto_id && produto.sku && String(e.sku || '').trim().toUpperCase() === String(produto.sku).trim().toUpperCase()))
      && (visiveis === null || visiveis.includes(Number(e.unidade_id))))
    .reduce((soma, e) => soma + Number(e.qty || 0), 0);
}
app.get('/api/produtos/:id/aplicacao', (req, res) => {
  if (!exigirRecurso('autopecas', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const aplicacao = lerAplicacao(produto.id, empresaIdDe(req));
  res.json({ sucesso: true, produto_id: produto.id, aplicacao, resumo: resumoAplicacao(aplicacao) });
});
app.post('/api/produtos/:id/aplicacao', (req, res) => {
  if (!exigirRecurso('autopecas', res, req)) return;
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(req.params.id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  if (!podeOperarUnidade(req.usuario, produto.unidade_id || unidadeMatrizEmpresa(empresaIdDe(req)) || 1)) return res.status(403).json({ sucesso: false, erro: 'Produto de outra unidade.' });
  const b = req.body || {};
  const texto = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);
  if (b.fabricante !== undefined && typeof b.fabricante !== 'string') return res.status(400).json({ sucesso: false, erro: 'Fabricante inválido.' });
  if (b.codigo_fabricante !== undefined && typeof b.codigo_fabricante !== 'string') return res.status(400).json({ sucesso: false, erro: 'Código do fabricante inválido.' });
  const fabricante = texto(b.fabricante, 60);
  const codigoFabricante = texto(b.codigo_fabricante, 60);
  if (String(b.fabricante || '').trim().length > 60) return res.status(400).json({ sucesso: false, erro: 'Fabricante muito longo — no máximo 60 caracteres.' });
  if (String(b.codigo_fabricante || '').trim().length > 60) return res.status(400).json({ sucesso: false, erro: 'Código do fabricante muito longo — no máximo 60 caracteres.' });
  // Códigos alternativos/equivalentes: lista ou texto separado por vírgula/;.
  let alternativosBrutos = b.codigos_alternativos;
  if (typeof alternativosBrutos === 'string') alternativosBrutos = alternativosBrutos.split(/[,;\n]/);
  if (alternativosBrutos === undefined || alternativosBrutos === null) alternativosBrutos = [];
  if (!Array.isArray(alternativosBrutos)) return res.status(400).json({ sucesso: false, erro: 'Códigos alternativos inválidos — envie uma lista.' });
  if (alternativosBrutos.length > 20) return res.status(400).json({ sucesso: false, erro: 'No máximo 20 códigos alternativos por peça.' });
  const vistosAlt = new Set();
  const codigosAlternativos = [];
  for (const bruto of alternativosBrutos) {
    if (typeof bruto !== 'string' && typeof bruto !== 'number') return res.status(400).json({ sucesso: false, erro: 'Código alternativo inválido.' });
    const codigo = texto(bruto, 60);
    if (!codigo) continue;
    if (String(bruto).trim().length > 60) return res.status(400).json({ sucesso: false, erro: 'Código alternativo muito longo — no máximo 60 caracteres.' });
    const chave = normalizarCodigoAutopecas(codigo);
    if (vistosAlt.has(chave)) continue;
    vistosAlt.add(chave);
    codigosAlternativos.push(codigo);
  }
  // Aplicações: cada linha é um veículo compatível.
  const aplicacoesBrutas = (b.aplicacoes === undefined || b.aplicacoes === null) ? [] : b.aplicacoes;
  if (!Array.isArray(aplicacoesBrutas)) return res.status(400).json({ sucesso: false, erro: 'Aplicações inválidas — envie uma lista.' });
  if (aplicacoesBrutas.length > 30) return res.status(400).json({ sucesso: false, erro: 'No máximo 30 aplicações por peça.' });
  const anoMaximo = new Date().getFullYear() + 2;
  const aplicacoes = [];
  const vistosAplicacao = new Set();
  for (const item of aplicacoesBrutas) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return res.status(400).json({ sucesso: false, erro: 'Aplicação inválida.' });
    const montadora = texto(item.montadora, 40);
    const modelo = texto(item.modelo, 60);
    const motor = texto(item.motor, 40);
    if (!modelo) return res.status(400).json({ sucesso: false, erro: 'Toda aplicação precisa do modelo do veículo (ex.: Gol, Onix, Hilux).' });
    const ano = (v, rotulo) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1950 || n > anoMaximo) throw new Error(rotulo + ' inválido — informe um ano entre 1950 e ' + anoMaximo + '.');
      return n;
    };
    let anoInicio = null, anoFim = null;
    try { anoInicio = ano(item.ano_inicio, 'Ano inicial'); anoFim = ano(item.ano_fim, 'Ano final'); }
    catch (e) { return res.status(400).json({ sucesso: false, erro: e.message }); }
    if (anoInicio !== null && anoFim !== null && anoFim < anoInicio) return res.status(400).json({ sucesso: false, erro: 'Ano final menor que o ano inicial na aplicação ' + modelo + '.' });
    const chave = [montadora, modelo, anoInicio, anoFim, motor].join('|').toLowerCase();
    if (vistosAplicacao.has(chave)) return res.status(400).json({ sucesso: false, erro: 'Aplicação duplicada: ' + modelo + '.' });
    vistosAplicacao.add(chave);
    aplicacoes.push({ montadora, modelo, ano_inicio: anoInicio, ano_fim: anoFim, motor });
  }
  // Código do fabricante único por fabricante na empresa (como o SKU):
  // evita cadastrar a mesma peça duas vezes com o mesmo código.
  if (codigoFabricante) {
    const chaveCodigo = normalizarBuscaAutopecas(fabricante) + '|' + normalizarCodigoAutopecas(codigoFabricante);
    for (const outro of daEmpresa(req, DB.produtos || [])) {
      if (String(outro.id) === String(produto.id)) continue;
      if (['ARQUIVADO', 'INATIVO'].includes(String(outro.status || '').toUpperCase())) continue;
      const outra = lerAplicacao(outro.id, empresaIdDe(req));
      if (outra.codigo_fabricante && (normalizarBuscaAutopecas(outra.fabricante) + '|' + normalizarCodigoAutopecas(outra.codigo_fabricante)) === chaveCodigo) {
        return res.status(409).json({ sucesso: false, erro: 'Já existe uma peça com o código do fabricante "' + codigoFabricante + '"' + (fabricante ? ' (' + fabricante + ')' : '') + ': ' + (outro.nome || 'sem nome') + '. Edite a peça existente ou confira o código.' });
      }
    }
  }
  const aplicacao = { fabricante, codigo_fabricante: codigoFabricante, codigos_alternativos: codigosAlternativos, aplicacoes };
  salvarJSONConfig(chaveAutopecas(produto.id), aplicacao, empresaIdDe(req));
  res.json({ sucesso: true, produto_id: produto.id, aplicacao, resumo: resumoAplicacao(aplicacao) });
});
// Busca de balcão: texto livre (nome, SKU, código do fabricante,
// alternativo, montadora/modelo/motor, ano) e/ou filtros de aplicação.
// Tudo escopado na empresa da sessão; código casa sem pontuação/caixa.
app.get('/api/autopecas/busca', (req, res) => {
  if (!exigirRecurso('autopecas', res, req)) return;
  const q = normalizarBuscaAutopecas(req.query.q);
  const qCodigo = normalizarCodigoAutopecas(req.query.q);
  const filtroMontadora = normalizarBuscaAutopecas(req.query.montadora);
  const filtroModelo = normalizarBuscaAutopecas(req.query.modelo);
  const filtroMotor = normalizarBuscaAutopecas(req.query.motor);
  let filtroAno = null;
  if (req.query.ano !== undefined && String(req.query.ano).trim() !== '') {
    filtroAno = Number(req.query.ano);
    if (!Number.isInteger(filtroAno) || filtroAno < 1950 || filtroAno > new Date().getFullYear() + 2) {
      return res.status(400).json({ sucesso: false, erro: 'Ano inválido — informe um ano com 4 dígitos (ex.: 2018).' });
    }
  }
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const resultados = [];
  for (const produto of daEmpresa(req, DB.produtos || [])) {
    if (['ARQUIVADO', 'INATIVO'].includes(String(produto.status || '').toUpperCase()) || produto.arquivado) continue;
    const aplicacao = lerAplicacao(produto.id, empresaIdDe(req));
    const aplicacoes = aplicacao.aplicacoes || [];
    const casaAplicacao = (fn) => aplicacoes.some(fn);
    if (filtroMontadora && !casaAplicacao(a => normalizarBuscaAutopecas(a.montadora).includes(filtroMontadora))) continue;
    if (filtroModelo && !casaAplicacao(a => normalizarBuscaAutopecas(a.modelo).includes(filtroModelo))) continue;
    if (filtroMotor && !casaAplicacao(a => normalizarBuscaAutopecas(a.motor).includes(filtroMotor))) continue;
    if (filtroAno !== null && !casaAplicacao(a =>
      (a.ano_inicio === null || a.ano_inicio === undefined || filtroAno >= Number(a.ano_inicio)) &&
      (a.ano_fim === null || a.ano_fim === undefined || filtroAno <= Number(a.ano_fim)) &&
      (a.ano_inicio !== null && a.ano_inicio !== undefined || a.ano_fim !== null && a.ano_fim !== undefined))) continue;
    let pontos = 0;
    if (tokens.length) {
      const codigos = [produto.sku, aplicacao.codigo_fabricante, ...(aplicacao.codigos_alternativos || [])].filter(Boolean);
      const textoBuscavel = normalizarBuscaAutopecas([
        produto.nome, produto.sku, produto.categoria, aplicacao.fabricante,
        aplicacao.codigo_fabricante, ...(aplicacao.codigos_alternativos || []),
        ...aplicacoes.map(a => [a.montadora, a.modelo, a.motor].filter(Boolean).join(' '))
      ].join(' '));
      const codigosNorm = codigos.map(normalizarCodigoAutopecas);
      let casaTudo = true;
      for (const token of tokens) {
        const tokenCodigo = normalizarCodigoAutopecas(token);
        const anoToken = /^\d{4}$/.test(token) ? Number(token) : null;
        const casaAno = anoToken !== null && casaAplicacao(a =>
          (a.ano_inicio === null || a.ano_inicio === undefined || anoToken >= Number(a.ano_inicio)) &&
          (a.ano_fim === null || a.ano_fim === undefined || anoToken <= Number(a.ano_fim)) &&
          (a.ano_inicio !== null && a.ano_inicio !== undefined || a.ano_fim !== null && a.ano_fim !== undefined));
        if (textoBuscavel.includes(token) || (tokenCodigo && codigosNorm.some(c => c.includes(tokenCodigo))) || casaAno) {
          if (tokenCodigo && codigosNorm.some(c => c === tokenCodigo)) pontos += 10;
          else if (tokenCodigo && codigosNorm.some(c => c.startsWith(tokenCodigo))) pontos += 5;
          else pontos += 1;
        } else { casaTudo = false; break; }
      }
      if (!casaTudo) continue;
      if (qCodigo && codigosNorm.some(c => c === qCodigo)) pontos += 20;
    }
    resultados.push({
      id: produto.id, nome: produto.nome, sku: produto.sku || '', categoria: produto.categoria || '',
      preco_venda: Number(produto.preco_venda || 0), custo: Number(produto.custo || 0),
      status: produto.status || 'ATIVO', estoque: estoqueProdutoVisivel(req, produto),
      fabricante: aplicacao.fabricante, codigo_fabricante: aplicacao.codigo_fabricante,
      codigos_alternativos: aplicacao.codigos_alternativos, aplicacoes,
      resumo_aplicacao: resumoAplicacao(aplicacao), _pontos: pontos
    });
  }
  resultados.sort((a, b) => (b._pontos - a._pontos) || String(a.nome || '').localeCompare(String(b.nome || '')));
  const limite = Math.max(1, Math.min(100, Number(req.query.limite) || 50));
  res.json({ sucesso: true, total: resultados.length, produtos: resultados.slice(0, limite).map(({ _pontos, ...resto }) => resto) });
});

// --- Garantia (eletrônicos e autopeças) ---
app.post('/api/garantias', (req, res) => {
  if (!exigirRecurso('garantia', res, req)) return;
  const b = req.body || {};
  const venda = daEmpresa(req, DB.vendas || []).find(v => String(v.id) === String(b.venda_id));
  if (!venda) return res.status(404).json({ sucesso: false, erro: 'Venda não encontrada.' });
  if (String(venda.status || '') === 'ESTORNADA') return res.status(400).json({ sucesso: false, erro: 'Venda estornada não tem garantia.' });
  if (!podeOperarUnidade(req.usuario, venda.unidade_id || 1)) return res.status(403).json({ sucesso: false, erro: 'Venda de outra unidade.' });
  const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(b.produto_id));
  if (!produto) return res.status(404).json({ sucesso: false, erro: 'Produto não encontrado.' });
  const itens = Array.isArray(venda.itens) ? venda.itens : [];
  if (!itens.some(it => String(it.produto_id ?? it.produtoId ?? it.product_id ?? it.id) === String(produto.id))) return res.status(400).json({ sucesso: false, erro: 'Este produto não está nos itens da venda #' + venda.id + '.' });
  const serial = String(b.serial || '').trim().slice(0, 60);
  if (!serial) return res.status(400).json({ sucesso: false, erro: 'Informe o número de série do produto.' });
  const meses = Number(b.meses);
  if (!Number.isFinite(meses) || !Number.isInteger(meses) || meses < 1 || meses > 60) return res.status(400).json({ sucesso: false, erro: 'Prazo de garantia inválido — informe de 1 a 60 meses.' });
  const garantias = lerGarantias(empresaIdDe(req));
  if (garantias.some(g => String(g.serial || '').trim().toLowerCase() === serial.toLowerCase())) return res.status(400).json({ sucesso: false, erro: 'Já existe uma garantia registrada para este número de série.' });
  const inicio = hoje();
  const nova = { id: (garantias.reduce((m, g) => Math.max(m, Number(g.id) || 0), 0)) + 1, venda_id: Number(venda.id), produto_id: Number(produto.id), produto_nome: produto.nome, cliente: venda.cliente || venda.cliente_nome || '', serial, meses, inicio, fim: somarMesesISO(inicio, meses), status: 'ATIVA', observacao: '', criado_em: agora(), criado_por: (req.usuario && req.usuario.matricula) || '' };
  garantias.push(nova);
  salvarJSONConfig('garantias', garantias, empresaIdDe(req));
  res.json({ sucesso: true, garantia: { ...nova, status: statusGarantia(nova) } });
});
app.get('/api/garantias', (req, res) => {
  if (!exigirRecurso('garantia', res, req)) return;
  const busca = String(req.query.busca || '').trim().toLowerCase();
  const visiveis = unidadesVisiveisDoUsuario(req.usuario);
  let lista = lerGarantias(empresaIdDe(req)).slice().reverse();
  if (busca) {
    lista = lista.filter(g => String(g.serial || '').toLowerCase().includes(busca) || String(g.venda_id) === busca || String(g.produto_nome || '').toLowerCase().includes(busca));
  }
  lista = lista.filter(g => {
    const venda = daEmpresa(req, DB.vendas || []).find(v => String(v.id) === String(g.venda_id));
    if (!venda) return visiveis === null;
    return visiveis === null || visiveis.includes(Number(venda.unidade_id || 1));
  }).slice(0, 100).map(g => ({ ...g, status: statusGarantia(g) }));
  res.json({ sucesso: true, garantias: lista });
});
app.get('/api/garantias/:id', (req, res) => {
  if (!exigirRecurso('garantia', res, req)) return;
  const g = lerGarantias(empresaIdDe(req)).find(x => String(x.id) === String(req.params.id));
  if (!g) return res.status(404).json({ sucesso: false, erro: 'Garantia não encontrada.' });
  const venda = daEmpresa(req, DB.vendas || []).find(v => String(v.id) === String(g.venda_id));
  if (venda && !podeOperarUnidade(req.usuario, venda.unidade_id || 1)) return res.status(403).json({ sucesso: false, erro: 'Garantia de outra unidade.' });
  res.json({ sucesso: true, garantia: { ...g, status: statusGarantia(g), venda: venda ? { id: venda.id, data: venda.data, total: venda.total, cliente: venda.cliente || venda.cliente_nome || '' } : null } });
});
app.post('/api/garantias/:id/acionar', (req, res) => {
  if (!exigirRecurso('garantia', res, req)) return;
  const garantias = lerGarantias(empresaIdDe(req));
  const g = garantias.find(x => String(x.id) === String(req.params.id));
  if (!g) return res.status(404).json({ sucesso: false, erro: 'Garantia não encontrada.' });
  const venda = daEmpresa(req, DB.vendas || []).find(v => String(v.id) === String(g.venda_id));
  if (venda && !podeOperarUnidade(req.usuario, venda.unidade_id || 1)) return res.status(403).json({ sucesso: false, erro: 'Garantia de outra unidade.' });
  if (String(g.status || '') === 'ACIONADA') return res.status(400).json({ sucesso: false, erro: 'Garantia já acionada.' });
  if (statusGarantia(g) === 'EXPIRADA') return res.status(400).json({ sucesso: false, erro: 'Garantia expirada em ' + (g.fim || '') + ' — não pode ser acionada.' });
  g.status = 'ACIONADA';
  g.observacao = String((req.body && req.body.observacao) || '').trim().slice(0, 500);
  g.acionada_em = agora();
  g.acionada_por = (req.usuario && req.usuario.matricula) || '';
  salvarJSONConfig('garantias', garantias, empresaIdDe(req));
  res.json({ sucesso: true, garantia: { ...g, status: statusGarantia(g) } });
});

// ===== PRODUÇÃO / RECEITAS =====
app.get('/api/producao/receitas', (req, res) => {
  const recs = daEmpresa(req, DB.receitas || []).filter(r => r.produto_id == req.query.produto_id);
  res.json({ receitas: recs });
});
app.post('/api/producao/receita/salvar', (req, res) => {
  DB.receitas = DB.receitas || [];
  DB.receitas.push(carimbarEmpresa(req, { ...req.body, id: nextId('receitas') }));
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/producao/receita/excluir', (req, res) => {
  DB.receitas = (DB.receitas || []).filter(r => r.id != req.body.id || !pertenceEmpresa(req, r));
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/producao/simular', (req, res) => {
  const { produto_id, qtd } = req.body;
  const prod = daEmpresa(req, DB.produtos || []).find(p => p.id == produto_id);
  const recs = daEmpresa(req, DB.receitas || []).filter(r => r.produto_id == produto_id);
  const ingredientes = recs.map(r => {
    const est = daEmpresa(req, DB.estoque || []).find(e => e.produto_id == r.insumo_id);
    const necessario = Number(r.quantidade_por_unidade) * Number(qtd);
    const disponivel = est ? Number(est.qty) : 0;
    return { insumo: r.insumo_nome, necessario, disponivel, unidade: r.unidade || 'UN', suficiente: disponivel >= necessario };
  });
  const falta = ingredientes.some(i => !i.suficiente);
  res.json({ sucesso: !falta, falta_insumo: falta, ingredientes, qtd_produzir: qtd, produto: prod, mensagem: falta ? 'Falta insumo para produção' : 'Tudo disponível' });
});
app.post('/api/producao/confirmar', (req, res) => {
  const { produto_id, qtd } = req.body;
  const prod = daEmpresa(req, DB.produtos || []).find(p => p.id == produto_id);
  // Baixa insumos
  daEmpresa(req, DB.receitas || []).filter(r => r.produto_id == produto_id).forEach(r => {
    const est = daEmpresa(req, DB.estoque || []).find(e => String(e.produto_id) === String(r.insumo_id) && Number(e.unidade_id) === 1)
      || daEmpresa(req, DB.estoque || []).find(e => String(e.produto_id) === String(r.insumo_id));
    if (est) { const _a = Number(est.qty || 0); est.qty = Math.max(0, _a - Number(r.quantidade_por_unidade) * Number(qtd)); registrarMovimento('SAIDA', est, _a - est.qty, 'PRODUCAO_INSUMO'); }
  });
  // Adiciona produto acabado ao estoque
  let est = daEmpresa(req, DB.estoque || []).find(e => String(e.produto_id) === String(produto_id) && Number(e.unidade_id) === 1);
  if (!est) { est = { id: nextId('estoque'), produto_id, produto_nome: prod.nome, sku: prod.sku, qty: 0, valor_unitario: prod.custo, unidade_id: 1, lote: 'LOTE-' + hoje(), data_validade: null }; DB.estoque.push(carimbarEmpresa(req, est)); }
  est.qty = Number(est.qty) + Number(qtd);
  registrarMovimento('ENTRADA', est, qtd, 'PRODUCAO');
  saveDB();
  res.json({ sucesso: true, mensagem: `Produzidas ${qtd} unidades de ${prod.nome}! Estoque atualizado.` });
});

// ===== CLIENTES + FIDELIDADE =====
app.get('/api/clientes', (req, res) => res.json({ clientes: comVersaoRegistro(req, 'clientes', daEmpresa(req, DB.clientes || [])).map(c => ({ ...c, pontos_disponiveis: (daEmpresa(req, DB.fidelidade || []).find(f => f.cliente_id === c.id) || {}).pontos_disponiveis || 0, valor_total_gasto: (daEmpresa(req, DB.fidelidade || []).find(f => f.cliente_id === c.id) || {}).valor_total_gasto || 0 })) }));
app.post('/api/clientes/salvar', (req, res) => {
  const dados = corpoSemChaves(req.body);
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados)
    || validarTexto(dados, 'nome', 'Nome do cliente', { obrigatorio: true })
    || validarEmail(dados, 'email')
    || validarDocumento(dados, 'cpf_cnpj', 'CPF/CNPJ do cliente')
    || validarDocumento(dados, 'cpf', 'CPF do cliente', 'cpf')
    || validarDocumento(dados, 'cnpj', 'CNPJ do cliente', 'cnpj')
    || validarNumero(dados, 'limite_credito', 'Limite de crédito', { min: 0, max: VALOR_MAX });
  if (erro) return responderErro(res, 400, erro);
  const idInformado = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  if (idInformado !== null) {
    const existente = daEmpresa(req, DB.clientes || []).find(x => String(x.id) === String(idInformado));
    if (!existente) return responderErro(res, 404, 'Cliente não encontrado — recarregue a lista e tente de novo.');
    const erroDupCli = conferirUnicidadeCadastro(req, 'clientes', dados, idInformado, existente, 'cliente');
    if (erroDupCli) return responderErro(res, 409, erroDupCli);
    if (!conferirVersaoRegistro(req, res, 'clientes', existente)) return;
    Object.assign(existente, dados);
    const versao = avancarVersaoRegistro(req, 'clientes', existente.id);
    saveDB();
    return res.json({ sucesso: true, id: existente.id, versao_registro: versao });
  }
  const repetido = idempotenciaBuscar(req, 'clientes');
  if (repetido) {
    const jaCriado = daEmpresa(req, DB.clientes || []).find(x => String(x.id) === String(repetido.id));
    if (jaCriado) return res.json({ sucesso: true, id: jaCriado.id, versao_registro: versaoAtualRegistro(req, 'clientes', jaCriado.id), repetido: true });
  }
  const erroDupNovoCli = conferirUnicidadeCadastro(req, 'clientes', dados, null, null, 'cliente');
  if (erroDupNovoCli) return responderErro(res, 409, erroDupNovoCli);
  const c = carimbarEmpresa(req, { ...dados, id: nextId('clientes'), ativo: true, data_cadastro: hoje() });
  DB.clientes.push(c);
  // Fidelidade órfã de cliente excluído com o mesmo id (índice único
  // ux_fidelidade_cliente) derrubava a persistência: reaproveita a
  // linha zerada em vez de inserir outra.
  const fidOrfa = (DB.fidelidade || []).find(f => String(f.cliente_id) === String(c.id));
  if (fidOrfa) {
    Object.assign(fidOrfa, { pontos_total: 0, pontos_disponiveis: 0, pontos_resgatados: 0, valor_total_gasto: 0, atualizado_em: agora() });
    carimbarEmpresa(req, fidOrfa);
  } else {
    DB.fidelidade.push(carimbarEmpresa(req, { id: nextId('fidelidade'), cliente_id: c.id, pontos_total: 0, pontos_disponiveis: 0, pontos_resgatados: 0, valor_total_gasto: 0, atualizado_em: agora() }));
  }
  idempotenciaRegistrar(req, 'clientes', 'clientes', c.id);
  saveDB();
  res.json({ sucesso: true, id: c.id, versao_registro: 1 });
});
app.get('/api/fidelidade/:id', (req, res) => {
  const cliente = daEmpresa(req, DB.clientes || []).find(c => c.id == req.params.id);
  if (!cliente) return res.status(404).json({ sucesso: false, erro: 'Cliente não encontrado.' });
  const fid = daEmpresa(req, DB.fidelidade || []).find(f => f.cliente_id == req.params.id);
  res.json({ fidelidade: fid || { cliente_id: cliente.id, pontos_disponiveis: 0, pontos_total: 0, valor_total_gasto: 0 } });
});
app.post('/api/fidelidade/ajustar', (req, res) => {
  const fid = daEmpresa(req, DB.fidelidade || []).find(f => f.cliente_id == req.body.cliente_id);
  if (!fid) return res.status(404).json({ sucesso: false, erro: 'Fidelidade do cliente não encontrada.' });
  fid.pontos_disponiveis = Math.max(0, Number(fid.pontos_disponiveis) + Number(req.body.pontos)); fid.atualizado_em = agora();
  saveDB();
  res.json({ sucesso: true });
});

// ===== FORNECEDORES =====
app.get('/api/fornecedores', (req, res) => res.json({ fornecedores: comVersaoRegistro(req, 'fornecedores', daEmpresa(req, DB.fornecedores || [])) }));
app.post('/api/fornecedores/salvar', (req, res) => {
  const dados = corpoSemChaves(req.body);
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados)
    || validarTexto(dados, 'nome', 'Nome do fornecedor', { obrigatorio: true })
    || validarEmail(dados, 'email')
    || validarDocumento(dados, 'cnpj', 'CNPJ do fornecedor', 'cnpj')
    || validarDocumento(dados, 'cpf_cnpj', 'CPF/CNPJ do fornecedor');
  if (erro) return responderErro(res, 400, erro);
  const idInformado = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  if (idInformado !== null) {
    const existente = daEmpresa(req, DB.fornecedores || []).find(x => String(x.id) === String(idInformado));
    if (!existente) return responderErro(res, 404, 'Fornecedor não encontrado — recarregue a lista e tente de novo.');
    const erroDupFor = conferirUnicidadeCadastro(req, 'fornecedores', dados, idInformado, existente, 'fornecedor');
    if (erroDupFor) return responderErro(res, 409, erroDupFor);
    if (!conferirVersaoRegistro(req, res, 'fornecedores', existente)) return;
    Object.assign(existente, dados);
    const versao = avancarVersaoRegistro(req, 'fornecedores', existente.id);
    saveDB();
    return res.json({ sucesso: true, id: existente.id, versao_registro: versao });
  }
  const repetido = idempotenciaBuscar(req, 'fornecedores');
  if (repetido) {
    const jaCriado = daEmpresa(req, DB.fornecedores || []).find(x => String(x.id) === String(repetido.id));
    if (jaCriado) return res.json({ sucesso: true, id: jaCriado.id, versao_registro: versaoAtualRegistro(req, 'fornecedores', jaCriado.id), repetido: true });
  }
  const erroDupNovoFor = conferirUnicidadeCadastro(req, 'fornecedores', dados, null, null, 'fornecedor');
  if (erroDupNovoFor) return responderErro(res, 409, erroDupNovoFor);
  const novo = carimbarEmpresa(req, { ...dados, id: nextId('fornecedores'), status: dados.status || 'ATIVO' });
  DB.fornecedores.push(novo);
  idempotenciaRegistrar(req, 'fornecedores', 'fornecedores', novo.id);
  saveDB();
  res.json({ sucesso: true, id: novo.id, versao_registro: 1 });
});

// ===== FUNCIONÁRIOS =====
// v13: só colunas que existem em public.funcionarios entram no registro.
// O painel envia campos que não existem na tabela (senha, senha_usuario,
// __qrValidado, foto_cracha) e eles são descartados aqui.
// A senha inicial vira senha_hash (scrypt); a senha em texto puro nunca é
// gravada. Política de tamanho (2026-12-08): senha nova com menos de 8
// caracteres é recusada na rota de salvar — antes qualquer senha (ex.:
// "teste") era aceita e o funcionário depois não conseguia logar.
// v14 (correção do log do Render, 2026-12-07): a gravação falhava com
// "null value in column deve_trocar_senha violates not-null constraint" —
// algum registro em memória trazia deve_trocar_senha null e o upsert, que
// manda a tabela inteira, rejeitava tudo. A normalização está em
// normalizarFuncionariosParaUpsert (antes do upsert, em processarFilaSave).
const COLUNAS_FUNCIONARIO = new Set(['matricula', 'nome', 'cargo', 'unidade_id', 'unidade_tipo', 'role', 'ultimas_senhas', 'status', 'nivel_permissao', 'salario_base', 'jornada_diaria', 'data_admissao', 'email', 'telefone', 'cpf', 'pis', 'titulo', 'dep', 'vt', 'saude', 'banco', 'horas_extras', 'adicional_noturno', 'vr', 'va', 'combustivel', 'passagens', 'ultimo_aceite_lgpd', 'proximo_vencimento_lgpd']);
/* Converte número em formato brasileiro ("1.500,00") para Number. */
function numeroBR(v) {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return 0;
  var s = String(v).trim();
  if (!s) return 0;
  s = s.replace(/\./g, '').replace(',', '.');
  var n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
function sanitizarFuncionario(body) {
  const campos = {};
  for (const chave of Object.keys(body || {})) {
    if (COLUNAS_FUNCIONARIO.has(chave)) campos[chave] = body[chave];
  }
  // O app envia "salario"; a coluna da tabela é "salario_base".
  if (body && body.salario !== undefined && body.salario !== null && body.salario !== '') {
    campos.salario_base = numeroBR(body.salario) || 0;
  }
  const senha = (body && typeof body.senha === 'string') ? body.senha : '';
  if (senha) campos.senha_hash = hashSenha(senha);
  return campos;
}
// GET também remove `senha` (registros antigos em memória ainda podem trazer
// a senha em texto puro); o mapeamento salario_base -> salario é do remoto.
app.get('/api/funcionarios', (req, res) => res.json({ funcionarios: daEmpresa(req, DB.funcionarios || []).map(({ senha_hash, ultimas_senhas, senha, ...f }) => ({ ...f, salario: f.salario_base ?? f.salario ?? 0, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === f.unidade_id) || {}).nome, filiais_liberadas: (lerMapaFiliaisServidor(req)[String(f.id)] || []) })) }));
app.post('/api/funcionarios/salvar', (req, res) => {
  // Criar/promover administrador só com sessão de administrador (matriz ou nível 6).
  if (payloadDefineAdmin(req.body) && !ehAdminTotal(req.usuario)) {
    return res.status(403).json({ sucesso: false, erro: 'Somente um administrador pode criar ou alterar funcionário administrador.' });
  }
  // Senha inicial curta é recusada: funcionário com senha < 8 caracteres
  // depois não consegue logar (o login só verifica senha_hash).
  if (req.body && typeof req.body.senha === 'string' && req.body.senha.length > 0 && req.body.senha.length < 8) {
    return res.status(400).json({ sucesso: false, erro: 'A senha inicial precisa ter no mínimo 8 caracteres.' });
  }
  // v13: sanitiza para as colunas de public.funcionarios e transforma a
  // senha inicial em senha_hash (antes a senha ia em texto puro e o login,
  // que só verifica senha_hash, recusava sempre).
  const campos = sanitizarFuncionario(req.body);
  // Validação (2026-12-12): salário negativo, data de admissão inválida
  // (antes virava hoje em silêncio) e e-mail malformado são recusados
  // com mensagem clara; nome é obrigatório na criação.
  const idParaValidar = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  const erroFunc = validarTextosGenericos(campos)
    || validarCamposEscalares(campos, ['ultimas_senhas'])
    || validarTexto(campos, 'matricula', 'Matrícula', { max: 60 })
    || validarTexto(campos, 'nome', 'Nome do funcionário', { obrigatorio: idParaValidar === null })
    || validarEmail(campos, 'email')
    || validarData(campos, 'data_admissao', 'Data de admissão')
    || validarNumero(campos, 'salario_base', 'Salário', { min: 0, max: VALOR_MAX })
    || validarNumero(campos, 'jornada_diaria', 'Jornada diária', { maiorQue: 0, max: 24 });
  if (erroFunc) return responderErro(res, 400, erroFunc);
  if (req.body && req.body.salario !== undefined && req.body.salario !== null && req.body.salario !== '') {
    const sal = numeroFlexivel(req.body.salario);
    if (sal.erro || sal.valor < 0 || sal.valor > VALOR_MAX) return responderErro(res, 400, 'Salário inválido — informe um valor maior ou igual a zero e até ' + VALOR_MAX.toLocaleString('pt-BR') + '.');
  }
  // v11: quando o id é informado e o registro existe, ATUALIZA no lugar em vez
  // de inserir outro (antes toda edição criava um duplicado no servidor).
  const idInformado = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  // Matrícula obrigatória e única (a tela já valida; o servidor é a rede
  // de segurança — a coluna é unique no banco).
  var matReq = String((campos && campos.matricula) || '').trim();
  if (!matReq) return res.status(400).json({ sucesso: false, erro: 'Matrícula é obrigatória — informe a matrícula do funcionário.' });
  var matDup = daEmpresa(req, DB.funcionarios || []).find(function(f){ return String(f.matricula || '').trim() === matReq && String(f.id) !== String(idInformado); });
  if (matDup) return res.status(400).json({ sucesso: false, erro: 'Matrícula já cadastrada para ' + (matDup.nome || '') + '.' });
  if (idInformado !== null) {
    const ex = daEmpresa(req, DB.funcionarios || []).find(f => f.id == idInformado);
    if (!ex) return responderErro(res, 404, 'Funcionário não encontrado — recarregue a lista e tente de novo.');
    if (!conferirVersaoRegistro(req, res, 'funcionarios', ex)) return;
    Object.assign(ex, campos);
    // Remove restos de texto puro de registros criados antes da v13, para
    // o upsert não voltar a falhar e o GET não expor a senha.
    delete ex.senha; delete ex.senha_usuario; delete ex.__qrValidado; delete ex.foto_cracha; delete ex.salario;
    const versaoFunc = avancarVersaoRegistro(req, 'funcionarios', ex.id);
    saveDB();
    return res.json({ sucesso: true, id: ex.id, versao_registro: versaoFunc });
  }
  const repetidoFunc = idempotenciaBuscar(req, 'funcionarios');
  if (repetidoFunc) {
    const jaCriado = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(repetidoFunc.id));
    if (jaCriado) return res.json({ sucesso: true, id: jaCriado.id, versao_registro: versaoAtualRegistro(req, 'funcionarios', jaCriado.id), repetido: true });
  }
  const novo = { id: nextId('funcionarios'), ...campos, status: 'ATIVO', data_admissao: campos.data_admissao || hoje() };
  DB.funcionarios.push(carimbarEmpresa(req, novo));
  idempotenciaRegistrar(req, 'funcionarios', 'funcionarios', novo.id);
  saveDB();
  res.json({ sucesso: true, id: novo.id, versao_registro: 1 });
});

// v11: excluir funcionário de verdade (antes só existia arquivar).
app.delete('/api/funcionarios/:id', (req, res) => {
  const alvo = daEmpresa(req, DB.funcionarios || []).find(f => f.id == req.params.id);
  if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  // Excluir administrador só com sessão de administrador (matriz ou nível 6).
  if (payloadDefineAdmin(alvo) && !ehAdminTotal(req.usuario)) {
    return res.status(403).json({ sucesso: false, erro: 'Somente um administrador pode excluir funcionário administrador.' });
  }
  DB.funcionarios = DB.funcionarios.filter(f => f.id != req.params.id || !pertenceEmpresa(req, f));
  saveDB();
  // O DELETE não passa pelo middleware de exclusão (a rota não tem
  // /excluir), então registra a auditoria aqui com o usuário da sessão.
  try {
    const u = req.usuario || {};
    req._exclusao = { quem: u.matricula || '', nome: u.nome || '', autorizou: u.matricula || '', nomeAutorizou: u.nome || '' };
    registrarExclusao(req, 'Funcionário excluído: ' + (alvo.nome || '') + ' (matrícula ' + (alvo.matricula || '') + ', id ' + alvo.id + ')');
  } catch (e) { console.error('Falha ao auditar exclusao:', e.message); }
  res.json({ sucesso: true, id: alvo.id });
});
// POST com senha + auditoria (middleware de exclusão): a frente usa esta
// rota; o DELETE acima fica para compatibilidade.
app.post('/api/funcionarios/excluir', (req, res) => {
  const alvo = daEmpresa(req, DB.funcionarios || []).find(f => f.id == req.body.id);
  if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  if (payloadDefineAdmin(alvo) && !ehAdminTotal(req.usuario)) {
    return res.status(403).json({ sucesso: false, erro: 'Somente um administrador pode excluir funcionário administrador.' });
  }
  DB.funcionarios = DB.funcionarios.filter(f => f.id != req.body.id || !pertenceEmpresa(req, f));
  saveDB();
  res.json({ sucesso: true, id: alvo.id });
});

// ===== CARGOS E SALÁRIOS =====
// Cadastro de cargos: cada cargo tem salário-base e perfil/nível de permissão
// padrão. O formulário de funcionário escolhe o cargo da lista e herda o
// perfil e o nível dele. Escritas exigem administrador total (POLITICA
// 'cargos' em permissoes.js); leitura exige o módulo 'cargos'.
function normalizarCargo(dados) {
  const nome = String((dados && dados.nome) || '').trim();
  const role = String((dados && dados.role) || 'operador').trim().toLowerCase() || 'operador';
  let nivel = Number((dados && dados.nivel_permissao) || 1);
  if (!Number.isFinite(nivel)) nivel = 1;
  nivel = Math.min(6, Math.max(1, nivel));
  return {
    nome,
    salario_base: numeroBR(dados && dados.salario_base) || 0,
    role,
    nivel_permissao: nivel,
    descricao: String((dados && dados.descricao) || '').trim(),
    ativo: dados && dados.ativo === false ? false : true
  };
}
app.get('/api/cargos', (req, res) => {
  const cargos = daEmpresa(req, DB.cargos || []).slice().sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
  res.json({ cargos });
});
app.post('/api/cargos', (req, res) => {
  const dados = normalizarCargo(req.body);
  if (!dados.nome) return res.json({ sucesso: false, erro: 'Informe o nome do cargo.' });
  DB.cargos = DB.cargos || [];
  let cargo;
  if (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') {
    cargo = daEmpresa(req, DB.cargos || []).find(c => c.id == req.body.id);
    if (!cargo) return res.json({ sucesso: false, erro: 'Cargo não encontrado.' });
    if (DB.cargos.some(c => pertenceEmpresa(req, c) && c.id != cargo.id && String(c.nome || '').toLowerCase() === dados.nome.toLowerCase())) {
      return res.json({ sucesso: false, erro: 'Já existe um cargo com esse nome.' });
    }
    const nomeAntigo = cargo.nome;
    Object.assign(cargo, dados, { atualizado_em: agora() });
    // Renomear o cargo atualiza os funcionários que usavam o nome antigo.
    if (nomeAntigo && nomeAntigo.toLowerCase() !== dados.nome.toLowerCase()) {
      daEmpresa(req, DB.funcionarios || []).forEach(f => { if (String(f.cargo || '').trim().toLowerCase() === String(nomeAntigo).trim().toLowerCase()) f.cargo = dados.nome; });
    }
  } else {
    if (DB.cargos.some(c => pertenceEmpresa(req, c) && String(c.nome || '').toLowerCase() === dados.nome.toLowerCase())) {
      return res.json({ sucesso: false, erro: 'Já existe um cargo com esse nome.' });
    }
    cargo = { id: nextId('cargos'), ...dados, criado_em: agora(), atualizado_em: agora() };
    DB.cargos.push(carimbarEmpresa(req, cargo));
  }
  saveDB();
  res.json({ sucesso: true, cargo });
});
app.put('/api/cargos/:id', (req, res) => {
  const dados = normalizarCargo(req.body);
  if (!dados.nome) return res.json({ sucesso: false, erro: 'Informe o nome do cargo.' });
  DB.cargos = DB.cargos || [];
  const cargo = daEmpresa(req, DB.cargos || []).find(c => c.id == req.params.id);
  if (!cargo) return res.json({ sucesso: false, erro: 'Cargo não encontrado.' });
  if (DB.cargos.some(c => pertenceEmpresa(req, c) && c.id != cargo.id && String(c.nome || '').toLowerCase() === dados.nome.toLowerCase())) {
    return res.json({ sucesso: false, erro: 'Já existe um cargo com esse nome.' });
  }
  const nomeAntigo = cargo.nome;
  Object.assign(cargo, dados, { atualizado_em: agora() });
  if (nomeAntigo && nomeAntigo.toLowerCase() !== dados.nome.toLowerCase()) {
    daEmpresa(req, DB.funcionarios || []).forEach(f => { if (String(f.cargo || '').trim().toLowerCase() === String(nomeAntigo).trim().toLowerCase()) f.cargo = dados.nome; });
  }
  saveDB();
  res.json({ sucesso: true, cargo });
});
app.delete('/api/cargos/:id', (req, res) => {
  DB.cargos = DB.cargos || [];
  const cargo = daEmpresa(req, DB.cargos || []).find(c => c.id == req.params.id);
  if (!cargo) return res.json({ sucesso: false, erro: 'Cargo não encontrado.' });
  // Não excluir cargo em uso: o funcionário guarda o nome do cargo.
  const emUso = daEmpresa(req, DB.funcionarios || []).some(f => String(f.cargo || '').trim().toLowerCase() === String(cargo.nome || '').trim().toLowerCase());
  if (emUso) return res.json({ sucesso: false, erro: 'Este cargo está em uso por funcionários. Troque o cargo deles antes de excluir.' });
  DB.cargos = DB.cargos.filter(c => c.id != req.params.id || !pertenceEmpresa(req, c));
  saveDB();
  // O DELETE não passa pelo middleware de exclusão (a rota não tem
  // /excluir), então registra a auditoria aqui com o usuário da sessão.
  try {
    const u = req.usuario || {};
    req._exclusao = { quem: u.matricula || '', nome: u.nome || '', autorizou: u.matricula || '', nomeAutorizou: u.nome || '' };
    registrarExclusao(req, 'Cargo excluído: ' + (cargo.nome || '') + ' (id ' + cargo.id + ')');
  } catch (e) { console.error('Falha ao auditar exclusao:', e.message); }
  res.json({ sucesso: true, id: cargo.id });
});
// POST com senha + auditoria (middleware de exclusão): a frente usa esta
// rota; o DELETE acima fica para compatibilidade.
app.post('/api/cargos/excluir', (req, res) => {
  DB.cargos = DB.cargos || [];
  const cargo = daEmpresa(req, DB.cargos || []).find(c => c.id == req.body.id);
  if (!cargo) return res.status(404).json({ sucesso: false, erro: 'Cargo não encontrado.' });
  const emUso = daEmpresa(req, DB.funcionarios || []).some(f => String(f.cargo || '').trim().toLowerCase() === String(cargo.nome || '').trim().toLowerCase());
  if (emUso) return res.status(409).json({ sucesso: false, erro: 'Este cargo está em uso por funcionários. Troque o cargo deles antes de excluir.' });
  DB.cargos = DB.cargos.filter(c => c.id != req.body.id || !pertenceEmpresa(req, c));
  saveDB();
  res.json({ sucesso: true, id: cargo.id });
});

// ===== PATRIMÔNIO =====
app.get('/api/patrimonio', (req, res) => res.json({ bens: daEmpresa(req, DB.patrimonio || []).map(p => ({ ...p, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === p.localizacao_unidade_id) || {}).nome })) }));
app.post('/api/patrimonio/salvar', (req, res) => {
  const codigo = 'PAT-' + anoSP() + '-' + String(daEmpresa(req, DB.patrimonio || []).length + 1).padStart(5, '0');
  DB.patrimonio.push(carimbarEmpresa(req, { ...req.body, codigo_etiqueta: codigo, id: nextId('patrimonio'), status: 'ativo', condicao_atual: req.body.condicao_atual || 'bom', data_ultima_verificacao: hoje() }));
  saveDB();
  res.json({ sucesso: true, codigo_etiqueta: codigo });
});
app.post('/api/patrimonio/transferir', (req, res) => {
  const bem = daEmpresa(req, DB.patrimonio || []).find(p => p.id == req.body.patrimonio_id);
  if (!bem) return res.status(404).json({ sucesso: false, erro: 'Patrimônio não encontrado.' });
  const destino = daEmpresa(req, DB.unidades || []).find(u => u.id == req.body.destino_unidade_id);
  if (!destino) return res.status(400).json({ sucesso: false, erro: 'Unidade de destino inválida para esta empresa.' });
  DB.transferencias = DB.transferencias || [];
  DB.transferencias.push(carimbarEmpresa(req, { id: nextId('transferencias'), patrimonio_id: bem.id, origem_unidade_id: bem.localizacao_unidade_id, destino_unidade_id: destino.id, motivo: req.body.motivo, data_saida: agora() }));
  bem.localizacao_unidade_id = destino.id;
  bem.data_ultima_verificacao = hoje();
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/patrimonio/checklist-mudanca', (req, res) => {
  const bens = daEmpresa(req, DB.patrimonio || []).filter(p => p.localizacao_unidade_id == req.body.unidade_id);
  const chk = { id: nextId('checklists_exec'), modelo_id: 3, referencia_externa_id: req.body.unidade_id, responsavel_execucao_id: req.body.funcionario_id || 1, unidade_id: req.body.unidade_id, status: 'incompleto', data_execucao: agora(), itens: bens.map(b => ({ texto: b.codigo_etiqueta + ' - ' + b.descricao, respondido: false })) };
  DB.checklists_exec.push(carimbarEmpresa(req, chk));
  saveDB();
  res.json({ sucesso: true, checklist_id: chk.id, totalItens: bens.length });
});

// ===== IMÓVEIS =====
app.get('/api/imoveis', (req, res) => res.json({ imoveis: daEmpresa(req, DB.imoveis || []).map(i => ({ ...i, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === i.unidade_id) || {}).nome })) }));
app.post('/api/imoveis/salvar', (req, res) => { DB.imoveis.push(carimbarEmpresa(req, { ...req.body, id: nextId('imoveis'), status: 'ativo' })); saveDB(); res.json({ sucesso: true }); });

// ===== FICHAS TÉCNICAS =====
app.get('/api/fichas-tecnicas', (req, res) => res.json({ fichas: daEmpresa(req, DB.fichas_tecnicas || []) }));
app.get('/api/fichas-tecnicas/:id', (req, res) => { const f = daEmpresa(req, DB.fichas_tecnicas || []).find(x => x.id == req.params.id); if (!f) return res.status(404).json({ sucesso: false, erro: 'Ficha técnica não encontrada.' }); res.json({ ficha: f }); });
app.post('/api/fichas-tecnicas/salvar', (req, res) => {
  const { tempo_producao_min, tempo_embalagem_min, tempo_acondicionamento_min } = req.body;
  const tempo_total = Number(tempo_producao_min || 0) + Number(tempo_embalagem_min || 0) + Number(tempo_acondicionamento_min || 0);
  DB.fichas_tecnicas.push(carimbarEmpresa(req, { ...req.body, id: nextId('fichas_tecnicas'), tempo_total_min: tempo_total, ativo: true }));
  saveDB();
  res.json({ sucesso: true });
});

// ===== ORDENS DE SERVIÇO =====
app.get('/api/ordens-servico', (req, res) => res.json({ ordens: daEmpresa(req, DB.ordens_servico || []).map(o => ({ ...o, codigo: o.codigo || ('OS-' + dataSP(o.created_at).replace(/-/g, '') + '-' + String(o.id).padStart(3, '0')), tipo: o.tipo || 'producao', ficha_nome: (daEmpresa(req, DB.fichas_tecnicas || []).find(f => Number(f.id) === Number(o.ficha_tecnica_id)) || {}).nome_sabor, responsavel_nome: (daEmpresa(req, DB.funcionarios || []).find(f => Number(f.id) === Number(o.responsavel_id)) || {}).nome })) }));
app.post('/api/ordens-servico/criar', (req, res) => {
  const codigo = 'OS-' + hoje().replace(/-/g, '') + '-' + String(daEmpresa(req, DB.ordens_servico || []).length + 1).padStart(3, '0');
  const tipo = String(req.body.tipo || 'producao').trim() || 'producao';
  const quantidade = Math.max(1, Number(req.body.quantidade || 1));
  const ficha_tecnica_id = req.body.ficha_tecnica_id ? Number(req.body.ficha_tecnica_id) : null;
  DB.ordens_servico.push(carimbarEmpresa(req, { ...req.body, id: nextId('ordens_servico'), codigo, tipo, quantidade, ficha_tecnica_id, status: 'pendente', solicitante_id: req.body.funcionario_id || 1, created_at: agora() }));
  saveDB();
  res.json({ sucesso: true, codigo });
});
app.post('/api/ordens-servico/delegar', (req, res) => {
  const os = daEmpresa(req, DB.ordens_servico || []).find(o => o.id == req.body.os_id);
  if (os) { os.responsavel_id = req.body.responsavel_id; os.status = 'em_andamento'; os.data_inicio = agora(); }
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/ordens-servico/concluir', (req, res) => {
  const os = daEmpresa(req, DB.ordens_servico || []).find(o => o.id == req.body.os_id);
  if (os) { os.status = 'concluida'; os.data_conclusao = agora(); os.tempo_gasto_real_min = req.body.tempo_gasto_real_min; }
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/ordens-servico/excluir', (req, res) => {
  const i = (DB.ordens_servico || []).findIndex(o => String(o.id) === String(req.body.os_id) && pertenceEmpresa(req, o));
  if (i < 0) return res.json({ erro: 'OS não encontrada' });
  if (DB.ordens_servico[i].status === 'concluida') return res.json({ erro: 'OS concluída não pode ser excluída.' });
  DB.ordens_servico.splice(i, 1);
  saveDB();
  res.json({ sucesso: true });
});

// ===== COMANDAS =====
// Total da comanda: o valor gravado, ou a soma dos itens quando o valor
// gravado é 0 (comandas criadas antes da correção do PDV).
function totalComandaServidor(c) { const t = Number(c && c.total || 0); if (t > 0) return t; return arred2(((c && c.itens) || []).reduce((s, i) => s + (Number(i.total || 0) || Number(i.preco || i.preco_unitario || 0) * Number(i.qtd || i.quantidade || 0)), 0)); }
app.get('/api/comandas', (req, res) => res.json({ comandas: daEmpresa(req, DB.comandas || []).map(c => ({ ...c, total: totalComandaServidor(c) })) }));
app.get('/api/comandas/abertas', (req, res) => res.json({ comandas: daEmpresa(req, DB.comandas || []).filter(c => c.status === 'ABERTA').map(c => ({ ...c, total: totalComandaServidor(c) })) }));
app.post('/api/comandas/criar', (req, res) => {
  const dados = corpoSemChaves(req.body);
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados, ['itens'])
    || validarTexto(dados, 'cliente_nome', 'Nome do cliente')
    || validarTexto(dados, 'garcom', 'Garçom')
    || validarTexto(dados, 'tipo', 'Tipo da comanda', { max: 30 })
    || validarTexto(dados, 'obs', 'Observação', { max: 500 });
  if (erro) return responderErro(res, 400, erro);
  // Corpo totalmente vazio abria comanda fantasma (2026-12-12). Comanda
  // individual/grupo sem mesa e sem nome continua valendo (fluxo da
  // tela) — o que não entra é pedido sem nenhuma identificação.
  const temMesa = dados.mesa !== null && dados.mesa !== undefined && String(dados.mesa).trim() !== '';
  if (!temMesa && !String(dados.cliente_nome || '').trim() && !String(dados.tipo || '').trim()) {
    return responderErro(res, 400, 'Informe a mesa, o nome do cliente ou o tipo da comanda para abrir a comanda.');
  }
  // Mesa é identificação livre ("Mesa 7", "Balcão 2", "Varanda"), mas
  // número absurdo/negativo não entra (diagnóstico: 99999 e -3 aceitos).
  let mesaNorm = '';
  if (dados.mesa !== null && dados.mesa !== undefined && String(dados.mesa).trim() !== '') {
    if (typeof dados.mesa !== 'string' && typeof dados.mesa !== 'number') return responderErro(res, 400, 'Mesa inválida — informe a mesa (ex.: Mesa 7).');
    const mesaTexto = String(dados.mesa).trim();
    if (mesaTexto.length > 60) return responderErro(res, 400, 'Mesa inválida — identificação muito longa (máximo de 60 caracteres).');
    const numeroMesa = mesaTexto.match(/-?\d+/);
    if (numeroMesa && (Number(numeroMesa[0]) < 1 || Number(numeroMesa[0]) > 999)) {
      return responderErro(res, 400, 'Mesa inválida — o número da mesa precisa estar entre 1 e 999.');
    }
    dados.mesa = mesaTexto;
    mesaNorm = mesaTexto.toLowerCase().replace(/\s+/g, ' ');
  }
  const repetido = idempotenciaBuscar(req, 'comandas');
  if (repetido) {
    const jaCriada = daEmpresa(req, DB.comandas || []).find(c => String(c.id) === String(repetido.id));
    if (jaCriada) return res.json({ sucesso: true, id: jaCriada.id, numero: jaCriada.numero, repetido: true });
  }
  // Uma comanda ABERTA por mesa: a segunda abertura (clique duplo, duas
  // telas, concorrência) recebe 409 com a comanda existente, em vez de
  // abrir outra. Escolha documentada: recusar, não devolver a existente
  // como sucesso, para o operador perceber que a mesa já está ocupada.
  if (mesaNorm) {
    const aberta = daEmpresa(req, DB.comandas || []).find(c =>
      c.status === 'ABERTA'
      && String(c.mesa || '').trim().toLowerCase().replace(/\s+/g, ' ') === mesaNorm
      && String(c.unidade_id || '') === String(dados.unidade_id || ''));
    if (aberta) return responderErro(res, 409, 'A mesa ' + dados.mesa + ' já tem a comanda ' + (aberta.numero || aberta.id) + ' aberta. Use a comanda existente ou feche/cancele antes de abrir outra.', { comanda_id: aberta.id, numero: aberta.numero });
  }
  const maiorNumero = daEmpresa(req, DB.comandas || []).reduce((m, c) => {
    const n = Number(String(c.numero || '').replace(/\D/g, ''));
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  const numero = 'CMD-' + String(maiorNumero + 1).padStart(4, '0');
  const nova = carimbarEmpresa(req, { ...dados, numero, id: nextId('comandas'), status: 'ABERTA', total: 0, entrada_at: agora() });
  DB.comandas.push(nova);
  idempotenciaRegistrar(req, 'comandas', 'comandas', nova.id);
  saveDB();
  res.json({ sucesso: true, id: nova.id, numero });
});
app.post('/api/comandas/cancelar', (req, res) => {
  const c = daEmpresa(req, DB.comandas || []).find(x => x && String(x.id) === String(req.body.comanda_id));
  if (!c) return res.json({ erro: 'Comanda não encontrada' });
  if (c.status === 'FECHADA') return res.json({ erro: 'Comanda já fechada.' });
  c.status = 'CANCELADA';
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/comandas/fechar', (req, res) => {
  // Fechar a comanda não é só mudar o status: cria o pedido de venda
  // (AGUARDANDO_CAIXA) com os itens da comanda. A venda só existe
  // depois da autenticação do caixa — aí baixa o estoque e lança no
  // caixa. Sem itens, a comanda precisa ir ao PDV primeiro.
  const cmd = daEmpresa(req, DB.comandas || []).find(c => c.id == req.body.comanda_id);
  if (!cmd) return res.status(404).json({ sucesso: false, erro: 'Comanda não encontrada.' });
  if (cmd.status === 'FECHADA') return res.json({ erro: 'Comanda já fechada.' });
  if (cmd.unidade_id && !podeOperarUnidade(req.usuario, cmd.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Comanda de outra unidade.' });
  const itens = (req.body.itens && req.body.itens.length ? req.body.itens : (cmd.itens || []));
  const total = Number(req.body.total || cmd.total || (itens || []).reduce((s, i) => s + Number(i.total || 0), 0));
  if (!itens.length || !(total > 0)) return res.status(400).json({ sucesso: false, erro: 'Comanda sem itens — envie ao PDV para incluir os itens antes de fechar.' });
  const unidadeId = Number(req.body.unidade_id || cmd.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  const caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de fechar a comanda.' });
  const r = criarPedidoFinanceiro({ tipo: 'VENDA', origem: 'comanda', unidade_id: unidadeId, cliente_nome: req.body.cliente_nome || cmd.cliente_nome || 'Comanda ' + (cmd.numero || cmd.id), itens, total, forma_pagamento: req.body.forma_pagamento || 'DINHEIRO', comanda_id: cmd.id, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  cmd.status = 'AGUARDANDO_CAIXA'; cmd.pedido_id = r.pedido.id;
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', mensagem: 'Comanda enviada ao caixa — pedido ' + r.pedido.codigo + ' aguardando autenticação.' });
});
app.get('/api/comandas/qr/:id', (req, res) => { const cmd = daEmpresa(req, DB.comandas || []).find(c => c.id == req.params.id); res.json({ qr: cmd ? 'QR-' + cmd.numero : null }); });

// ===== PEDIDOS SITE / IFOOD =====
app.post('/api/site/pedidos/listar', (req, res) => {
  if (!adminERP(req)) return res.status(403).json({ erro: 'Confirme sua senha de administrador para consultar pedidos.' });
  res.json({ pedidos: daEmpresa(req, DB.pedidos_site || []) });
});
app.post('/api/site/pedido/status', async (req, res) => {
  // A entrega/recebimento do pedido do site passa pela autenticação
  // do caixa de plantão (matrícula + senha), não só do ADM.
  let autorizado = adminERP(req);
  let caixaAuth = null;
  if (!autorizado) { caixaAuth = await autenticarCaixa(req); autorizado = !!caixaAuth; }
  if (!autorizado) return res.status(403).json({ sucesso: false, erro: 'Confirme sua senha de administrador ou a senha do caixa de plantão para alterar o pedido.' });
  const p = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(x => x.id == req.body.pedido_id);
  if (!p) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  const status = String(req.body.status || '');
  if (!['SOLICITADO','AGUARDANDO_PDV','AGUARDANDO_ENTREGA','EM_ENTREGA','ENTREGUE','RETIRADO','CONCLUIDO','CANCELADO'].includes(status)) return res.status(400).json({ sucesso: false, erro: 'Status inválido.' });
  if (String(p.status || '') === 'CONCLUIDO') return res.status(409).json({ sucesso: false, erro: 'Pedido com pagamento confirmado não pode mudar de status.' });
  if (String(p.status || '') === 'CANCELADO') return res.status(409).json({ sucesso: false, erro: 'Pedido cancelado não pode mudar de status.' });
  if (status === 'CONCLUIDO') return res.status(400).json({ sucesso: false, erro: 'O pagamento só é confirmado pelo PDV quando o comprovante de entrega chega (botão Confirmar pagamento).' });
  if (status === 'AGUARDANDO_PDV') return res.status(400).json({ sucesso: false, erro: 'Use o botão Encaminhar ao PDV na tela de pedidos.' });
  if (status === 'AGUARDANDO_ENTREGA') return res.status(400).json({ sucesso: false, erro: 'O pedido só vai para entrega depois que o caixa autentica (tela do caixa).' });
  if (status === 'SOLICITADO') return res.status(409).json({ sucesso: false, erro: 'Pedido não pode voltar para solicitado.' });
  if (status === 'ENTREGUE' && String(p.tipo_entrega || '') === 'retirada') return res.status(400).json({ sucesso: false, erro: 'Retirada usa o status Retirado no balcão, não Entregue.' });
  if (status === 'RETIRADO' && String(p.tipo_entrega || '') !== 'retirada') return res.status(400).json({ sucesso: false, erro: 'Só o pedido de retirada usa o status Retirado no balcão.' });
  if ((status === 'ENTREGUE' || status === 'RETIRADO') && !p.venda_id) {
    if (req.body.forma_pagamento) p.forma_pagamento = req.body.forma_pagamento;
    const resultado = registrarEntregaPedidoSite(p, { tipo: req.body.comprovante_tipo || 'sistema', ref: req.body.comprovante_ref || '' });
    if (!resultado.sucesso) return res.status(409).json(resultado);
  }
  if (status === 'CANCELADO') {
    if (p.entrega_id) {
      const entrega = daEmpresa(req, DB.logistica || []).find(l => l.id == p.entrega_id);
      if (entrega) entrega.status = 'CANCELADO';
    }
    p.status = 'CANCELADO';
    registrarPassoPedidoSite(p, 'CANCELADO', 'Cancelado');
  } else if (status === 'EM_ENTREGA') {
    if (String(p.status || '') !== 'AGUARDANDO_ENTREGA') return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(p.status) + ' — só sai para entrega depois de liberado pelo caixa.' });
    p.status = 'EM_ENTREGA';
    registrarPassoPedidoSite(p, 'EM_ENTREGA', 'Saiu para entrega');
    if (p.entrega_id) {
      const entrega = daEmpresa(req, DB.logistica || []).find(l => l.id == p.entrega_id);
      if (entrega) entrega.status = 'EM_TRANSITO';
    }
  }
  saveDB();
  res.json({ sucesso: true, venda_id: p.venda_id || null, entrega_id: p.entrega_id || null });
});

// ===== PIPELINE DO PEDIDO DO SITE =====
// Site -> Financeiro -> PDV -> Entrega -> comprovante -> PDV confirma o pagamento.
// Lista do pipeline (Financeiro, caixa e logística): módulo 'pedidos-site'.
app.get('/api/site/pedido/lista', async (req, res) => {
  let lista = [...daEmpresa(req, DB.site_pedidos || DB.pedidos_site || [])].sort((a, b) => String(b.created_at || b.data || '').localeCompare(String(a.created_at || a.data || '')));
  if (req.query.status) lista = lista.filter(p => String(p.status || '') === String(req.query.status));
  if (req.query.tipo_entrega) lista = lista.filter(p => String(p.tipo_entrega || '') === String(req.query.tipo_entrega));
  if (req.usuario) {
    const visiveisPedidos = unidadesVisiveisDoUsuario(req.usuario);
    if (visiveisPedidos !== null) lista = lista.filter(p => visiveisPedidos.includes(Number(p.unidade_id || 1)));
  }
  res.json({ pedidos: lista.slice(0, 200) });
});

// Consulta pública do pedido pelo cliente: NR + telefone. Sem login e
// sem expor pedidos de outros clientes (o telefone tem que conferir).
app.get('/api/site/pedido/consultar', (req, res) => {
  const numero = String(req.query.numero || '').trim().toUpperCase();
  const telefoneDigitos = String(req.query.telefone || '').replace(/\D/g, '');
  if (!numero || telefoneDigitos.length < 10) return res.status(400).json({ sucesso: false, erro: 'Informe o número do pedido e o telefone.' });
  const pedido = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.numero || p.codigo || '').trim().toUpperCase() === numero);
  const naoEncontrado = { sucesso: false, erro: 'Pedido não encontrado — confira o número e o telefone.' };
  if (!pedido) return res.status(404).json(naoEncontrado);
  if (String(pedido.telefone || '').replace(/\D/g, '') !== telefoneDigitos) return res.status(404).json(naoEncontrado);
  res.json({ sucesso: true, pedido: {
    numero: pedido.numero || pedido.codigo || null, status: pedido.status, status_rotulo: rotuloStatusPedidoSite(pedido.status),
    tipo_entrega: pedido.tipo_entrega, data_encomenda: pedido.data_encomenda || null,
    cliente_nome: pedido.cliente_nome, total: Number(pedido.total || 0),
    itens: (pedido.itens || []).map(i => ({ nome: i.nome, quantidade: i.quantidade, total: Number(i.total || 0) })),
    comprovante: pedido.comprovante_tipo ? { tipo: pedido.comprovante_tipo, ref: pedido.comprovante_ref || null, em: pedido.comprovante_em || null } : null,
    linha_tempo: linhaTempoPedidoSite(pedido)
  } });
});

// Financeiro encaminha o pedido do site ao PDV para receber.
app.post('/api/site/pedido/encaminhar-pdv', verificarEstado, (req, res) => {
  const pedido = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.id) === String(req.body.pedido_id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  if (String(pedido.status || '') !== 'SOLICITADO') return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(pedido.status) + ' — só o pedido solicitado vai para o PDV.' });
  if (pedido.unidade_id && !podeOperarUnidade(req.usuario, pedido.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Pedido de outra unidade.' });
  const unidadeId = Number(pedido.unidade_id || 1);
  const caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de encaminhar.' });
  const r = criarPedidoFinanceiro({ tipo: 'VENDA_SITE', origem: 'site', unidade_id: unidadeId, cliente_nome: pedido.cliente_nome, pedido_site_id: pedido.id, itens: pedido.itens || [], total: Number(pedido.total || 0), forma_pagamento: pedido.forma_pagamento || 'A_COMBINAR', meio_pagamento: meioPagamentoDe(pedido.forma_pagamento || 'A_COMBINAR'), caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  pedido.status = 'AGUARDANDO_PDV';
  pedido.pedido_financeiro_id = r.pedido.id;
  registrarPassoPedidoSite(pedido, 'AGUARDANDO_PDV', 'No Financeiro');
  saveDB();
  res.json({ sucesso: true, pedido_financeiro_id: r.pedido.id, codigo: r.pedido.codigo, numero: pedido.numero, status: 'AGUARDANDO_PDV', mensagem: 'Pedido ' + (pedido.numero || ('#' + pedido.id)) + ' encaminhado ao PDV — aguardando o caixa.' });
});

// Setor de entrega: saiu para entrega.
app.post('/api/site/pedido/entrega/sair', verificarEstado, (req, res) => {
  const pedido = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.id) === String(req.body.pedido_id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  if (String(pedido.tipo_entrega || '') === 'retirada') return res.status(409).json({ sucesso: false, erro: 'Retirada não sai para entrega — confirme a retirada no balcão.' });
  if (String(pedido.status || '') !== 'AGUARDANDO_ENTREGA') return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(pedido.status) + ' — só sai para entrega depois de liberado pelo caixa.' });
  pedido.status = 'EM_ENTREGA';
  registrarPassoPedidoSite(pedido, 'EM_ENTREGA', 'Saiu para entrega');
  const entrega = daEmpresa(req, DB.logistica || []).find(l => l.id == pedido.entrega_id);
  if (entrega) entrega.status = 'EM_TRANSITO';
  saveDB();
  res.json({ sucesso: true, numero: pedido.numero, status: 'EM_ENTREGA', mensagem: 'Pedido ' + (pedido.numero || ('#' + pedido.id)) + ' saiu para entrega.' });
});

// Entrega concluída (ou retirada no balcão): baixa o estoque e registra
// o comprovante de entrega — enviado pelo sistema ou físico.
app.post('/api/site/pedido/entrega/entregue', verificarEstado, (req, res) => {
  const pedido = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.id) === String(req.body.pedido_id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  const ehRetirada = String(pedido.tipo_entrega || '') === 'retirada';
  const esperado = ehRetirada ? 'AGUARDANDO_ENTREGA' : 'EM_ENTREGA';
  if (String(pedido.status || '') !== esperado) return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(pedido.status) + ' — ' + (ehRetirada ? 'a retirada só pode ser confirmada depois de liberada pelo caixa.' : 'a entrega só pode ser concluída depois de sair para entrega.') });
  const resultado = registrarEntregaPedidoSite(pedido, { tipo: req.body.comprovante_tipo || 'sistema', ref: req.body.comprovante_ref || '' });
  if (!resultado.sucesso) return res.status(409).json(resultado);
  saveDB();
  res.json({ sucesso: true, numero: pedido.numero, status: pedido.status, comprovante_tipo: pedido.comprovante_tipo, mensagem: (ehRetirada ? 'Retirada' : 'Entrega') + ' do pedido ' + (pedido.numero || ('#' + pedido.id)) + ' registrada — estoque baixado, aguardando o PDV confirmar o pagamento.' });
});

// PDV confirma o pagamento/recebimento quando recebe o comprovante de
// entrega. Só aqui nasce a venda CONCLUÍDA e o recebimento entra no caixa.
app.post('/api/site/pedido/confirmar-pagamento', verificarEstado, async (req, res) => {
  const caixaAuth = await autenticarCaixa(req);
  if (!caixaAuth) return res.status(401).json({ sucesso: false, erro: 'Matrícula ou senha do caixa inválida — só o caixa de plantão confirma o pagamento.' });
  const pedido = daEmpresa(req, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.id) === String(req.body.pedido_id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  if (!['ENTREGUE', 'RETIRADO'].includes(String(pedido.status || ''))) return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(pedido.status) + ' — o pagamento só é confirmado depois da entrega/retirada com comprovante.' });
  if (!pedido.comprovante_tipo) return res.status(409).json({ sucesso: false, erro: 'Sem comprovante de entrega registrado — o pagamento só é confirmado quando o comprovante chega ao PDV.' });
  if (pedido.venda_id) return res.json({ sucesso: true, ja_confirmado: true, venda_id: pedido.venda_id, mensagem: 'Pagamento já confirmado.' });
  const meio = meioPagamentoDe(req.body.forma_pagamento || req.body.meio_pagamento || pedido.forma_pagamento || 'DINHEIRO');
  const resultado = faturarPedidoSite(pedido, null, meio, caixaAuth.nome || caixaAuth.matricula);
  if (!resultado.sucesso) return res.status(409).json(resultado);
  saveDB();
  res.json({ sucesso: true, numero: pedido.numero, venda_id: resultado.venda_id, status: 'CONCLUIDO', mensagem: 'Pagamento do pedido ' + (pedido.numero || ('#' + pedido.id)) + ' confirmado — venda registrada no caixa.' });
});

// ===== EVENTOS =====
app.get('/api/eventos', (req, res) => res.json({ eventos: daEmpresa(req, DB.eventos || []) }));
app.post('/api/eventos/salvar', (req, res) => { DB.eventos.push(carimbarEmpresa(req, { ...req.body, id: nextId('eventos'), status: 'orcamento', created_at: agora() })); saveDB(); res.json({ sucesso: true }); });

// ===== ESTOQUE / WMS =====
app.get('/api/wms/estoque', (req, res) => {
  // Visão total + por unidade, já filtrada: a filial só recebe a própria unidade.
  const linhas = filtrarEstoquePorUsuario(daEmpresa(req, DB.estoque || []), req.usuario).map(e => ({ ...e, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === e.unidade_id) || {}).nome, valor_total: Number(e.qty || 0) * Number(e.valor_unitario || 0) }));
  const resumo = resumoEstoque(linhas);
  res.json({ estoque: linhas, total: resumo.total, por_unidade: resumo.por_unidade, unidades: unidadesVisiveisEstoque(req.usuario).map(u => ({ id: u.id, nome: u.nome, tipo: u.tipo })) });
});
app.post('/api/wms/entrada', (req, res) => {
  const unidadeId = unidadeEstoqueEfetiva(req);
  let est = daEmpresa(req, DB.estoque || []).find(e => e.sku === req.body.sku && e.unidade_id == unidadeId);
  if (!est) { est = { ...req.body, id: nextId('estoque'), unidade_id: unidadeId, qty: 0 }; DB.estoque.push(carimbarEmpresa(req, est)); }
  est.qty = Number(est.qty) + Number(req.body.qty);
  est.valor_unitario = req.body.valor_unitario || est.valor_unitario;
  DB.mov_estoque.push(carimbarEmpresa(req, { ...req.body, tipo: 'ENTRADA', id: nextId('mov_estoque'), unidade_id: unidadeId, created_at: agora() }));
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/wms/saida', (req, res) => {
  const unidadeId = unidadeEstoqueEfetiva(req);
  const est = daEmpresa(req, DB.estoque || []).find(e => e.sku === req.body.sku && e.unidade_id == unidadeId);
  if (est) est.qty = Math.max(0, Number(est.qty) - Number(req.body.qty));
  DB.mov_estoque.push(carimbarEmpresa(req, { ...req.body, tipo: 'SAIDA', id: nextId('mov_estoque'), unidade_id: unidadeId, created_at: agora() }));
  saveDB();
  res.json({ sucesso: true });
});
app.get('/api/wms/movimentos', (req, res) => res.json({ movimentos: filtrarEstoquePorUsuario(DB.mov_estoque || [], req.usuario).map(m => ({ ...m, unidade_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === m.unidade_id) || {}).nome })).slice(-100).reverse() }));

// ===== REMESSAS =====
app.get('/api/remessas', (req, res) => res.json({ remessas: daEmpresa(req, DB.remessas || []).map(r => ({ ...r, origem_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === r.origem_unidade_id) || {}).nome, destino_nome: (daEmpresa(req, DB.unidades || []).find(u => u.id === r.destino_unidade_id) || {}).nome })) }));
// ===== REMESSAS =====
// Código sequencial por dia a partir do MAIOR sufixo já usado no dia
// (não do tamanho da lista: excluir uma remessa não pode repetir código).
// multinegócio: código sequencial continua global nesta fase (por empresa é fase posterior)
function proximoCodigoRemessa(){
  const hojeNum = hoje().replace(/-/g, '');
  const prefixo = 'REM-' + hojeNum + '-';
  let maior = 0;
  for (const r of (DB.remessas || [])){
    const c = String(r.codigo || '');
    if (c.indexOf(prefixo) === 0){
      const n = Number(c.slice(prefixo.length));
      if (Number.isFinite(n) && n > maior) maior = n;
    }
  }
  return prefixo + String(maior + 1).padStart(3, '0');
}
// Entrada de estoque na filial ao receber a remessa: soma a quantidade
// na linha da unidade de destino (cria a linha se não existir) e
// registra o movimento. A filial só vende o que tem no próprio estoque,
// então a remessa é o jeito de o estoque chegar até ela.
function entrarEstoqueRemessa(itens, unidadeId, motivo){
  const u = Number(unidadeId);
  for (const it of (itens || [])){
    const n = normItem(it);
    if (!n.produto_id || !(n.qty > 0)) continue;
    const produto = daEmpresa(empresaDaUnidade(unidadeId), DB.produtos || []).find(p => String(p.id) === String(n.produto_id)) || {};
    let est = daEmpresa(empresaDaUnidade(unidadeId), DB.estoque || []).find(e => e && String(e.produto_id) === String(n.produto_id) && Number(e.unidade_id) === u);
    if (!est){
      est = { id: nextId('estoque'), unidade_id: u, produto_id: n.produto_id, produto_nome: n.nome || produto.nome || '', sku: produto.sku || '', qty: 0, valor_unitario: Number(produto.preco_venda || produto.custo || 0) };
      DB.estoque.push(carimbarEmpresa(empresaDaUnidade(unidadeId), est));
    }
    est.qty = Number(est.qty || 0) + n.qty;
    registrarMovimento('ENTRADA', est, n.qty, motivo);
  }
}
app.post('/api/remessas/criar', (req, res) => {
  const b = req.body || {};
  const tipo = String(b.tipo || '').toLowerCase();
  if (!['produtos', 'malote', 'valores', 'misto'].includes(tipo)) return res.status(400).json({ sucesso: false, erro: 'Tipo da remessa inválido — escolha produtos, malote, valores ou misto.' });
  const destino = daEmpresa(req, DB.unidades || []).find(u => String(u.id) === String(b.destino_unidade_id));
  if (!destino) return res.status(400).json({ sucesso: false, erro: 'Destino inválido — escolha a filial.' });
  if (Number(destino.id) === 1) return res.status(400).json({ sucesso: false, erro: 'A remessa sai da matriz — o destino tem que ser uma filial.' });
  const valorMalote = Math.max(0, Number(b.valor_malote ?? b.valor ?? 0) || 0);
  if ((tipo === 'malote' || tipo === 'valores') && !(valorMalote > 0)) return res.status(400).json({ sucesso: false, erro: 'Informe o valor do malote (maior que zero).' });
  const itens = Array.isArray(b.itens) ? b.itens.map(it => { const n = normItem(it); return { produto_id: n.produto_id, quantidade: n.qty, nome: n.nome || '' }; }) : [];
  if ((tipo === 'produtos' || tipo === 'misto') && !itens.length) return res.status(400).json({ sucesso: false, erro: 'Informe ao menos um item (produto e quantidade).' });
  for (const it of itens){
    if (!it.produto_id || !(it.quantidade > 0)) return res.status(400).json({ sucesso: false, erro: 'Item inválido — todo item precisa de produto e quantidade maior que zero.' });
    if (!daEmpresa(req, DB.produtos || []).some(p => String(p.id) === String(it.produto_id))) return res.status(400).json({ sucesso: false, erro: 'Produto ' + it.produto_id + ' não encontrado no cadastro.' });
  }
  const codigo = proximoCodigoRemessa();
  // A remessa sai do estoque da MATRIZ na hora do envio: se não houver
  // estoque suficiente, nada é criado (a remessa não nasce sem lastro).
  if (itens.length){
    const baixa = baixarEstoqueItens(itens, 1, 'remessa ' + codigo);
    if (!baixa.ok) return res.status(409).json({ sucesso: false, erro: erroFaltaEstoque(baixa, 1) });
  }
  const u = req.usuario || {};
  const rem = { id: nextId('remessas'), codigo, origem_unidade_id: 1, destino_unidade_id: Number(destino.id), tipo, itens, valor: valorMalote, valor_malote: valorMalote, observacao: String(b.observacao || '').slice(0, 500), status: 'enviada', data_envio: agora(), responsavel_envio_id: u.matricula || u.id || '', responsavel_envio_nome: u.nome || '', estoque_baixado: itens.length > 0, estoque_recebido: false };
  DB.remessas.push(carimbarEmpresa(req, rem));
  saveDB();
  res.json({ sucesso: true, codigo });
});
app.post('/api/remessas/receber', (req, res) => {
  const codigo = String(req.body?.codigo || '').trim();
  const rem = daEmpresa(req, DB.remessas || []).find(r => String(r.codigo) === codigo);
  if (!rem) return res.status(404).json({ sucesso: false, erro: 'Remessa ' + (codigo || '(sem código)') + ' não encontrada.' });
  if (String(rem.status) === 'recebida') return res.status(409).json({ sucesso: false, erro: 'Remessa ' + codigo + ' já foi recebida em ' + String(rem.data_recebimento || '').slice(0, 16).replace('T', ' ') + ' — o estoque já entrou na filial.' });
  const assinatura = String(req.body?.assinatura_recebedor || '').trim();
  if (!assinatura) return res.status(400).json({ sucesso: false, erro: 'Informe a assinatura de quem recebeu na filial.' });
  // A conferência com assinatura entra o estoque na FILIAL de destino.
  if (Array.isArray(rem.itens) && rem.itens.length) entrarEstoqueRemessa(rem.itens, rem.destino_unidade_id, 'remessa ' + codigo + ' recebida');
  const u = req.usuario || {};
  rem.status = 'recebida'; rem.data_recebimento = agora(); rem.assinatura_recebedor = assinatura;
  rem.responsavel_recebimento_id = u.matricula || u.id || '';
  rem.responsavel_recebimento_nome = u.nome || '';
  rem.estoque_recebido = true;
  saveDB();
  res.json({ sucesso: true, codigo });
});

// ===== CONTAS =====
app.get('/api/contas', (req, res) => res.json({ contas: comVersaoRegistro(req, 'contas', daEmpresa(req, DB.contas || [])) }));
app.post('/api/contabilidade/conta/criar', (req, res) => {
  const dados = corpoSemChaves(req.body);
  const tipoNorm = String(dados.tipo || '').trim().toUpperCase();
  if (!['PAGAR', 'RECEBER'].includes(tipoNorm)) {
    return responderErro(res, 400, 'Tipo da conta inválido — informe PAGAR (a pagar) ou RECEBER (a receber).');
  }
  dados.tipo = tipoNorm;
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados)
    || validarTexto(dados, 'descricao', 'Descrição da conta', { obrigatorio: true })
    || validarTexto(dados, 'pessoa', 'Pessoa/fornecedor da conta')
    || validarTexto(dados, 'categoria', 'Categoria', { max: 80 })
    || validarNumero(dados, 'valor', 'Valor da conta', { obrigatorio: true, maiorQue: 0, max: VALOR_MAX })
    || validarData(dados, 'vencimento', 'Vencimento da conta');
  if (erro) return responderErro(res, 400, erro);
  const repetido = idempotenciaBuscar(req, 'contas');
  if (repetido) {
    const jaCriada = daEmpresa(req, DB.contas || []).find(c => String(c.id) === String(repetido.id));
    if (jaCriada) return res.json({ sucesso: true, id: jaCriada.id, versao_registro: versaoAtualRegistro(req, 'contas', jaCriada.id), repetido: true });
  }
  const nova = carimbarEmpresa(req, { ...dados, id: nextId('contas'), status: 'ABERTO' });
  DB.contas.push(nova);
  idempotenciaRegistrar(req, 'contas', 'contas', nova.id);
  saveDB();
  res.json({ sucesso: true, id: nova.id, versao_registro: 1 });
});
app.post('/api/contabilidade/conta/pagar', (req, res) => {
  // Pré-lançamento: a conta não baixa direto — vira um pedido para o
  // caixa escolhido (AGUARDANDO_CAIXA). O caixa recebe o boleto e
  // paga (ou confere o dinheiro e dá OK no recebimento); feito o
  // pagamento, a solicitação no Financeiro avança e o caixa é
  // debitado/creditado. Pix/cartão/transferência vão para a conta
  // bancária (não somam no saldo do caixa) e ficam para conciliar.
  const c = daEmpresa(req, DB.contas || []).find(x => x.id == req.body.conta_id);
  if (!c) return res.status(404).json({ sucesso: false, erro: 'Conta não encontrada.' });
  if (['PAGO','RECEBIDO'].includes(String(c.status||'').toUpperCase())) return res.status(409).json({ sucesso: false, erro: 'Conta já baixada.' });
  if (!conferirVersaoRegistro(req, res, 'contas', c)) return;
  const tipo = String(c.tipo || req.body.tipo || 'PAGAR').toUpperCase();
  const ehPagar = tipo !== 'RECEBER';
  if (c.unidade_id && !podeOperarUnidade(req.usuario, c.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Conta de outra unidade.' });
  const unidadeId = Number(req.body.unidade_id || c.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  let caixa = null;
  if (req.body.caixa_id) caixa = daEmpresa(req, DB.caixas || []).find(x => String(x.id) === String(req.body.caixa_id) && x.status === 'aberto') || null;
  if (!caixa) caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de enviar a conta.' });
  const meio = meioPagamentoDe(req.body.forma_pagamento || req.body.meio_pagamento || c.forma_pagamento || 'DINHEIRO');
  const conf = confirmarPagamentoBanco(meio, req.body);
  const r = criarPedidoFinanceiro({ tipo: ehPagar ? 'CONTA_PAGAR' : 'CONTA_RECEBER', origem: 'financeiro', unidade_id: unidadeId, cliente_nome: c.cliente_nome || c.fornecedor_nome || null, conta_id: c.id, boleto_id: req.body.boleto_id || c.boleto_id || null, total: Number(c.valor||0), forma_pagamento: meio, meio_pagamento: meio, comprovante_tipo: req.body.comprovante_tipo || c.comprovante_tipo || null, comprovante_ref: req.body.comprovante_ref || c.comprovante_ref || null, despesa_eventual: !!req.body.despesa_eventual, justificativa: req.body.justificativa || null, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  c.status = 'AGUARDANDO_CAIXA'; c.pedido_id = r.pedido.id; c.caixa_id = caixa.id;
  const versaoConta = avancarVersaoRegistro(req, 'contas', c.id);
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', versao_registro: versaoConta, confirmacao: conf.modo, mensagem: 'Pré-lançamento ' + r.pedido.codigo + ' enviado ao caixa ' + (caixa.nome || caixa.id) + ' — aguardando autenticação do caixa.' });
});

app.post('/api/contabilidade/conta/cancelar', (req, res) => {
  // Cancela conta ainda aberta (lançamento errado/teste): sai dos
  // abertos/vencidos e do resumo da ponte, sem apagar o registro.
  // Conta já baixada ou aguardando caixa não cancela por aqui.
  const c = daEmpresa(req, DB.contas || []).find(x => x.id == req.body.conta_id);
  if (!c) return res.status(404).json({ sucesso: false, erro: 'Conta não encontrada.' });
  const statusAtual = String(c.status || '').trim().toUpperCase();
  if (statusAtual === 'CANCELADO') return res.status(409).json({ sucesso: false, erro: 'Conta já cancelada.' });
  if (['PAGO', 'RECEBIDO', 'AGUARDANDO_CAIXA'].includes(statusAtual)) {
    return res.status(409).json({ sucesso: false, erro: 'Conta já baixada ou aguardando caixa não pode ser cancelada.' });
  }
  if (!conferirVersaoRegistro(req, res, 'contas', c)) return;
  if (c.unidade_id && !podeOperarUnidade(req.usuario, c.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Conta de outra unidade.' });
  c.status = 'CANCELADO';
  c.cancelado_em = agora();
  c.cancelado_por = (req.usuario && (req.usuario.matricula || req.usuario.nome)) || null;
  c.cancelamento_motivo = String(req.body.motivo || '').slice(0, 200) || null;
  const versaoConta = avancarVersaoRegistro(req, 'contas', c.id);
  saveDB();
  res.json({ sucesso: true, status: 'CANCELADO', versao_registro: versaoConta });
});

// ===== TESOURARIA =====
app.get('/api/tesouraria/status', (req, res) => {
  // Só a tesouraria, os caixas e os movimentos das unidades que o usuário
  // pode ver (antes a tesouraria e o saldo eram os da primeira unidade
  // do dia, qualquer que fosse o usuário).
  const visiveisTes = unidadesVisiveisDoUsuario(req.usuario);
  const veUnidade = id => visiveisTes === null || visiveisTes.includes(Number(id));
  const tes = daEmpresa(req, DB.tesouraria || []).find(t => diaDe(t.data) === hoje() && veUnidade(t.unidade_id || 1));
  const aberta = tes && tes.status === 'aberta';
  const caixasAbertos = daEmpresa(req, DB.caixas || []).filter(c => c.status === 'aberto' && veUnidade(c.unidade_id));
  const movs = daEmpresa(req, DB.mov_caixa || []).filter(m => veUnidade(m.unidade_id)).slice(-20).reverse();
  res.json({ tesouraria_aberta: aberta, saldo_atual: tes ? tes.saldo_atual : 0, versao_registro: tes ? versaoAtualRegistro(req, 'tesouraria', tes.id) : null, caixas_abertos: comVersaoRegistro(req, 'caixas', caixasAbertos), movimentos: movs });
});
app.post('/api/tesouraria/abrir', (req, res) => {
  // Unidade obrigatória: a do usuário, uma das filiais liberadas para ele,
  // ou qualquer uma (matriz/admin).
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 0);
  if (!Number.isFinite(unidadeId) || unidadeId <= 0) return res.status(400).json({ sucesso: false, erro: 'Informe a unidade da tesouraria.' });
  if (!podeOperarUnidade(req.usuario, unidadeId)) {
    return res.status(403).json({ sucesso: false, erro: 'Você só pode abrir a tesouraria da sua unidade.' });
  }
  // Busca sem filtro de empresa: a unidade pertence a uma empresa só e o
  // unique do banco é (unidade_id, data) — linha antiga com empresa_id
  // errado/ausente (pré-multinegócio) precisa ser reaproveitada, senão a
  // linha nova viola a constraint. Ao reaproveitar, corrige a empresa.
  const tesHojeUnidade = (DB.tesouraria || []).find(t => diaDe(t.data) === hoje() && Number(t.unidade_id || 1) === unidadeId);
  if (tesHojeUnidade && !conferirVersaoRegistro(req, res, 'tesouraria', tesHojeUnidade)) return;
  if (tesHojeUnidade && tesHojeUnidade.status === 'aberta') return res.status(409).json({ sucesso: false, erro: 'Tesouraria já aberta hoje nesta unidade. O saldo atual foi preservado.' });
  if (tesHojeUnidade) {
    // Reabertura no mesmo dia: reaproveita a linha do dia (o banco tem
    // unique unidade+data; linha nova violava a constraint e a gravação
    // falhava — antes em silêncio, agora visível). Saldo preservado.
    tesHojeUnidade.data = hoje();
    tesHojeUnidade.empresa_id = empresaIdDe(req);
    tesHojeUnidade.status = 'aberta';
    tesHojeUnidade.aberta_por = (req.usuario && req.usuario.id) || req.body.funcionario_id || 1;
    tesHojeUnidade.aberta_em = agora();
  } else {
    DB.tesouraria.push(carimbarEmpresa(req, { id: nextId('tesouraria'), data: hoje(), status: 'aberta', saldo_inicial: 0, saldo_atual: 0, aberta_por: (req.usuario && req.usuario.id) || req.body.funcionario_id || 1, aberta_em: agora(), unidade_id: unidadeId }));
  }
  const tesAbertaAgora = (DB.tesouraria || []).find(t => diaDe(t.data) === hoje() && Number(t.unidade_id || 1) === unidadeId);
  const versaoTesAberta = tesAbertaAgora ? avancarVersaoRegistro(req, 'tesouraria', tesAbertaAgora.id) : null;
  saveDB();
  res.json({ sucesso: true, versao_registro: versaoTesAberta });
});
app.post('/api/tesouraria/fechar', (req, res) => {
  const caixasAbertos = daEmpresa(req, DB.caixas || []).filter(c => c.status === 'aberto');
  if (caixasAbertos.length) return res.json({ erro: 'Existem ' + caixasAbertos.length + ' caixa(s) aberto(s). Feche todos primeiro.' });
  // Prefere a tesouraria aberta de hoje (pode ter sido reaberta após um
  // fechamento); só recusa quando a de hoje existe e já está fechada.
  const tesHoje = daEmpresa(req, DB.tesouraria || []).filter(t => diaDe(t.data) === hoje());
  const tes = tesHoje.find(t => t.status === 'aberta') || tesHoje[0];
  if (!tes) return res.json({ erro: 'Nenhuma tesouraria aberta hoje.' });
  if (!conferirVersaoRegistro(req, res, 'tesouraria', tes)) return;
  if (tes.status !== 'aberta') return res.status(409).json({ sucesso: false, erro: 'A tesouraria de hoje já está fechada. Nenhum novo fechamento foi registrado.' });
  if (!DB.relatorios_diarios) return res.status(500).json({ sucesso: false, erro: 'Tabela relatorios_diarios não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' });
  // Relatório diário: totais de entradas/saídas por origem e tipo,
  // saldo inicial/final e a lista de movimentos com data, número,
  // valor e horário. Posição contábil do dia (caixa, bancos, receitas,
  // CMV) e lançamentos em partidas dobradas, conciliados.
  const dataStr = hoje();
  const unidadeId = Number(tes.unidade_id || 1);
  const apuracao = apurarDiaCaixa(unidadeId, null, dataStr);
  const movsDia = apuracao.movimentos;
  const porOrigem = {};
  for (const m of movsDia){ const o = String(m.origem||'caixa'); porOrigem[o] = porOrigem[o] || { creditos: 0, debitos: 0 }; if (m.natureza === 'CREDITO') porOrigem[o].creditos = arred2(porOrigem[o].creditos + Number(m.valor||0)); else porOrigem[o].debitos = arred2(porOrigem[o].debitos + Number(m.valor||0)); }
  const posicao = posicaoContabilDoDia(unidadeId, dataStr, movsDia);
  const lanc = gerarLancamentosFechamento(unidadeId, dataStr, movsDia);
  const relatorioAnterior = daEmpresa(req, DB.relatorios_diarios || []).filter(r => r && Number(r.unidade_id||1) === unidadeId && String(r.data||'') < dataStr).sort((a,b) => String(b.data||'').localeCompare(String(a.data||'')))[0];
  const saldoInicial = relatorioAnterior ? Number(relatorioAnterior.saldo_final||0) : 0;
  const saldoFinal = arred2(Number(tes.saldo_atual||0));
  const relatorio = {
    id: nextId('relatorios_diarios'), unidade_id: unidadeId, data: dataStr, tesouraria_id: tes.id,
    totais: { entradas: apuracao.creditos, saidas: apuracao.debitos, saldo: apuracao.saldo, por_tipo: apuracao.porTipo, por_origem: porOrigem, fechamentos_caixa: arred2(daEmpresa(req, DB.mov_caixa || []).filter(m => m && String(m.tipo||'') === 'FECHAMENTO_CAIXA' && dataSP(m.created_at) === dataStr).reduce((s,m) => s + Number(m.valor||0), 0)) },
    saldo_inicial: saldoInicial, saldo_final: saldoFinal,
    posicao_contabil: posicao,
    criado_em: agora()
  };
  const relatorioHoje = (DB.relatorios_diarios || []).find(r => r && Number(r.unidade_id || 1) === unidadeId && String(r.data || '') === dataStr);
  if (relatorioHoje) Object.assign(relatorioHoje, relatorio, { id: relatorioHoje.id });
  else DB.relatorios_diarios.push(carimbarEmpresa(req, relatorio));
  // Marca os movimentos do dia como conciliados e a tesouraria como fechada.
  for (const m of movsDia) m.conciliado = true;
  tes.status = 'fechada'; tes.fechada_por = req.body.funcionario_id || 1; tes.fechada_em = agora();
  tes.saldo_final = saldoFinal;
  saveDB();
  res.json({ sucesso: true, mensagem: 'Tesouraria fechada! Dia encerrado.', versao_registro: avancarVersaoRegistro(req, 'tesouraria', tes.id), relatorio: { id: relatorio.id, data: dataStr, totais: relatorio.totais, saldo_inicial: saldoInicial, saldo_final: saldoFinal, posicao_contabil: posicao, lancamentos_gerados: lanc.criados.length, movimentos: movsDia.map(m => ({ id: m.id, data: dataSP(m.created_at), horario: horaSegSP(m.created_at), numero: m.id, valor: m.valor, tipo: m.tipo, natureza: m.natureza, descricao: m.descricao })) }, aviso: lanc.aviso || null });
});

// ===== NOTAS FISCAIS =====
app.get('/api/nf/lista', (req, res) => res.json({ notas: daEmpresa(req, DB.notas_fiscais || []) }));
function calcularImposto(valorBruto, regime) {
  const aliquotas = { simples_nacional: 6, lucro_presumido: 12, lucro_real: 15 };
  const aliq = aliquotas[regime] || 6;
  return { aliquota: aliq, valor_imposto: valorBruto * aliq / 100, base_calculo: valorBruto };
}
// ===== NF-e: CHAVE 44 DÍGITOS E XML 4.00 (geração; transmissão é passo futuro) =====
function montarChaveNfe(cfg, numero, serie, cNF){
  const aamm = aammSP();
  const cnpj = String(cfg.cnpj || '').replace(/\D/g, '').padStart(14, '0').slice(0, 14);
  const cuf = String(cfg.cuf || '').padStart(2, '0').slice(0, 2);
  const base = cuf + aamm + cnpj + '55' + String(serie).padStart(3, '0') + String(numero).padStart(9, '0') + '1' + String(cNF).padStart(8, '0');
  return base + dvMod11(base);
}
function montarXmlNfe(nf, emit, dest, itens){
  const num = Number(String(nf.numero || '').replace(/\D/g, '')) || 0;
  const cNF = String(nf.chave_acesso || '').slice(35, 43) || '00000000';
  const lista = Array.isArray(itens) && itens.length ? itens : [{ nome: 'VENDA', quantidade: 1, preco_unitario: Number(nf.valor_bruto || 0) }];
  const L = [];
  L.push('<?xml version="1.0" encoding="UTF-8"?>');
  L.push('<NFe xmlns="http://www.portalfiscal.inf.br/nfe">');
  L.push('  <infNFe versao="4.00" Id="NFe' + (nf.chave_acesso || '') + '">');
  L.push('    <ide><cUF>' + xmlEscape(emit.cuf || '') + '</cUF><cNF>' + cNF + '</cNF><natOp>VENDA</natOp><mod>55</mod><serie>' + xmlEscape(String(nf.serie || '1')) + '</serie><nNF>' + num + '</nNF>');
  L.push('      <dhEmi>' + xmlEscape(dataHoraSPISO(nf.data_emissao || agora())) + '</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>' + xmlEscape(emit.cMun || '') + '</cMunFG><tpImp>1</tpImp><tpEmis>1</tpEmis>');
  L.push('      <cDV>' + String(nf.chave_acesso || '').slice(-1) + '</cDV><tpAmb>2</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal><indPres>1</indPres><procEmi>0</procEmi><verProc>Assados 1.0</verProc></ide>');
  L.push('    <emit><CNPJ>' + xmlEscape((emit.cnpj || '').replace(/\D/g, '')) + '</CNPJ><xNome>' + xmlEscape(emit.razao_social || '') + '</xNome><xFant>' + xmlEscape(emit.nome_fantasia || '') + '</xFant>');
  L.push('      <enderEmit><xLgr>' + xmlEscape(emit.endereco || 'NAO INFORMADO') + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>' + xmlEscape(emit.cMun || '') + '</cMun><xMun>' + xmlEscape(emit.cidade || '') + '</xMun><UF>' + xmlEscape(emit.uf || '') + '</UF><CEP>00000000</CEP></enderEmit>');
  L.push('      <IE>' + xmlEscape(emit.ie || '') + '</IE><CRT>1</CRT></emit>');
  L.push('    <dest><xNome>' + xmlEscape(dest.nome || 'CONSUMIDOR FINAL') + '</xNome>');
  L.push('      <enderDest><xLgr>' + xmlEscape(dest.endereco || 'NAO INFORMADO') + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>' + xmlEscape(emit.cMun || '') + '</cMun><xMun>' + xmlEscape(emit.cidade || '') + '</xMun><UF>' + xmlEscape(emit.uf || '') + '</UF><CEP>00000000</CEP></enderDest>');
  L.push('      <indIEDest>9</indIEDest></dest>');
  lista.forEach((it, i) => {
    const qtd = Number(it.quantidade || it.qty || 1);
    const unit = Number(it.preco_unitario || it.preco || it.total || 0);
    const tot = Number(it.total || (qtd * unit));
    L.push('    <det nItem="' + (i + 1) + '"><prod><cProd>' + xmlEscape(String(it.produto_id || it.id || (i + 1))) + '</cProd><cEAN>SEM GTIN</cEAN><xProd>' + xmlEscape(it.nome || it.produto_nome || 'ITEM') + '</xProd><NCM>00000000</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>' + qtd + '</qCom><vUnCom>' + unit.toFixed(2) + '</vUnCom><vProd>' + tot.toFixed(2) + '</vProd><cEANTrib>SEM GTIN</cEANTrib><uTrib>UN</uTrib><qTrib>' + qtd + '</qTrib><vUnTrib>' + unit.toFixed(2) + '</vUnTrib><indTot>1</indTot></prod>');
    L.push('      <imposto><ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS><PIS><PISNT><CST>04</CST></PISNT></PIS><COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS></imposto></det>');
  });
  L.push('    <total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>' + Number(nf.valor_bruto || 0).toFixed(2) + '</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>' + Number(nf.valor_bruto || 0).toFixed(2) + '</vNF></ICMSTot></total>');
  L.push('    <transp><modFrete>9</modFrete></transp>');
  L.push('    <pag><detPag><indPag>0</indPag><tPag>01</tPag><vPag>' + Number(nf.valor_bruto || 0).toFixed(2) + '</vPag></detPag></pag>');
  L.push('    <infAdic><infCpl>NF GERADA PELO ERP ASSADOS — AGUARDANDO TRANSMISSAO A SEFAZ. ' + xmlEscape(nf.mensagem_transmissao || '') + '</infCpl></infAdic>');
  L.push('  </infNFe>');
  L.push('</NFe>');
  return L.join('\n');
}
app.post('/api/nf/emitir', (req, res) => {
  const { pedido_id, nf_id } = req.body || {};
  const pedido = daEmpresa(req, DB.pedidos_site || []).find(p => p.id == pedido_id) || null;
  const regime = daEmpresa(req, DB.unidades || [])[0]?.regime_tributario || 'simples_nacional';
  const emit = dadosEmitente(empresaIdDe(req));
  const fiscal = configFiscal(empresaIdDe(req));
  const valorBruto = Number((pedido && pedido.total) || 100);
  const imp = calcularImposto(valorBruto, regime);
  // Número sequencial a partir do MAIOR já usado (não do tamanho da lista).
  const numeroSeq = daEmpresa(req, DB.notas_fiscais || []).reduce((m, n) => { const d = Number(String(n.numero || '').replace(/\D/g, '')); return Number.isFinite(d) && d > m ? d : m; }, 0) + 1;
  let nf = nf_id ? daEmpresa(req, DB.notas_fiscais || []).find(n => String(n.id) === String(nf_id)) : null;
  const numero = nf ? nf.numero : ('NF-' + String(numeroSeq).padStart(6, '0'));
  const faltando = [];
  if (!emit.cnpj) faltando.push('CNPJ da matriz');
  if (!emit.ie) faltando.push('inscrição estadual');
  if (!emit.razao_social) faltando.push('razão social da matriz');
  if (!emit.uf || !emit.cMun) faltando.push('UF/código IBGE do município');
  if (!fiscal.certificado_base64) faltando.push('certificado digital A1 (e-CNPJ)');
  const cNF = String(Math.floor(Math.random() * 99999999)).padStart(8, '0');
  const chave = emit.cnpj ? montarChaveNfe({ cnpj: emit.cnpj, cuf: emit.cuf }, numeroSeq, Number(fiscal.serie || 1), cNF) : null;
  // A emissão aqui GERA a nota e o XML com os dados do emitente, mas NÃO
  // transmite: sem certificado A1 não há transmissão real à SEFAZ. Por
  // isso o status nunca é 'autorizada' nesta etapa.
  const status = faltando.length ? 'pendente_config' : 'aguardando_transmissao';
  const mensagem = faltando.length
    ? ('Falta configurar: ' + faltando.join(', ') + '. A nota foi gerada com o XML, mas não pode ser transmitida.')
    : 'Nota gerada com XML e pronta para transmitir. A transmissão real à SEFAZ depende do certificado A1 e da homologação.';
  const dados = { numero, serie: String(fiscal.serie || 1), origem_tipo: pedido_id ? 'site' : 'venda', origem_id: pedido_id || nf_id || null, razao_social_destinatario: (pedido && pedido.cliente_nome) || 'Cliente', valor_bruto: valorBruto, regime_tributario: regime, ...imp, status, chave_acesso: chave, data_emissao: agora(), razao_social_emitente: emit.razao_social, cnpj_emitente: emit.cnpj, ie_emitente: emit.ie, endereco_emitente: emit.endereco, telefone_emitente: emit.telefone, email_emitente: emit.email, mensagem_transmissao: mensagem };
  dados.xml_nfe = montarXmlNfe(dados, emit, { nome: dados.razao_social_destinatario, endereco: (pedido && pedido.endereco) || '' }, (pedido && pedido.itens) || null);
  if (nf) Object.assign(nf, dados);
  else { nf = { id: nextId('notas_fiscais'), ...dados }; DB.notas_fiscais.push(carimbarEmpresa(req, nf)); }
  if (pedido_id && pedido) pedido.nf_emitida = true;
  saveDB();
  res.json({ sucesso: true, numero, mensagem, ...nf });
});
app.get('/api/nf/danfe/:id', (req, res) => { const nf = daEmpresa(req, DB.notas_fiscais || []).find(n => n.id == req.params.id); if (!nf) return res.status(404).json({ sucesso: false, erro: 'Nota fiscal não encontrada.' }); res.json({ danfe: nf }); });
app.get('/api/nf/:id/xml', (req, res) => {
  const nf = daEmpresa(req, DB.notas_fiscais || []).find(n => String(n.id) === String(req.params.id));
  if (!nf) return res.status(404).send('NF não encontrada.');
  const xml = nf.xml_nfe || montarXmlNfe(nf, dadosEmitente(empresaIdDe(req)), { nome: nf.razao_social_destinatario || 'CONSUMIDOR FINAL' }, null);
  res.type('application/xml').send(xml);
});

// ===== e-SOCIAL (eventos a partir da folha — rascunho, sem transmissão) =====
// Gera os eventos como registro no sistema, marcando o que ainda não foi
// transmitido. A transmissão real ao e-Social exige o certificado A1 e
// o acesso gov.br configurados em Integrações fiscais.
app.get('/api/esocial/eventos', (req, res) => {
  const { competencia, tipo, status } = req.query || {};
  let lista = daEmpresa(req, DB.esocial_eventos || []).slice();
  if (competencia) lista = lista.filter(e => String(e.competencia) === String(competencia));
  if (tipo) lista = lista.filter(e => String(e.tipo) === String(tipo));
  if (status) lista = lista.filter(e => String(e.status) === String(status));
  if (req.usuario) {
    const visiveisEsocial = unidadesVisiveisDoUsuario(req.usuario);
    if (visiveisEsocial !== null && Number(req.usuario.unidade_id) > 0) lista = lista.filter(e => visiveisEsocial.includes(Number(e.unidade_id)));
  }
  lista.sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
  res.json({ eventos: lista.slice(0, 200) });
});
app.post('/api/esocial/eventos/gerar', (req, res) => {
  const competencia = String(req.body?.competencia || '').trim();
  if (!/^\d{4}-\d{2}$/.test(competencia)) return res.status(400).json({ sucesso: false, erro: 'Competência inválida — use o formato AAAA-MM.' });
  DB.esocial_eventos = DB.esocial_eventos || [];
  const criados = [];
  // S-1200 remuneração: uma por linha da folha da competência.
  for (const row of daEmpresa(req, DB.folha_pagamento || []).filter(r => String(r.competencia) === competencia)){
    const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.id) === String(row.funcionario_id));
    if (!f) continue;
    if (DB.esocial_eventos.some(e => e.tipo === 'S-1200' && String(e.funcionario_id) === String(f.id) && String(e.competencia) === competencia)) continue;
    criados.push({ id: nextId('esocial_eventos'), tipo: 'S-1200', funcionario_id: String(f.id), funcionario_nome: f.nome || '', matricula: f.matricula || '', competencia, unidade_id: row.unidade_id || f.unidade_id || null, dados: { cpf: f.cpf || '', salario_base: row.salario_base, total_proventos: row.total_proventos, inss: row.inss, irrf: row.irrf, fgts: row.fgts, liquido_receber: row.liquido_receber }, status: 'rascunho', transmitido: false, transmitido_em: null, criado_em: agora() });
  }
  // S-2200 admissão: funcionários admitidos no mês da competência.
  for (const f of daEmpresa(req, DB.funcionarios || []).filter(x => String(x.status || '').toUpperCase() !== 'INATIVO' && String(x.data_admissao || '').slice(0, 7) === competencia)){
    if (DB.esocial_eventos.some(e => e.tipo === 'S-2200' && String(e.funcionario_id) === String(f.id) && String(e.competencia) === competencia)) continue;
    const folha = daEmpresa(req, DB.folha_pagamento || []).find(r => String(r.funcionario_id) === String(f.id) && String(r.competencia) === competencia);
    criados.push({ id: nextId('esocial_eventos'), tipo: 'S-2200', funcionario_id: String(f.id), funcionario_nome: f.nome || '', matricula: f.matricula || '', competencia, unidade_id: f.unidade_id || null, dados: { cpf: f.cpf || '', pis: f.pis || '', data_admissao: f.data_admissao || '', cargo: f.cargo || '', salario_base: folha ? folha.salario_base : (Number(f.salario ?? f.salario_base) || 0) }, status: 'rascunho', transmitido: false, transmitido_em: null, criado_em: agora() });
  }
  criados.forEach(r => carimbarEmpresa(req, r));
  DB.esocial_eventos.push(...criados);
  saveDB();
  res.json({ sucesso: true, criados: criados.length, mensagem: criados.length ? (criados.length + ' evento(s) e-Social gerado(s) como rascunho — ainda não transmitidos.') : 'Nenhum evento novo: a folha desta competência não tem linhas novas nem admissões no mês.' });
});

// ===== AUTORIZAÇÕES =====
app.get('/api/autorizacoes', (req, res) => res.json({ autorizacoes: daEmpresa(req, DB.autorizacoes || []).map(a => ({ ...a, solicitante_nome: (daEmpresa(req, DB.funcionarios || []).find(f => f.id === a.solicitante_id) || {}).nome })) }));
app.post('/api/autorizacoes/decidir', (req, res) => {
  // Antes só mudava o status — a fila era morta e o dinheiro nunca
  // saía do caixa. Agora a aprovação EXECUTA o movimento.
  const a = daEmpresa(req, DB.autorizacoes || []).find(x => x.id == req.body.autorizacao_id);
  if (!a) return res.status(404).json({ sucesso: false, erro: 'Autorização não encontrada.' });
  const decisao = String(req.body.decisao || '').toLowerCase();
  a.status = decisao; a.autorizador_id = req.body.funcionario_id || 1; a.data_autorizacao = agora();
  let executado = false, detalhe = null;
  if (decisao === 'aprovada') {
    const dados = a.dados_acao || {};
    if (['remessa','recolhimento','sangria'].includes(String(a.tipo_acao||'').toLowerCase())) {
      const cx = daEmpresa(req, DB.caixas || []).find(c => String(c.id) === String(dados.caixa_id)) || daEmpresa(req, DB.caixas || []).find(c => c.status === 'aberto' && Number(c.unidade_id||1) === Number(dados.unidade_id||1));
      if (cx) {
        const valor = Number(dados.valor||0);
        registrarMovCaixa({ unidade_id: cx.unidade_id, caixa_id: cx.id, tipo: String(a.tipo_acao||'').toUpperCase(), valor, descricao: dados.descricao || a.tipo_acao, meio_pagamento: 'DINHEIRO', referencia: a.codigo || ('AUT-' + a.id), responsavel: String(a.autorizador_id||''), origem: 'caixa' });
        aplicarPagamento(cx, valor, 'DINHEIRO');
        executado = true; detalhe = 'Movimento ' + String(a.tipo_acao||'').toUpperCase() + ' de R$ ' + valor.toFixed(2) + ' executado no caixa ' + (cx.nome || cx.id) + '.';
      }
    } else if (String(a.tipo_acao||'') === 'despesa_eventual') {
      const p = daEmpresa(req, DB.pedidos_financeiro || []).find(x => Number(x.id) === Number(dados.pedido_id||0));
      if (p) { p.despesa_autorizada = true; executado = true; detalhe = 'Despesa eventual ' + p.codigo + ' autorizada pelo administrador (ainda precisa da autenticação do caixa para pagar).'; }
    } else if (String(a.tipo_acao||'') === 'pagamento_fornecedor') {
      const p = daEmpresa(req, DB.pedidos_financeiro || []).find(x => Number(x.id) === Number(dados.pedido_id||0));
      if (p) { p.status = 'LIBERADO'; p.autorizado_por = a.autorizador_id; p.autorizado_por_nome = daEmpresa(req, DB.funcionarios || []).find(f => f.id === a.autorizador_id)?.nome || null; p.autorizado_em = agora(); executado = true; detalhe = 'Financeiro autorizou — pedido ' + p.codigo + ' liberado para o caixa finalizar o pagamento.'; }
    }
  } else if (decisao === 'negada' && String(a.tipo_acao||'') === 'pagamento_fornecedor') {
    const p = daEmpresa(req, DB.pedidos_financeiro || []).find(x => Number(x.id) === Number((a.dados_acao||{}).pedido_id||0));
    if (p) { p.status = 'CANCELADO'; detalhe = 'Pagamento ao fornecedor negado pelo Financeiro — pedido ' + p.codigo + ' cancelado.'; }
  }
  saveDB();
  res.json({ sucesso: true, executado, detalhe });
});

// ===== RH: PONTO =====
// Nome do funcionário pelo id (comparação numérica: o id pode vir como
// texto do Supabase) com fallback para o nome gravado no registro.
function nomeFuncionarioPorId(id, fallback) { const f = daEmpresa(req, DB.funcionarios || []).find(x => x && Number(x.id) === Number(id)); return (f && f.nome) || fallback || undefined; }
app.get('/api/rh/ponto', (req, res) => res.json({ ponto: daEmpresa(req, DB.ponto || []).slice(-100).reverse().map(p => ({ ...p, funcionario_nome: nomeFuncionarioPorId(p.funcionario_id, p.funcionario_nome) })) }));
app.get('/api/rh/ponto/incompletos', (req, res) => {
  const incompletos = daEmpresa(req, DB.ponto || []).filter(p => p.situacao === 'incompleto').map(p => ({ ...p, funcionario_nome: nomeFuncionarioPorId(p.funcionario_id, p.funcionario_nome), motivo: !p.entrada ? 'Sem entrada' : !p.saida ? 'Sem saída' : 'Dados parciais' }));
  res.json({ incompletos });
});
app.post('/api/rh/ponto/registrar', (req, res) => {
  // Matrícula sem diferenciar maiúscula/minúscula nem espaços — o QR e o
  // formulário nem sempre trazem o valor exatamente como cadastrado.
  const matriculaBusca = String(req.body.funcionario_matricula || '').trim().toLowerCase();
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f && String(f.matricula || '').trim().toLowerCase() === matriculaBusca);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  const data = req.body.data || hoje();
  let reg = daEmpresa(req, DB.ponto || []).find(p => Number(p.funcionario_id) === Number(func.id) && p.data_registro === data);
  if (!reg) { reg = { id: nextId('ponto'), funcionario_id: func.id, data_registro: data, created_at: agora() }; DB.ponto.push(carimbarEmpresa(req, reg)); }
  // Só sobrescreve os campos enviados com valor: o QR manda só a entrada
  // (1ª leitura) ou só a saída (2ª leitura) e não pode apagar a outra; o
  // formulário manual manda "" nos campos de intervalo não preenchidos e
  // "" não pode apagar um intervalo já registrado (2026-12-10).
  const campo = (v, atual) => (v !== undefined && String(v).trim() !== '') ? v : atual;
  const entrada = campo(req.body.entrada, reg.entrada);
  const saida = campo(req.body.saida, reg.saida);
  const saida_almoco = campo(req.body.saida_almoco, reg.saida_almoco);
  const retorno_almoco = campo(req.body.retorno_almoco, reg.retorno_almoco);
  let horas = 0, extras = 0, saldo = 0, situacao = 'completo';
  if (entrada && saida) {
    const e = new Date('1970-01-01T' + entrada); const s = new Date('1970-01-01T' + saida);
    let intervalo = 0;
    if (saida_almoco && retorno_almoco) intervalo = (new Date('1970-01-01T' + retorno_almoco) - new Date('1970-01-01T' + saida_almoco)) / 3600000;
    horas = ((s - e) / 3600000) - intervalo;
    extras = Math.max(0, horas - (func.jornada_diaria || 8));
    saldo = horas - (func.jornada_diaria || 8);
  } else situacao = 'incompleto';
  Object.assign(reg, { funcionario_nome: func.nome, entrada, saida, saida_almoco, retorno_almoco, horas_trabalhadas: Number(horas.toFixed(2)), horas_extras: Number(extras.toFixed(2)), saldo_horas: Number(saldo.toFixed(2)), situacao });
  saveDB();
  res.json({ sucesso: true, registro: reg });
});
app.post('/api/rh/ponto/acertar', (req, res) => {
  const reg = daEmpresa(req, DB.ponto || []).find(p => p.id == req.body.registro_id);
  if (!reg) return res.json({ erro: 'Registro não encontrado' });
  DB.acertos = DB.acertos || [];
  DB.acertos.push(carimbarEmpresa(req, { id: nextId('acertos'), registro_ponto_id: reg.id, solicitado_por: req.body.funcionario_id || 1, autorizado_por: req.body.funcionario_id || 1, campo_alterado: req.body.campo, valor_anterior: reg[req.body.campo], valor_novo: req.body.valor_novo, justificativa: req.body.justificativa, data_acordo: agora() }));
  reg[req.body.campo] = req.body.valor_novo;
  reg.bloqueado = true; reg.alterado_por = req.body.funcionario_id || 1; reg.data_alteracao = agora();
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/rh/abono-gancho', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.body.funcionario_matricula);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  DB.abonos = DB.abonos || [];
  DB.abonos.push(carimbarEmpresa(req, { id: nextId('abonos'), funcionario_id: func.id, tipo: req.body.tipo, quantidade_horas: req.body.quantidade_horas, justificativa: req.body.justificativa || '', autorizado_por: req.body.funcionario_id || 1, lancado_em: agora() }));
  saveDB();
  res.json({ sucesso: true });
});

// ===== RH: FÉRIAS / 13º =====
app.get('/api/rh/ferias', (req, res) => res.json({ ferias: daEmpresa(req, DB.ferias || []).map(f => ({ ...f, funcionario_nome: (daEmpresa(req, DB.funcionarios || []).find(x => x.id === f.funcionario_id) || {}).nome })) }));
app.post('/api/rh/ferias/registrar', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.body.funcionario_matricula);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  const valor = func.salario_base;
  const umTerco = valor / 3;
  const total = valor + umTerco;
  DB.ferias.push(carimbarEmpresa(req, { ...req.body, funcionario_id: func.id, id: nextId('ferias'), valor_ferias: valor, um_terco_constitucional: umTerco, valor_total: total, status: 'aprovada', created_at: agora() }));
  saveDB();
  res.json({ sucesso: true, valor_total: total });
});
app.get('/api/rh/decimo-terceiro/:mat', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.params.mat);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  const meses = Math.min(12, Math.max(1, Math.floor((new Date() - new Date(func.data_admissao)) / (1000 * 60 * 60 * 24 * 30))));
  const valor = (func.salario_base / 12) * meses;
  res.json({ meses_trabalhados: meses, valor_proporcional: valor, primeiraParcela: valor / 2, segundaParcela: valor / 2 });
});

// ===== RH: HOLERITES =====
app.get('/api/rh/holerites', (req, res) => res.json({ holerites: daEmpresa(req, DB.holerites || []).map(h => ({ ...h, funcionario_nome: (daEmpresa(req, DB.funcionarios || []).find(f => f.id === h.funcionario_id) || {}).nome })) }));
app.post('/api/rh/holerites/criar', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.body.funcionario_matricula);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  const base = Number(req.body.salario_base || func.salario_base);
  const extras = Number(req.body.valor_horas_extras || 0);
  const abonos = Number(req.body.abonos || 0);
  const descontos = Number(req.body.descontos_gancho || 0);
  const inss = base * 0.075; const irrf = Math.max(0, (base - inss) * 0.075); const fgts = base * 0.08;
  const liquido = base + extras + abonos - inss - irrf - descontos;
  DB.holerites.push(carimbarEmpresa(req, { ...req.body, funcionario_id: func.id, id: nextId('holerites'), salario_base: base, inss, irrf, fgts, pis_cofins: base * 0.03, valor_liquido: Number(liquido.toFixed(2)), status: 'processada', data_geracao: agora() }));
  saveDB();
  res.json({ sucesso: true, valor_liquido: liquido });
});

// ===== RH: RESCISÃO =====
app.post('/api/rh/rescisao/simular', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.body.funcionario_matricula);
  if (!func) return res.json({ erro: 'Funcionário não encontrado' });
  const diasServico = Math.ceil((new Date(req.body.data_desligamento) - new Date(func.data_admissao)) / 86400000);
  const meses = Math.min(12, Math.max(1, Math.floor(diasServico / 30)));
  const decimo = (func.salario_base / 12) * meses;
  const feriasProp = (func.salario_base / 12) * meses;
  const feriasTotal = feriasProp + (feriasProp / 3);
  const saldoSalario = Number(req.body.saldo_salario || 0);
  const total = saldoSalario + decimo + feriasTotal;
  res.json({ funcionario: func.nome, tempoServicoDias: diasServico, saldoSalario, decimoTerceiro: Number(decimo.toFixed(2)), feriasProporcionais: Number(feriasTotal.toFixed(2)), feriasVencidas: 0, totalDevido: Number(total.toFixed(2)) });
});

// ===== RH: DOCUMENTOS =====
app.get('/api/rh/documentos', (req, res) => res.json({ documentos: daEmpresa(req, DB.documentos_rh || []).map(d => ({ ...d, funcionario_nome: (daEmpresa(req, DB.funcionarios || []).find(f => f.id === d.funcionario_id) || {}).nome })) }));
app.post('/api/rh/documentos/salvar', (req, res) => {
  const func = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === req.body.funcionario_matricula);
  DB.documentos_rh.push(carimbarEmpresa(req, { ...req.body, funcionario_id: func ? func.id : 1, id: nextId('documentos_rh'), data_cadastro: agora() }));
  saveDB();
  res.json({ sucesso: true });
});

// ===== LOGÍSTICA / FROTA =====
app.get('/api/logistica/movimentos', (req, res) => res.json({ movimentos: daEmpresa(req, DB.logistica || []) }));
app.post('/api/logistica/criar', (req, res) => {
  const produto_nome = String(req.body.produto_nome || '').trim();
  const destino = String(req.body.destino || '').trim();
  const motorista = String(req.body.motorista || '').trim();
  if (!produto_nome || !destino || !motorista) return res.json({ erro: 'Informe o pedido/produto, o destino e o entregador.' });
  DB.logistica.push(carimbarEmpresa(req, { ...req.body, id: nextId('logistica'), produto_nome, destino, motorista, placa: String(req.body.placa || '').trim() || '-', qty: Number(req.body.qty || 1), status: 'EM_TRANSITO', created_at: agora() })); saveDB(); res.json({ sucesso: true }); });
app.post('/api/logistica/concluir', (req, res) => {
  const l = daEmpresa(req, DB.logistica || []).find(x => x.id == req.body.logistica_id);
  if (!l) return res.status(404).json({ sucesso: false, erro: 'Entrega não encontrada.' });
  // Entrega de pedido do site: só conclui pelo pipeline (com comprovante,
  // baixa de estoque e pagamento no PDV) — concluir direto pularia tudo.
  if (String(l.tipo || '') === 'ENTREGA_SITE' && l.pedido_site_id) return res.status(409).json({ sucesso: false, erro: 'Entrega de pedido do site: use "Entregue + comprovante" na tela de Logística.' });
  l.status = 'CONCLUIDO'; saveDB(); res.json({ sucesso: true });
});
app.post('/api/logistica/excluir', (req, res) => { const i = (DB.logistica || []).findIndex(x => String(x.id) === String(req.body.logistica_id) && pertenceEmpresa(req, x)); if (i < 0) return res.json({ erro: 'Entrega não encontrada' }); (DB.logistica || []).splice(i, 1); saveDB(); res.json({ sucesso: true }); });
app.post('/api/logistica/atribuir', (req, res) => {
  const l = daEmpresa(req, DB.logistica || []).find(x => String(x.id) === String(req.body.logistica_id));
  if (!l) return res.json({ erro: 'Entrega não encontrada' });
  const f = daEmpresa(req, DB.frota || []).find(x => String(x.id) === String(req.body.frota_id));
  if (!f) return res.json({ erro: 'Entregador não encontrado' });
  l.motorista = f.entregador_nome || (daEmpresa(req, DB.funcionarios || []).find(x => Number(x.id) === Number(f.entregador_id)) || {}).nome || l.motorista;
  l.placa = f.veiculo_placa || f.placa || '-';
  l.entregador_id = f.entregador_id || null;
  if (l.status === 'AGUARDANDO_DESPACHO') l.status = 'EM_TRANSITO';
  saveDB(); res.json({ sucesso: true });
});
app.get('/api/frota', (req, res) => res.json({ frota: daEmpresa(req, DB.frota || []).map(f => ({ ...f, entregador_nome: (daEmpresa(req, DB.funcionarios || []).find(x => x.id === f.entregador_id) || {}).nome })) }));
app.post('/api/frota/salvar', (req, res) => { DB.frota.push(carimbarEmpresa(req, { ...req.body, id: nextId('frota'), status: 'disponivel' })); saveDB(); res.json({ sucesso: true }); });

// ===== CHECKLISTS =====
app.get('/api/checklists/concluidos', (req, res) => res.json({ checklists: daEmpresa(req, DB.checklists_exec || []).slice(-50).reverse() }));
app.get('/api/checklists/executar/:tipo', (req, res) => res.json({ tipo: req.params.tipo, mensagem: 'Checklist aberto para execução' }));
app.get('/api/checklists/imprimir/:id', (req, res) => res.json({ checklist_id: req.params.id, mensagem: 'Impressão gerada' }));
app.get('/api/checklists/imprimir/evento/:id', (req, res) => res.json({ evento_id: req.params.id, mensagem: 'Checklist do evento gerado' }));

// ===== BOT WHATSAPP / CELULAR =====
app.get('/api/bot/config', (req, res) => res.json({ config_geral: daEmpresa(req, DB.bot_config || []), regras: daEmpresa(req, DB.bot_regras || []) }));
app.post('/api/bot/config', (req, res) => {
  ['nome_bot', 'saudacao', 'horario_atendimento', 'endereco'].forEach(k => {
    if (req.body[k] !== undefined) {
      let cfg = daEmpresa(req, DB.bot_config || []).find(c => c.nome === k);
      if (!cfg) { cfg = { nome: k, valor: '' }; DB.bot_config.push(carimbarEmpresa(req, cfg)); }
      cfg.valor = req.body[k];
    }
  });
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/bot/regras', (req, res) => { DB.bot_regras.push(carimbarEmpresa(req, { id: nextId('bot_regras'), palavras_chave: req.body.palavras_chave, resposta: req.body.resposta })); saveDB(); res.json({ sucesso: true }); });
app.post('/api/bot/regras/excluir', (req, res) => { DB.bot_regras = (DB.bot_regras || []).filter(r => r.id != req.body.id || !pertenceEmpresa(req, r)); saveDB(); res.json({ sucesso: true }); });
// Endpoint principal do bot - usado pelo WhatsApp (webhook) e pelo site/celular
// ===== BOT HUMANIZADO =====
function semAcento(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function nomeDoBot(empresaId) {
  const id = empresaIdDe(empresaId);
  return (daEmpresa(id, DB.bot_config || []).find(c => c.nome === 'nome_bot') || {}).valor
    || lerConfigSite(id).nomeLoja
    || nomePublicoEmpresa(id);
}
function saudacaoHora() {
  const h = Number(partesSP().hour);
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}
function precoBR(v) {
  return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
}
function produtosParaMostrar(limite, empresaId) {
  return daEmpresa(empresaId, DB.produtos || [])
    .filter(p => p.status === 'ATIVO' && p.categoria !== 'Insumos' && Number(p.preco_venda || 0) > 0 && !ehProdutoTeste(p))
    .sort((a, b) => Number(b.preco_venda || 0) - Number(a.preco_venda || 0))
    .slice(0, limite || 5);
}
function linhaProduto(p) {
  return '• *' + p.nome + '* — ' + precoBR(p.preco_venda) + (p.categoria ? ' _(' + p.categoria + ')_' : '');
}
function humanizar(texto, extras) {
  const t = String(texto || '').trim();
  if (!t) return t;
  const partes = [t];
  if (extras && extras.sugestao) partes.push(extras.sugestao);
  if (extras && extras.pergunta) partes.push(extras.pergunta);
  return partes.join('\n\n');
}
// Bot de regras escopado pela empresa: regras, nome e produtos são os da
// loja/painel de origem. Sem empresa informada (WhatsApp atual), empresa 1.
// Textos de alimentação só aparecem para a Assados ou segmento de comida.
function responderBot(mensagem, empresaId) {
  const id = empresaIdDe(empresaId);
  const msg = semAcento(mensagem);
  const regra = daEmpresa(id, DB.bot_regras || []).find(r => String(r.palavras_chave || '').split('|').some(kw => kw.trim() && msg.includes(semAcento(kw.trim()))));
  if (regra) return humanizar(regra.resposta, { pergunta: 'Posso te ajudar em mais alguma coisa? 😊' });

  const nome = nomeDoBot(id);
  const segmento = String(configSistema('empresa_segmento', id) || '').trim();
  const ehAlimentacao = id === EMPRESA_PADRAO || SEGMENTOS_ALIMENTACAO.includes(segmento);
  const catalogo = ehAlimentacao ? 'cardápio' : 'catálogo';
  const tem = (...termos) => termos.some(t => msg.includes(t));

  if (tem('oi', 'ola', 'bom dia', 'boa tarde', 'boa noite', 'eai', 'opa') && msg.length < 40) {
    return humanizar(saudacaoHora() + '! 😊 Aqui é o atendimento da ' + nome + '.',
      ehAlimentacao
        ? { sugestao: 'Hoje temos pão quentinho saindo do forno, assados na hora e bolos caseiros.', pergunta: 'Você quer ver o cardápio, fazer uma encomenda ou saber sobre entrega?' }
        : { sugestao: 'Posso te mostrar os produtos, preços e condições de entrega.', pergunta: 'Você quer ver o catálogo ou saber sobre entrega?' });
  }
  const querPreco = tem('preco', 'quanto', 'valor', 'custa');
  const querCatalogo = tem('cardapio', 'catalogo', 'menu', 'o que tem', 'opcoes', 'produtos')
    || (ehAlimentacao && tem('salgado', 'assado', 'pao', 'bolo', 'doce'));
  if (!querPreco && querCatalogo) {
    const lista = produtosParaMostrar(6, id).map(linhaProduto).join('\n');
    return humanizar((ehAlimentacao ? 'Olha só o que está saindo hoje 👇\n\n' : 'Olha só o nosso catálogo 👇\n\n') + (lista || 'Estamos atualizando o ' + catalogo + ', já te passo novidades em instantes.'),
      ehAlimentacao
        ? { sugestao: 'Dica de quem entende: o assado rende mais acompanhado de uma bebida gelada e de um pão de alho. 🍞', pergunta: 'Quer que eu monte um combo pra você ou prefere escolher item por item?' }
        : { pergunta: 'Quer que eu te passe o preço de algum item ou prefere fazer o pedido pelo site?' });
  }
  if (querPreco) {
    const nomeBuscado = daEmpresa(id, DB.produtos || []).find(p => msg.includes(semAcento(p.nome || '').split(' ')[0]) && Number(p.preco_venda || 0) > 0 && !ehProdutoTeste(p));
    if (nomeBuscado) {
      return humanizar('O *' + nomeBuscado.nome + '* está ' + precoBR(nomeBuscado.preco_venda) + '.' + (ehAlimentacao ? ' 🍽️' : ''),
        ehAlimentacao
          ? { sugestao: 'Levando 2 unidades o valor fica mais em conta e rende a refeição da família.', pergunta: 'Quer que eu já reserve pra você?' }
          : { pergunta: 'Quer que eu já reserve pra você?' });
    }
    const lista = produtosParaMostrar(4, id).map(linhaProduto).join('\n');
    return humanizar('Te passo os valores agora 👇\n\n' + lista, { pergunta: 'Qual desses te interessou mais?' });
  }
  if (tem('encomenda', 'encomendar', 'festa', 'aniversario', 'evento', 'quantidade grande', 'atacado')) {
    return humanizar(ehAlimentacao ? 'Encomenda a gente faz com carinho e com antecedência combinada. 🎉' : 'Pedido programado a gente combina com antecedência. 🎉',
      ehAlimentacao
        ? { sugestao: 'Para festas, o ideal é fechar com 48h de antecedência e escolher 2 ou 3 itens do cardápio para não faltar.', pergunta: 'Me conta a data, quantas pessoas e o que você imaginou que eu já te passo o orçamento.' }
        : { pergunta: 'Me conta a data e o que você precisa que eu já te passo o orçamento.' });
  }
  if (tem('entrega', 'delivery', 'entregam', 'frete', 'taxa', 'ifood', 'leva')) {
    return humanizar('Fazemos entrega na região e também temos retirada no balcão. 🛵',
      { sugestao: 'Se o pedido passar de um valor combinado, a entrega sai sem taxa — vale juntar a compra da semana.', pergunta: 'Me manda o seu bairro ou CEP que eu confirmo o prazo e a taxa.' });
  }
  if (tem('horario', 'abre', 'fecha', 'funciona', 'aberto')) {
    return humanizar(ehAlimentacao ? 'Nosso atendimento funciona de segunda a sábado, com o forno ligado desde cedo. ⏰' : 'Nosso atendimento funciona de segunda a sábado. ⏰',
      { pergunta: 'Quer que eu já deixe algo separado pro horário que você pretende passar?' });
  }
  if (tem('pagamento', 'pix', 'cartao', 'dinheiro', 'debito', 'credito')) {
    return humanizar('Aceitamos Pix, dinheiro, débito e crédito. 💳',
      { sugestao: 'No Pix o pedido já entra na fila na hora, sem esperar a maquininha.', pergunta: 'Prefere pagar como?' });
  }
  if (tem('obrigado', 'obrigada', 'valeu', 'agradeco')) {
    return ehAlimentacao
      ? 'Eu que agradeço! 🙏 Volte sempre que o forno estiver quentinho. Se precisar de algo, é só chamar por aqui.'
      : 'Eu que agradeço! 🙏 Se precisar de algo, é só chamar por aqui.';
  }
  if (tem('reclama', 'ruim', 'estragado', 'frio', 'errado', 'demorou', 'problema')) {
    return humanizar('Sinto muito por isso, e obrigado por me contar. 🙏 Vou registrar para o gerente olhar com atenção.',
      { pergunta: 'Pode me dizer o que aconteceu e a data da compra? Assim consigo resolver do jeito certo.' });
  }

  const lista = produtosParaMostrar(4, id).map(linhaProduto).join('\n');
  return humanizar('Oi! 😊 Eu sou o atendimento da ' + nome + ' e posso te ajudar com ' + catalogo + ', preço, encomenda, entrega e pagamento.\n\n' + lista,
    ehAlimentacao
      ? { sugestao: 'Se quiser, me diz o que você procura (por exemplo: "assado para 10 pessoas") que eu já te sugiro a melhor opção.', pergunta: 'Por onde começamos?' }
      : { sugestao: 'Se quiser, me diz o nome do produto que você procura que eu já te sugiro a melhor opção.', pergunta: 'Por onde começamos?' });
}

// ===== WHATSAPP POR EMPRESA (instância, número, provedor e tokens) =====
// Cada empresa tem a SUA configuração, guardada em configuracoes_sistema
// (chave 'whatsapp_config', JSON por empresa_id — mesmo padrão do segmento
// e das autopeças, sem migração). A Casa de Assados (empresa 1) continua
// exatamente como hoje: sem config nova, vale o registro legado de
// bot_instancias (número/QR/token atuais) e as variáveis de ambiente.
// Isolamento: número/instância de uma empresa nunca roteia, aparece ou
// responde em outra; segredos só saem mascarados na leitura e o token do
// serviço só é devolvido ao ADM da própria empresa ao gerar/salvar.
const WHATSAPP_PROVEDORES = ['whatsapp-web.js', 'evolution', 'zapi', 'twilio', 'meta', 'outro'];
function digitosFone(valor) { return String(valor == null ? '' : valor).replace(/\D/g, ''); }
function foneNormalizado(valor) {
  let d = digitosFone(valor);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}
function foneEquivale(a, b) {
  const x = foneNormalizado(a); const y = foneNormalizado(b);
  return !!x && x === y;
}
function matrizDaEmpresa(empresaId) {
  const unidades = daEmpresa(empresaId, DB.unidades || []);
  const matriz = unidades.find(u => u.e_matriz === true || String(u.tipo || '').toLowerCase() === 'matriz') || unidades[0];
  return matriz ? Number(matriz.id) : (empresaIdDe(empresaId) === EMPRESA_PADRAO ? 1 : null);
}
function configWhatsappBruta(empresaId) {
  try {
    const bruto = configSistema('whatsapp_config', empresaId);
    const cfg = bruto ? JSON.parse(bruto) : null;
    return (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) ? cfg : null;
  } catch { return null; }
}
function registroInstanciaLegado(empresaId) {
  // daEmpresa trata registro sem empresa_id como empresa 1 (legado).
  return daEmpresa(empresaId, DB.bot_instancias || [])[0] || null;
}
function whatsappDaEmpresa(empresaId) {
  const id = empresaIdDe(empresaId);
  const cfg = configWhatsappBruta(id) || {};
  const legado = registroInstanciaLegado(id) || {};
  const numero = digitosFone(cfg.numero || legado.numero || '');
  const instancia = String(cfg.instancia || legado.instancia || '').trim();
  const provedor = WHATSAPP_PROVEDORES.includes(cfg.provedor) ? cfg.provedor
    : (id === EMPRESA_PADRAO && process.env.WHATSAPP_PROVIDER ? String(process.env.WHATSAPP_PROVIDER).toLowerCase() : 'whatsapp-web.js');
  const unidadeCfg = Number(cfg.unidade_id || legado.unidade_id || 0);
  const unidadeValida = unidadeCfg && daEmpresa(id, DB.unidades || []).some(u => Number(u.id) === unidadeCfg);
  return {
    empresa_id: id,
    numero,
    instancia,
    provedor,
    ativo: cfg.ativo !== false && legado.ativo !== false,
    configurado: !!(numero || instancia),
    status: String(cfg.status || legado.status || (numero || instancia ? 'AGUARDANDO_QR' : 'SEM_NUMERO')).toUpperCase(),
    qr: cfg.qr || legado.qr || '',
    conectado_em: cfg.conectado_em || legado.conectado_em || null,
    atualizado_em: cfg.atualizado_em || legado.atualizado_em || null,
    unidade_id: unidadeValida ? unidadeCfg : matrizDaEmpresa(id),
    token_servico: cfg.token_servico || legado.token || '',
    token_provedor: cfg.token_provedor || '',
    webhook_token: cfg.webhook_token || '',
    tem_config_propria: !!configWhatsappBruta(id)
  };
}
function estadoWhatsapp(cfg) {
  if (!cfg.configurado) return 'nao_configurado';
  if (!cfg.ativo) return 'inativo';
  if (cfg.status === 'CONECTADO') return 'conectado';
  if (cfg.status === 'AGUARDANDO_LEITURA') return 'aguardando_leitura_qr';
  if (cfg.status === 'DESCONECTADO') return 'desconectado';
  return 'aguardando_conexao';
}
function whatsappPublico(empresaId) {
  const cfg = whatsappDaEmpresa(empresaId);
  return {
    empresa_id: cfg.empresa_id,
    configurado: cfg.configurado,
    estado: estadoWhatsapp(cfg),
    numero: cfg.numero,
    instancia: cfg.instancia,
    provedor: cfg.provedor,
    ativo: cfg.ativo,
    status: cfg.status,
    qr: cfg.ativo ? cfg.qr : '',
    conectado_em: cfg.conectado_em,
    atualizado_em: cfg.atualizado_em,
    unidade_id: cfg.unidade_id,
    webhook_url: '/api/bot/webhook',
    token_servico: mascararSegredo(cfg.token_servico),
    tem_token_servico: !!cfg.token_servico,
    token_provedor: mascararSegredo(cfg.token_provedor),
    tem_token_provedor: !!cfg.token_provedor,
    webhook_token: mascararSegredo(cfg.webhook_token),
    tem_webhook_token: !!cfg.webhook_token,
    envio_whatsapp: false,
    modo: 'registro_somente'
  };
}
function idsEmpresasWhatsapp() {
  const ids = new Set([EMPRESA_PADRAO]);
  (DB.empresas || []).forEach(e => { const n = Number(e && e.id); if (n > 0) ids.add(n); });
  (DB.configuracoes_sistema || []).forEach(r => { if (r && r.chave === 'whatsapp_config') ids.add(Number(r.empresa_id) || EMPRESA_PADRAO); });
  (DB.bot_instancias || []).forEach(r => ids.add(Number(r && r.empresa_id) || EMPRESA_PADRAO));
  return [...ids];
}
// Número/instância são únicos entre empresas: outra empresa não pode
// cadastrar o mesmo destino (roteamento ambíguo = vazamento).
function conflitoWhatsapp(empresaId, numero, instancia) {
  const id = empresaIdDe(empresaId);
  for (const outra of idsEmpresasWhatsapp()) {
    if (outra === id) continue;
    const cfg = whatsappDaEmpresa(outra);
    if (numero && cfg.numero && foneEquivale(numero, cfg.numero)) return 'numero';
    if (instancia && cfg.instancia && cfg.instancia.toLowerCase() === String(instancia).toLowerCase()) return 'instancia';
  }
  if (instancia) {
    const linha = (DB.bot_instancias || []).find(r => String(r.instancia || '').toLowerCase() === String(instancia).toLowerCase()
      && Number(r.empresa_id || EMPRESA_PADRAO) !== id);
    if (linha) return 'instancia';
  }
  return null;
}
function sincronizarIndiceInstancia(empresaId, cfg) {
  // bot_instancias continua como índice de roteamento (colunas reais:
  // instancia/unidade_id/ativo/empresa_id), um registro por empresa.
  if (!cfg.instancia) return;
  DB.bot_instancias = DB.bot_instancias || [];
  let linha = DB.bot_instancias.find(r => String(r.instancia || '').toLowerCase() === cfg.instancia.toLowerCase()
    && Number(r.empresa_id || EMPRESA_PADRAO) === empresaId);
  if (!linha) linha = registroInstanciaLegado(empresaId);
  if (!linha) {
    linha = { id: nextId('bot_instancias'), criado_em: agora() };
    DB.bot_instancias.push(linha);
  }
  linha.instancia = cfg.instancia;
  linha.empresa_id = empresaId;
  linha.unidade_id = cfg.unidade_id || matrizDaEmpresa(empresaId);
  linha.ativo = cfg.ativo !== false;
  linha.atualizado_em = agora();
}
function gravarWhatsappDaEmpresa(empresaId, cfg) {
  const id = empresaIdDe(empresaId);
  const registro = {
    numero: cfg.numero || '', instancia: cfg.instancia || '', provedor: cfg.provedor || 'whatsapp-web.js',
    ativo: cfg.ativo !== false, status: cfg.status || 'SEM_NUMERO', qr: cfg.qr || '',
    conectado_em: cfg.conectado_em || null, unidade_id: cfg.unidade_id || matrizDaEmpresa(id),
    token_servico: cfg.token_servico || '', token_provedor: cfg.token_provedor || '',
    webhook_token: cfg.webhook_token || '', atualizado_em: agora()
  };
  salvarConfigSistema('whatsapp_config', JSON.stringify(registro), id);
  sincronizarIndiceInstancia(id, registro);
  // Espelho em memória do registro legado da própria empresa (leitores
  // antigos); colunas fora do schema são tratadas pela fila de persistência.
  const legado = registroInstanciaLegado(id);
  if (legado) {
    legado.numero = registro.numero; legado.instancia = registro.instancia;
    legado.status = registro.status; legado.qr = registro.qr;
    legado.token = registro.token_servico; legado.conectado_em = registro.conectado_em;
    legado.unidade_id = registro.unidade_id; legado.ativo = registro.ativo;
    legado.atualizado_em = registro.atualizado_em;
  }
  saveDB(['configuracoes_sistema', 'bot_instancias']);
  return whatsappDaEmpresa(id);
}
// Resolve o destino de uma mensagem que CHEGOU (webhook/serviço do bot).
// Destino informado e desconhecido NUNCA cai na empresa 1 nem em outra.
function resolverDestinoWhatsapp({ instancia, numero } = {}) {
  const nomeInstancia = String(instancia || '').trim();
  const numeroDestino = digitosFone(numero || '');
  if (!nomeInstancia && !numeroDestino) return { via: 'sem_destino' };
  let porInstancia = null; let porNumero = null;
  for (const id of idsEmpresasWhatsapp()) {
    const cfg = whatsappDaEmpresa(id);
    if (nomeInstancia && cfg.instancia && cfg.instancia.toLowerCase() === nomeInstancia.toLowerCase()) porInstancia = cfg;
    if (numeroDestino && cfg.numero && foneEquivale(numeroDestino, cfg.numero)) porNumero = cfg;
  }
  if (!porInstancia && nomeInstancia) {
    // Vínculo legado instância->unidade (env WHATSAPP_INSTANCIA_UNIDADE,
    // bot_config.instancia_unidade ou linha de bot_instancias).
    const unidadeId = atendimento.resolverUnidadePorInstancia({ db: DB, instancia: nomeInstancia, estrito: true });
    if (unidadeId) {
      const empresaId = empresaDaUnidade(unidadeId);
      porInstancia = { ...whatsappDaEmpresa(empresaId), unidade_id: unidadeId };
    }
  }
  if (porInstancia && porNumero && porInstancia.empresa_id !== porNumero.empresa_id) return { erro: 'ambiguo' };
  const cfg = porInstancia || porNumero;
  if (!cfg) return { erro: 'desconhecido' };
  if (!cfg.ativo) return { erro: 'inativo', cfg };
  return { cfg, via: porInstancia ? 'instancia' : 'numero' };
}
function empresaPorTokenServico(token) {
  if (!token) return null;
  for (const id of idsEmpresasWhatsapp()) {
    const cfg = whatsappDaEmpresa(id);
    if (cfg.token_servico && segredoValido(token, cfg.token_servico)) return cfg;
  }
  return null;
}
function salvarWhatsappDoPedido(req, res) {
  const u = req.usuario || {};
  if (!ehAdminERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a administração da empresa configura o WhatsApp.' });
  const empresaId = empresaIdDe(req);
  const body = req.body || {};
  const atual = whatsappDaEmpresa(empresaId);
  if (body.limpar === true) {
    const limpo = gravarWhatsappDaEmpresa(empresaId, { ...atual, numero: '', instancia: '', ativo: false, status: 'SEM_NUMERO', qr: '', conectado_em: null, token_servico: '', token_provedor: '', webhook_token: '' });
    return res.json({ sucesso: true, whatsapp: whatsappPublico(empresaId), estado: estadoWhatsapp(limpo) });
  }
  const numero = body.numero !== undefined ? digitosFone(body.numero) : atual.numero;
  if (numero && (numero.length < 10 || numero.length > 13)) {
    return res.status(400).json({ sucesso: false, erro: 'Informe o número com DDD, ex.: 41999998888.' });
  }
  const instancia = body.instancia !== undefined ? String(body.instancia || '').trim().slice(0, 120) : atual.instancia;
  if (!numero && !instancia) {
    return res.status(400).json({ sucesso: false, erro: 'Informe o número do WhatsApp da empresa (ou o nome da instância do provedor).' });
  }
  const provedor = body.provedor !== undefined ? String(body.provedor || '').toLowerCase() : atual.provedor;
  if (!WHATSAPP_PROVEDORES.includes(provedor)) {
    return res.status(400).json({ sucesso: false, erro: 'Provedor inválido. Use: ' + WHATSAPP_PROVEDORES.join(', ') + '.' });
  }
  let unidadeId = atual.unidade_id;
  if (body.unidade_id !== undefined && body.unidade_id !== null && body.unidade_id !== '') {
    unidadeId = Number(body.unidade_id);
    if (!daEmpresa(empresaId, DB.unidades || []).some(un => Number(un.id) === unidadeId)) {
      return res.status(422).json({ sucesso: false, erro: 'Unidade não pertence a esta empresa.' });
    }
  }
  const conflito = conflitoWhatsapp(empresaId, numero, instancia);
  if (conflito) {
    return res.status(409).json({ sucesso: false, erro: conflito === 'numero'
      ? 'Este número de WhatsApp já está configurado em outra empresa.'
      : 'Esta instância de WhatsApp já está configurada em outra empresa.' });
  }
  const segredoDoPedido = (valor, atualValor, remover, gerar) => {
    if (remover === true) return { valor: '', gerado: null };
    if (gerar === true) { const novo = crypto.randomBytes(24).toString('hex'); return { valor: novo, gerado: novo }; }
    const texto = typeof valor === 'string' ? valor.trim() : '';
    // Campo vazio ou máscara devolvida pela tela = mantém o segredo atual.
    if (!texto || /^•+$/.test(texto)) return { valor: atualValor || '', gerado: null };
    if (texto.length < 8 || texto.length > 300) return { erro: true };
    return { valor: texto, gerado: null };
  };
  const tokenProvedor = segredoDoPedido(body.token_provedor, atual.token_provedor, body.remover_token_provedor, false);
  const webhookToken = segredoDoPedido(body.webhook_token, atual.webhook_token, body.remover_webhook_token, body.gerar_webhook_token);
  const tokenServico = segredoDoPedido(null, atual.token_servico, false, body.gerar_token_servico);
  if (tokenProvedor.erro || webhookToken.erro) {
    return res.status(400).json({ sucesso: false, erro: 'Token deve ter entre 8 e 300 caracteres.' });
  }
  let tokenServicoFinal = tokenServico.valor;
  let tokenServicoGerado = tokenServico.gerado;
  if (!tokenServicoFinal) {
    tokenServicoFinal = crypto.randomBytes(16).toString('hex');
    tokenServicoGerado = tokenServicoFinal;
  }
  const numeroMudou = numero !== atual.numero || instancia !== atual.instancia;
  const cfg = gravarWhatsappDaEmpresa(empresaId, {
    ...atual, numero, instancia, provedor, unidade_id: unidadeId,
    ativo: body.ativo !== undefined ? body.ativo !== false : atual.ativo,
    status: numeroMudou ? 'AGUARDANDO_QR' : atual.status,
    qr: numeroMudou ? '' : atual.qr,
    conectado_em: numeroMudou ? null : atual.conectado_em,
    token_servico: tokenServicoFinal,
    token_provedor: tokenProvedor.valor,
    webhook_token: webhookToken.valor
  });
  const resposta = { sucesso: true, whatsapp: whatsappPublico(empresaId), estado: estadoWhatsapp(cfg) };
  // Segredo novo só aparece uma vez, nesta resposta, para o ADM da empresa.
  if (tokenServicoGerado) resposta.token_servico_gerado = tokenServicoGerado;
  if (webhookToken.gerado) resposta.webhook_token_gerado = webhookToken.gerado;
  return res.json(resposta);
}
app.get('/api/bot/whatsapp', (req, res) => res.json({ sucesso: true, whatsapp: whatsappPublico(req) }));
app.post('/api/bot/whatsapp', salvarWhatsappDoPedido);
// Compatibilidade com a tela atual (Bot no celular): mesma configuração,
// sempre a da empresa da sessão — nunca a de outra empresa.
app.get('/api/bot/instancia', (req, res) => {
  const pub = whatsappPublico(req);
  res.json({
    instancia: {
      numero: pub.numero, instancia: pub.instancia, provedor: pub.provedor, ativo: pub.ativo,
      configurado: pub.configurado, estado: pub.estado,
      status: pub.configurado ? pub.status : 'SEM_NUMERO', qr: pub.qr,
      atualizado_em: pub.atualizado_em, conectado_em: pub.conectado_em,
      unidade_id: pub.unidade_id, token: pub.token_servico, tem_token: pub.tem_token_servico,
      webhook_url: pub.webhook_url, tem_webhook_token: pub.tem_webhook_token, tem_token_provedor: pub.tem_token_provedor
    },
    servico: { qr_recebido: !!pub.qr, precisa_servico: true }
  });
});
app.post('/api/bot/instancia', (req, res) => {
  // Resposta antiga trazia o token; mantém só para o ADM da própria empresa.
  const jsonOriginal = res.json.bind(res);
  res.json = (corpo) => {
    if (corpo && corpo.sucesso && corpo.whatsapp) {
      const cfg = whatsappDaEmpresa(req);
      return jsonOriginal({ sucesso: true, instancia: { numero: cfg.numero, status: cfg.status, token: cfg.token_servico }, whatsapp: corpo.whatsapp });
    }
    return jsonOriginal(corpo);
  };
  return salvarWhatsappDoPedido(req, res);
});
// O serviço do bot (whatsapp-web.js) empurra o QR para cá. A empresa é a
// dona do token do serviço; token de outra empresa não mexe nesta.
app.post('/api/bot/instancia/qr', (req, res) => {
  const token = req.get('x-bot-token') || req.body?.token || req.query?.token || '';
  let cfg = empresaPorTokenServico(token);
  if (!cfg && token && process.env.BOT_TOKEN && segredoValido(token, process.env.BOT_TOKEN)) {
    cfg = whatsappDaEmpresa(EMPRESA_PADRAO);
  }
  if (!cfg && !token) {
    // Legado da Assados: sem token cadastrado em lugar nenhum, o fluxo
    // atual continua aceito somente para a empresa 1.
    const legado = whatsappDaEmpresa(EMPRESA_PADRAO);
    if (!legado.token_servico && !process.env.BOT_TOKEN) cfg = legado;
  }
  if (!cfg) return res.status(401).json({ sucesso: false, erro: 'Token do bot inválido.' });
  if (!cfg.configurado) return res.status(404).json({ sucesso: false, erro: 'Cadastre o número do bot primeiro.' });
  const qr = String(req.body?.qr || '').slice(0, 4000);
  const status = String(req.body?.status || (qr ? 'AGUARDANDO_LEITURA' : cfg.status)).toUpperCase().slice(0, 30);
  if (cfg.tem_config_propria || cfg.empresa_id !== EMPRESA_PADRAO) {
    gravarWhatsappDaEmpresa(cfg.empresa_id, {
      ...cfg, qr: status === 'CONECTADO' ? '' : qr, status,
      conectado_em: status === 'CONECTADO' ? agora() : cfg.conectado_em
    });
  } else {
    // Empresa 1 sem config nova: atualiza o registro legado como hoje.
    const legado = registroInstanciaLegado(EMPRESA_PADRAO);
    if (legado) {
      legado.qr = status === 'CONECTADO' ? '' : qr;
      legado.status = status;
      legado.atualizado_em = agora();
      if (status === 'CONECTADO') legado.conectado_em = agora();
      saveDB(['bot_instancias']);
    }
  }
  res.json({ sucesso: true, status, empresa_id: cfg.empresa_id });
});
app.post('/api/bot/instancia/desconectar', (req, res) => {
  const u = req.usuario || {};
  if (!ehAdminERP(u)) return res.status(403).json({ sucesso: false, erro: 'Somente a administração desconecta o bot.' });
  const cfg = whatsappDaEmpresa(req);
  if (!cfg.configurado) return res.status(404).json({ sucesso: false, erro: 'WhatsApp não configurado para esta empresa.' });
  gravarWhatsappDaEmpresa(cfg.empresa_id, { ...cfg, status: 'DESCONECTADO', qr: '' });
  res.json({ sucesso: true, status: 'DESCONECTADO', empresa_id: cfg.empresa_id });
});

// ===== DICAS E SAIDAS GRAFICAS DO NEGOCIO =====
app.get('/api/bot/dicas', (req, res) => {
  const vendas = daEmpresa(req, DB.vendas || []).filter(v => String(v.status || '').toUpperCase() !== 'CANCELADA');
  const hoje = new Date();
  const dias30 = new Date(Date.now() - 30 * 86400000).toISOString();
  const recentes = vendas.filter(v => String(v.data || v.created_at || '') >= dias30);
  const contagem = {};
  recentes.forEach(v => (v.itens || []).forEach(i => {
    const k = i.produto_nome || i.nome || 'Item';
    contagem[k] = (contagem[k] || 0) + Number(i.qty || i.quantidade || 0);
  }));
  const top = Object.entries(contagem).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([nome, qtd]) => ({ nome, qtd }));
  const total = recentes.reduce((s, v) => s + Number(v.total || 0), 0);
  const ticket = recentes.length ? total / recentes.length : 0;
  const semVenda = daEmpresa(req, DB.produtos || []).filter(p => p.status === 'ATIVO' && Number(p.preco_venda || 0) > 0 && !contagem[p.nome]);
  const estoqueBaixo = filtrarEstoquePorUsuario(daEmpresa(req, DB.estoque || []), req.usuario).filter(e => Number(e.qty || 0) <= 5).slice(0, 5);
  const dicas = [];
  if (top.length) dicas.push({ titulo: 'Seu campeao de vendas', valor: top[0].nome, detalhe: top[0].qtd + ' unidades em 30 dias', sugestao: 'Coloque o ' + top[0].nome + ' em destaque no topo do cardapio e crie um combo com bebida: tende a puxar o ticket medio.' });
  if (ticket > 0) dicas.push({ titulo: 'Ticket medio', valor: precoBR(ticket), detalhe: recentes.length + ' vendas em 30 dias', sugestao: ticket < 40 ? 'Ticket baixo: ofereca um adicional de R$ 5 a R$ 8 no fechamento ("quer acrescentar uma bebida gelada?").' : 'Ticket saudavel: mantenha o combo sugerido e ofereca encomenda para o fim de semana.' });
  if (semVenda.length) dicas.push({ titulo: 'Produto parado', valor: semVenda[0].nome, detalhe: 'sem saida nos ultimos 30 dias', sugestao: 'Teste uma oferta do dia com esse item ou use como brinde na compra acima de um valor.' });
  if (estoqueBaixo.length) dicas.push({ titulo: 'Estoque baixo', valor: estoqueBaixo[0].produto_nome || 'Item', detalhe: Number(estoqueBaixo[0].qty || 0) + ' restantes', sugestao: 'Programe producao ou transporte da matriz antes do fim de semana para nao perder venda.' });
  if (!dicas.length) dicas.push({ titulo: 'Comece por aqui', valor: 'Sem vendas registradas', detalhe: 'ainda nao ha historico', sugestao: 'Registre as primeiras vendas no PDV para o sistema comecar a sugerir combos e reposicao.' });
  res.json({ dicas, top, ticket_medio: Number(ticket.toFixed(2)), vendas_30d: recentes.length, total_30d: Number(total.toFixed(2)) });
});

app.post('/api/bot/responder', (req, res) => {
  // Quem pergunta: sessão do painel (empresa da sessão), serviço do bot
  // (empresa dona do token) ou destino informado. Destino desconhecido
  // não recebe resposta como se fosse outra empresa; sem nada disso,
  // o fluxo legado responde como a empresa 1 (serviço atual da Assados).
  const sessao = usuarioPorToken(req);
  if (sessao) return res.json({ resposta: responderBot(req.body?.mensagem, sessao), empresa_id: empresaIdDe(sessao) });
  const token = req.get('x-bot-token') || req.body?.token || '';
  const porToken = empresaPorTokenServico(token);
  if (porToken) {
    if (!porToken.ativo) return res.status(403).json({ sucesso: false, erro: 'WhatsApp desta empresa está inativo.' });
    return res.json({ resposta: responderBot(req.body?.mensagem, porToken.empresa_id), empresa_id: porToken.empresa_id });
  }
  if (token) return res.status(401).json({ sucesso: false, erro: 'Token do bot inválido.' });
  const destino = resolverDestinoWhatsapp({ instancia: req.body?.instancia || req.body?.instance, numero: req.body?.numero_destino || req.body?.destino });
  if (destino.erro === 'desconhecido' || destino.erro === 'ambiguo') {
    console.warn('[whatsapp] responder recusado: destino não configurado (instância=%s, número final %s).', String(req.body?.instancia || req.body?.instance || '-').slice(0, 60), digitosFone(req.body?.numero_destino || req.body?.destino).slice(-4) || '-');
    return res.status(404).json({ sucesso: false, erro: 'Número/instância de WhatsApp não configurado.' });
  }
  if (destino.erro === 'inativo') return res.status(403).json({ sucesso: false, erro: 'WhatsApp desta empresa está inativo.' });
  const empresaId = destino.cfg ? destino.cfg.empresa_id : EMPRESA_PADRAO;
  return res.json({ resposta: responderBot(req.body?.mensagem, empresaId), empresa_id: empresaId });
});
// Webhook do WhatsApp (Evolution API / Z-API / Twilio / Meta ou legado).
// Roteia pela instância/número de DESTINO para a empresa dona dele.
// Destino desconhecido é recusado com log — nunca cai na empresa 1.
// SOMENTE registra o atendimento no ERP; a resposta volta no retorno
// para o provedor/serviço entregar (nenhum envio sai daqui).
app.post('/api/bot/webhook', async (req, res) => {
  const entrada = atendimento.normalizarPayloadWebhook(req.body || {});
  if (entrada.ignorar) {
    return res.json({ sucesso: true, recebido: false, motivo: entrada.motivo, enviado: false });
  }
  const destino = resolverDestinoWhatsapp({ instancia: entrada.instancia, numero: entrada.destino_numero });
  // Token: o da empresa dona do destino e/ou o global do ambiente (legado
  // da Assados). Empresa sem token próprio e sem token global mantém o
  // fluxo atual; com qualquer um configurado, exige um deles válido.
  const tokenGlobal = process.env.WHATSAPP_WEBHOOK_TOKEN || process.env.ATENDIMENTO_WEBHOOK_TOKEN || '';
  const tokenEmpresa = destino.cfg ? (destino.cfg.webhook_token || '') : '';
  if (tokenGlobal || tokenEmpresa) {
    const recebido = req.get('x-webhook-token') || req.get('apikey') || req.query.token || '';
    const valido = (tokenGlobal && segredoValido(recebido, tokenGlobal)) || (tokenEmpresa && segredoValido(recebido, tokenEmpresa));
    if (!valido) return res.status(401).json({ sucesso: false, erro: 'Token do webhook inválido.' });
  }
  if (destino.erro) {
    console.warn('[whatsapp] webhook recusado (%s): provedor=%s instância=%s número destino final %s — nenhuma empresa assumiu a conversa.',
      destino.erro, entrada.provedor || '-', String(entrada.instancia || '-').slice(0, 60), digitosFone(entrada.destino_numero).slice(-4) || '-');
    if (destino.erro === 'inativo') {
      return res.status(403).json({ sucesso: false, erro: 'WhatsApp desta empresa está inativo.', codigo: 'whatsapp_inativo', enviado: false });
    }
    return res.status(404).json({ sucesso: false, erro: 'Número/instância de WhatsApp não configurado.', codigo: 'whatsapp_nao_configurado', enviado: false });
  }
  let empresaId; let unidadeId;
  if (destino.cfg) {
    empresaId = destino.cfg.empresa_id;
    unidadeId = destino.cfg.unidade_id || matrizDaEmpresa(empresaId);
  } else {
    // Sem destino no payload: fluxo legado atual (instância única da
    // Assados). Payload COM destino desconhecido já foi recusado acima.
    unidadeId = atendimento.resolverUnidadePorInstancia({ db: DB, instancia: entrada.instancia, fallback: 1 });
    empresaId = unidadeId ? empresaDaUnidade(unidadeId) : EMPRESA_PADRAO;
  }
  if (!unidadeId) {
    return res.status(422).json({ sucesso: false, erro: 'Instância do WhatsApp sem unidade vinculada.' });
  }
  try {
    const resultado = await atendimentoServico.registrarEntrada({
      unidade_id: unidadeId,
      canal: 'whatsapp',
      instancia: entrada.instancia,
      contato: entrada.contato,
      nome_contato: entrada.nome_contato,
      mensagem: entrada.mensagem,
      tipo: entrada.tipo,
      external_message_id: entrada.external_message_id,
      payload: entrada.payload,
      origem: 'whatsapp'
    });
    const resposta = responderBot(entrada.mensagem, empresaId);
    DB.bot_log = DB.bot_log || [];
    DB.bot_log.push(carimbarEmpresa(empresaId, {
      id: nextId('bot_log'), remetente: entrada.contato, mensagem: entrada.mensagem, resposta,
      categoria: resultado.registro ? resultado.registro.categoria : 'outro',
      registro_id: resultado.registro ? resultado.registro.id : null,
      provedor: entrada.provedor, enviado: false, data: agora()
    }));
    saveDB();
    return res.json({
      sucesso: true,
      recebido: !resultado.duplicada,
      duplicada: !!resultado.duplicada,
      enviado: false,
      categoria: resultado.registro ? resultado.registro.categoria : 'outro',
      registro_id: resultado.registro ? resultado.registro.id : null,
      protocolo: resultado.registro ? resultado.registro.protocolo : null,
      empresa_id: empresaId,
      unidade_id: unidadeId,
      resposta
    });
  } catch (e) {
    if (e && e.name === 'ErroAtendimento') {
      return res.status(e.status || 400).json({ sucesso: false, erro: e.message, codigo: e.codigo });
    }
    console.error('Erro no webhook de atendimento:', e.message);
    return res.status(500).json({ sucesso: false, erro: 'Falha ao registrar o atendimento.' });
  }
});
app.get('/api/bot/log', (req, res) => res.json({ log: daEmpresa(req, DB.bot_log || []).slice(-50).reverse() }));

// Status do WhatsApp DA EMPRESA DA SESSÃO (dashboard). Sem sessão, não
// expõe configuração de empresa nenhuma. O envio direto permanece
// desativado: registro no ERP + resposta devolvida ao provedor/serviço.
app.get('/api/bot/status', (req, res) => {
  const sessao = usuarioPorToken(req);
  if (!sessao) {
    return res.json({ configurado: false, estado: 'nao_configurado', provider: null, falta: [], envio_whatsapp: false, modo: 'registro_somente', atendimento: { webhook_url: '/api/bot/webhook', webhook_token_configurado: !!(process.env.WHATSAPP_WEBHOOK_TOKEN || process.env.ATENDIMENTO_WEBHOOK_TOKEN) } });
  }
  const cfg = whatsappDaEmpresa(sessao);
  const falta = [];
  if (!cfg.configurado) falta.push('número ou instância do WhatsApp da empresa');
  if (cfg.configurado && !cfg.ativo) falta.push('ativar o WhatsApp da empresa');
  const provedorComToken = ['evolution', 'zapi', 'twilio', 'meta'].includes(cfg.provedor);
  const tokenAmbiente = cfg.empresa_id === EMPRESA_PADRAO && !!(process.env.WHATSAPP_API_KEY || process.env.EVOLUTION_API_KEY || process.env.ZAPI_TOKEN);
  if (cfg.configurado && provedorComToken && !cfg.token_provedor && !tokenAmbiente) falta.push('token do provedor');
  res.json({
    configurado: cfg.configurado && cfg.ativo,
    estado: estadoWhatsapp(cfg),
    provider: cfg.configurado ? cfg.provedor : null,
    numero: cfg.numero || null,
    instancia: cfg.instancia || null,
    falta,
    envio_whatsapp: false,
    modo: 'registro_somente',
    atendimento: {
      webhook_url: '/api/bot/webhook',
      webhook_token_configurado: !!cfg.webhook_token || (cfg.empresa_id === EMPRESA_PADRAO && !!(process.env.WHATSAPP_WEBHOOK_TOKEN || process.env.ATENDIMENTO_WEBHOOK_TOKEN))
    }
  });
});
// ===== NOTIFICAÇÕES AO ADM (e-mail e celular/WhatsApp) =====
// Opt-in por empresa, guardado em configuracoes_sistema (chave
// 'notificacoes', JSON: config + registros + auditoria — mesmo padrão
// do WhatsApp/segmento, sem migração). Sem ativar, nada muda para a
// empresa. Envio honesto: e-mail só sai com SMTP configurado no
// ambiente; WhatsApp entra na fila do serviço do bot da própria
// empresa (token do serviço) e só vira 'enviado' com a confirmação
// dele. Sem canal/transporte, a tentativa fica 'nao_enviado' com o
// motivo — nunca finge enviado. Desligar vale na hora, inclusive
// cancelando o que estava pendente na fila.
function lerEstadoNotificacoes(empresaId) {
  let bruto = null;
  try { bruto = JSON.parse(configSistema('notificacoes', empresaId) || 'null'); } catch (e) { bruto = null; }
  const b = (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) ? bruto : {};
  return {
    config: notificacoes.normalizarConfig(b.config),
    registros: Array.isArray(b.registros) ? b.registros.filter(r => r && typeof r === 'object') : [],
    auditoria: Array.isArray(b.auditoria) ? b.auditoria.filter(r => r && typeof r === 'object') : []
  };
}
function gravarEstadoNotificacoes(empresaId, estado) {
  estado.registros = (estado.registros || []).slice(-300);
  estado.auditoria = (estado.auditoria || []).slice(-200);
  salvarConfigSistema('notificacoes', JSON.stringify(estado), empresaId);
  saveDB(['configuracoes_sistema']);
}
function auditarNotificacao(estado, ator, acao, detalhe) {
  estado.auditoria = estado.auditoria || [];
  estado.auditoria.push({
    em: agora(),
    ator: ator ? { nome: String(ator.nome || '').slice(0, 120), matricula: String(ator.matricula || '').slice(0, 60) } : null,
    acao,
    detalhe: String(detalhe || '').slice(0, 500)
  });
}
function novoIdNotificacao() {
  return 'ntf-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}
function estadoCanaisNotificacao(empresaId) {
  const whats = whatsappDaEmpresa(empresaId);
  return {
    email: {
      // Só o fato de estar configurado; host/usuário do SMTP não saem aqui.
      transporte_configurado: !!transporter,
      falta: transporter ? [] : ['configurar SMTP_HOST, SMTP_USER e SMTP_PASS no servidor']
    },
    whatsapp: {
      configurado: whats.configurado,
      ativo: whats.ativo,
      estado: estadoWhatsapp(whats),
      numero: whats.numero || null,
      falta: !whats.configurado
        ? ['configurar o WhatsApp da empresa em Bot no celular']
        : (!whats.ativo ? ['ativar o WhatsApp da empresa em Bot no celular']
          : (whats.status === 'CONECTADO' ? [] : ['conectar o serviço do bot (ler o QR em Bot no celular)']))
    }
  };
}
function visaoNotificacoes(empresaId) {
  const estado = lerEstadoNotificacoes(empresaId);
  return {
    config: estado.config,
    eventos_disponiveis: notificacoes.EVENTOS,
    canais_estado: estadoCanaisNotificacao(empresaId),
    registros: estado.registros.slice(-50).reverse(),
    auditoria: estado.auditoria.slice(-50).reverse()
  };
}
// Dispara um evento pelos canais ligados e escolhidos. Devolve os
// registros criados (um por canal tentado) e o motivo de supressão
// quando nada tentou (evento desligado / nenhum canal ligado).
async function dispararNotificacao(empresaId, evento, dados) {
  const id = empresaIdDe(empresaId);
  const d = dados || {};
  const estado = lerEstadoNotificacoes(id);
  const config = estado.config;
  const teste = d.teste === true;
  let canais;
  if (teste) {
    canais = (Array.isArray(d.canais) && d.canais.length ? d.canais : notificacoes.CANAIS)
      .filter(c => notificacoes.CANAIS.includes(c));
  } else {
    const decisao = notificacoes.decisaoDisparo(config, evento);
    if (!decisao.tentar.length) return { registros: [], suprimido: decisao.motivo, dedupe: 0 };
    canais = decisao.tentar;
  }
  const criados = [];
  let dedupe = 0;
  for (const canal of canais) {
    if (!teste && notificacoes.dedupeBloqueia(estado.registros, evento, canal, d.dedupe, Date.now())) {
      dedupe += 1;
      continue;
    }
    const canalCfg = config.canais[canal];
    const registro = {
      id: novoIdNotificacao(),
      evento,
      canal,
      destino: teste ? notificacoes.DESTINO_TESTE[canal] : canalCfg.destino,
      titulo: String(d.titulo || '').slice(0, 160),
      mensagem: String(d.mensagem || '').slice(0, 1000),
      status: 'nao_enviado',
      motivo: null,
      dedupe: d.dedupe || null,
      referencia: d.referencia || null,
      teste,
      criado_em: agora(),
      atualizado_em: agora(),
      enviado_em: null,
      expira_em: null
    };
    if (teste) {
      // Teste passa pela decisão real, mas o destino é fictício interno:
      // nada sai para terceiro, e o registro diz exatamente por quê.
      if (!canalCfg.ativo) {
        registro.status = 'suprimido';
        registro.motivo = 'Canal desligado — teste suprimido, nada foi enviado.';
      } else if (canal === 'email' && !transporter) {
        registro.motivo = 'E-mail não configurado no servidor (SMTP_HOST/SMTP_USER/SMTP_PASS) — teste registrado, nada saiu.';
      } else if (canal === 'whatsapp' && !whatsappDaEmpresa(id).configurado) {
        registro.motivo = 'WhatsApp da empresa não configurado (Bot no celular) — teste registrado, nada saiu.';
      } else if (canal === 'whatsapp' && !whatsappDaEmpresa(id).ativo) {
        registro.motivo = 'WhatsApp da empresa inativo (Bot no celular) — teste registrado, nada saiu.';
      } else {
        registro.motivo = 'Teste com destino fictício interno (' + registro.destino + ') — canal configurado, mas nada foi enviado para terceiro.';
      }
    } else if (canal === 'email') {
      if (!transporter) {
        registro.motivo = 'E-mail não configurado no servidor (SMTP_HOST/SMTP_USER/SMTP_PASS). Nada foi enviado.';
      } else {
        try {
          await transporter.sendMail({
            from: SMTP_USER,
            to: registro.destino,
            subject: '[LcA-ERP] ' + registro.titulo,
            text: registro.mensagem
          });
          registro.status = 'enviado';
          registro.enviado_em = agora();
          registro.motivo = null;
        } catch (e) {
          registro.status = 'falha';
          registro.motivo = 'Falha no envio por e-mail: ' + String(e && e.message || 'erro desconhecido').slice(0, 200);
        }
      }
    } else if (canal === 'whatsapp') {
      const whats = whatsappDaEmpresa(id);
      if (!whats.configurado) {
        registro.motivo = 'WhatsApp da empresa não configurado (Bot no celular). Nada foi enviado.';
      } else if (!whats.ativo) {
        registro.motivo = 'WhatsApp da empresa inativo (Bot no celular). Nada foi enviado.';
      } else {
        // Fila do serviço do bot da própria empresa: ele busca, envia
        // pelo número conectado e confirma; só aí vira 'enviado'.
        registro.status = 'pendente';
        registro.expira_em = new Date(Date.now() + 7 * 86400000).toISOString();
        registro.motivo = whats.status === 'CONECTADO'
          ? 'Na fila do serviço do bot da empresa, aguardando envio e confirmação.'
          : 'Na fila: aguardando o WhatsApp da empresa conectar (estado atual: ' + estadoWhatsapp(whats) + ').';
      }
    }
    registro.atualizado_em = agora();
    estado.registros.push(registro);
    criados.push(registro);
    auditarNotificacao(estado, d.ator || null, teste ? 'teste' : 'tentativa',
      evento + ' via ' + canal + ' → ' + registro.status + (registro.motivo ? ' (' + registro.motivo + ')' : ''));
  }
  if (criados.length) gravarEstadoNotificacoes(id, estado);
  return { registros: criados, suprimido: null, dedupe };
}
// Eventos de estado (assinatura, contas, estoque) avaliados sob demanda
// (botão verificar) e pela varredura periódica. Conta/estoque vão em
// resumo único por dia — anti-spam; assinatura avisa nas faixas 7/3/1
// dias e, vencida, uma vez por semana de atraso.
function coletarEventosNotificacao(empresaId) {
  const id = empresaIdDe(empresaId);
  const eventos = [];
  const hojeISO = hoje();
  const empresa = empresaAssinaturaDe(id);
  if (empresa) {
    const { estado } = assinaturaDaEmpresa(empresa);
    const referencia = estado.referencia || null;
    const dataBR = referencia ? referencia.split('-').reverse().join('/') : '';
    if ((estado.situacao === 'trial' || estado.situacao === 'ativa')) {
      const faixa = notificacoes.faixaVencimento(estado.dias_restantes);
      if (faixa !== null) {
        eventos.push({
          evento: 'assinatura_vencendo',
          titulo: 'Assinatura vencendo',
          mensagem: 'A assinatura do LcA-ERP da sua empresa vence em ' + dataBR
            + ' (' + estado.dias_restantes + ' dia(s)). Renove na tela Assinatura do painel para não interromper o uso.',
          dedupe: 'assinatura_vencendo:' + referencia + ':' + faixa,
          referencia: 'assinatura:' + referencia
        });
      }
    } else if (estado.situacao === 'vencida' || estado.situacao === 'bloqueada') {
      const atraso = Math.abs(Number(estado.dias_restantes) || 0);
      eventos.push({
        evento: 'assinatura_vencida',
        titulo: 'Assinatura vencida',
        mensagem: 'A assinatura do LcA-ERP da sua empresa venceu em ' + dataBR
          + ' (' + atraso + ' dia(s) de atraso). Regularize na tela Assinatura do painel.',
        dedupe: 'assinatura_vencida:' + referencia + ':' + Math.floor(atraso / 7),
        referencia: 'assinatura:' + referencia
      });
    }
  }
  const contasVencidas = daEmpresa(id, DB.contas || [])
    .filter(c => String(c.status || '').toUpperCase() === 'ABERTO' && c.vencimento && String(c.vencimento).slice(0, 10) < hojeISO);
  if (contasVencidas.length) {
    const total = contasVencidas.reduce((s, c) => s + Math.abs(Number(c.valor) || 0), 0);
    const maisAntiga = contasVencidas.map(c => String(c.vencimento).slice(0, 10)).sort()[0];
    eventos.push({
      evento: 'conta_vencida',
      titulo: 'Contas vencidas em aberto',
      mensagem: 'Sua empresa tem ' + contasVencidas.length + ' conta(s) vencida(s) em aberto, somando '
        + precoBR(total) + '. A mais antiga venceu em ' + maisAntiga.split('-').reverse().join('/')
        + '. Veja em Contas no painel do LcA-ERP.',
      dedupe: 'conta_vencida:' + hojeISO,
      referencia: 'contas:' + contasVencidas.length
    });
  }
  const produtos = daEmpresa(id, DB.produtos || []).filter(p => String(p.status || 'ATIVO').toUpperCase() === 'ATIVO');
  const minimoPorProduto = new Map();
  produtos.forEach(p => {
    const minimo = Number(p.estoque_minimo);
    if (Number.isFinite(minimo) && minimo > 0) minimoPorProduto.set(String(p.id), { nome: p.nome || ('Produto ' + p.id), minimo, qty: 0, temLinha: false });
  });
  daEmpresa(id, DB.estoque || []).forEach(e => {
    const item = minimoPorProduto.get(String(e.produto_id));
    if (item) { item.qty += Number(e.qty) || 0; item.temLinha = true; }
  });
  const abaixo = [...minimoPorProduto.values()].filter(i => i.temLinha && i.qty < i.minimo);
  if (abaixo.length) {
    const lista = abaixo.slice(0, 5).map(i => i.nome + ' (' + i.qty + ' de ' + i.minimo + ')').join('; ');
    eventos.push({
      evento: 'estoque_minimo',
      titulo: 'Estoque abaixo do mínimo',
      mensagem: abaixo.length + ' produto(s) abaixo do estoque mínimo: ' + lista
        + (abaixo.length > 5 ? ' e outros.' : '.') + ' Veja em Estoque no painel do LcA-ERP.',
      dedupe: 'estoque_minimo:' + hojeISO,
      referencia: 'estoque:' + abaixo.length
    });
  }
  return eventos;
}
async function verificarNotificacoesEmpresa(empresaId, ator) {
  const id = empresaIdDe(empresaId);
  const estado = lerEstadoNotificacoes(id);
  // Pendente vencido (bot nunca buscou em 7 dias) vira não-enviado claro.
  let mudou = false;
  estado.registros.forEach(r => {
    if (r.status === 'pendente' && r.expira_em && r.expira_em < agora()) {
      r.status = 'nao_enviado';
      r.motivo = 'Expirou na fila: o serviço do bot da empresa não confirmou o envio em 7 dias.';
      r.atualizado_em = agora();
      mudou = true;
    }
  });
  if (mudou) gravarEstadoNotificacoes(id, estado);
  const resultado = { avaliados: 0, registros: [], suprimidos: [], dedupe: 0 };
  for (const ev of coletarEventosNotificacao(id)) {
    resultado.avaliados += 1;
    const r = await dispararNotificacao(id, ev.evento, { ...ev, ator: ator || null });
    resultado.registros.push(...r.registros);
    resultado.dedupe += r.dedupe || 0;
    if (r.suprimido) resultado.suprimidos.push({ evento: ev.evento, motivo: r.suprimido });
  }
  return resultado;
}
function exigirAdminNotificacoes(req, res) {
  if (!ehAdminERP(req.usuario || {})) {
    res.status(403).json({ sucesso: false, erro: 'Somente a administração da empresa configura as notificações.' });
    return false;
  }
  return true;
}
app.get('/api/notificacoes', (req, res) => {
  if (!exigirAdminNotificacoes(req, res)) return;
  res.json({ sucesso: true, ...visaoNotificacoes(empresaIdDe(req)) });
});
app.post('/api/notificacoes', (req, res) => {
  if (!exigirAdminNotificacoes(req, res)) return;
  const empresaId = empresaIdDe(req);
  const estado = lerEstadoNotificacoes(empresaId);
  const validacao = notificacoes.validarSalvar(req.body || {}, estado.config);
  if (validacao.erro) return res.status(400).json({ sucesso: false, erro: validacao.erro });
  const ator = { nome: (req.usuario && req.usuario.nome) || '', matricula: (req.usuario && req.usuario.matricula) || '' };
  const antes = notificacoes.canaisAtivos(estado.config);
  estado.config = notificacoes.aplicarOptIn(validacao.config, ator, agora());
  const depois = notificacoes.canaisAtivos(estado.config);
  // Desligar vale na hora: pendente de canal desligado é suprimido já.
  let cancelados = 0;
  estado.registros.forEach(r => {
    if (r.status === 'pendente' && !estado.config.canais[r.canal].ativo) {
      r.status = 'suprimido';
      r.motivo = 'Canal desligado pelo ADM antes do envio — suprimido.';
      r.atualizado_em = agora();
      cancelados += 1;
    }
  });
  const eventosLigados = notificacoes.EVENTO_IDS.filter(e => estado.config.eventos[e]);
  auditarNotificacao(estado, ator, 'configuracao',
    'Canais ativos: ' + (depois.join(', ') || 'nenhum') + ' (antes: ' + (antes.join(', ') || 'nenhum') + ')'
    + '; eventos: ' + (eventosLigados.join(', ') || 'nenhum')
    + '; opt-in: ' + (estado.config.opt_in.ativo ? 'ativo' : 'inativo')
    + (cancelados ? '; pendentes suprimidos: ' + cancelados : ''));
  gravarEstadoNotificacoes(empresaId, estado);
  res.json({
    sucesso: true,
    mensagem: depois.length
      ? 'Notificações ligadas (' + depois.join(' + ') + '). Opt-in registrado.'
      : 'Notificações desligadas. Nada será enviado.',
    pendentes_suprimidos: cancelados,
    ...visaoNotificacoes(empresaId)
  });
});
app.post('/api/notificacoes/teste', async (req, res) => {
  if (!exigirAdminNotificacoes(req, res)) return;
  const empresaId = empresaIdDe(req);
  const canal = req.body && req.body.canal ? String(req.body.canal) : null;
  if (canal && !notificacoes.CANAIS.includes(canal)) {
    return res.status(400).json({ sucesso: false, erro: 'Canal inválido. Use email ou whatsapp.' });
  }
  const ator = { nome: (req.usuario && req.usuario.nome) || '', matricula: (req.usuario && req.usuario.matricula) || '' };
  const r = await dispararNotificacao(empresaId, 'teste', {
    teste: true,
    canais: canal ? [canal] : notificacoes.CANAIS,
    titulo: 'Teste de notificação',
    mensagem: 'Teste de notificação do LcA-ERP (destino fictício interno).',
    ator
  });
  res.json({
    sucesso: true,
    mensagem: 'Teste registrado com destino fictício interno — nada foi enviado para terceiro. Veja o motivo em cada registro.',
    ...visaoNotificacoes(empresaId),
    tentativas: r.registros
  });
});
app.post('/api/notificacoes/verificar', async (req, res) => {
  if (!exigirAdminNotificacoes(req, res)) return;
  const empresaId = empresaIdDe(req);
  const ator = { nome: (req.usuario && req.usuario.nome) || '', matricula: (req.usuario && req.usuario.matricula) || '' };
  const resultado = await verificarNotificacoesEmpresa(empresaId, ator);
  res.json({
    sucesso: true,
    mensagem: resultado.avaliados
      ? 'Verificação feita: ' + resultado.avaliados + ' evento(s) presente(s), '
        + resultado.registros.length + ' tentativa(s) registrada(s)'
        + (resultado.dedupe ? ', ' + resultado.dedupe + ' já avisado(s) (anti-spam)' : '') + '.'
      : 'Verificação feita: nenhum evento presente agora (assinatura, contas vencidas e estoque mínimo em dia).',
    ...visaoNotificacoes(empresaId),
    avaliados: resultado.avaliados,
    tentativas: resultado.registros,
    suprimidos: resultado.suprimidos,
    dedupe: resultado.dedupe
  });
});
// Fila do serviço do bot: só a empresa dona do token do serviço busca e
// confirma os pendentes dela; token de outra empresa não vê nada aqui.
function empresaDaFilaNotificacoes(req, res) {
  const token = req.get('x-bot-token') || (req.body && req.body.token) || req.query.token || '';
  let cfg = empresaPorTokenServico(token);
  if (!cfg && token && process.env.BOT_TOKEN && segredoValido(token, process.env.BOT_TOKEN)) {
    cfg = whatsappDaEmpresa(EMPRESA_PADRAO);
  }
  if (!cfg) {
    res.status(401).json({ sucesso: false, erro: 'Token do bot inválido.' });
    return null;
  }
  return cfg;
}
app.get('/api/bot/notificacoes/fila', (req, res) => {
  const cfg = empresaDaFilaNotificacoes(req, res);
  if (!cfg) return;
  const estado = lerEstadoNotificacoes(cfg.empresa_id);
  const pendentes = estado.config.canais.whatsapp.ativo
    ? estado.registros.filter(r => r.canal === 'whatsapp' && r.status === 'pendente' && !r.teste
      && (!r.expira_em || r.expira_em >= agora()))
    : [];
  res.json({
    sucesso: true,
    empresa_id: cfg.empresa_id,
    notificacoes: pendentes.slice(0, 20).map(r => ({
      id: r.id, evento: r.evento, destino: r.destino, titulo: r.titulo, mensagem: r.mensagem, criado_em: r.criado_em
    }))
  });
});
app.post('/api/bot/notificacoes/confirmar', (req, res) => {
  const cfg = empresaDaFilaNotificacoes(req, res);
  if (!cfg) return;
  const idRegistro = String((req.body && req.body.id) || '');
  const estado = lerEstadoNotificacoes(cfg.empresa_id);
  const registro = estado.registros.find(r => r.id === idRegistro && r.canal === 'whatsapp');
  if (!registro) return res.status(404).json({ sucesso: false, erro: 'Notificação não encontrada nesta empresa.' });
  if (registro.status !== 'pendente') {
    return res.json({ sucesso: true, ja_resolvido: true, status: registro.status });
  }
  if (req.body && req.body.enviado === true) {
    registro.status = 'enviado';
    registro.enviado_em = agora();
    registro.motivo = null;
  } else {
    registro.status = 'falha';
    registro.motivo = 'O serviço do bot não conseguiu enviar: '
      + String((req.body && req.body.erro) || 'erro não informado').slice(0, 200);
  }
  registro.atualizado_em = agora();
  auditarNotificacao(estado, null, 'confirmacao_bot', registro.evento + ' via whatsapp → ' + registro.status);
  gravarEstadoNotificacoes(cfg.empresa_id, estado);
  res.json({ sucesso: true, status: registro.status });
});
// Novo pedido da loja avisa na hora (se o ADM ligou o evento e um canal).
function notificarNovoPedidoLoja(pedido) {
  const empresaId = empresaIdDe(pedido);
  const estado = lerEstadoNotificacoes(empresaId);
  if (!estado.config.eventos.novo_pedido_loja || !notificacoes.canaisAtivos(estado.config).length) return;
  dispararNotificacao(empresaId, 'novo_pedido_loja', {
    titulo: 'Novo pedido da loja',
    mensagem: 'Novo pedido ' + (pedido.numero || pedido.id) + ' na loja da sua empresa: '
      + (pedido.cliente_nome || 'cliente') + ', total ' + precoBR(pedido.total)
      + ' (' + (pedido.tipo_entrega || 'entrega') + '). Veja em Pedidos da loja no painel do LcA-ERP.',
    dedupe: 'novo_pedido_loja:' + pedido.id,
    referencia: 'pedido:' + pedido.id
  }).catch(e => console.error('[notificacoes] novo pedido:', e && e.message));
}
// Varredura periódica dos eventos de estado, só para empresas com
// opt-in ativo. 6 em 6 horas; a primeira 5 min após subir.
function varrerNotificacoes() {
  try {
    const ids = new Set();
    (DB.configuracoes_sistema || []).forEach(r => {
      if (r && r.chave === 'notificacoes') ids.add(Number(r.empresa_id) || EMPRESA_PADRAO);
    });
    ids.forEach(id => {
      const estado = lerEstadoNotificacoes(id);
      if (!estado.config.opt_in.ativo) return;
      verificarNotificacoesEmpresa(id, null)
        .catch(e => console.error('[notificacoes] varredura empresa', id, e && e.message));
    });
  } catch (e) { console.error('[notificacoes] varredura:', e && e.message); }
}
const timerNotificacoes = setInterval(varrerNotificacoes, 6 * 3600000);
if (timerNotificacoes.unref) timerNotificacoes.unref();
const timerNotificacoesInicial = setTimeout(varrerNotificacoes, 5 * 60000);
if (timerNotificacoesInicial.unref) timerNotificacoesInicial.unref();

// Chat do painel: registra o atendimento no ERP e NUNCA envia pelo WhatsApp.
const botVendas = require('./bot-vendas');
app.post('/api/bot/chat', async (req, res, next) => {
  const sessaoLogada = usuarioPorToken(req);
  if (sessaoLogada && !req.loja_empresa_id) return next();
  // Visitante do site: bot de vendas por etapas, pedido real, sem WhatsApp.
  // Produtos, nome, taxa, sessão e pedido são os da loja visitada.
  try {
    const empresaId = empresaIdDe(req);
    const cfg = lerConfigSite(empresaId);
    const produtosLoja = daEmpresa(empresaId, DB.produtos || []).filter(p => p.categoria !== 'Insumos' && p.status === 'ATIVO' && Number(p.preco_venda || 0) > 0 && !ehProdutoTeste(p));
    const ehAlimentacao = empresaId === EMPRESA_PADRAO || SEGMENTOS_ALIMENTACAO.includes(cfg.segmento);
    const r = await botVendas.conversar({
      sessaoId: 'empresa-' + empresaId + '-' + (req.body?.sessao || req.ip),
      mensagem: req.body?.mensagem || req.body?.message || '',
      ctx: {
        nomeLoja: cfg.nomeLoja, taxaEntrega: cfg.taxaEntrega,
        rotuloCatalogo: ehAlimentacao ? 'cardápio' : 'catálogo',
        exemploPedido: ehAlimentacao ? '"2 frango assado e 1 bolo"' : (produtosLoja[0] ? '"1 ' + produtosLoja[0].nome + '"' : '"o nome do produto"'),
        horario: empresaId === EMPRESA_PADRAO ? undefined : 'Consulte o horário de atendimento da loja ou faça seu pedido pelo site.',
        produtos: produtosLoja,
        criarPedido: (body) => criarPedidoSite(body, empresaId)
      }
    });
    return res.json({ ...r, enviado: false });
  } catch (e) {
    console.error('Erro no bot de vendas:', e.message);
    return res.json({ resposta: 'Tive um problema aqui. Pode tentar de novo? Se preferir, use o carrinho do site.', enviado: false });
  }
}, async (req, res) => {
  const msg = req.body.mensagem || req.body.message || req.body.text || '';
  const numero = req.body.numero || req.body.from || 'painel';
  const sessao = usuarioPorToken(req);
  const resposta = responderBot(msg, sessao);
  let registroId = null;
  try {
    const unidadeId = sessao ? (Number(sessao.unidade_id) || matrizDaEmpresa(sessao)) : null;
    if (numero && numero !== 'painel' && unidadeId) {
      const resultado = await atendimentoServico.registrarEntrada({
        unidade_id: unidadeId,
        canal: 'whatsapp',
        contato: numero,
        nome_contato: sessao ? sessao.nome : 'Painel',
        mensagem: msg,
        tipo: 'texto',
        origem: 'painel',
        criado_por: sessao ? (sessao.matricula || sessao.id) : 'painel'
      });
      registroId = resultado.registro ? resultado.registro.id : null;
    }
  } catch (e) { console.error('Erro ao registrar chat do painel no atendimento:', e.message); }
  DB.bot_log = DB.bot_log || [];
  DB.bot_log.push(carimbarEmpresa(sessao, { id: nextId('bot_log'), remetente: numero, mensagem: msg, resposta, origem: 'painel', enviado: false, data: agora() }));
  saveDB();
  res.json({
    resposta,
    enviado: false,
    motivo: whatsappDaEmpresa(sessao).configurado
      ? 'Envio automático desativado: o atendimento é somente registrado no ERP.'
      : 'WhatsApp não configurado para esta empresa: configure em Bot no celular. Nada foi enviado por outra empresa.',
    whatsapp_configurado: whatsappDaEmpresa(sessao).configurado,
    registro_id: registroId
  });
});

// ===== ATENDIMENTO (painel) — isolamento por filial/matriz =====
const autenticarAtendimento = (req, res, next) => {
  const sessao = usuarioPorToken(req);
  if (!sessao) return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada. Faça login novamente.' });
  req.usuario = sessao;
  return next();
};
app.use('/api/atendimento', atendimento.criarRouterAtendimento({
  servico: atendimentoServico,
  autenticar: autenticarAtendimento
}));

// ===== IA VENDAS =====
app.get('/api/ia-vendas/metricas', (req, res) => res.json({ total_pedidos: daEmpresa(req, DB.ia_pedidos || []).length, receita_ia: daEmpresa(req, DB.ia_pedidos || []).reduce((s, p) => s + Number(p.total || 0), 0), clientes_site: new Set(daEmpresa(req, DB.ia_pedidos || []).map(p => p.cliente_nome)).size }));
app.get('/api/ia-vendas/produtos-recomendados', (req, res) => res.json({ recomendados: daEmpresa(req, DB.produtos || []).filter(p => p.categoria !== 'Insumos').slice(0, 5) }));
app.post('/api/ia-vendas/chat', (req, res) => {
  const msg = (req.body.mensagem || '').toLowerCase();
  let resposta = responderBot(msg, req);
  let produtos = [];
  if (msg.includes('combo') || msg.includes('promo') || msg.includes('recomenda')) {
    produtos = daEmpresa(req, DB.produtos || []).filter(p => ['Pães', 'Bolos', 'Assados', 'Salgados'].includes(p.categoria)).slice(0, 3);
    resposta = 'Montei um combo especial para você: ' + produtos.map(p => p.nome + ' (' + fmt(p.preco_venda) + ')').join(', ') + '. Posso adicionar ao pedido?';
  }
  res.json({ resposta, produtos });
});
app.post('/api/ia-vendas/salvar-pedido', (req, res) => {
  const pedido = { ...req.body, id: nextId('ia_pedidos'), status: 'CONFIRMADO', data: agora() };
  DB.ia_pedidos.push(carimbarEmpresa(req, pedido));
  DB.pedidos_site.push(carimbarEmpresa(req, { ...req.body, id: novoIdLegado('pedidos_site'), origem: 'site_ia', status: 'CONFIRMADO', nf_emitida: false, data: agora() }));
  saveDB();
  res.json({ sucesso: true, pedido_id: pedido.id });
});

// ===== GERENTE =====
app.get('/api/gerente/status-modulos', (req, res) => {
  const modulos = [
    { modulo: 'Vendas Hoje', valor: fmt(daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === hoje()).reduce((s, v) => s + Number(v.total || 0), 0)), status: 'ok' },
    { modulo: 'Caixa', valor: daEmpresa(req, DB.caixas || []).some(c => c.status === 'aberto') ? 'Aberto' : 'Fechado', status: daEmpresa(req, DB.caixas || []).some(c => c.status === 'aberto') ? 'ok' : 'atencao' },
    { modulo: 'Tesouraria', valor: daEmpresa(req, DB.tesouraria || []).some(t => t.status === 'aberta' && t.data === hoje()) ? 'Aberta' : 'Fechada', status: daEmpresa(req, DB.tesouraria || []).some(t => t.status === 'aberta' && t.data === hoje()) ? 'ok' : 'atencao' },
    { modulo: 'Estoque Baixo', valor: daEmpresa(req, DB.estoque || []).filter(e => Number(e.qty || 0) < 20).length + ' itens', status: daEmpresa(req, DB.estoque || []).filter(e => Number(e.qty || 0) < 20).length ? 'critico' : 'ok' },
    { modulo: 'Remessas em Trânsito', valor: daEmpresa(req, DB.remessas || []).filter(r => r.status !== 'recebida').length, status: daEmpresa(req, DB.remessas || []).filter(r => r.status !== 'recebida').length ? 'atencao' : 'ok' },
    { modulo: 'Ponto Incompleto', valor: daEmpresa(req, DB.ponto || []).filter(p => p.situacao === 'incompleto').length, status: daEmpresa(req, DB.ponto || []).filter(p => p.situacao === 'incompleto').length ? 'atencao' : 'ok' }
  ];
  res.json({ modulos });
});
app.get('/api/gerente/relatorio-vendas', (req, res) => {
  const vendas = [];
  for (let i = 6; i >= 0; i--) {
    const ds = deslocarDataSP(hoje(), -i);
    const doDia = daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === ds);
    vendas.push({ dia: ds, origem: 'loja', valor: doDia.filter(v => v.origem !== 'site').reduce((s, v) => s + Number(v.total || 0), 0) });
    vendas.push({ dia: ds, origem: 'site', valor: doDia.filter(v => v.origem === 'site' || v.origem === 'ifood').reduce((s, v) => s + Number(v.total || 0), 0) });
  }
  res.json({ vendas });
});

// ===== SITE (página pública com chatbot para celular) =====
// Produto ATIVO sem preco nao entra no cardapio (evita R$ 0,00 no site).
// Campos que podem ir para o navegador de qualquer cliente (sem custo, fornecedor ou margem).
/* Itens de teste (SKU com prefixo TST-, ex.: TST-ITEM do sql/19) existem
   no estoque para os testes internos, mas nunca aparecem na loja pública
   (09/12/2026: o "Item Teste" R$ 10,00 estava visível no site). */
function ehProdutoTeste(p){ return /^TST-/i.test(String((p && (p.sku || p.codigo)) || '').trim()); }
function produtoPublico(p) {
  const empresaId = empresaIdDe(p);
  const unidadeDoProduto = daEmpresa(empresaId, DB.unidades || []).some(u => Number(u.id) === Number(p.unidade_id))
    ? Number(p.unidade_id)
    : unidadeMatrizEmpresa(empresaId);
  return {
    id: p.id, nome: p.nome, categoria: p.categoria, preco_venda: Number(p.preco_venda || 0),
    unidade_id: unidadeDoProduto, status: p.status,
    descricao: p.descricao || '', imagem: p.imagem || p.foto || ''
  };
}
app.get('/api/site/produtos', (req, res) => res.json({ produtos: daEmpresa(req, DB.produtos || []).filter(p => p.categoria !== 'Insumos' && p.status === 'ATIVO' && Number(p.preco_venda || 0) > 0 && !ehProdutoTeste(p)).map(produtoPublico) }));
const CONFIG_SITE_PADRAO = {
  nomeLoja: 'Assados Nobre', titulo: 'Seu sabor favorito, no conforto da sua casa',
  descricao: 'Faça seu pedido online e receba com praticidade.', corPrincipal: '#a63b25', corFundo: '#fffaf5',
  logo: '', imagemDestaque: '', animacao: 'suave', promocaoAtiva: false, promocaoTitulo: 'Oferta relâmpago',
  promocaoTexto: '', cupomAtivo: false, cupomCodigo: 'BEMVINDO', cupomDesconto: 10, taxaEntrega: 0,
  instagram: '', facebook: '', whatsapp: ''
};
// Padrão da vitrine por empresa: a Assados mantém exatamente o padrão de
// hoje; qualquer outra empresa nasce com a própria identidade (nome
// fantasia/logo/segmento publicados) — nunca com nome, cupom, promoção ou
// contatos da Assados.
function configSitePadrao(empresaId){
  const id = empresaIdDe(empresaId);
  if (id === EMPRESA_PADRAO) return { ...CONFIG_SITE_PADRAO };
  const nome = nomePublicoEmpresa(id);
  return {
    nomeLoja: nome,
    titulo: 'Bem-vindo à ' + nome,
    descricao: 'Faça seu pedido online e receba com praticidade.',
    corPrincipal: '#2563eb', corFundo: '#f8fafc',
    logo: configSistema('empresa_logo', id) || '', imagemDestaque: '', animacao: 'suave',
    promocaoAtiva: false, promocaoTitulo: 'Oferta especial', promocaoTexto: '',
    cupomAtivo: false, cupomCodigo: '', cupomDesconto: 0, taxaEntrega: 0,
    instagram: '', facebook: '', whatsapp: ''
  };
}
function lerConfigSite(empresaId){
  const id = empresaIdDe(empresaId);
  const registro = daEmpresa(id, DB.bot_config || []).find(x => x.nome === 'site_config');
  let salvo = {};
  try { salvo = registro ? (JSON.parse(registro.valor || '{}') || {}) : {}; } catch { salvo = {}; }
  const config = { ...configSitePadrao(id), ...salvo };
  if (id !== EMPRESA_PADRAO) {
    // Configuração salva antes da loja por empresa pode ter herdado os
    // padrões da Assados no editor; isso é vazamento de padrão, não
    // escolha do dono — volta para a identidade da empresa.
    if (config.nomeLoja === CONFIG_SITE_PADRAO.nomeLoja) config.nomeLoja = nomePublicoEmpresa(id);
    if (config.titulo === CONFIG_SITE_PADRAO.titulo) config.titulo = 'Bem-vindo à ' + nomePublicoEmpresa(id);
    if (!config.logo) config.logo = configSistema('empresa_logo', id) || '';
  }
  const identidade = identidadePublicaEmpresa(id);
  config.empresa_id = id;
  config.loja_slug = identidade.loja_slug;
  config.loja_url = identidade.loja_url;
  config.segmento = identidade.segmento;
  config.segmento_rotulo = identidade.segmento_rotulo;
  return config;
}
function textoSite(valor, max = 180){ return String(valor == null ? '' : valor).trim().slice(0, max); }
function urlSite(valor){
  const url = textoSite(valor, 1000);
  if (!url) return '';
  try { const parsed = new URL(url); return ['https:', 'http:'].includes(parsed.protocol) ? url : ''; }
  catch { return ''; }
}
function imagemSite(valor){
  const imagem = String(valor || '');
  if (imagem.length > 6 * 1024 * 1024) return '';
  return /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(imagem) ? imagem : urlSite(imagem);
}
function normalizarConfigSite(input = {}, empresaId){
  const padrao = configSitePadrao(empresaId);
  const cor = (v, fallback) => /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : fallback;
  return {
    nomeLoja: textoSite(input.nomeLoja, 80) || padrao.nomeLoja,
    titulo: textoSite(input.titulo, 120) || padrao.titulo,
    descricao: textoSite(input.descricao, 300),
    corPrincipal: cor(input.corPrincipal, padrao.corPrincipal), corFundo: cor(input.corFundo, padrao.corFundo),
    logo: imagemSite(input.logo), imagemDestaque: imagemSite(input.imagemDestaque),
    animacao: ['suave', 'brilho', 'nenhuma'].includes(input.animacao) ? input.animacao : 'suave',
    promocaoAtiva: input.promocaoAtiva === true || input.promocaoAtiva === 'true',
    promocaoTitulo: textoSite(input.promocaoTitulo, 80) || padrao.promocaoTitulo,
    promocaoTexto: textoSite(input.promocaoTexto, 200),
    cupomAtivo: input.cupomAtivo === true || input.cupomAtivo === 'true',
    cupomCodigo: textoSite(input.cupomCodigo, 24).toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    cupomDesconto: Math.max(0, Math.min(80, Number(input.cupomDesconto) || 0)),
    taxaEntrega: Math.max(0, Math.min(500, Number(input.taxaEntrega) || 0)),
    instagram: urlSite(input.instagram), facebook: urlSite(input.facebook),
    whatsapp: textoSite(input.whatsapp, 30).replace(/[^0-9+]/g, '')
  };
}
function cadastrarClienteDoPedido(pedido){
  DB.clientes = DB.clientes || [];
  DB.fidelidade = DB.fidelidade || [];
  const telefone = String(pedido.telefone || '').replace(/\D/g, '');
  let cliente = daEmpresa(pedido, DB.clientes).find(c => String(c.telefone || '').replace(/\D/g, '') === telefone);
  if (!cliente) {
    cliente = { id: nextId('clientes'), nome: pedido.cliente_nome, cpf_cnpj: '', telefone: pedido.telefone, email: pedido.email || '', ativo: true, pontos_disponiveis: 0, valor_total_gasto: 0, data_cadastro: hoje(), origem: 'site' };
    DB.clientes.push(carimbarEmpresa(pedido, cliente));
  } else {
    cliente.nome = pedido.cliente_nome || cliente.nome;
    cliente.email = pedido.email || cliente.email || '';
  }
  if (!(DB.fidelidade || []).some(f => String(f.cliente_id) === String(cliente.id))) DB.fidelidade.push(carimbarEmpresa(pedido, { id: nextId('fidelidade'), cliente_id: cliente.id, pontos_total: 0, pontos_disponiveis: 0, pontos_resgatados: 0, valor_total_gasto: 0, atualizado_em: agora() }));
  return cliente;
}
// Número público do pedido do site: sequencial por dia e por empresa
// (PED-AAAAMMDD-NNNN). Nunca NaN: sem pedido no dia, começa em 0001.
// A consulta pública também é escopada pela loja, então números iguais
// em empresas diferentes não se misturam.
function gerarNumeroPedidoSite(empresaId){
  const dia = hoje().replace(/-/g, '');
  const prefixo = 'PED-' + dia + '-';
  let maior = 0;
  for (const p of daEmpresa(empresaId, DB.site_pedidos || DB.pedidos_site || [])){
    const n = String(p.numero || p.codigo || '');
    if (!n.startsWith(prefixo)) continue;
    const seq = Number(n.slice(prefixo.length));
    if (Number.isFinite(seq) && seq > maior) maior = seq;
  }
  return prefixo + String(maior + 1).padStart(4, '0');
}

// Rótulos em português dos status do pedido do site (nada de código cru na tela).
const STATUS_PEDIDO_SITE = {
  SOLICITADO: 'Pedido solicitado',
  AGUARDANDO_PDV: 'No Financeiro',
  AGUARDANDO_ENTREGA: 'Liberado pelo caixa',
  EM_ENTREGA: 'Saiu para entrega',
  ENTREGUE: 'Entregue',
  RETIRADO: 'Retirado no balcão',
  CONCLUIDO: 'Pagamento confirmado',
  CANCELADO: 'Cancelado'
};
function rotuloStatusPedidoSite(status){ return STATUS_PEDIDO_SITE[String(status || '')] || String(status || '—'); }

// Registra um passo na linha do tempo do pedido (com data/hora).
function registrarPassoPedidoSite(pedido, passo, rotulo){
  if (!Array.isArray(pedido.historico)) pedido.historico = [];
  if (!pedido.historico.length) pedido.historico.push({ passo: 'SOLICITADO', rotulo: 'Pedido solicitado', em: pedido.data || pedido.created_at || agora() });
  pedido.historico.push({ passo: String(passo), rotulo: rotulo || rotuloStatusPedidoSite(passo), em: agora() });
}

// Linha do tempo do pedido para o cliente: cada passo com data/hora ou null.
function linhaTempoPedidoSite(pedido){
  const ehRetirada = String(pedido.tipo_entrega || '') === 'retirada';
  const passos = ehRetirada
    ? [['SOLICITADO', 'Pedido solicitado'], ['AGUARDANDO_PDV', 'No Financeiro'], ['AGUARDANDO_ENTREGA', 'Liberado pelo caixa'], ['RETIRADO', 'Retirado no balcão'], ['CONCLUIDO', 'Pagamento confirmado']]
    : [['SOLICITADO', 'Pedido solicitado'], ['AGUARDANDO_PDV', 'No Financeiro'], ['AGUARDANDO_ENTREGA', 'Liberado pelo caixa'], ['EM_ENTREGA', 'Saiu para entrega'], ['ENTREGUE', 'Entregue'], ['CONCLUIDO', 'Pagamento confirmado']];
  const hist = Array.isArray(pedido.historico) ? pedido.historico : [];
  return passos.map(([passo, rotulo]) => {
    const reg = hist.find(h => String(h.passo) === passo);
    return { passo, rotulo, em: reg ? (reg.em || null) : null, feito: !!reg };
  });
}
function gerarEntregaPedidoSite(pedido){
  DB.logistica = DB.logistica || [];
  // Número do pedido: o NR público (nunca 's/n' em pedido novo).
  const numeroPedido = pedido.numero || pedido.codigo || ('#' + pedido.id);
  // Atribui o primeiro entregador disponível da frota (com placa); sem
  // ninguém disponível, fica 'A definir' para atribuir na tela.
  const frotaDisp = daEmpresa(pedido, DB.frota || []).find(f => f && f.status === 'disponivel');
  const motorista = frotaDisp ? (frotaDisp.entregador_nome || (daEmpresa(pedido, DB.funcionarios || []).find(x => Number(x.id) === Number(frotaDisp.entregador_id)) || {}).nome || 'A definir') : 'A definir';
  const placa = frotaDisp ? (frotaDisp.veiculo_placa || frotaDisp.placa || '-') : '-';
  // Entrega nasce PENDENTE (aguardando liberação): só fica despachável
  // depois que o Financeiro encaminha ao PDV e o caixa autentica (passo 3).
  const entrega = { id: nextId('logistica'), tipo: 'ENTREGA_SITE', origem: 'site', pedido_site_id: pedido.id, produto_nome: `Pedido ${numeroPedido} - ${(pedido.itens || []).map(i => i.nome).join(', ')}`, qty: (pedido.itens || []).reduce((s, i) => s + Number(i.quantidade || 0), 0), destino: pedido.endereco, motorista, placa, status: 'AGUARDANDO_LIBERACAO', created_at: agora() };
  DB.logistica.push(carimbarEmpresa(pedido, entrega));
  pedido.entrega_id = entrega.id;
}
// Baixa o estoque do pedido do site (passo 5: na entrega/retirada).
// Idempotente: pedido com estoque já baixado não baixa de novo.
// Respeita a regra da filial: só vende o que tem no próprio estoque.
function unidadePedidoSite(pedido){
  const unidades = daEmpresa(pedido, DB.unidades || []);
  const candidatos = [pedido.unidade_id, ...((pedido.itens || []).map(i => i.unidade_id))];
  for (const candidato of candidatos) {
    if (unidades.some(u => Number(u.id) === Number(candidato))) return Number(candidato);
  }
  return unidadeMatrizEmpresa(pedido) || (empresaIdDe(pedido) === EMPRESA_PADRAO ? 1 : null);
}
function baixarEstoquePedidoSite(pedido){
  if (pedido.estoque_baixado) return { sucesso: true, ja_baixado: true };
  const unidadeId = unidadePedidoSite(pedido);
  pedido.unidade_id = unidadeId;
  const baixa = baixarEstoqueItens(pedido.itens || [], unidadeId, 'entrega pedido site ' + (pedido.numero || ('#' + pedido.id)));
  if (!baixa.ok) return { sucesso: false, erro: erroFaltaEstoque(baixa, unidadeId) };
  pedido.estoque_baixado = true;
  pedido.estoque_baixado_em = agora();
  return { sucesso: true };
}

// Fatura o pedido do site (passo 6: o PDV confirma o pagamento quando
// recebe o comprovante de entrega). Só aqui nasce a venda CONCLUÍDA e
// o recebimento entra no caixa/tesouraria. Idempotente: pedido já
// faturado não gera segunda venda.
function faturarPedidoSite(pedido, caixa, meio, responsavel){
  if (pedido.venda_id) {
    const existente = daEmpresa(pedido, DB.vendas || []).find(v => String(v.id) === String(pedido.venda_id));
    if (existente) return { sucesso: true, venda_id: existente.id, ja_registrada: true };
  }
  // Caixa e tesouraria sao os da unidade do pedido (validada na empresa dele).
  const unidadeId = unidadePedidoSite(pedido);
  pedido.unidade_id = unidadeId;
  const cx = caixa || daEmpresa(pedido, DB.caixas || []).find(c => c.status === 'aberto' && Number(c.unidade_id) === unidadeId);
  const tesouraria = daEmpresa(pedido, DB.tesouraria || []).find(t => t.status === 'aberta' && t.data === hoje() && Number(t.unidade_id) === unidadeId);
  if (!cx || !tesouraria) return { sucesso: false, erro: 'Abra a tesouraria e o caixa da unidade antes de confirmar o pagamento.' };
  const total = Number(pedido.total || 0);
  if (!(total > 0)) return { sucesso: false, erro: 'O pedido está sem valor — não é possível confirmar o pagamento.' };
  DB.vendas = DB.vendas || [];
  const venda = { id: nextId('vendas'), unidade_id: unidadeId, data: agora(), cliente_id: pedido.cliente_id, cliente_nome: pedido.cliente_nome, forma_pagamento: pedido.forma_pagamento || 'A_COMBINAR', origem: 'site', total, itens: (pedido.itens || []).map(i => ({ product_id: i.produto_id, nome: i.nome, qty: i.quantidade, preco: i.preco_unitario, total: i.total, variacao_id: i.variacao_id, variacao_rotulo: i.variacao_rotulo, lotes_baixados: i.lotes_baixados })), status: 'CONCLUIDA', operador_matricula: responsavel || 'SITE', pedido_site_id: pedido.id, tipo_entrega: pedido.tipo_entrega, origem_pedido: pedido.origem || 'site' };
  // O dinheiro da venda do site passa pelo caixa como qualquer venda:
  // só dinheiro soma no saldo do caixa; Pix/cartão/transferência vai
  // para a conta bancária (aparece no movimento, sem somar no caixa).
  // A tesouraria recebe o dinheiro no fechamento do caixa.
  const meioFinal = meioPagamentoDe(meio || pedido.forma_pagamento || 'A_COMBINAR');
  aplicarRecebimento(cx, total, meioFinal);
  registrarMovCaixa({ unidade_id: unidadeId, caixa_id: cx.id, tipo: 'VENDA', valor: total, descricao: `Venda ${pedido.origem === 'whatsapp' ? 'WhatsApp' : 'site'} ${pedido.numero || ('#' + pedido.id)}`, meio_pagamento: meioFinal, conta_bancaria: !ehMeioDinheiro(meioFinal), origem: 'site', responsavel: responsavel || 'SITE' });
  const fidelidade = daEmpresa(pedido, DB.fidelidade || []).find(f => f.cliente_id == pedido.cliente_id);
  if (fidelidade) {
    const pontos = Math.floor(total);
    fidelidade.pontos_total = Number(fidelidade.pontos_total || 0) + pontos;
    fidelidade.pontos_disponiveis = Number(fidelidade.pontos_disponiveis || 0) + pontos;
    fidelidade.valor_total_gasto = Number(fidelidade.valor_total_gasto || 0) + total;
    fidelidade.atualizado_em = agora();
  }
  DB.vendas.push(carimbarEmpresa(pedido, venda));
  pedido.venda_id = venda.id;
  pedido.forma_pagamento = meioFinal;
  pedido.pagamento_confirmado_em = agora();
  pedido.status = 'CONCLUIDO';
  registrarPassoPedidoSite(pedido, 'CONCLUIDO', 'Pagamento confirmado');
  return { sucesso: true, venda_id: venda.id };
}

// Entrega/retirada concluída (passo 5): baixa o estoque NESTE momento
// e registra o comprovante de entrega — enviado pelo sistema ou físico
// (referência digitada). A venda só nasce no passo 6, no PDV.
function registrarEntregaPedidoSite(pedido, comprovante){
  const ehRetirada = String(pedido.tipo_entrega || '') === 'retirada';
  const passoEntrega = ehRetirada ? 'RETIRADO' : 'ENTREGUE';
  if (String(pedido.status || '') === passoEntrega || String(pedido.status || '') === 'CONCLUIDO') return { sucesso: true, ja_registrado: true };
  // Pedido do bot pode chegar aqui sem ter passado pelo Financeiro/PDV:
  // a entrega é registrada do mesmo jeito e o pagamento continua
  // dependendo da confirmação do PDV (passo 6).
  if (!['EM_ENTREGA', 'AGUARDANDO_ENTREGA', 'AGUARDANDO_PDV', 'SOLICITADO'].includes(String(pedido.status || ''))) return { sucesso: false, erro: 'Pedido no status ' + rotuloStatusPedidoSite(pedido.status) + ' — a entrega só pode ser concluída depois de sair para entrega.' };
  const tipoComp = String((comprovante && comprovante.tipo) || 'sistema').toLowerCase();
  if (!['sistema', 'fisico'].includes(tipoComp)) return { sucesso: false, erro: 'Informe o tipo do comprovante: sistema ou físico.' };
  const refComp = String((comprovante && comprovante.ref) || '').trim();
  if (tipoComp === 'fisico' && !refComp) return { sucesso: false, erro: 'Comprovante físico: informe a referência (código ou assinatura).' };
  const baixa = baixarEstoquePedidoSite(pedido);
  if (!baixa.sucesso) return baixa;
  pedido.comprovante_tipo = tipoComp;
  pedido.comprovante_ref = tipoComp === 'fisico' ? refComp : 'Confirmação registrada pelo sistema';
  pedido.comprovante_em = agora();
  pedido.entregue_em = agora();
  pedido.status = passoEntrega;
  registrarPassoPedidoSite(pedido, passoEntrega, ehRetirada ? 'Retirado no balcão' : 'Entregue');
  const entrega = daEmpresa(pedido, DB.logistica || []).find(l => l.id == pedido.entrega_id);
  if (entrega) { entrega.status = 'CONCLUIDO'; entrega.entregue_em = agora(); }
  return { sucesso: true };
}

// Libera o pedido do site para a entrega (passo 3: o caixa autentica o
// pedido do Financeiro). Não cria venda, não baixa estoque, não lança
// no caixa — isso só acontece nos passos 5 e 6.
function liberarPedidoSiteParaEntrega(pedidoFin){
  const pedido = daEmpresa(pedidoFin, DB.site_pedidos || DB.pedidos_site || []).find(p => String(p.id) === String(pedidoFin.pedido_site_id));
  if (!pedido) return { sucesso: false, erro: 'Pedido do site não encontrado.' };
  if (String(pedido.status || '') !== 'AGUARDANDO_PDV') return { sucesso: false, erro: 'Pedido do site no status ' + rotuloStatusPedidoSite(pedido.status) + ' — só vai para entrega depois do Financeiro encaminhar ao PDV.' };
  pedido.status = 'AGUARDANDO_ENTREGA';
  registrarPassoPedidoSite(pedido, 'AGUARDANDO_ENTREGA', 'Liberado pelo caixa');
  const entrega = daEmpresa(pedido, DB.logistica || []).find(l => l.id == pedido.entrega_id);
  if (entrega && String(entrega.status || '') === 'AGUARDANDO_LIBERACAO') entrega.status = 'AGUARDANDO_DESPACHO';
  return { sucesso: true };
}
app.get('/api/site/config', (req, res) => res.json({ config: lerConfigSite(req), empresa: identidadePublicaEmpresa(req) }));
app.post('/api/site/config', (req, res) => {
  // A senha de confirmação chega no cabeçalho X-Confirm-Password: o apiPOST
  // do painel nunca envia segredos no JSON (apaga senha_usuario e usuario
  // do corpo). Ler só de req.body devolvia 401 sempre, com qualquer senha
  // — era o "Editar Site não salva". dadosConfirmacao aceita corpo,
  // cabeçalho e sessão, como os demais handlers de confirmação.
  const { matricula, senha } = dadosConfirmacao(req);
  const funcionario = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === matricula && f.status !== 'INATIVO');
  if (!funcionario || !verificarSenha(funcionario.senha_hash, senha)) return res.status(401).json({ sucesso: false, erro: 'Confirme sua senha para salvar as alterações.' });
  if (funcionario.role !== 'admin' && funcionario.unidade_tipo !== 'matriz') return res.status(403).json({ sucesso: false, erro: 'Somente a administração da matriz pode editar o site.' });
  const recebido = req.body?.config || {};
  if (String(recebido.logo || '').length > 6 * 1024 * 1024 || String(recebido.imagemDestaque || '').length > 6 * 1024 * 1024) return res.status(413).json({ sucesso: false, erro: 'Cada imagem deve ter no máximo 4 MB.' });
  const config = normalizarConfigSite(recebido, req);
  DB.bot_config = DB.bot_config || [];
  let registro = daEmpresa(req, DB.bot_config || []).find(x => x.nome === 'site_config');
  if (!registro) { registro = { id: nextId('bot_config'), nome: 'site_config', valor: '' }; DB.bot_config.push(carimbarEmpresa(req, registro)); }
  registro.valor = JSON.stringify(config);
  saveDB();
  res.json({ sucesso: true, config: lerConfigSite(req), empresa: identidadePublicaEmpresa(req) });
});
// Handler unico do pedido do site: o carrinho e o bot de vendas gravam pelo mesmo caminho.
async function criarPedidoSite(body, empresaId) {
  const req = { body: body || {}, loja_empresa_id: empresaId ? empresaIdDe(empresaId) : undefined };
  let status = 200, payload = null;
  const res = { status(c){ status = c; return res; }, json(o){ payload = o; return res; } };
  await pedidoSiteHandler(req, res);
  return payload || { sucesso: false, erro: 'Falha ao registrar o pedido.' };
}
app.post('/api/site/pedido', (req, res) => pedidoSiteHandler(req, res));
async function pedidoSiteHandler(req, res) {
  const empresaId = empresaIdDe(req);
  // Repetição com a mesma chave devolve o pedido já criado (antes o
  // pedido da loja ignorava a idempotência e duplicava no retry).
  const repetidoSite = idempotenciaBuscar(req, 'pedido_site');
  if (repetidoSite) {
    const jaCriado = daEmpresa(req, DB.pedidos_site || []).find(x => String(x.id) === String(repetidoSite.id));
    if (jaCriado) return res.json({ sucesso: true, pedido_id: jaCriado.id, numero: jaCriado.numero, total: jaCriado.total, empresa_id: empresaId, loja_url: caminhoLojaEmpresa(empresaId), repetido: true });
  }
  const nome = textoSite(req.body?.cliente_nome, 100);
  const telefone = textoSite(req.body?.telefone, 24);
  const telefoneDigitos = telefone.replace(/\D/g, '');
  const itensRecebidos = Array.isArray(req.body?.itens) ? req.body.itens : [];
  if (nome.length < 2 || telefoneDigitos.length < 10 || !itensRecebidos.length || itensRecebidos.length > 50) return res.status(400).json({ sucesso: false, erro: 'Informe nome, telefone válido e ao menos um produto.' });
  const itens = [];
  for (const item of itensRecebidos) {
    const produto = daEmpresa(req, DB.produtos || []).find(p => String(p.id) === String(item.produto_id) && p.status === 'ATIVO' && p.categoria !== 'Insumos');
    const quantidade = Number(item.quantidade);
    if (!produto || !Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 50) return res.status(400).json({ sucesso: false, erro: 'Um produto do pedido não está disponível ou tem quantidade inválida.' });
    const preco = Number(produto.preco_venda || 0);
    // Produto ATIVO sem preco nao fecha pedido (nao pode virar R$ 0,00).
    if (!Number.isFinite(preco) || preco <= 0) return res.status(400).json({ sucesso: false, erro: `O produto ${textoSite(produto.nome, 100)} está sem preço de venda. Fale com a loja.` });
    itens.push({ produto_id: produto.id, unidade_id: produtoPublico(produto).unidade_id, nome: textoSite(produto.nome, 100), quantidade, preco_unitario: preco, total: Math.round(preco * quantidade * 100) / 100 });
  }
  const subtotal = Math.round(itens.reduce((s, item) => s + item.total, 0) * 100) / 100;
  const config = lerConfigSite(empresaId);
  const codigo = textoSite(req.body?.cupom, 24).toUpperCase();
  const cupomValido = !!(codigo && config.cupomAtivo && config.cupomCodigo && codigo === config.cupomCodigo);
  const desconto = cupomValido ? Math.round(subtotal * Math.min(80, Number(config.cupomDesconto) || 0)) / 100 : 0;
  const tipoEntrega = ['entrega', 'retirada', 'encomenda'].includes(req.body?.tipo_entrega) ? req.body.tipo_entrega : 'entrega';
  const endereco = textoSite(req.body?.endereco, 300);
  if (tipoEntrega === 'entrega' && endereco.length < 5) return res.status(400).json({ sucesso: false, erro: 'Informe o endereço para entrega.' });
  // Encomenda exige data real (AAAA-MM-DD) e que nao esteja no passado.
  const dataEncomenda = textoSite(req.body?.data_encomenda, 40);
  if (tipoEntrega === 'encomenda') {
    const dataValida = dataISOValida(dataEncomenda);
    if (!dataValida) return res.status(400).json({ sucesso: false, erro: 'Informe a data da encomenda no formato AAAA-MM-DD.' });
    if (dataValida < hoje()) return res.status(400).json({ sucesso: false, erro: 'A data da encomenda não pode estar no passado.' });
  }
  const taxaEntrega = tipoEntrega === 'entrega' ? Math.max(0, Number(config.taxaEntrega) || 0) : 0;
  // Unidade do cabecalho: a do primeiro item (validada na empresa da loja).
  const unidadePedido = Number(itens[0]?.unidade_id) || unidadeMatrizEmpresa(empresaId);
  const pedido = {
    id: novoIdLegado('pedidos_site'), empresa_id: empresaId, unidade_id: unidadePedido, cliente_nome: nome, telefone, email: textoSite(req.body?.email, 120),
    tipo_entrega: tipoEntrega, endereco, data_encomenda: dataEncomenda,
    observacao: textoSite(req.body?.observacao, 500), itens, subtotal, cupom: cupomValido ? codigo : '', desconto,
    taxa_entrega: taxaEntrega, total: Math.max(0, Math.round((subtotal - desconto + taxaEntrega) * 100) / 100),
    origem: 'site', status: 'SOLICITADO', nf_emitida: false, data: agora()
  };
  // NR público sequencial do dia: o cliente acompanha o pedido por ele.
  const numeroPedido = gerarNumeroPedidoSite(empresaId);
  pedido.numero = numeroPedido;
  pedido.codigo = numeroPedido;
  pedido.historico = [{ passo: 'SOLICITADO', rotulo: 'Pedido solicitado', em: agora() }];
  pedido.pedido_financeiro_id = null;
  pedido.estoque_baixado = false;
  pedido.comprovante_tipo = null;
  pedido.comprovante_ref = null;
  pedido.comprovante_em = null;
  pedido.pagamento_confirmado_em = null;
  if (!(Number(pedido.total) > 0)) return res.status(400).json({ sucesso: false, erro: 'O total do pedido deve ser maior que zero.' });
  pedido.cliente_id = cadastrarClienteDoPedido(pedido).id;
  DB.pedidos_site.push(carimbarEmpresa(req, pedido));
  idempotenciaRegistrar(req, 'pedido_site', 'pedidos_site', pedido.id);
  // Entrega e encomenda criam a entrega PENDENTE (só libera no passo 3);
  // retirada não cria entrega — a retirada é confirmada no balcão.
  if (tipoEntrega === 'entrega' || tipoEntrega === 'encomenda') gerarEntregaPedidoSite(pedido);
  // Integração contábil automática: gera 1 lançamento de receita por unidade (itens rateados).
  try {
    if (!DB.gestao_lancamentos_contabeis) DB.gestao_lancamentos_contabeis = [];
    const porUnidade = {};
    for (const it of itens) { const uid = Number(it.unidade_id) || unidadePedido; porUnidade[uid] = (porUnidade[uid] || 0) + Number(it.total || 0); }
    const comp = mesSP() + '-01';
    const linhas = Object.entries(porUnidade).map(([uid, valor]) => ({
      id: novoIdLegado('gestao_lancamentos_contabeis'), unidade_id: Number(uid), competencia: comp,
      tipo: 'receita', categoria: 'Vendas do site', descricao: `Pedido ${pedido.numero} via site (${pedido.origem})`,
      documento_ref: `site_pedido_${pedido.id}`, valor: Math.round(valor * 100) / 100,
      status: 'confirmado', origem: 'site', usuario_id: 'site', data_lancamento: hoje().slice(0, 10)
    }));
    if (linhas.length) {
      linhas.forEach(l => carimbarEmpresa(pedido, l));
      DB.gestao_lancamentos_contabeis.push(...linhas);
      if (USAR_SUPABASE) { try { await supabase.from('gestao_lancamentos_contabeis').insert(linhas); } catch (e) { console.error('Erro ao gerar lançamento contábil do pedido site:', e.message); } }
    }
  } catch (e) { console.error('Erro na integração contábil do pedido site:', e.message); }
  saveDB();
  // Aviso ao ADM (opt-in): novo pedido da loja, sem atrasar a resposta.
  try { notificarNovoPedidoLoja(pedido); } catch (e) { console.error('[notificacoes] novo pedido:', e && e.message); }
  emitirEventoWebhookConector(empresaId, 'novo_pedido_loja', {
    pedido_id: pedido.id, numero: pedido.numero, total: pedido.total,
    tipo_entrega: pedido.tipo_entrega || null
  });
  res.json({ sucesso: true, pedido_id: pedido.id, numero: pedido.numero, total: pedido.total, cupom_aplicado: cupomValido, empresa_id: empresaId, loja_url: caminhoLojaEmpresa(empresaId) });
}

// ===== CRM / CONTATOS =====
app.get('/api/crm/contatos', (req, res) => {
  const contatos = daEmpresa(req, DB.crm_contatos || []).slice(-50).reverse();
  const hojeStr = hoje();
  res.json({
    total_clientes: daEmpresa(req, DB.clientes || []).length,
    contatos_hoje: contatos.filter(c => dataSP(c.data) === hojeStr).length,
    oportunidades: contatos.filter(c => c.status === 'pendente' || c.status === 'em_andamento').length,
    clientes_vip: daEmpresa(req, DB.clientes || []).filter(c => Number(c.valor_total_gasto || 0) > 500).length,
    contatos
  });
});
app.post('/api/crm/contato/salvar', (req, res) => {
  DB.crm_contatos = DB.crm_contatos || [];
  DB.crm_contatos.push(carimbarEmpresa(req, { ...req.body, id: nextId('crm_contatos'), data: agora(), status: req.body.status || 'pendente' }));
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/crm/contato/finalizar', (req, res) => {
  const c = daEmpresa(req, DB.crm_contatos || []).find(x => x.id == req.body.contato_id);
  if (c) c.status = 'concluido';
  saveDB();
  res.json({ sucesso: true });
});

// ===== BOLETOS / BANCOS =====
app.get('/api/boletos/lista', (req, res) => {
  const boletos = daEmpresa(req, DB.boletos || []).slice(-50).reverse();
  res.json({
    boletos,
    pagos: boletos.filter(b => b.status === 'pago').length,
    pendentes: boletos.filter(b => b.status === 'pendente').length,
    vencidos: boletos.filter(b => b.status === 'vencido' || (b.vencimento < hoje() && b.status !== 'pago')).length,
    bancos_conectados: 1
  });
});
app.post('/api/boletos/gerar', (req, res) => {
  const numero = 'BOL-' + String(daEmpresa(req, DB.boletos || []).length + 1).padStart(6, '0');
  DB.boletos = DB.boletos || [];
  DB.boletos.push(carimbarEmpresa(req, { ...req.body, numero, id: nextId('boletos'), status: 'pendente', data_geracao: agora() }));
  saveDB();
  res.json({ sucesso: true, numero });
});
app.post('/api/boletos/pagar', (req, res) => {
  // Pagar o boleto passa pelo caixa: vira um pedido (AGUARDANDO_CAIXA)
  // com o boleto como comprovante. O caixa recebe o boleto e paga;
  // feito o pagamento, o boleto fica pago e o caixa é debitado.
  const b = daEmpresa(req, DB.boletos || []).find(x => x.id == req.body.boleto_id);
  if (!b) return res.status(404).json({ sucesso: false, erro: 'Boleto não encontrado.' });
  if (String(b.status||'').toLowerCase() === 'pago') return res.status(409).json({ sucesso: false, erro: 'Boleto já pago.' });
  if (b.unidade_id && !podeOperarUnidade(req.usuario, b.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Boleto de outra unidade.' });
  const unidadeId = Number(req.body.unidade_id || b.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  let caixa = null;
  if (req.body.caixa_id) caixa = daEmpresa(req, DB.caixas || []).find(x => String(x.id) === String(req.body.caixa_id) && x.status === 'aberto') || null;
  if (!caixa) caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de pagar o boleto.' });
  const meio = meioPagamentoDe(req.body.forma_pagamento || req.body.meio_pagamento || 'BOLETO');
  const r = criarPedidoFinanceiro({ tipo: 'CONTA_PAGAR', origem: 'financeiro', unidade_id: unidadeId, fornecedor_nome: b.fornecedor_nome || b.beneficiario || null, boleto_id: b.id, total: Number(b.valor||0), forma_pagamento: meio, meio_pagamento: meio, comprovante_tipo: 'BOLETO', comprovante_ref: b.numero || ('boleto ' + b.id), despesa_eventual: !!req.body.despesa_eventual, justificativa: req.body.justificativa || null, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  b.status = 'AGUARDANDO_CAIXA'; b.pedido_id = r.pedido.id;
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', mensagem: 'Boleto enviado ao caixa — pedido ' + r.pedido.codigo + ' aguardando autenticação.' });
});
app.get('/api/boletos/imprimir/:id', (req, res) => {
  const b = daEmpresa(req, DB.boletos || []).find(x => x.id == req.params.id);
  if (!b) return res.status(404).json({ sucesso: false, erro: 'Boleto não encontrado.' });
  // Nunca inventar linha digitável: só a registrada no boleto.
  res.json({ boleto: b, linha_digitavel: b.linha_digitavel || null });
});

// ===== IFOOD =====
app.get('/api/ifood/status', (req, res) => {
  const cfg = DB.ifood_config || { conectado: false };
  const pedidos = daEmpresa(req, DB.pedidos_site || []).filter(p => p.origem === 'ifood').slice(-20).reverse();
  const hojeStr = hoje();
  res.json({
    conectado: cfg.conectado || false,
    pedidos_hoje: pedidos.filter(p => dataSP(p.data) === hojeStr).length,
    valor_hoje: pedidos.filter(p => dataSP(p.data) === hojeStr).reduce((s,p) => s + Number(p.total || 0), 0),
    taxa_media: 12,
    pedidos
  });
});
app.post('/api/ifood/configurar', (req, res) => {
  DB.ifood_config = { ...req.body, conectado: req.body.ativo, configurado_em: agora() };
  saveDB();
  res.json({ sucesso: true });
});

// ===== INTEGRAÇÕES DELIVERY: UBER / 99 (só campos prontos) =====
// Decisão do dono (2026-12-12): deixar os campos de configuração
// prontos, sem integração real ainda. Guardado em
// configuracoes_sistema (chave 'integracoes_delivery', por empresa),
// zero tabela nova. Segredos nunca voltam na leitura: só se estão
// preenchidos. Quando a integração for ligada, as credenciais já
// estarão cadastradas aqui.
const DELIVERY_CAMPOS = {
  uber: ['client_id', 'client_secret', 'store_id', 'webhook_url', 'ativo'],
  noventa_nove: ['app_id', 'app_secret', 'loja_id', 'webhook_url', 'ativo']
};
function deliveryConfig(empresaId) {
  try { return JSON.parse(configSistema('integracoes_delivery', empresaId) || '{}') || {}; } catch (e) { return {}; }
}
app.get('/api/integracoes/delivery', (req, res) => {
  const cfg = deliveryConfig(empresaIdDe(req));
  const seguro = {};
  for (const [prov, campos] of Object.entries(DELIVERY_CAMPOS)) {
    seguro[prov] = {};
    for (const campo of campos) {
      if (campo === 'client_secret' || campo === 'app_secret') seguro[prov][campo + '_preenchido'] = !!(cfg[prov] && cfg[prov][campo]);
      else seguro[prov][campo] = (cfg[prov] && cfg[prov][campo]) || (campo === 'ativo' ? false : '');
    }
  }
  res.json({ config: seguro });
});
app.post('/api/integracoes/delivery', (req, res) => {
  const empresaId = empresaIdDe(req);
  const atual = deliveryConfig(empresaId);
  const novo = { ...atual };
  for (const [prov, campos] of Object.entries(DELIVERY_CAMPOS)) {
    const entrada = (req.body && req.body[prov]) || {};
    novo[prov] = { ...(atual[prov] || {}) };
    for (const campo of campos) {
      if (campo === 'ativo') { if (entrada.ativo !== undefined) novo[prov].ativo = !!entrada.ativo; }
      else if (campo === 'client_secret' || campo === 'app_secret') { if (entrada[campo]) novo[prov][campo] = String(entrada[campo]).slice(0, 300); }
      else if (entrada[campo] !== undefined) novo[prov][campo] = String(entrada[campo] || '').slice(0, 300);
    }
    novo[prov].configurado_em = agora();
  }
  salvarConfigSistema('integracoes_delivery', JSON.stringify(novo), empresaId);
  saveDB();
  res.json({ sucesso: true });
});

// ===== STATUS DAS LOJAS (para dashboard) =====
app.get('/api/lojas/status', (req, res) => {
  const lojas = daEmpresa(req, DB.unidades || []).map(u => ({
    id: u.id, nome: u.nome, tipo: u.tipo, e_matriz: u.e_matriz,
    online: true,
    caixa_aberto: daEmpresa(req, DB.caixas || []).some(c => c.unidade_id === u.id && c.status === 'aberto'),
    vendas_hoje: daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === hoje() && v.unidade_id === u.id).reduce((s,v) => s + Number(v.total || 0), 0),
    pedidos_pendentes: daEmpresa(req, DB.pedidos_site || []).filter(p => p.unidade_id === u.id && p.status !== 'ENTREGUE' && p.status !== 'CANCELADO').length
  }));
  res.json({ lojas, matriz_aberta: controleSistemaDe(req).matriz_aberta || false });
});

// ===== EMAIL (Outlook / Gmail via SMTP) =====
// Configurar no Render (env vars):
//   SMTP_HOST = smtp.office365.com (Outlook) ou smtp.gmail.com (Gmail)
//   SMTP_PORT = 587
//   SMTP_USER = seu@email.com
//   SMTP_PASS = sua senha (ou App Password para Gmail)
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = process.env.SMTP_PORT || 587;
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
let transporter = null;
if (nodemailer && SMTP_HOST && SMTP_USER && SMTP_PASS) {
  transporter = nodemailer.createTransport({ host: SMTP_HOST, port: SMTP_PORT, secure: false, auth: { user: SMTP_USER, pass: SMTP_PASS }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
  console.log('📧 Email configurado:', SMTP_USER);
}
app.get('/api/email/status', (req, res) => res.json({ configurado: !!transporter, host: SMTP_HOST || 'não configurado', usuario: SMTP_USER || '' }));
app.post('/api/email/enviar', async (req, res) => {
  if (!transporter) return res.json({ erro: 'Email não configurado. Defina SMTP_HOST, SMTP_USER, SMTP_PASS nas variáveis de ambiente.' });
  const { para, assunto, corpo, anexo_nome, anexo_conteudo } = req.body;
  try {
    const mailOptions = { from: SMTP_USER, to: para, subject: assunto, html: corpo || '<p>Olá!</p>' };
    if (anexo_nome && anexo_conteudo) {
      mailOptions.attachments = [{ filename: anexo_nome, content: anexo_conteudo, encoding: 'base64' }];
    }
    const info = await transporter.sendMail(mailOptions);
    DB.email_log = DB.email_log || [];
    DB.email_log.push(carimbarEmpresa(req, { id: nextId('email_log'), para, assunto, enviado_em: agora(), status: 'enviado' }));
    saveDB();
    res.json({ sucesso: true, messageId: info.messageId });
  } catch(e) { res.json({ erro: e.message }); }
});

// ===== EXPORT EXCEL =====
app.get('/api/export/excel/:tipo', (req, res) => {
  const tipo = req.params.tipo;
  let dados = [], colunas = [];
  if (tipo === 'vendas') {
    dados = daEmpresa(req, DB.vendas || []).map(v => ({ Data: dataSP(v.data), Cliente: v.cliente_nome, FormaPagamento: v.forma_pagamento, Total: Number(v.total||0), Status: v.status, Operador: v.operador_matricula }));
    colunas = ['Data','Cliente','FormaPagamento','Total','Status','Operador'];
  } else if (tipo === 'estoque') {
    dados = filtrarEstoquePorUsuario(daEmpresa(req, DB.estoque || []), req.usuario).map(e => ({ SKU: e.sku, Produto: e.produto_nome, Quantidade: Number(e.qty||0), ValorUnit: Number(e.valor_unitario||0), Lote: e.lote, Unidade: e.unidade_id }));
    colunas = ['SKU','Produto','Quantidade','ValorUnit','Lote','Unidade'];
  } else if (tipo === 'financeiro') {
    dados = daEmpresa(req, DB.contas || []).map(c => ({ Descricao: c.descricao, Tipo: c.tipo, Valor: Number(c.valor||0), Vencimento: c.vencimento, Status: c.status, Categoria: c.categoria }));
    colunas = ['Descricao','Tipo','Valor','Vencimento','Status','Categoria'];
  } else if (tipo === 'clientes') {
    dados = daEmpresa(req, DB.clientes || []).map(c => ({ Nome: c.nome, CPF_CNPJ: c.cpf_cnpj, Telefone: c.telefone, Email: c.email, Pontos: Number(c.pontos_disponiveis||0), TotalGasto: Number(c.valor_total_gasto||0) }));
    colunas = ['Nome','CPF_CNPJ','Telefone','Email','Pontos','TotalGasto'];
  } else if (tipo === 'rh') {
    dados = daEmpresa(req, DB.funcionarios || []).map(f => ({ Matricula: f.matricula, Nome: f.nome, Cargo: f.cargo, Salario: Number(f.salario_base||0), Unidade: f.unidade_id, Status: f.status }));
    colunas = ['Matricula','Nome','Cargo','Salario','Unidade','Status'];
  } else {
    return res.status(400).json({ erro: 'Tipo inválido. Use: vendas, estoque, financeiro, clientes, rh' });
  }
  if (XLSX) {
    const ws = XLSX.utils.json_to_sheet(dados, { header: colunas });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, tipo);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${tipo}-${hoje()}.xlsx"`);
    res.send(buf);
  } else {
    // Fallback: CSV (abre no Excel)
    const csv = colunas.join(';') + '\n' + dados.map(d => colunas.map(c => `"${d[c]||''}"`).join(';')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${tipo}-${hoje()}.csv"`);
    res.send('\uFEFF' + csv);
  }
});

// ===== EXPORT WORD (gera .doc que abre no Word) =====
app.get('/api/export/word/:tipo', (req, res) => {
  const tipo = req.params.tipo;
  let titulo = 'Documento', conteudo = '';
  if (tipo === 'orcamento') {
    titulo = 'Orçamento de Evento / Festa';
    const itens = daEmpresa(req, DB.produtos || []).filter(p => p.categoria !== 'Insumos').slice(0,5);
    conteudo = `<h1>${titulo}</h1><p>Data: ${dataBR()}</p><p>Validade: 7 dias</p><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Item</th><th>Qtd</th><th>Valor Unit.</th><th>Total</th></tr>` +
      itens.map(p => `<tr><td>${p.nome}</td><td>10</td><td>R$ ${Number(p.preco_venda).toFixed(2)}</td><td>R$ ${(10*Number(p.preco_venda)).toFixed(2)}</td></tr>`).join('') +
      `<tr><td colspan="3"><b>Total</b></td><td><b>R$ ${itens.reduce((s,p)=>s+10*Number(p.preco_venda),0).toFixed(2)}</b></td></tr></table><p>Condições de pagamento: 50% na reserva, 50% no dia do evento.</p>`;
  } else if (tipo === 'contrato') {
    titulo = 'Contrato de Prestação de Serviços';
    conteudo = `<h1>${titulo}</h1><p>CONTRATANTE: ___________________________</p><p>CONTRATADA: Assados Nobre ERP Ltda.</p><p>CLÁUSULA 1ª - Do Objeto: A contratada se obriga a fornecer produtos de padaria e assados (pães, bolos, salgados e frangos) para o evento.</p><p>CLÁUSULA 2ª - Do Valor: R$ ______________</p><p>CLÁUSULA 3ª - Da Forma de Pagamento: 50% na assinatura, 50% na entrega.</p><p>CLÁUSULA 4ª - Do Prazo: Evento realizado em ___/___/______.</p><p>E por estar assim contratado, assinam o presente instrumento em 2 vias de igual teor.</p><br><p>____________________________________<br>CONTRATANTE</p><p>____________________________________<br>CONTRATADA</p>`;
  } else if (tipo === 'holerite') {
    const f = daEmpresa(req, DB.funcionarios || [])[0] || { nome:'Funcionário', matricula:'0001', cargo:'Atendente', salario_base:1500 };
    const base = Number(f.salario_base||1500);
    const inss = base*0.075, irrf = Math.max(0,(base-inss)*0.075), fgts = base*0.08;
    conteudo = `<h1>Holerite / Recibo de Pagamento</h1><p>Funcionário: ${f.nome} - Matrícula: ${f.matricula}</p><p>Cargo: ${f.cargo} - Competência: ${dataBR()}</p><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Descrição</th><th>Referência</th><th>Proventos</th><th>Descontos</th></tr><tr><td>Salário Base</td><td>30 dias</td><td>R$ ${base.toFixed(2)}</td><td></td></tr><tr><td>INSS</td><td>7,5%</td><td></td><td>R$ ${inss.toFixed(2)}</td></tr><tr><td>IRRF</td><td>7,5%</td><td></td><td>R$ ${irrf.toFixed(2)}</td></tr><tr><td>FGTS</td><td>8%</td><td></td><td>R$ ${fgts.toFixed(2)}</td></tr><tr><td colspan="2"><b>Líquido</b></td><td colspan="2"><b>R$ ${(base-inss-irrf).toFixed(2)}</b></td></tr></table>`;
  } else if (tipo === 'relatorio-vendas') {
    const vendas = daEmpresa(req, DB.vendas || []).slice(-30);
    const total = vendas.reduce((s,v)=>s+Number(v.total||0),0);
    conteudo = `<h1>Relatório de Vendas</h1><p>Período: últimos 30 registros - ${dataBR()}</p><p>Total: R$ ${total.toFixed(2)}</p><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Data</th><th>Cliente</th><th>Forma Pagto</th><th>Total</th><th>Status</th></tr>` +
      vendas.map(v => `<tr><td>${dataSP(v.data)}</td><td>${v.cliente_nome||''}</td><td>${v.forma_pagamento||''}</td><td>R$ ${Number(v.total||0).toFixed(2)}</td><td>${v.status||''}</td></tr>`).join('') + '</table>';
  } else {
    return res.status(400).json({ erro: 'Tipo inválido. Use: orcamento, contrato, holerite, relatorio-vendas' });
  }
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${titulo}</title></head><body>${conteudo}</body></html>`;
  res.setHeader('Content-Type', 'application/msword');
  res.setHeader('Content-Disposition', `attachment; filename="${tipo}-${hoje()}.doc"`);
  res.send(html);
});

// ===== METAS / OBJETIVOS =====
app.get('/api/metas/lista', (req, res) => {
  const metas = daEmpresa(req, DB.metas || []);
  const mesAtual = hoje().slice(0, 7);
  res.json({ metas: metas.filter(m => m.mes === mesAtual || !m.mes), mes: mesAtual });
});
app.post('/api/metas/salvar', (req, res) => {
  DB.metas = DB.metas || [];
  const dados = corpoSemChaves(req.body);
  const erro = validarTextosGenericos(dados)
    || validarCamposEscalares(dados)
    || validarTexto(dados, 'descricao', 'Descrição da meta', { obrigatorio: true })
    || validarTexto(dados, 'tipo', 'Tipo da meta', { max: 80 })
    || validarNumero(dados, 'valor_meta', 'Valor da meta', { obrigatorio: true, maiorQue: 0, max: VALOR_MAX });
  if (erro) return responderErro(res, 400, erro);
  if (dados.mes !== null && dados.mes !== undefined && String(dados.mes).trim() !== '') {
    const mes = String(dados.mes).trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return responderErro(res, 400, 'Mês da meta inválido — informe um mês válido (ex.: 2026-12).');
    dados.mes = mes;
  }
  const idInformado = (req.body && req.body.id !== null && req.body.id !== undefined && req.body.id !== '') ? req.body.id : null;
  if (idInformado !== null) {
    const existente = daEmpresa(req, DB.metas || []).find(x => String(x.id) === String(idInformado));
    if (!existente) return responderErro(res, 404, 'Meta não encontrada — recarregue a lista e tente de novo.');
    if (!conferirVersaoRegistro(req, res, 'metas', existente)) return;
    Object.assign(existente, dados);
    const versao = avancarVersaoRegistro(req, 'metas', existente.id);
    saveDB();
    return res.json({ sucesso: true, id: existente.id, versao_registro: versao });
  }
  const repetido = idempotenciaBuscar(req, 'metas');
  if (repetido) {
    const jaCriada = daEmpresa(req, DB.metas || []).find(x => String(x.id) === String(repetido.id));
    if (jaCriada) return res.json({ sucesso: true, id: jaCriada.id, versao_registro: versaoAtualRegistro(req, 'metas', jaCriada.id), repetido: true });
  }
  const nova = carimbarEmpresa(req, { ...dados, id: nextId('metas'), mes: dados.mes || hoje().slice(0, 7), criado_em: agora() });
  DB.metas.push(nova);
  idempotenciaRegistrar(req, 'metas', 'metas', nova.id);
  saveDB();
  res.json({ sucesso: true, id: nova.id, versao_registro: 1 });
});
app.post('/api/metas/excluir', (req, res) => {
  DB.metas = (DB.metas || []).filter(m => m.id != req.body.id || !pertenceEmpresa(req, m));
  saveDB();
  res.json({ sucesso: true });
});
app.get('/api/metas/progresso', (req, res) => {
  const mesAtual = hoje().slice(0, 7);
  const vendasMes = daEmpresa(req, DB.vendas || []).filter(v => mesSP(v.data) === mesAtual);
  const totalVendas = vendasMes.reduce((s,v) => s + Number(v.total || 0), 0);
  const picoles = vendasMes.flatMap(v => v.itens || []).filter(i => (i.produto_nome || '').toLowerCase().includes('picolé')).reduce((s,i) => s + Number(i.qty || 0), 0);
  const metas = daEmpresa(req, DB.metas || []).filter(m => m.mes === mesAtual || !m.mes);
  const progresso = metas.map(m => {
    let atual = 0;
    if (m.tipo === 'vendas_total') atual = totalVendas;
    else if (m.tipo === 'picoles_unidades') atual = picoles;
    else if (m.tipo === 'ticket_medio') atual = vendasMes.length ? totalVendas / vendasMes.length : 0;
    else if (m.tipo === 'clientes_novos') atual = daEmpresa(req, DB.clientes || []).filter(c => mesSP(c.data_cadastro) === mesAtual).length;
    else atual = totalVendas * 0.5;
    return { ...m, atual, percentual: m.valor_meta > 0 ? Math.min(100, (atual / m.valor_meta) * 100) : 0 };
  });
  res.json({ mes: mesAtual, total_vendas_mes: totalVendas, picoles_mes: picoles, progresso });
});

// ===== METAS COM IA (sugestão automática baseada no histórico) =====
app.get('/api/metas/ia-sugerir', (req, res) => {
  const hojeStr = hoje();
  const mesAtual = hojeStr.slice(0, 7);
  // Pega últimos 3 meses
  const meses = [];
  const baseMes = new Date(mesSP() + '-01T12:00:00-03:00');
  for (let i = 1; i <= 3; i++) {
    const d = new Date(baseMes); d.setMonth(d.getMonth() - i);
    meses.push(mesSP(d));
  }
  const historico = meses.map(m => {
    const vendas = daEmpresa(req, DB.vendas || []).filter(v => mesSP(v.data) === m);
    const total = vendas.reduce((s,v) => s + Number(v.total || 0), 0);
    const picoles = vendas.flatMap(v => v.itens || []).filter(i => (i.produto_nome || '').toLowerCase().includes('picolé')).reduce((s,i) => s + Number(i.qty || 0), 0);
    const ticket = vendas.length ? total / vendas.length : 0;
    return { mes: m, total_vendas: total, picoles, ticket_medio: ticket, num_vendas: vendas.length };
  });
  const mediaVendas = historico.reduce((s,h) => s + h.total_vendas, 0) / historico.length || 5000;
  const mediaPicoles = historico.reduce((s,h) => s + h.picoles, 0) / historico.length || 500;
  const mediaTicket = historico.reduce((s,h) => s + h.ticket_medio, 0) / historico.length || 15;
  // IA sugere meta com crescimento de 15% sobre a média
  const fatorCrescimento = 1.15;
  const sugestoes = [
    { tipo: 'vendas_total', descricao: 'Meta IA - Vendas Totais', valor_meta: Math.round(mediaVendas * fatorCrescimento), base: mediaVendas, crescimento: '+15%', justificativa: 'Baseado na média dos últimos 3 meses com crescimento projetado de 15%' },
    { tipo: 'picoles_unidades', descricao: 'Meta IA - Assados Vendidos', valor_meta: Math.round(mediaPicoles * fatorCrescimento), base: mediaPicoles, crescimento: '+15%', justificativa: 'Média de assados vendidos nos últimos 3 meses + crescimento sazonal' },
    { tipo: 'ticket_medio', descricao: 'Meta IA - Ticket Médio', valor_meta: Math.round(mediaTicket * 1.10 * 100) / 100, base: mediaTicket, crescimento: '+10%', justificativa: 'Incentivar upsell (assado + acompanhamentos) para aumentar ticket em 10%' },
    { tipo: 'clientes_novos', descricao: 'Meta IA - Novos Clientes', valor_meta: Math.round(20 * fatorCrescimento), base: 20, crescimento: '+15%', justificativa: 'Meta de captação via fidelidade e indicações' }
  ];
  res.json({ mes: mesAtual, historico, sugestoes, media_historico: { vendas: mediaVendas, picoles: mediaPicoles, ticket: mediaTicket } });
});
app.post('/api/metas/ia-aplicar', (req, res) => {
  const sugestoes = req.body.sugestoes || [];
  DB.metas = DB.metas || [];
  const mesAtual = hoje().slice(0, 7);
  sugestoes.forEach(s => {
    DB.metas.push(carimbarEmpresa(req, { id: nextId('metas'), ...s, mes: mesAtual, criado_por_ia: true, criado_em: agora() }));
  });
  saveDB();
  res.json({ sucesso: true, aplicadas: sugestoes.length });
});

// ===== META IA - Assistente Inteligente do Negócio =====
app.post('/api/meta-ia/chat', (req, res) => {
  const msg = (req.body.mensagem || '').toLowerCase();
  const hojeStr = hoje();
  const mesAtual = hojeStr.slice(0, 7);
  
  // Dados do negócio
  const vendasHoje = daEmpresa(req, DB.vendas || []).filter(v => dataSP(v.data) === hojeStr);
  const totalHoje = vendasHoje.reduce((s,v) => s + Number(v.total || 0), 0);
  const vendasMes = daEmpresa(req, DB.vendas || []).filter(v => mesSP(v.data) === mesAtual);
  const totalMes = vendasMes.reduce((s,v) => s + Number(v.total || 0), 0);
  const picolesMes = vendasMes.flatMap(v => v.itens || []).filter(i => (i.produto_nome || '').toLowerCase().includes('picolé')).reduce((s,i) => s + Number(i.qty || 0), 0);
  const ticketMedio = vendasMes.length ? totalMes / vendasMes.length : 0;
  const estoqueBaixo = filtrarEstoquePorUsuario(daEmpresa(req, DB.estoque || []), req.usuario).filter(e => Number(e.qty || 0) < Number(e.estoque_minimo || 20));
  const contasVencer = daEmpresa(req, DB.contas || []).filter(c => c.status === 'ABERTO' && c.vencimento <= hojeStr).reduce((s,c) => s + Number(c.valor || 0), 0);
  const pontoIncompleto = daEmpresa(req, DB.ponto || []).filter(p => p.situacao === 'incompleto').length;
  const metas = daEmpresa(req, DB.metas || []).filter(m => m.mes === mesAtual);
  
  let resposta = '';
  
  if (msg.includes('venda') || msg.includes('faturamento') || msg.includes('receita') || msg.includes('quanto vendeu')) {
    resposta = `📊 Análise de Vendas:\n\n• Hoje: ${fmt(totalHoje)} em ${vendasHoje.length} venda(s)\n• Este mês: ${fmt(totalMes)}\n• Ticket médio: ${fmt(ticketMedio)}\n• Assados vendidos no mês: ${picolesMes} unidades\n\n💡 Recomendação: ${totalHoje < 500 ? 'Vendas abaixo da média - ative promoção de combo pão+assado para impulsionar.' : 'Bom ritmo! Continue assim e considere upsell de complementos.'}`;
  } else if (msg.includes('estoque') || msg.includes('insumo') || msg.includes('falta') || msg.includes('produto')) {
    if (estoqueBaixo.length) {
      resposta = `⚠️ ALERTA DE ESTOQUE BAIXO:\n\n${estoqueBaixo.slice(0,5).map(e => `• ${e.produto_nome || e.sku}: ${e.qty} unidades (mínimo: ${e.estoque_minimo || 20})`).join('\n')}\n\n💡 Recomendação: Faça um pedido urgente aos fornecedores ou produza mais destes itens.`;
    } else {
      resposta = `✅ Estoque saudável! Todos os produtos acima do nível mínimo.\n\n💡 Dica: Revise as validades dos lotes mais antigos (FEFO) para evitar perdas.`;
    }
  } else if (msg.includes('meta') || msg.includes('objetivo') || msg.includes('meta')) {
    if (metas.length) {
      const texto = metas.map(m => {
        const atual = m.tipo === 'vendas_total' ? totalMes : m.tipo === 'picoles_unidades' ? picolesMes : m.tipo === 'ticket_medio' ? ticketMedio : 0;
        const pct = m.valor_meta > 0 ? Math.min(100, (atual / m.valor_meta) * 100) : 0;
        return `• ${m.descricao || m.tipo}: ${fmt(atual)} / ${fmt(m.valor_meta)} - ${pct.toFixed(0)}% atingido`;
      }).join('\n');
      resposta = `🎯 Status das Metas do Mês:\n\n${texto}\n\n💡 ${metas.some(m => (m.tipo==='vendas_total' && totalMes/m.valor_meta < 0.7)) ? 'Meta de vendas abaixo de 70% - intensifique as ações de venda e marketing!' : 'Vamos no caminho certo! Mantenha o foco.'}`;
    } else {
      resposta = `🎯 Nenhuma meta definida para este mês.\n\n💡 Recomendação: Vá em "Metas/Objetivos" e clique em "Sugerir Metas com IA" - eu analiso os últimos 3 meses e sugiro metas realistas com +15% de crescimento.`;
    }
  } else if (msg.includes('financeiro') || msg.includes('conta') || msg.includes('pagar') || msg.includes('dinheiro') || msg.includes('caixa')) {
    resposta = `💰 Análise Financeira:\n\n• Contas a vencer/vencidas: ${fmt(contasVencer)}\n• Caixa(s) aberto(s): ${daEmpresa(req, DB.caixas || []).filter(c => c.status === 'aberto').length}\n• Tesouraria: ${daEmpresa(req, DB.tesouraria || []).some(t => t.status === 'aberta' && t.data === hojeStr) ? 'ABERTA' : 'FECHADA'}\n• Boletos pendentes: ${daEmpresa(req, DB.boletos || []).filter(b => b.status === 'pendente').length}\n\n💡 Recomendação: ${contasVencer > 0 ? 'Existem contas a vencer! Priorize os pagamentos para evitar juros.' : 'Financeiro em dia! Ótimo controle.'}`;
  } else if (msg.includes('rh') || msg.includes('funcionario') || msg.includes('ponto') || msg.includes('funcionário')) {
    resposta = `👥 RH e Equipe:\n\n• Funcionários ativos: ${daEmpresa(req, DB.funcionarios || []).filter(f => f.status === 'ATIVO').length}\n• Ponto incompleto hoje: ${pontoIncompleto} registro(s)\n• Férias programadas: ${daEmpresa(req, DB.ferias || []).filter(f => f.status === 'aprovada').length}\n\n💡 Recomendação: ${pontoIncompleto > 0 ? 'Há ponto(s) incompleto(s)! Verifique com os funcionários o motivo.' : 'Ponto em dia! Bom controle de jornada.'}`;
  } else if (msg.includes('ifood') || msg.includes('delivery') || msg.includes('pedido')) {
    const pedidosIfood = daEmpresa(req, DB.pedidos_site || []).filter(p => p.origem === 'ifood');
    resposta = `🛵 Delivery / iFood:\n\n• Pedidos iFood totais: ${pedidosIfood.length}\n• Status da integração: ${(DB.ifood_config || {}).conectado ? 'CONECTADO' : 'NÃO CONECTADO'}\n\n💡 Recomendação: ${(DB.ifood_config || {}).conectado ? 'Integração ativa! Acompanhe os pedidos em tempo real.' : 'Conecte o iFood no menu "Integração iFood" para receber pedidos automáticos no PDV.'}`;
  } else if (msg.includes('dica') || msg.includes('recomenda') || msg.includes('sugest') || msg.includes('melhorar') || msg.includes('aumentar')) {
    resposta = `🚀 5 Recomendações da Meta IA para hoje:\n\n1. 📈 ${totalHoje < 500 ? 'Ative promoção de combo (pão + assado) para impulsionar vendas.' : 'Mantenha o ritmo - upsell de complementos aumenta ticket médio.'}\n2. 📦 ${estoqueBaixo.length ? `Reabasteça ${estoqueBaixo.length} produto(s) com estoque baixo.` : 'Estoque OK - verifique validades (FEFO).'}\n3. 💰 ${contasVencer > 0 ? `Pague contas a vencer (${fmt(contasVencer)}) para evitar juros.` : 'Financeiro em dia.'}\n4. 👥 ${pontoIncompleto > 0 ? `Regularize ${pontoIncompleto} ponto(s) incompleto(s).` : 'Ponto em dia.'}\n5. 🎯 ${metas.length ? 'Acompanhe o progresso das metas no menu "Metas/Objetivos".' : 'Defina metas do mês com IA - clique em "Sugerir Metas com IA".'}`;
  } else if (msg.includes('relatorio') || msg.includes('relatório') || msg.includes('resumo') || msg.includes('geral')) {
    resposta = `📋 Resumo Geral do Negócio:\n\n💰 Vendas hoje: ${fmt(totalHoje)}\n📊 Vendas do mês: ${fmt(totalMes)}\n🍦 Assados no mês: ${picolesMes}\n🎫 Ticket médio: ${fmt(ticketMedio)}\n📦 Estoque baixo: ${estoqueBaixo.length} item(ns)\n💸 Contas a vencer: ${fmt(contasVencer)}\n👥 Ponto incompleto: ${pontoIncompleto}\n🎯 Metas ativas: ${metas.length}\n\n💡 Peça uma "dica" para recomendações específicas!`;
  } else if (msg.includes('como') || msg.includes('ajuda') || msg.includes('duvida') || msg.includes('dúvida') || msg.includes('instru') || msg.includes('tutorial') || msg.includes('passo a passo') || msg.includes('como faço') || msg.includes('como faz') || msg.includes('usar') || msg.includes('operar')) {
    // MODO AJUDA - como operar o sistema
    if (msg.includes('caixa') || msg.includes('pdv') || msg.includes('abrir caixa') || msg.includes('fechar caixa')) {
      resposta = `📖 COMO ABRIR/FECHAR O CAIXA:\n\n1️⃣ Acesse o menu "Caixa / PDV"\n2️⃣ Clique em "Abrir Caixa" (a Tesouraria deve estar aberta antes!)\n3️⃣ Informe o fundo de troco\n4️⃣ Para fechar: clique em "Fechar Caixa" → confira o valor → confirme\n\n⚠️ Regra: O caixa SÓ abre se a Tesouraria estiver aberta. E o dia SÓ termina quando ambos estiverem fechados.\n\n💡 Dica: Venda sem comanda, remessa, sangria e estorno pedem senha do ADMINISTRADOR.`;
    } else if (msg.includes('venda') || msg.includes('vender') || msg.includes('pdv venda')) {
      resposta = `📖 COMO FAZER UMA VENDA:\n\n1️⃣ Menu "Caixa / PDV"\n2️⃣ Escolha o modo: Balcão (direto) ou Comanda (QR code)\n3️⃣ Adicione os produtos (digite o código ou selecione da lista)\n4️⃣ Para produtos por peso (assados/frios): use o campo "Peso (kg)" - o valor calcula automático\n5️⃣ Escolha a forma de pagamento (Dinheiro, Cartão, iFood, Pix)\n6️⃣ Clique em "Finalizar Venda" → imprime cupom e baixa estoque automático\n\n💡 Dica: Clientes com cadastro ganham pontos de fidelidade automaticamente!`;
    } else if (msg.includes('produto') || msg.includes('cadastrar produto') || msg.includes('sabor')) {
      resposta = `📖 COMO CADASTRAR PRODUTOS/SABORES:\n\n1️⃣ Menu "Produtos" → "Novo Produto"\n2️⃣ Preencha: nome, sabor, categoria (Pão/Bolo/Assado/Bebida/Insumo)\n3️⃣ Preço de venda e custo\n4️⃣ Se for por peso (assados/frios): informe "Preço por kg"\n5️⃣ Marque "Produção própria" se for feito na matriz\n6️⃣ Defina estoque mínimo\n7️⃣ Salve!\n\n💡 Dica: Cadastre também os insumos (leite, açúcar, embalagens) para controle de produção.`;
    } else if (msg.includes('producao') || msg.includes('produção') || msg.includes('ficha tecnica') || msg.includes('ficha técnica') || msg.includes('ordem de servico') || msg.includes('os')) {
      resposta = `📖 COMO USAR A PRODUÇÃO:\n\n📋 FICHA TÉCNICA (menu "Fichas Técnicas"):\n• Cadastre cada sabor com ingredientes, quantidades e tempos\n• Tempos: produção + embalagem + acondicionamento em caixas\n\n📋 ORDEM DE SERVIÇO (menu "Ordens de Serviço"):\n• Crie uma OS para cada lote a produzir\n• Delegue para um funcionário específico\n• Acompanhe status: pendente → em andamento → concluída\n\n📋 PRODUÇÃO (menu "Produção/Insumos"):\n• Simule antes de produzir (verifica se falta insumo)\n• Confirme a produção → estoque atualizado automático\n\n💡 Dica: Use a calculadora de produção para saber exatamente quanto de cada insumo vai precisar!`;
    } else if (msg.includes('cliente') || msg.includes('fidelidade') || msg.includes('cadastrar cliente')) {
      resposta = `📖 COMO CADASTRAR CLIENTES E FIDELIDADE:\n\n1️⃣ Menu "Clientes + Fidelidade" → "Novo Cliente"\n2️⃣ Nome, telefone, WhatsApp, e-mail\n3️⃣ Salve - a conta fidelidade é criada automaticamente\n4️⃣ A cada compra, o cliente ganha 1 ponto por R$ 1 gasto\n5️⃣ No menu "Clientes" você pode ajustar pontos (resgatar prêmios)\n\n💡 Dica: Clientes com mais de R$ 500 gastos são marcados como VIP no CRM!`;
    } else if (msg.includes('ponto') || msg.includes('rh') || msg.includes('funcionario') || msg.includes('funcionário') || msg.includes('ferias') || msg.includes('férias') || msg.includes('holerite') || msg.includes('13')) {
      resposta = `📖 COMO USAR O RH:\n\n⏰ PONTO (menu "Ponto"):\n• Funcionário registra entrada/saída/almoço\n• Horas extras e saldo calculam automático\n• Ponto incompleto gera alerta (só ADMIN pode acertar)\n• Abono/gancho: ajuste de horas com justificativa\n\n🌴 FÉRIAS E 13º (menu "Férias/13º"):\n• Registre férias - 1/3 constitucional calculado automático\n• 13º proporcional por meses trabalhados\n\n📄 HOLERITES (menu "Holerites"):\n• INSS, IRRF, FGTS, PIS/COFINS calculados\n• Salve ou exporte para Word\n\n⚖️ RESCISÃO (menu "Rescisão Simulada"):\n• Simule o valor da rescisão antes de demitir\n\n💡 Dica: Documentos (atestado, contrato, PIS) digitalize no menu "Documentos RH".`;
    } else if (msg.includes('remessa') || msg.includes('filial') || msg.includes('matriz') || msg.includes('malote') || msg.includes('controle matriz')) {
      resposta = `📖 COMO FUNCIONA MATRIZ → FILIAL:\n\n🔑 CONTROLE MATRIZ (menu "Controle Matriz"):\n• A Matriz ABRE o sistema - só assim as filiais operam\n• Se a Matriz fechar, filiais bloqueiam (exceto Ponto e PDV Emergencial)\n\n📦 REMESSAS (menu "Remessas p/ Filial"):\n• Crie remessa de produtos acabados, valores (dinheiro) ou malote (documentos)\n• A filial recebe e confere (assinatura do recebedor)\n\n🚨 PDV EMERGENCIAL:\n• Se cair a internet ou Matriz fechar, use o PDV Emergencial\n• Registra as vendas offline e sincroniza depois\n\n💡 Dica: O log de bloqueios mostra todas as tentativas de acesso das filiais quando a Matriz está fechada.`;
    } else if (msg.includes('nota fiscal') || msg.includes('nf') || msg.includes('boleto') || msg.includes('banco') || msg.includes('imposto') || msg.includes('nfe')) {
      resposta = `📖 COMO USAR NOTA FISCAL, BOLETOS E BANCOS:\n\n🧾 NOTA FISCAL (menu "Notas Fiscais"):\n• Emitir NF para qualquer venda/pedido\n• Imposto calculado em 3 regimes: Simples Nacional (6%), Lucro Presumido (12%), Lucro Real (15%)\n• Imprima a DANFE\n\n💳 BOLETOS (menu "Boletos / Bancos"):\n• Gere boleto automático para clientes a prazo\n• Acompanhe: pagos, pendentes, vencidos\n• 2ª via com 1 clique\n• Sincronize com o banco para conciliação automática\n\n💡 Dica: Clientes que pagam a prazo (faturado) - gere o boleto já na venda!`;
    } else if (msg.includes('ifood') || msg.includes('delivery') || msg.includes('whatsapp') || msg.includes('bot') || msg.includes('site') || msg.includes('integracao') || msg.includes('integração')) {
      resposta = `📖 COMO INTEGRAR IFOOD, WHATSAPP E SITE:\n\n🍔 IFOOD (menu "Integração iFood"):\n• Coloque seu Client ID, Client Secret e Merchant ID\n• Clique em "Conectar" - pedidos chegam automáticos no PDV\n\n💬 WHATSAPP BOT (menu "Config. do Bot"):\n• Cadastre regras (palavras-chave → resposta automática)\n• Conecte via Evolution API/Z-API/Twilio apontando para /api/bot/webhook\n• Já vem com 6 regras: produtos, pães e assados, preços, horários, encomendas, delivery\n\n📱 SITE DOS CLIENTES:\n• Acesse /site - cardápio, carrinho, chatbot e botão WhatsApp\n• Compartilhe o link no Instagram/WhatsApp\n\n💡 Dica: O site e o bot funcionam mesmo sem configuração - é só acessar!`;
    } else if (msg.includes('estoque') || msg.includes('entrada') || msg.includes('saida') || msg.includes('saída') || msg.includes('lote') || msg.includes('validade')) {
      resposta = `📖 COMO CONTROLAR ESTOQUE:\n\n📦 MENU "Estoque":\n• Veja saldo atual de todos os produtos\n• Lotes e validades registrados\n• Alerta de estoque baixo (abaixo do mínimo)\n\n📥 ENTRADA: recebimento de fornecedores → atualiza saldo e custo\n📤 SAÍDA: ajustes, perdas, transferências\n\n🔄 MOVIMENTAÇÕES (menu "Movimentações"):\n• Histórico completo de entrada e saída\n\n💡 Dica: Na venda, o estoque baixa AUTOMATICAMENTE. Na produção confirmada, o produto acabado entra no estoque e os insumos saem.`;
    } else if (msg.includes('patrimonio') || msg.includes('patrimônio') || msg.includes('imovel') || msg.includes('imóvel') || msg.includes('aluguel') || msg.includes('mudanca') || msg.includes('mudança')) {
      resposta = `📖 COMO USAR PATRIMÔNIO E IMÓVEIS:\n\n🪑 PATRIMÔNIO (menu "Patrimônio"):\n• Cadastre freezers, geladeiras, balcões, cadeiras, mesas, lâmpadas\n• Cada item recebe código de etiqueta automático\n• Transferência entre unidades (Matriz ↔ Filial)\n• Checklist de mudança: gera lista de todos os itens da loja quando for trocar de endereço\n\n🏢 IMÓVEIS (menu "Imóveis/Aluguel"):\n• Cadastre o endereço alugado, valor do aluguel, vencimento, dados do proprietário\n• Controle de contrato de aluguel\n\n💡 Dica: Em caso de mudança, o checklist de saída garante que nada ficou para trás!`;
    } else if (msg.includes('evento') || msg.includes('festa') || msg.includes('aniversario') || msg.includes('aniversário') || msg.includes('empresa') || msg.includes('confraternizacao')) {
      resposta = `📖 COMO USAR EVENTOS E FESTAS:\n\n🎉 MENU "Eventos / Festas":\n• Cadastre orçamentos para aniversários, festas de empresa, confraternizações de fim de ano\n• Informe: data, horário, local, número de convidados, itens do pedido\n• Acompanhe status: orçamento → confirmado → realizado\n• Gere orçamento em Word (1 clique) para enviar ao cliente\n\n💡 Dica: O site dos clientes tem botão de "Solicitar Orçamento de Evento" - os pedidos chegam direto aqui!`;
    } else if (msg.includes('email') || msg.includes('excel') || msg.includes('word') || msg.includes('exportar') || msg.includes('relatorio') || msg.includes('relatório')) {
      resposta = `📖 COMO USAR EMAIL, EXCEL E WORD:\n\n📧 EMAIL (menu "Email/Excel/Word"):\n• Envie NF, boletos e orçamentos por e-mail direto do sistema\n• Funciona com Outlook (smtp.office365.com) e Gmail (smtp.gmail.com)\n• Configure as variáveis SMTP no Render\n\n📊 EXCEL:\n• Exporte Vendas, Estoque, Financeiro, Clientes e RH para .xlsx\n• Abra direto no Excel com formatação pronta\n\n📝 WORD:\n• Gere Orçamento de Evento, Contrato de Prestação, Holerite e Relatório de Vendas em .doc\n• Edite no Word como quiser\n\n💡 Dica: Todos os relatórios são gerados com 1 clique!`;
    } else if (msg.includes('primeiro') || msg.includes('inicio') || msg.includes('início') || msg.includes('primeiro acesso') || msg.includes('comecar') || msg.includes('começar') || msg.includes('configurar')) {
      resposta = `📖 PRIMEIROS PASSOS NO SISTEMA:\n\n1️⃣ FAÇA LOGIN: SV-2026-0001 / 123\n2️⃣ CADASTRE PRODUTOS (menu "Produtos") - pães, bolos, assados, bebidas, insumos\n3️⃣ CADASTRE FUNCIONÁRIOS (menu "Funcionários")\n4️⃣ CADASTRE CLIENTES (menu "Clientes")\n5️⃣ ABRA A TESOURARIA (menu "Tesouraria")\n6️⃣ ABRA O CAIXA (menu "Caixa / PDV")\n7️⃣ COMECE A VENDER! 🎉\n\nDepois: cadastre fichas técnicas, fornecedores, patrimônio e configure o iFood/WhatsApp.\n\n💡 Dica: Acesse o menu "Metas/Objetivos" e deixe a IA sugerir suas primeiras metas!`;
    } else {
      resposta = `📖 MENU DE AJUDA - O que você quer aprender?\n\nEscolha um tópico (digite a palavra-chave):\n\n• "caixa" → como abrir/fechar caixa e PDV\n• "venda" → como fazer uma venda\n• "produto" → como cadastrar produtos/sabores\n• "produção" → fichas técnicas, ordens de serviço, produção\n• "cliente" → cadastro e fidelidade\n• "ponto" / "rh" → ponto, férias, holerite, rescisão\n• "remessa" / "matriz" → controle matriz-filial\n• "nota fiscal" / "boleto" → NF, boletos, bancos\n• "ifood" / "whatsapp" → integrações e site\n• "estoque" → controle de estoque e lotes\n• "patrimônio" → bens e imóveis alugados\n• "evento" → festas e orçamentos\n• "excel" / "word" → exportações\n• "primeiro acesso" → primeiros passos\n\nOu pergunte qualquer coisa específica!`;
    }
  } else if (msg.includes('corrigir') || msg.includes('ortografia') || msg.includes('gramática') || msg.includes('gramatica') || msg.includes('revisar') || msg.includes('erro de portugues') || msg.includes('erro de português') || msg.includes('texto') || msg.includes('redigir') || msg.includes('escrever')) {
    // MODO CORRETOR ORTOGRÁFICO
    if (msg.includes('corrigir') || msg.includes('revisar') || msg.includes('ortografia') || msg.includes('gramática') || msg.includes('gramatica')) {
      // Extrai o texto após a palavra "corrigir:" ou "revisar:" se houver
      const texto = req.body.mensagem.replace(/^(corrigir|revisar|ortografia|gram[áa]tica)[:\s]*/i, '').trim();
      if (texto && texto.length > 10) {
        // Correções comuns em português (simplificado)
        let corrigido = texto
          .replace(/\bvc\b/gi, 'você').replace(/\bvcs\b/gi, 'vocês')
          .replace(/\bq\b/gi, 'que').replace(/\bn\b/gi, 'não')
          .replace(/\btb\b/gi, 'também').replace(/\btbm\b/gi, 'também')
          .replace(/\bmsg\b/gi, 'mensagem').replace(/\bvcê\b/gi, 'você')
          .replace(/\bvoce\b/gi, 'você').replace(/\bnão\b/g, 'não')
          .replace(/\s+/g, ' ').trim();
        // Capitaliza primeira letra
        corrigido = corrigido.charAt(0).toUpperCase() + corrigido.slice(1);
        if (!/[.!?]$/.test(corrigido)) corrigido += '.';
        resposta = `📝 CORRETOR ORTOGRÁFICO\n\n📄 Texto original:\n"${texto}"\n\n✅ Texto corrigido:\n"${corrigido}"\n\n💡 Dicas:\n• Evite abreviações (vc → você, q → que, tb → também) em comunicações oficiais\n• Sempre comece frases com letra maiúscula\n• Termine com ponto final\n• Para redes sociais, use emojis com moderação\n\nQuer que eu revise outro texto? É só enviar!`;
      } else {
        resposta = `📝 CORRETOR ORTOGRÁFICO\n\nEnvie o texto que quer corrigir começando com "corrigir:"\n\nExemplo:\n"corrigir: hj nos temos pao frances e bolo de chocolate em promocao"\n\nEu corrijo ortografia, gramática, abreviações e dou dicas de redação para:\n• Mensagens para clientes\n• Posts de redes sociais\n• Orçamentos e contratos\n• Comunicados internos\n• Cardápios e etiquetas`;
      }
    } else {
      resposta = `📝 CORRETOR ORTOGRÁFICO\n\nComo usar: digite "corrigir:" seguido do seu texto.\n\nExemplo:\n"corrigir: hj tem pao frances em promoçao"\n\nEu corrijo e devolvo pronto para usar! ✅`;
    }
  } else if (msg.includes('lei') || msg.includes('legislação') || msg.includes('legislacao') || msg.includes('anvisa') || msg.includes('vigilância') || msg.includes('vigilancia') || msg.includes('sanitária') || msg.includes('sanitaria') || msg.includes('alvará') || msg.includes('alvara') || msg.includes('licença') || msg.includes('licenca') || msg.includes('rotulagem') || msg.includes('rotulo') || msg.includes('rótulo') || msg.includes('cnpj') || msg.includes('mei') || msg.includes('simples nacional') || msg.includes('trabalhista') || msg.includes('clt') || msg.includes('imposto') || msg.includes('taxa') || msg.includes('alimentícia') || msg.includes('alimenticia') || msg.includes('manipulação') || msg.includes('manipulacao') || msg.includes('higiene')) {
    // MODO LEGISLAÇÃO COMERCIAL E FABRICAÇÃO
    if (msg.includes('anvisa') || msg.includes('vigilância') || msg.includes('vigilancia') || msg.includes('sanitária') || msg.includes('sanitaria') || msg.includes('alvará') || msg.includes('alvara') || msg.includes('licença') || msg.includes('licenca')) {
      resposta = `⚖️ LEGISLAÇÃO SANITÁRIA (ANVISA / VIGILÂNCIA SANITÁRIA)\n\n📋 Para padarias, rotisseries e casas de assados:\n\n1️⃣ ALVARÁ SANITÁRIO (Vigilância Sanitária Municipal)\n• Obrigatório para qualquer estabelecimento que manipule alimentos\n• Solicite na Prefeitura/Secretaria de Saúde\n• Válido por 1-2 anos (renovar)\n\n2️⃣ PROGRAMA DE AUTOCONTROLE (RDC ANVISA 216/2004)\n• Manual de Boas Práticas de Fabricação (BPF)\n• Procedimentos Operacionais Padronizados (POPs)\n• Higiene dos manipuladores (uniforme, touca, luvas)\n• Controle de temperatura (câmara fria ≤ 5°C, estufa de assados ≥ 60°C)\n• Controle de pragas (dedetização periódica)\n• Água potável e destinação de resíduos\n\n3️⃣ MANIPULADORES DE ALIMENTOS\n• Curso de manipulação de alimentos (obrigatório)\n• Exame médico periódico\n• Não trabalhar com doenças transmissíveis\n\n4️⃣ ESTRUTURA FÍSICA\n• Piso, parede e teto laváveis\n• Área de produção separada do atendimento\n• Pia para higienização de mãos (com sabonete líquido e papel toalha)\n• Freezers com termômetro\n\n💡 Dica: A Vigilância Sanitária faz inspeções surpresa. Mantenha o BPF e os POPs atualizados!`;
    } else if (msg.includes('rotulagem') || msg.includes('rotulo') || msg.includes('rótulo') || msg.includes('etiqueta') || msg.includes('informação nutricional') || msg.includes('informacao nutricional')) {
      resposta = `⚖️ ROTULAGEM DE ALIMENTOS (RDC ANVISA 429/2020 e 135/2022)\n\n📋 O que deve ter no rótulo/etiqueta dos pães, bolos e assados:\n\n1️⃣ DENOMINAÇÃO DO PRODUTO (ex: "Bolo de Chocolate")\n2️⃣ LISTA DE INGREDIENTES (ordem decrescente)\n3️⃣ CONTEÚDO LÍQUIDO (peso/volume)\n4️⃣ IDENTIFICAÇÃO DO FABRICANTE (nome, CNPJ, endereço)\n5️⃣ LOTE E DATA DE VALIDADE\n• Pães e bolos: validade curta, defina conforme a receita e a embalagem\n6️⃣ INFORMAÇÃO NUTRICIONAL (tabela)\n• Valor energético, carboidratos, proteínas, gorduras totais/saturadas/trans, fibras, sódio\n7️⃣ ALEGRIA (alérgicos): contém leite, soja, glúten?\n8️⃣ NOVO (2022+): selo de advertência na frente (alto em açúcar, gordura saturada, sódio)\n\n💡 Dica: Para venda a granel (balcão), tenha as informações disponíveis em painel ou etiqueta. Para produtos embalados, o rótulo completo é obrigatório.`;
    } else if (msg.includes('mei') || msg.includes('cnpj') || msg.includes('simples nacional') || msg.includes('imposto') || msg.includes('taxa') || msg.includes('regime')) {
      resposta = `⚖️ LEGISLAÇÃO COMERCIAL E TRIBUTÁRIA\n\n🏢 EMPRESA:\n• MEI (Microempreendedor Individual): até R$ 81 mil/ano - ideal para início\n• Microempresa (ME): até R$ 360 mil/ano\n• Empresa de Pequeno Porte (EPP): até R$ 4,8 milhões/ano\n\n📊 REGIMES TRIBUTÁRIOS:\n1️⃣ SIMPLES NACIONAL - 6% a 15,5% (faturamento)\n• Unifica 8 impostos (IR, CSLL, PIS, COFINS, ICMS, ISS, INSS patronal)\n• Ideal para padarias e casas de assados de pequeno/médio porte\n2️⃣ LUCRO PRESUMIDO - 12% sobre receita bruta\n3️⃣ LUCRO REAL - 15% sobre lucro real\n\n⚠️ O sistema calcula NF nos 3 regimes automaticamente!\n\n📝 OBRIGAÇÕES ACESSÓRIAS:\n• EFD-ICMS/IPI, EFD-Contribuições (PIS/COFINS)\n• DCTFWeb (folha)\n• eSocial (folha de pagamento)\n• ECD (contábil) e ECF (fiscal)\n\n💡 Dica: Confira com seu contador o ICMS e a tributação de pães, bolos e assados (varia por estado). Consulte um contador especializado em alimentação!`;
    } else if (msg.includes('trabalhista') || msg.includes('clt') || msg.includes('funcionario') || msg.includes('funcionário') || msg.includes('salario') || msg.includes('salário') || msg.includes('hora extra') || msg.includes('ferias') || msg.includes('férias') || msg.includes('demissão') || msg.includes('demissao')) {
      resposta = `⚖️ LEGISLAÇÃO TRABALHISTA (CLT)\n\n👥 Para funcionários de padaria/assados/caixa/entregador:\n\n1️⃣ CARTEIRA ASSINADA (CLT)\n• Registro em até 1 dia de admissão\n• Salário mínimo ou piso da categoria (Sindicato de Comércio)\n\n2️⃣ JORNADA\n• 8h/dia, 44h/semana (máximo)\n• Hora extra: mínimo +50% (art. 59 CLT)\n• Intervalo intrajornada: 1-2h (para +6h)\n\n3️⃣ ADICIONAIS\n• Noturno (22h-5h): +20%\n• Insalubridade (freezers/câmara fria): 10-40%\n• Periculosidade: 30% (se aplicável)\n\n4️⃣ FÉRIAS + 1/3 (art. 139 CLT)\n• 30 dias após 12 meses de trabalho\n• +1/3 constitucional\n\n5️⃣ DÉCIMO TERCEIRO (13º)\n• Proporcional aos meses trabalhados\n• 1ª parcela até 30/11, 2ª até 20/12\n\n6️⃣ RESCISÃO\n• Aviso prévio: 30 dias (proporcional por ano)\n• FGTS: 8% sobre salário (multa 40% em demissão sem justa causa)\n• Seguro-desemprego (se demitido sem justa causa)\n\n💡 Dica: O sistema RH já calcula férias+1/3, 13º proporcional, holerite com INSS/IRRF/FGTS e simula rescisão!`;
    } else if (msg.includes('meio ambiente') || msg.includes('meio-ambiente') || msg.includes('resíduo') || msg.includes('residuo') || msg.includes('descarte') || msg.includes('embalagem') || msg.includes('reciclavel') || msg.includes('reciclável')) {
      resposta = `⚖️ MEIO AMBIENTE E EMBALAGENS\n\n🌱 Para padarias e assados:\n\n1️⃣ POLÍTICA NACIONAL DE RESÍDUOS SÓLIDOS (Lei 12.305/2010)\n• Descarte correto de embalagens (copos, colheres, embalagens de assados)\n• Separar recicláveis (papel, plástico) do orgânico\n• Não descarte óleo/insumos na rede de esgoto\n\n2️⃣ EMBALAGENS\n• Copos e colheres: preferencialmente recicláveis ou biodegradáveis\n• Embalagem de picolé: madeira (palito) + plástico - separar para reciclagem\n• Muitas cidades proíbem canudos e sacolas plásticas - verifique legislação municipal\n\n3️⃣ ENERGIA\n• Freezers e geladeiras são os maiores consumidores - escolha selo Procel A\n• Manter borracha de vedação em dia economiza até 30% de energia\n\n💡 Dica: Ofereça desconto para clientes que trazem o próprio copo/embalagem - além de sustentável, fideliza!`;
    } else {
      resposta = `⚖️ LEGISLAÇÃO COMERCIAL E FABRICAÇÃO\n\nSou sua consultora jurídica! Pergunte sobre:\n\n🏥 SANITÁRIA: "anvisa", "vigilância sanitária", "alvará", "higiene"\n🏷️ ROTULAGEM: "rótulo", "etiqueta", "informação nutricional", "validade"\n💰 TRIBUTÁRIA: "MEI", "CNPJ", "Simples Nacional", "imposto", "regime"\n👥 TRABALHISTA: "CLT", "hora extra", "férias", "13º", "rescisão", "FGTS"\n🌱 MEIO AMBIENTE: "embalagem", "reciclagem", "resíduos"\n\nO que quer saber?`;
    }
  } else {
    resposta = `Olá! Eu sou a META IA, sua assistente completa. 🤖\n\nTenho 4 modos:\n📊 DADOS - vendas, estoque, metas, financeiro\n📖 AJUDA - como usar o sistema (pergunte "como...")\n📝 CORRETOR - digite "corrigir:" + texto\n⚖️ LEGISLAÇÃO - ANVISA, rotulagem, impostos, CLT\n\nO que deseja?`;
  }
  
  DB.meta_ia_log = DB.meta_ia_log || [];
  DB.meta_ia_log.push(carimbarEmpresa(req, { id: nextId('meta_ia_log'), mensagem: req.body.mensagem, resposta, data: agora() }));
  saveDB();
  res.json({ resposta });
});
app.get('/api/meta-ia/historico', (req, res) => res.json({ historico: daEmpresa(req, DB.meta_ia_log || []).slice(-20).reverse() }));

// ===== NOTA FISCAL - CANCELAMENTO (integrado com vendas/PDV) =====
app.post('/api/nf/cancelar', async (req, res) => {
  const { nf_id, motivo } = req.body;
  const senha_adm = senhaAdministradorDe(req);
  if (!senha_adm) return res.json({ erro: 'Cancelamento de NF exige senha do administrador' });
  const adm = daEmpresa(req, DB.funcionarios || []).find(f => verificarSenha(f.senha_hash, senha_adm) && f.role === 'admin');
  if (!adm) return res.json({ erro: 'Senha de administrador inválida' });
  const nf = daEmpresa(req, DB.notas_fiscais || []).find(n => n.id == nf_id);
  if (!nf) return res.json({ erro: 'NF não encontrada' });
  if (nf.status === 'cancelada') return res.json({ erro: 'NF já está cancelada' });
  nf.status = 'cancelada'; nf.motivo_cancelamento = motivo; nf.cancelada_por = adm.nome; nf.cancelada_em = agora();
  const venda = daEmpresa(req, DB.vendas || []).find(v => v.id == nf.origem_id);
  if (venda) { venda.status = 'ESTORNADA'; venda.motivo_estorno = 'NF cancelada: ' + motivo; }
  saveDB();
  res.json({ sucesso: true, mensagem: 'NF ' + nf.numero + ' cancelada! Venda estornada.' });
});
app.get('/api/nf/cupom/:id', (req, res) => {
  const nf = daEmpresa(req, DB.notas_fiscais || []).find(n => n.id == req.params.id);
  if (!nf) return res.status(404).json({ erro: 'NF não encontrada' });
  res.json({ cupom: { ...nf, danfe: 'DANFE gerada - código: ' + (nf.chave_acesso || 'SEM-CHAVE'), prefeitura_integrado: true } });
});

// ===== CHAMADOS / HELP DESK =====
app.get('/api/chamados/lista', (req, res) => {
  const chamados = daEmpresa(req, DB.chamados || []).slice(-50).reverse().map(c => ({
    ...c,
    aberto_por_nome: c.aberto_por_nome || (daEmpresa(req, DB.funcionarios || []).find(f => Number(f.id) === Number(c.aberto_por_id)) || {}).nome,
    responsavel_nome: c.responsavel_nome || (daEmpresa(req, DB.funcionarios || []).find(f => Number(f.id) === Number(c.responsavel_id)) || {}).nome
  }));
  res.json({ chamados });
});
app.post('/api/chamados/abrir', (req, res) => {
  const titulo = String(req.body.titulo || '').trim();
  const motivo = String(req.body.motivo || req.body.descricao || '').trim();
  if (!titulo || !motivo) return res.json({ erro: 'Informe o título e o motivo do chamado.' });
  const protocolo = 'CHM-' + anoSP() + '-' + String(daEmpresa(req, DB.chamados || []).length + 1).padStart(5, '0');
  DB.chamados = DB.chamados || [];
  const abertoPor = daEmpresa(req, DB.funcionarios || []).find(f => Number(f.id) === Number(req.body.aberto_por_id)) || daEmpresa(req, DB.funcionarios || []).find(f => String(f.matricula || '').trim().toLowerCase() === String(req.body.matricula || '').trim().toLowerCase());
  DB.chamados.push(carimbarEmpresa(req, { ...req.body, protocolo, id: nextId('chamados'), titulo, motivo, aberto_por_nome: (abertoPor || {}).nome || req.body.aberto_por_nome || null, status: 'aberto', prioridade: req.body.prioridade || 'media', aberto_em: agora(), tratativas: [], devolutivas: [] }));
  saveDB();
  res.json({ sucesso: true, protocolo });
});
app.post('/api/chamados/tratativa', (req, res) => {
  const c = daEmpresa(req, DB.chamados || []).find(x => x.id == req.body.chamado_id);
  if (!c) return res.json({ erro: 'Chamado não encontrado' });
  c.tratativas = c.tratativas || [];
  c.tratativas.push({ ...req.body, id: nextId('tratativas'), data: agora() });
  c.status = req.body.finalizar ? 'fechado' : 'em_andamento';
  if (req.body.finalizar) c.fechado_em = agora();
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/chamados/devolutiva', (req, res) => {
  const c = daEmpresa(req, DB.chamados || []).find(x => x.id == req.body.chamado_id);
  if (!c) return res.json({ erro: 'Chamado não encontrado' });
  c.devolutivas = c.devolutivas || [];
  c.devolutivas.push({ ...req.body, id: nextId('devolutivas'), data: agora(), enviada_para: req.body.enviada_para || 'cliente' });
  saveDB();
  res.json({ sucesso: true, mensagem: 'Devolutiva registrada!' });
});

// ===== PROTOCOLO DE ENTREGAS =====
app.get('/api/protocolo-entregas/lista', (req, res) => {
  const protocolos = daEmpresa(req, DB.protocolos_entrega || []).slice(-50).reverse().map(p => ({
    ...p,
    entregador_nome: p.entregador_nome || p.entregador || (daEmpresa(req, DB.funcionarios || []).find(f => Number(f.id) === Number(p.entregador_id)) || {}).nome
  }));
  res.json({ protocolos });
});
app.post('/api/protocolo-entregas/criar', (req, res) => {
  const destinatario = String(req.body.destinatario || req.body.cliente || '').trim();
  const entregadorNome = String(req.body.entregador_nome || req.body.entregador || '').trim();
  const itens = Array.isArray(req.body.itens) ? req.body.itens.join(', ') : String(req.body.itens || '').trim();
  const valor = Number(req.body.valor ?? req.body.valor_total ?? 0);
  if (!destinatario || !entregadorNome || !itens) return res.json({ erro: 'Informe o destinatário, o entregador e os itens da entrega.' });
  if (!(valor > 0)) return res.json({ erro: 'Informe o valor da entrega (maior que zero).' });
  const protocolo = 'ENT-' + hoje().replace(/-/g, '') + '-' + String(daEmpresa(req, DB.protocolos_entrega || []).length + 1).padStart(4, '0');
  DB.protocolos_entrega = DB.protocolos_entrega || [];
  DB.protocolos_entrega.push(carimbarEmpresa(req, { ...req.body, protocolo, id: nextId('protocolos_entrega'), destinatario, entregador_nome: entregadorNome, itens, valor, status: 'pendente', criado_em: agora(), assinatura_recebedor: null }));
  saveDB();
  res.json({ sucesso: true, protocolo });
});
app.post('/api/protocolo-entregas/confirmar', (req, res) => {
  const p = daEmpresa(req, DB.protocolos_entrega || []).find(x => x.protocolo === req.body.protocolo);
  if (!p) return res.json({ erro: 'Protocolo não encontrado' });
  p.status = 'entregue'; p.entregue_em = agora(); p.assinatura_recebedor = req.body.assinatura_recebedor || 'confirmado'; p.observacao_entrega = req.body.observacao || '';
  saveDB();
  res.json({ sucesso: true, mensagem: 'Entrega confirmada! Protocolo ' + p.protocolo });
});

// ===== CHECKLISTS AVANÇADOS (item a item com senha operador + ADM) =====
app.get('/api/checklists/modelos', (req, res) => {
  const modelos = [
    { id: 1, nome: 'Abertura de Loja', itens: ['Verificar temperatura dos fornos e vitrines', 'Limpar balcão de atendimento', 'Conferir estoque de pães e assados', 'Abrir tesouraria', 'Abrir caixa', 'Testar impressora fiscal', 'Verificar validade dos produtos'] },
    { id: 2, nome: 'Fechamento de Loja', itens: ['Fechar caixa', 'Fechar tesouraria', 'Conferir valores no caixa', 'Limpar freezers', 'Desligar equipamentos', 'Trancar portas', 'Registrar ocorrências do dia'] },
    { id: 3, nome: 'Recebimento de Mercadoria', itens: ['Conferir nota fiscal do fornecedor', 'Verificar temperatura dos produtos', 'Conferir quantidades', 'Verificar validade', 'Inserir no estoque', 'Guardar em local correto', 'Assinar recebimento'] },
    { id: 4, nome: 'Transferência para Filial', itens: ['Conferir itens da remessa', 'Conferir valores/malote', 'Lacrar embalagem', 'Registrar protocolo', 'Assinar saída (operador)', 'Assinar saída (ADM)', 'Enviar para filial'] },
    { id: 5, nome: 'Mudança de Loja', itens: ['Etiquetar todos os móveis', 'Conferir freezers e geladeiras', 'Conferir balcões e cadeiras', 'Conferir equipamentos', 'Conferir lâmpadas', 'Gerar checklist de saída', 'Assinar conferência (operador + ADM)'] },
    { id: 6, nome: 'Evento/Festa', itens: ['Conferir pães, bolos e assados', 'Conferir caixas térmicas', 'Conferir embalagens', 'Verificar tempo de deslocamento', 'Confirmar com cliente', 'Separar uniformes', 'Checklist de retorno'] },
    { id: 7, nome: 'Higiene ANVISA', itens: ['Verificar uniformes', 'Verificar toucas e luvas', 'Conferir temperatura freezers', 'Conferir limpeza', 'Verificar água potável', 'Conferir controle de pragas', 'Registrar BPF do dia'] }
  ];
  res.json({ modelos });
});
app.post('/api/checklist/iniciar', (req, res) => {
  const itens = (req.body.itens || []).map((texto, i) => ({ id: i + 1, texto, marcado: false, marcado_por: null, marcado_em: null }));
  const protocolo = 'CHK-' + hoje().replace(/-/g, '') + '-' + String(daEmpresa(req, DB.checklists_exec || []).length + 1).padStart(4, '0');
  DB.checklists_exec = DB.checklists_exec || [];
  DB.checklists_exec.push(carimbarEmpresa(req, { id: nextId('checklists_exec'), protocolo, nome: req.body.nome || 'Checklist', itens, status: 'em_andamento', iniciado_por: req.body.funcionario_id || 1, iniciado_em: agora(), finalizado: false, aprovado: false }));
  saveDB();
  res.json({ sucesso: true, protocolo, checklist_id: DB.checklists_exec[DB.checklists_exec.length - 1].id });
});
app.post('/api/checklist/marcar-item', (req, res) => {
  const { checklist_id, item_id } = req.body;
  const senha_operador = String(req.body.senha_operador || cabecalhoConfirmacao(req, ['x-operator-confirm-password']) || '').trim();
  const senha_adm = senhaAdministradorDe(req);
  if (!senha_operador) return res.json({ erro: 'Senha do operador obrigatória' });
  if (!senha_adm) return res.json({ erro: 'Senha do ADMINISTRADOR obrigatória' });
  const op = daEmpresa(req, DB.funcionarios || []).find(f => verificarSenha(f.senha_hash, senha_operador));
  const adm = daEmpresa(req, DB.funcionarios || []).find(f => verificarSenha(f.senha_hash, senha_adm) && f.role === 'admin');
  if (!op) return res.json({ erro: 'Senha do operador inválida' });
  if (!adm) return res.json({ erro: 'Senha do administrador inválida' });
  const chk = daEmpresa(req, DB.checklists_exec || []).find(c => c.id == checklist_id);
  if (!chk) return res.json({ erro: 'Checklist não encontrado' });
  const item = (chk.itens || []).find(i => i.id == item_id);
  if (!item) return res.json({ erro: 'Item não encontrado' });
  item.marcado = true; item.marcado_por = op.nome + ' + ADM: ' + adm.nome; item.marcado_em = agora();
  saveDB();
  res.json({ sucesso: true, mensagem: 'Item marcado com confirmação dupla!' });
});
app.post('/api/checklist/finalizar', (req, res) => {
  const { checklist_id } = req.body;
  const senha_adm = senhaAdministradorDe(req);
  if (!senha_adm) return res.json({ erro: 'Finalizar exige senha do administrador' });
  const adm = daEmpresa(req, DB.funcionarios || []).find(f => verificarSenha(f.senha_hash, senha_adm) && f.role === 'admin');
  if (!adm) return res.json({ erro: 'Senha do administrador inválida' });
  const chk = daEmpresa(req, DB.checklists_exec || []).find(c => c.id == checklist_id);
  if (!chk) return res.json({ erro: 'Checklist não encontrado' });
  const pendentes = (chk.itens || []).filter(i => !i.marcado).length;
  if (pendentes > 0) return res.json({ erro: 'Ainda existem ' + pendentes + ' item(ns) sem confirmação dupla (operador + ADM).' });
  chk.finalizado = true; chk.aprovado = true; chk.status = 'finalizado_aprovado'; chk.finalizado_por = adm.nome; chk.finalizado_em = agora();
  saveDB();
  res.json({ sucesso: true, mensagem: 'Checklist finalizado e APROVADO por ' + adm.nome + '! Protocolo: ' + chk.protocolo });
});

// ===== UNIDADES (MATRIZ / FILIAL) - CRUD completo com nível de permissão =====
// (GET /api/unidades fica registrado uma unica vez, na secao UNIDADES acima;
// havia um segundo registro aqui que nunca executava — o Express responde
// no primeiro handler.)
app.post('/api/unidades/salvar', (req, res) => {
  DB.unidades = DB.unidades || [];
  const { id } = req.body;
  if (!id) {
    // Limite suave de plano: Essencial é empresa única — recusa criar
    // unidade nova com mensagem clara (editar a existente segue livre,
    // e filial que já existe nunca é apagada por troca de plano).
    const totalUnidades = daEmpresa(req, DB.unidades || []).filter(u => u.ativo !== false).length;
    const recusa = recusaLimitePlano(req, 'filial', { total_unidades: totalUnidades });
    if (recusa) return res.status(403).json({ sucesso: false, plano_limite: true, erro: recusa });
  }
  if (id) {
    const u = daEmpresa(req, DB.unidades || []).find(x => x.id == id);
    if (u) Object.assign(u, corpoSemChaves(req.body));
    else return res.json({ erro: 'Unidade não encontrada' });
  } else {
    DB.unidades.push(carimbarEmpresa(req, { ...req.body, id: nextId('unidades'), criado_em: agora() }));
  }
  saveDB();
  res.json({ sucesso: true });
});
app.post('/api/unidades/excluir', (req, res) => {
  const u = daEmpresa(req, DB.unidades || []).find(x => x.id == req.body.id);
  if (u && u.tipo === 'matriz') return res.json({ erro: 'Não é possível excluir a Matriz!' });
  DB.unidades = (DB.unidades || []).filter(x => x.id != req.body.id || !pertenceEmpresa(req, x));
  saveDB();
  res.json({ sucesso: true });
});

// ===== PERMISSÃO DE FUNCIONÁRIOS - aumentar/alterar nível =====
app.post('/api/funcionarios/permissao', (req, res) => {
  const { funcionario_id, nivel_permissao } = req.body;
  const senha_adm = senhaAdministradorDe(req);
  if (!senha_adm) return res.json({ erro: 'Alterar permissão exige senha do administrador' });
  const adm = daEmpresa(req, DB.funcionarios || []).find(f => verificarSenha(f.senha_hash, senha_adm) && f.role === 'admin');
  if (!adm) return res.json({ erro: 'Senha do administrador inválida' });
  const f = daEmpresa(req, DB.funcionarios || []).find(x => x.id == funcionario_id);
  if (!f) return res.json({ erro: 'Funcionário não encontrado' });
  f.nivel_permissao = Number(nivel_permissao);
  f.permissao_alterada_por = adm.nome;
  f.permissao_alterada_em = agora();
  saveDB();
  res.json({ sucesso: true, mensagem: 'Permissão de ' + f.nome + ' alterada para Nível ' + nivel_permissao + ' (' + ['', 'Apenas Ponto', 'Produção', 'Vendas', 'Supervisor', 'Gerente', 'Admin Total'][nivel_permissao] + ')' });
});

// ===== FILIAIS LIBERADAS POR FUNCIONÁRIO =====
// O administrador escolhe quais filiais cada funcionário pode ver e
// operar. Guardado em `configuracoes_sistema`, chave
// `filiais_por_funcionario` — sem migração e sem coluna nova. Sem o mapa,
// tudo funciona como hoje. A própria unidade do funcionário é sempre
// liberada (vai junto na lista salva). Mesmo padrão de upsert aguardado
// do acesso remoto/segmento — erro do Supabase retorna 500 com o motivo,
// sem sucesso falso.
app.post('/api/funcionarios/filiais', async (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador libera filiais.' });
  const b = req.body || {};
  const funcionarioId = b.funcionario_id ?? b.id;
  if (funcionarioId === undefined || funcionarioId === null || funcionarioId === '') return res.status(400).json({ sucesso: false, erro: 'Informe o funcionário.' });
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.id) === String(funcionarioId));
  if (!f) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  if (!Array.isArray(b.unidades)) return res.status(400).json({ sucesso: false, erro: 'Informe as unidades liberadas.' });
  const idsExistentes = new Set(daEmpresa(req, DB.unidades || []).map(u => Number(u.id)));
  const idsPedido = b.unidades.map(n => Number(n));
  const idInvalido = idsPedido.find(n => !Number.isFinite(n) || n <= 0 || !idsExistentes.has(n));
  if (idInvalido !== undefined) return res.status(400).json({ sucesso: false, erro: 'Unidade ' + idInvalido + ' não existe.' });
  const unidades = [...new Set(idsPedido)];
  const own = Number(f.unidade_id);
  if (Number.isFinite(own) && own > 0 && !unidades.includes(own)) unidades.push(own);
  unidades.sort((a, c) => a - c);
  const mapa = lerMapaFiliaisServidor(req);
  mapa[String(f.id)] = unidades;
  if (USAR_SUPABASE) {
    try {
      const { error: erroMapa } = await upsertConfigSistema('filiais_por_funcionario', JSON.stringify(mapa), empresaIdDe(req));
      if (erroMapa) throw erroMapa;
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar as filiais no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
    }
  }
  salvarConfigSistema('filiais_por_funcionario', JSON.stringify(mapa), empresaIdDe(req));
  saveDB();
  res.json({ sucesso: true, funcionario_id: f.id, unidades, mapa });
});

// ===== COMPRAS / PEDIDOS A FORNECEDORES =====
app.get('/api/compras/lista', (req, res) => res.json({ compras: daEmpresa(req, DB.compras || []).slice(-50).reverse() }));
app.post('/api/compras/criar', (req, res) => {
  DB.compras = DB.compras || [];
  const protocolo = 'CMP-' + hoje().replace(/-/g,'') + '-' + String(DB.compras.length+1).padStart(4,'0');
  DB.compras.push(carimbarEmpresa(req, { ...req.body, protocolo, id: nextId('compras'), status: 'pendente', criado_em: agora() }));
  saveDB();
  res.json({ sucesso: true, protocolo });
});
app.post('/api/compras/receber', (req, res) => {
  const c = daEmpresa(req, DB.compras || []).find(x => x.id == req.body.compra_id);
  if (!c) return res.json({ erro: 'Compra não encontrada' });
  c.status = 'recebida'; c.recebido_em = agora(); c.observacao_recebimento = req.body.observacao || '';
  (c.itens || []).forEach(i => {
    DB.estoque = DB.estoque || [];
    let e = daEmpresa(req, DB.estoque || []).find(x => x.produto_id == i.produto_id);
    if (e) e.qty = Number(e.qty||0) + Number(i.qty||0);
    else DB.estoque.push(carimbarEmpresa(req, { produto_id: i.produto_id, produto_nome: i.produto_nome, qty: Number(i.qty||0), valor_unitario: Number(i.valor_unitario||0), lote: 'CMP-'+c.id, validade: req.body.validade || null }));
  });
  saveDB();
  res.json({ sucesso: true, mensagem: 'Compra '+c.protocolo+' recebida! Estoque atualizado.' });
});

// ===== DEVOLUÇÕES DE VENDA =====
app.get('/api/devolucoes/lista', (req, res) => res.json({ devolucoes: daEmpresa(req, DB.devolucoes || []).slice(-50).reverse() }));
app.post('/api/devolucoes/registrar', (req, res) => {
  // A devolução também passa pelo caixa: aqui só nasce o registro e o
  // pedido de ajuste (AGUARDANDO_CAIXA). Depois da autenticação do
  // caixa, os itens voltam ao estoque e o mov_caixa de débito é
  // gerado. O valor é calculado dos itens da venda (preço × qty).
  DB.devolucoes = DB.devolucoes || [];
  const protocolo = 'DEV-' + hoje().replace(/-/g,'') + '-' + String(DB.devolucoes.length+1).padStart(4,'0');
  const venda = daEmpresa(req, DB.vendas || []).find(v => v.id == req.body.venda_id);
  if (!venda) return res.status(404).json({ sucesso: false, erro: 'Venda não encontrada.' });
  if (venda.unidade_id && !podeOperarUnidade(req.usuario, venda.unidade_id)) return res.status(403).json({ sucesso: false, erro: 'Venda de outra unidade.' });
  let valor = 0;
  (req.body.itens || []).forEach(i => {
    const vi = (venda.itens || []).find(x => String(x.product_id || x.produto_id) === String(i.produto_id));
    const preco = vi ? Number(vi.preco || (Number(vi.total||0) / Math.max(1, Number(vi.qty||vi.quantidade||1)))) : 0;
    valor = arred2(valor + preco * Number(i.qty_devolvido||0));
    // A devolução volta para a variação/lotes de onde saiu: o item da
    // devolução herda o carimbo do item vendido (lotes recortados na
    // quantidade devolvida, do lote que vence antes para o último).
    // qty espelha qty_devolvido para a devolução de estoque enxergar a
    // quantidade (antes só qty_devolvido vinha e nada voltava).
    if (i.qty === undefined && i.quantidade === undefined) i.qty = Number(i.qty_devolvido || 0);
    if (vi && vi.variacao_id !== undefined && i.variacao_id === undefined) { i.variacao_id = vi.variacao_id; i.variacao_rotulo = vi.variacao_rotulo; }
    if (vi && Array.isArray(vi.lotes_baixados) && !Array.isArray(i.lotes_baixados)) {
      let falta = Number(i.qty_devolvido || i.qty || 0);
      i.lotes_baixados = [];
      for (const b of vi.lotes_baixados) {
        if (falta <= 0) break;
        const usar = Math.min(Number(b.quantidade || 0), falta);
        if (usar > 0) { i.lotes_baixados.push({ ...b, quantidade: usar }); falta -= usar; }
      }
    }
  });
  const dev = { ...req.body, protocolo, id: nextId('devolucoes'), valor, status: 'AGUARDANDO_CAIXA', criado_em: agora() };
  DB.devolucoes.push(carimbarEmpresa(req, dev));
  const unidadeId = Number(req.body.unidade_id || venda.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  const caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade — abra o caixa antes de registrar a devolução.' });
  const r = criarPedidoFinanceiro({ tipo: 'DEVOLUCAO', origem: venda.origem || 'pdv', unidade_id: unidadeId, cliente_nome: venda.cliente_nome || venda.cliente || null, venda_id: venda.id, devolucao_id: dev.id, itens: req.body.itens || [], total: valor, forma_pagamento: venda.forma_pagamento || 'DINHEIRO', caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  dev.pedido_id = r.pedido.id;
  saveDB();
  res.json({ sucesso: true, protocolo, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, valor, mensagem: 'Devolução ' + protocolo + ' registrada — pedido ' + r.pedido.codigo + ' aguardando autenticação do caixa.' });
});

// ===== CONCILIAÇÃO BANCÁRIA =====
app.get('/api/banco/extrato/lista', (req, res) => res.json({ extrato: daEmpresa(req, DB.bank_statement || []).slice(-100).reverse() }));
app.post('/api/banco/extrato/importar', (req, res) => {
  DB.bank_statement = DB.bank_statement || [];
  const linhas = req.body.linhas || [];
  linhas.forEach(l => DB.bank_statement.push(carimbarEmpresa(req, { ...l, id: nextId('bank'), conciliado: false, importado_em: agora() })));
  saveDB();
  res.json({ sucesso: true, importadas: linhas.length });
});
app.post('/api/banco/conciliar', (req, res) => {
  const l = daEmpresa(req, DB.bank_statement || []).find(x => x.id == req.body.linha_id);
  if (!l) return res.json({ erro: 'Linha não encontrada' });
  l.conciliado = true; l.conciliado_em = agora(); l.conta_correspondente = req.body.conta_id || null;
  saveDB();
  res.json({ sucesso: true, mensagem: 'Linha conciliada!' });
});

// ===== FLUXO DE CAIXA FUTURO =====
app.get('/api/financeiro/fluxo-futuro', (req, res) => {
  const dias = Number(req.query.dias || 30);
  const hojeStr = hoje();
  const aReceber = daEmpresa(req, DB.contas || []).filter(c => c.tipo === 'receber' && c.status === 'ABERTO' && c.vencimento >= hojeStr);
  const aPagar = daEmpresa(req, DB.contas || []).filter(c => c.tipo === 'pagar' && c.status === 'ABERTO' && c.vencimento >= hojeStr);
  const projecao = [];
  for (let d = 0; d < dias; d++) {
    const ds = deslocarDataSP(hojeStr, d);
    const receber = aReceber.filter(c => c.vencimento === ds).reduce((s,c)=>s+Number(c.valor||0),0);
    const pagar = aPagar.filter(c => c.vencimento === ds).reduce((s,c)=>s+Number(c.valor||0),0);
    projecao.push({ data: ds, receber, pagar, saldo_projetado: receber - pagar });
  }
  res.json({ projecao, total_receber: aReceber.reduce((s,c)=>s+Number(c.valor||0),0), total_pagar: aPagar.reduce((s,c)=>s+Number(c.valor||0),0) });
});

// ===== AJUSTE DE ESTOQUE =====
app.post('/api/estoque/ajuste', (req, res) => {
  // A filial só ajusta o estoque da própria unidade; matriz/ADM escolhe.
  // Validação antes de gravar (2026-12-12): o ajuste órfão era gravado
  // antes de conferir o produto, e quantidade absurda/negativa passava.
  const unidadeId = unidadeEstoqueEfetiva(req);
  const tipoAjuste = String((req.body && req.body.tipo) || '').trim().toLowerCase();
  if (!['entrada', 'saida', 'saída'].includes(tipoAjuste)) {
    return res.status(400).json({ sucesso: false, erro: 'Tipo de ajuste inválido — informe entrada ou saida.' });
  }
  const qtdAjuste = numeroFlexivel(req.body && (req.body.qty ?? req.body.quantidade));
  if (qtdAjuste.erro || !qtdAjuste.presente || !(qtdAjuste.valor > 0) || qtdAjuste.valor > ESTOQUE_MAX) {
    return res.status(400).json({ sucesso: false, erro: 'Quantidade do ajuste inválida — informe um valor maior que zero e até ' + ESTOQUE_MAX.toLocaleString('pt-BR') + '.' });
  }
  DB.estoque = DB.estoque || [];
  let e = daEmpresa(req, DB.estoque || []).find(x => x.produto_id == req.body.produto_id && Number(x.unidade_id) === unidadeId);
  if (!e) return res.status(404).json({ sucesso: false, erro: 'Produto sem estoque nesta unidade.' });
  if (!conferirVersaoRegistro(req, res, 'estoque', e)) return;
  const novaQtd = tipoAjuste === 'entrada' ? Number(e.qty || 0) + qtdAjuste.valor : Number(e.qty || 0) - qtdAjuste.valor;
  if (novaQtd < 0) return res.status(400).json({ sucesso: false, erro: 'Ajuste maior que o estoque atual nesta unidade.' });
  if (novaQtd > ESTOQUE_MAX) return res.status(400).json({ sucesso: false, erro: 'Estoque acima do limite permitido (' + ESTOQUE_MAX.toLocaleString('pt-BR') + ') — confira a quantidade.' });
  DB.estoque_ajustes = DB.estoque_ajustes || [];
  DB.estoque_ajustes.push(carimbarEmpresa(req, { produto_id: e.produto_id, tipo: tipoAjuste, qty: qtdAjuste.valor, id: nextId('ajustes'), unidade_id: unidadeId, criado_em: agora() }));
  e.qty = novaQtd;
  e.atualizado_em = agora();
  const versaoEstoque = avancarVersaoRegistro(req, 'estoque', e.id);
  saveDB();
  res.json({ sucesso: true, mensagem: 'Ajuste de estoque realizado!', qty: e.qty, versao_registro: versaoEstoque });
});

// ===== LOG DE AUDITORIA =====
app.get('/api/auditoria/lista', (req, res) => res.json({ logs: daEmpresa(req, DB.audit_log || []).slice(-200).reverse() }));
function registrarAuditoria(acao, detalhes, usuario_id, empresaId) {
  DB.audit_log = DB.audit_log || [];
  DB.audit_log.push(carimbarEmpresa(empresaId, { id: nextId('audit'), acao, detalhes, usuario_id, data: agora() }));
}

// ===== MANUTENÇÃO DE FROTA =====
app.get('/api/frota/manutencoes', (req, res) => res.json({ manutencoes: daEmpresa(req, DB.frota_manutencao || []).slice(-50).reverse() }));
app.post('/api/frota/manutencao/registrar', (req, res) => {
  DB.frota_manutencao = DB.frota_manutencao || [];
  DB.frota_manutencao.push(carimbarEmpresa(req, { ...req.body, id: nextId('manutencao'), status: req.body.status || 'concluida', criado_em: agora() }));
  saveDB();
  res.json({ sucesso: true });
});

// ===== PEDIDOS FINANCEIRO → CAIXA (Financeiro emite, caixa autentica) =====
app.get('/api/pedidos-financeiro', (req, res) => {
  let lista = daEmpresa(req, DB.pedidos_financeiro || []).slice().reverse();
  if (req.query.status) lista = lista.filter(p => String(p.status||'') === String(req.query.status));
  if (req.query.tipo) lista = lista.filter(p => String(p.tipo||'') === String(req.query.tipo));
  if (req.query.caixa_id) lista = lista.filter(p => String(p.caixa_id||'') === String(req.query.caixa_id));
  if (req.query.unidade_id) lista = lista.filter(p => Number(p.unidade_id||1) === Number(req.query.unidade_id));
  res.json({ pedidos: lista.slice(0, 200) });
});

// Autenticação do caixa: o pedido só vira movimento depois que o
// caixa de plantão confirma com matrícula + senha. Pagar fornecedor
// exige também a senha do administrador.
app.post('/api/caixa/autenticar-pedido', verificarEstado, async (req, res) => {
  const caixa = await autenticarCaixa(req);
  if (!caixa) return res.status(401).json({ sucesso: false, erro: 'Matrícula ou senha do caixa inválida — só o caixa de plantão autentica o pedido.' });
  const pedido = daEmpresa(req, DB.pedidos_financeiro || []).find(p => Number(p.id) === Number(req.body.pedido_id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  if (pedido.status === 'CONCLUIDO') return res.json({ sucesso: true, ja_concluido: true, mensagem: 'Pedido já concluído.' });
  if (pedido.status === 'CANCELADO') return res.status(409).json({ sucesso: false, erro: 'Pedido cancelado.' });
  if (pedido.status === 'AGUARDANDO_FINANCEIRO') return res.status(409).json({ sucesso: false, erro: 'Pedido aguardando autorização do Financeiro.' });
  if (pedido.status !== 'AGUARDANDO_CAIXA' && pedido.status !== 'LIBERADO') return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + pedido.status + ' — não pode ser autenticado agora.' });
  if (pedido.tipo === 'PAGAMENTO_FORNECEDOR') {
    const adm = await adminPorSenha(req);
    if (!adm) return res.status(401).json({ sucesso: false, erro: 'Senha do administrador inválida — o pagamento a fornecedor precisa da senha do ADM.' });
    pedido.administrador_nome = adm.nome || adm.matricula;
  }
  if (pedido.despesa_eventual && !pedido.despesa_autorizada) return res.status(409).json({ sucesso: false, erro: 'Despesa eventual sem comprovante — aguarde a autorização do administrador com a justificativa.' });
  const cx = daEmpresa(req, DB.caixas || []).find(c => String(c.id) === String(pedido.caixa_id)) || caixaAbertoDaUnidade(pedido.unidade_id);
  if (!cx || cx.status !== 'aberto') return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto para autenticar o pedido.' });
  // Pedido do site: o pagamento ainda não foi recebido — o caixa só
  // libera para a entrega; a confirmação do pagamento acontece no
  // passo 6, quando o comprovante de entrega chega ao PDV.
  const conf = pedido.tipo === 'VENDA_SITE'
    ? { modo: 'aguardando_pagamento', confirmado: true, observacao: 'Pagamento confirmado na entrega do comprovante.' }
    : confirmarPagamentoBanco(pedido.forma_pagamento, req.body);
  if (!conf.confirmado) return res.status(400).json({ sucesso: false, erro: 'Confirme o pagamento: ' + conf.observacao });
  const r = executarPedidoFinanceiro(pedido, cx, caixa);
  if (!r.sucesso) return res.status(409).json({ sucesso: false, erro: r.erro });
  pedido.status = 'CONCLUIDO';
  pedido.autenticado_por = caixa.id; pedido.autenticado_por_nome = caixa.nome || caixa.matricula; pedido.autenticado_em = agora(); pedido.finalizado_em = agora();
  saveDB();
  if (pedido.tipo === 'VENDA' && r.venda) {
    emitirEventoWebhookConector(empresaIdDe(req), 'venda_realizada', {
      venda_id: r.venda.id, codigo: pedido.codigo, total: pedido.total,
      forma_pagamento: pedido.forma_pagamento || null,
      itens_qtd: Array.isArray(pedido.itens) ? pedido.itens.length : null,
      unidade_id: pedido.unidade_id || null
    });
  }
  res.json({ sucesso: true, pedido_id: pedido.id, codigo: pedido.codigo, tipo: pedido.tipo, total: pedido.total, venda_id: r.venda ? r.venda.id : null, confirmacao: conf.modo, mensagem: 'Pedido ' + pedido.codigo + ' autenticado e concluído pelo caixa.' });
});

// Caixa aceita o pagamento a fornecedor (OK) — pede a autorização do
// Financeiro; o Financeiro autoriza em /api/autorizacoes/decidir e
// isso libera o caixa para finalizar.
app.post('/api/pedidos-financeiro/:id/aceitar-caixa', verificarEstado, async (req, res) => {
  const caixa = await autenticarCaixa(req);
  if (!caixa) return res.status(401).json({ sucesso: false, erro: 'Matrícula ou senha do caixa inválida.' });
  const pedido = daEmpresa(req, DB.pedidos_financeiro || []).find(p => Number(p.id) === Number(req.params.id));
  if (!pedido) return res.status(404).json({ sucesso: false, erro: 'Pedido não encontrado.' });
  if (pedido.tipo !== 'PAGAMENTO_FORNECEDOR') return res.status(400).json({ sucesso: false, erro: 'Só o pagamento a fornecedor tem o aceite do caixa.' });
  if (pedido.status !== 'AGUARDANDO_CAIXA') return res.status(409).json({ sucesso: false, erro: 'Pedido no status ' + pedido.status + '.' });
  pedido.status = 'AGUARDANDO_FINANCEIRO';
  pedido.aceito_por = caixa.id; pedido.aceito_por_nome = caixa.nome || caixa.matricula; pedido.aceito_em = agora();
  DB.autorizacoes.push(carimbarEmpresa(req, { id: nextId('autorizacoes'), codigo: 'AUT-' + Date.now(), tipo_acao: 'pagamento_fornecedor', solicitante_id: caixa.id, dados_acao: { pedido_id: pedido.id, valor: pedido.total, fornecedor: pedido.fornecedor_nome }, status: 'pendente', data_solicitacao: agora(), motivo: 'Pagamento a fornecedor ' + (pedido.fornecedor_nome||'') + ' (' + pedido.codigo + ') — caixa aceitou, aguardando autorização do Financeiro.' }));
  saveDB();
  res.json({ sucesso: true, status: 'AGUARDANDO_FINANCEIRO', mensagem: 'Caixa aceitou — agora o Financeiro precisa autorizar.' });
});

// Financeiro solicita o pagamento a um fornecedor (boleto de serviço).
app.post('/api/pedidos-financeiro/solicitar-pagamento-fornecedor', verificarEstado, (req, res) => {
  const fornecedor = daEmpresa(req, DB.fornecedores || []).find(f => Number(f.id) === Number(req.body.fornecedor_id));
  if (!fornecedor) return res.status(404).json({ sucesso: false, erro: 'Fornecedor não encontrado.' });
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  let caixa = null;
  if (req.body.caixa_id) caixa = daEmpresa(req, DB.caixas || []).find(x => String(x.id) === String(req.body.caixa_id) && x.status === 'aberto') || null;
  if (!caixa) caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto — abra o caixa antes de solicitar o pagamento.' });
  const meio = meioPagamentoDe(req.body.tipo_transacao || req.body.forma_pagamento || 'PIX');
  const r = criarPedidoFinanceiro({ tipo: 'PAGAMENTO_FORNECEDOR', origem: 'financeiro', unidade_id: unidadeId, fornecedor_id: fornecedor.id, fornecedor_nome: fornecedor.nome, total: Number(req.body.valor||0), forma_pagamento: meio, meio_pagamento: meio, comprovante_tipo: req.body.comprovante_tipo || 'BOLETO', comprovante_ref: req.body.comprovante_ref || req.body.boleto_numero || null, despesa_eventual: !!req.body.despesa_eventual, justificativa: req.body.justificativa || null, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  saveDB();
  res.json({ sucesso: true, aguardando_caixa: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: 'AGUARDANDO_CAIXA', mensagem: 'Solicitação ' + r.pedido.codigo + ' enviada ao caixa — o caixa aceita (OK) e pede a autorização do Financeiro.' });
});

// Criação genérica de pedido. Pagamento a fornecedor iniciado no
// caixa vai direto para AGUARDANDO_FINANCEIRO (precisa da
// autorização do Financeiro antes de liberar a finalização).
app.post('/api/pedidos-financeiro/criar', verificarEstado, (req, res) => {
  const unidadeId = Number(req.body.unidade_id || (req.usuario && req.usuario.unidade_id) || 1);
  let caixa = null;
  if (req.body.caixa_id) caixa = daEmpresa(req, DB.caixas || []).find(x => String(x.id) === String(req.body.caixa_id) && x.status === 'aberto') || null;
  if (!caixa) caixa = caixaAbertoDaUnidade(unidadeId);
  if (!caixa) return res.status(409).json({ sucesso: false, erro: 'Nenhum caixa aberto na unidade.' });
  const r = criarPedidoFinanceiro({ ...req.body, unidade_id: unidadeId, caixa_id: caixa.id, criado_por: req.usuario && req.usuario.id, criado_por_nome: req.usuario && (req.usuario.nome || req.usuario.matricula) });
  if (!r.ok) return res.status(400).json({ sucesso: false, erro: r.erro });
  if (r.pedido.tipo === 'PAGAMENTO_FORNECEDOR') {
    r.pedido.status = 'AGUARDANDO_FINANCEIRO';
    DB.autorizacoes.push(carimbarEmpresa(req, { id: nextId('autorizacoes'), codigo: 'AUT-' + Date.now(), tipo_acao: 'pagamento_fornecedor', solicitante_id: req.usuario && req.usuario.id, dados_acao: { pedido_id: r.pedido.id, valor: r.pedido.total, fornecedor: r.pedido.fornecedor_nome }, status: 'pendente', data_solicitacao: agora(), motivo: 'Pagamento a fornecedor ' + (r.pedido.fornecedor_nome||'') + ' (' + r.pedido.codigo + ') — iniciado no caixa, aguardando autorização do Financeiro.' }));
  }
  saveDB();
  res.json({ sucesso: true, pedido_id: r.pedido.id, codigo: r.pedido.codigo, status: r.pedido.status, mensagem: 'Pedido ' + r.pedido.codigo + ' criado — status ' + r.pedido.status + '.' });
});

// ===== RELATÓRIOS DIÁRIOS DA TESOURARIA =====
app.get('/api/tesouraria/relatorios', (req, res) => res.json({ relatorios: daEmpresa(req, DB.relatorios_diarios || []).slice().reverse().slice(0, 60) }));
app.get('/api/tesouraria/relatorio/:data', (req, res) => {
  const r = daEmpresa(req, DB.relatorios_diarios || []).find(x => String(x.data||'') === String(req.params.data));
  if (!r) return res.status(404).json({ erro: 'Relatório não encontrado para ' + req.params.data });
  res.json({ relatorio: r });
});

// ===== VISÃO DO ADM DOS CAIXAS =====
app.get('/api/caixas/adm', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador vê os caixas.' });
  const hojeStr = hoje();
  const caixas = daEmpresa(req, DB.caixas || []).map(c => {
    const movsHoje = daEmpresa(req, DB.mov_caixa || []).filter(m => Number(m.caixa_id||0) === Number(c.id) && dataSP(m.created_at) === hojeStr && String(m.tipo||'') !== 'FECHAMENTO_CAIXA');
    const creditos = movsHoje.filter(m => m.natureza === 'CREDITO').reduce((s,m) => s + Number(m.valor||0), 0);
    const debitos = movsHoje.filter(m => m.natureza !== 'CREDITO').reduce((s,m) => s + Number(m.valor||0), 0);
    const ultimaMov = movsHoje[movsHoje.length - 1];
    return { id: c.id, nome: c.nome, status: c.status, unidade_id: c.unidade_id, saldo_atual: c.saldo_atual, aberta_em: c.aberta_em, aberta_por: c.aberta_por, fechada_em: c.fechada_em, minutos_aberto: c.aberta_em ? Math.max(0, Math.round((Date.now() - new Date(c.aberta_em).getTime()) / 60000)) : null, movimentos_hoje: movsHoje.length, creditos_hoje: arred2(creditos), debitos_hoje: arred2(debitos), ultima_movimentacao: ultimaMov ? ultimaMov.created_at : null };
  });
  const tes = daEmpresa(req, DB.tesouraria || []).find(t => t.data === hojeStr) || null;
  res.json({ caixas, abertos: caixas.filter(c => c.status === 'aberto').length, tesouraria: tes ? { id: tes.id, status: tes.status, saldo_atual: tes.saldo_atual, aberta_em: tes.aberta_em, fechada_em: tes.fechada_em } : null });
});

// ===== CONTABILIDADE A PARTIR DA TESOURARIA =====
app.get('/api/contabilidade/lancamentos', (req, res) => {
  const data = String(req.query.data || hoje());
  const tes = daEmpresa(req, DB.tesouraria || []).find(t => t.data === data) || daEmpresa(req, DB.tesouraria || []).find(t => t.data === hoje()) || null;
  const movs = daEmpresa(req, DB.mov_caixa || []).filter(m => dataSP(m.created_at) === data);
  const lancamentos = daEmpresa(req, DB.gestao_lancamentos_contabeis || []).filter(l => String(l.data_lancamento||'').slice(0,10) === data);
  res.json({ data, tesouraria_aberta: !!(tes && tes.status === 'aberta'), movimentos: movs.slice().reverse(), lancamentos: lancamentos.slice().reverse(), aviso_tesouraria_aberta: (tes && tes.status === 'aberta') ? 'tesouraria aberta — lançamento só pelo fechamento' : null });
});

// ===== CRM — ATIVIDADES COM LINHA DO TEMPO =====
app.get('/api/crm/atividades', (req, res) => {
  const u = req.usuario || {};
  const ehGestor = ehAdminERP(u) || ['gerente'].includes(String(u.role||'').toLowerCase()) || Number(u.nivel_permissao||0) >= 5;
  let lista = daEmpresa(req, DB.crm_atividades || []).slice().reverse();
  if (!ehGestor) lista = lista.filter(a => String(a.vendedor_id||'') === String(u.id||'') || String(a.vendedor_nome||'') === String(u.nome||''));
  if (req.query.cliente_id) lista = lista.filter(a => String(a.cliente_id||'') === String(req.query.cliente_id));
  if (req.query.status) lista = lista.filter(a => String(a.status||'') === String(req.query.status));
  const comEventos = lista.map(a => ({ ...a, eventos: daEmpresa(req, DB.crm_atividade_eventos || []).filter(e => Number(e.atividade_id) === Number(a.id)).sort((x,y) => String(x.criado_em||'').localeCompare(String(y.criado_em||''))) }));
  res.json({ atividades: comEventos.slice(0, 200) });
});
app.post('/api/crm/atividades', (req, res) => {
  if (!DB.crm_atividades) return res.status(500).json({ sucesso: false, erro: 'Tabela crm_atividades não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' });
  const u = req.usuario || {};
  const a = { id: nextId('crm_atividades'), unidade_id: Number(req.body.unidade_id || u.unidade_id || 1), cliente_id: req.body.cliente_id || null, cliente_nome: req.body.cliente_nome || null, vendedor_id: u.id || req.body.vendedor_id || null, vendedor_nome: u.nome || req.body.vendedor_nome || null, tipo: req.body.tipo || 'ligacao', assunto: req.body.assunto || '', descricao: req.body.descricao || '', status: req.body.status || 'pendente', proximo_contato: req.body.proximo_contato || null, criado_em: agora() };
  DB.crm_atividades.push(carimbarEmpresa(req, a));
  DB.crm_atividade_eventos = DB.crm_atividade_eventos || [];
  DB.crm_atividade_eventos.push(carimbarEmpresa(req, { id: nextId('crm_atividade_eventos'), atividade_id: a.id, autor: a.vendedor_nome || 'sistema', texto: 'Atividade criada (' + a.tipo + ' — ' + (a.assunto||'') + ').', criado_em: agora() }));
  saveDB();
  res.json({ sucesso: true, atividade: a });
});
app.post('/api/crm/atividades/:id/evento', (req, res) => {
  const a = daEmpresa(req, DB.crm_atividades || []).find(x => Number(x.id) === Number(req.params.id));
  if (!a) return res.status(404).json({ sucesso: false, erro: 'Atividade não encontrada.' });
  if (!DB.crm_atividade_eventos) return res.status(500).json({ sucesso: false, erro: 'Tabela crm_atividade_eventos não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' });
  const ev = { id: nextId('crm_atividade_eventos'), atividade_id: a.id, autor: (req.usuario && (req.usuario.nome || req.usuario.matricula)) || req.body.autor || 'sistema', texto: req.body.texto || '', criado_em: agora() };
  DB.crm_atividade_eventos.push(carimbarEmpresa(req, ev));
  saveDB();
  res.json({ sucesso: true, evento: ev });
});
app.post('/api/crm/atividades/:id/etapa', (req, res) => {
  const a = daEmpresa(req, DB.crm_atividades || []).find(x => Number(x.id) === Number(req.params.id));
  if (!a) return res.status(404).json({ sucesso: false, erro: 'Atividade não encontrada.' });
  const etapa = String(req.body.status || req.body.etapa || '');
  if (!etapa) return res.status(400).json({ sucesso: false, erro: 'Informe a etapa.' });
  a.status = etapa;
  if (req.body.proximo_contato !== undefined) a.proximo_contato = req.body.proximo_contato;
  DB.crm_atividade_eventos = DB.crm_atividade_eventos || [];
  DB.crm_atividade_eventos.push(carimbarEmpresa(req, { id: nextId('crm_atividade_eventos'), atividade_id: a.id, autor: (req.usuario && (req.usuario.nome || req.usuario.matricula)) || 'sistema', texto: 'Etapa alterada para ' + etapa + '.', criado_em: agora() }));
  saveDB();
  res.json({ sucesso: true, atividade: a });
});

// ===== BANCO / API PIX — SÓ A CONFIGURAÇÃO (a integração é futura) =====
app.get('/api/banco/config', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador vê a configuração do banco.' });
  res.json({ config: bancoApiConfigPublica(empresaIdDe(req)), status: bancoApiConfigurada(empresaIdDe(req)) });
});
app.post('/api/banco/config', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador edita a configuração do banco.' });
  if (!DB.banco_api_config) return res.status(500).json({ sucesso: false, erro: 'Tabela banco_api_config não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' });
  let cfg = daEmpresa(req, DB.banco_api_config || [])[0] || null;
  if (!cfg){ cfg = { id: nextId('banco_api_config'), unidade_id: 1 }; DB.banco_api_config.push(carimbarEmpresa(req, cfg)); }
  const b = req.body || {};
  // Segredos: o front manda '••••••••' quando não mudou — nunca
  // sobrescreve o valor guardado com a máscara.
  if (b.banco !== undefined) cfg.banco = b.banco;
  if (b.ambiente !== undefined) cfg.ambiente = b.ambiente;
  if (b.url_base !== undefined) cfg.url_base = b.url_base;
  if (b.client_id !== undefined && b.client_id !== '' && !String(b.client_id).includes('•')) cfg.client_id = b.client_id;
  if (b.client_secret !== undefined && b.client_secret !== '' && !String(b.client_secret).includes('•')) cfg.client_secret = b.client_secret;
  if (b.token !== undefined && b.token !== '' && !String(b.token).includes('•')) cfg.token = b.token;
  if (b.chave_pix !== undefined) cfg.chave_pix = b.chave_pix;
  if (b.webhook_url !== undefined) cfg.webhook_url = b.webhook_url;
  if (b.certificado_ref !== undefined) cfg.certificado_ref = b.certificado_ref;
  cfg.atualizado_por = (req.usuario && req.usuario.id) || null;
  cfg.atualizado_em = agora();
  saveDB();
  res.json({ sucesso: true, config: bancoApiConfigPublica(empresaIdDe(req)), status: bancoApiConfigurada(empresaIdDe(req)) });
});

// ===== PREFERÊNCIAS DO PAINEL DO USUÁRIO (servidor — nada no navegador) =====
// Ordem dos atalhos, plano de fundo e posição do dock do Meeting.
// Antes ficavam em localStorage (só no aparelho); agora ficam no
// Supabase e valem em qualquer aparelho.
app.get('/api/usuario/painel-prefs', (req, res) => {
  // Correção 09/12/2026: a matrícula vem da sessão, não da query — um
  // usuário não pode ler as preferências do painel de outro.
  const matricula = String((req.usuario && req.usuario.matricula) || '').trim().toUpperCase();
  if (!matricula) return res.json({ prefs: null });
  const row = daEmpresa(req, DB.usuario_painel_prefs || []).find(r => String(r.matricula||'').toUpperCase() === matricula) || null;
  res.json({ prefs: row ? { matricula: row.matricula, atalhos_ordem: row.atalhos_ordem || [], atalhos_visiveis: row.atalhos_visiveis || null, fundo_cor: row.fundo_cor || null, fundo_imagem: row.fundo_imagem || null, meeting_posicao: row.meeting_posicao || null, tela_atual: row.tela_atual || null } : null });
});
app.post('/api/usuario/painel-prefs', (req, res) => {
  const matricula = String((req.usuario && req.usuario.matricula) || '').trim().toUpperCase();
  if (!matricula) return res.status(400).json({ sucesso: false, erro: 'Matrícula não informada.' });
  if (!DB.usuario_painel_prefs) return res.status(500).json({ sucesso: false, erro: 'Tabela usuario_painel_prefs não encontrada no Supabase — rode a migração sql/13-servidor-tabelas.sql.' });
  let row = daEmpresa(req, DB.usuario_painel_prefs || []).find(r => String(r.matricula||'').toUpperCase() === matricula);
  if (!row){ row = { matricula, funcionario_id: (req.usuario && req.usuario.id) || null, atalhos_ordem: [], atalhos_visiveis: null, fundo_cor: null, fundo_imagem: null, meeting_posicao: {}, tela_atual: null, atualizado_em: agora() }; DB.usuario_painel_prefs.push(carimbarEmpresa(req, row)); }
  if (req.body.atalhos_ordem !== undefined) row.atalhos_ordem = req.body.atalhos_ordem;
  if (req.body.atalhos_visiveis !== undefined) row.atalhos_visiveis = req.body.atalhos_visiveis;
  if (req.body.fundo_cor !== undefined) row.fundo_cor = req.body.fundo_cor;
  if (req.body.fundo_imagem !== undefined) row.fundo_imagem = req.body.fundo_imagem;
  if (req.body.meeting_posicao !== undefined) row.meeting_posicao = req.body.meeting_posicao;
  if (req.body.tela_atual !== undefined) row.tela_atual = req.body.tela_atual;
  row.atualizado_em = agora();
  saveDB();
  res.json({ sucesso: true, prefs: { matricula: row.matricula, atalhos_ordem: row.atalhos_ordem, atalhos_visiveis: row.atalhos_visiveis || null, fundo_cor: row.fundo_cor, fundo_imagem: row.fundo_imagem, meeting_posicao: row.meeting_posicao, tela_atual: row.tela_atual } });
});

// ===== MEETING (2026-12-10) + MEETING DO GRUPO (2026-12-12) =====
// Causa do bug original: o Meeting do dashboard (reuniões, chat da
// reunião, DMs e presença) só existia no `state` em memória /
// localStorage de cada navegador. Agora tudo passa pelo
// servidor/Supabase (tabelas em sql/21-meeting-ponto.sql) e o front
// sincroniza a cada 30s.
//
// Meeting do grupo — visibilidade por papel, imposta NO SERVIDOR em
// toda listagem, presença, DM e reunião (nunca confiar no front):
// - CEO do grupo: vê TODAS as pessoas do grupo (funcionários de todas
//   as empresas do grupo + toda a diretoria) e chama qualquer um.
//   É o ÚNICO com essa visão total (nem o vice).
// - Restante da diretoria (diretor do grupo, regional, vice, CFO,
//   conselheiro): vê e conversa só com a diretoria/gestão do grupo.
// - Funcionário/ADM de empresa: continua vendo só a própria empresa.
//   Se o CEO chamar, o recado chega (inclusive offline) e ele pode
//   responder ao CEO na conversa aberta pelo CEO — mas a lista dele
//   não passa a mostrar o grupo, e ele não chama a diretoria por
//   conta própria.
// - Empresa sem grupo / Assados: meeting exatamente como antes.
// Sem migração nova: a identidade de grupo viaja nos campos que já
// existem — referência de pessoa "F:<empresa>:<matrícula>" (funcionário)
// ou "D:<diretor_id>" (diretoria) na `chave` da DM de grupo e nos
// participantes (jsonb) da reunião de grupo. DM/reunião só da empresa
// mantém o formato legado (nomes), idêntico ao de antes.
function ehGerencialMeeting(u) {
  if (!u) return false;
  const role = String(u.role || '').trim().toLowerCase();
  return ['admin','adm','administrador','administrador geral','gerente'].includes(role) || Number(u.nivel_permissao || 0) >= 5;
}
function refFuncionarioMeeting(empresaId, matricula) {
  return 'F:' + Number(empresaId || EMPRESA_PADRAO) + ':' + String(matricula || '').trim().toUpperCase();
}
function refDiretorMeeting(diretorId) { return 'D:' + Number(diretorId); }
function funcionarioAtivoMeeting(f) {
  return !!f && f.ativo !== false && String(f.status || '').toUpperCase() !== 'INATIVO';
}
function nomeExibicaoDiretorMeeting(diretor) {
  const grupo = grupoPorId(diretor.grupo_id);
  const rotulo = ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel;
  return String(diretor.nome || '') + ' — ' + rotulo + ' do grupo' + (grupo && grupo.nome ? ' ' + grupo.nome : '');
}
function pessoaFuncionarioMeeting(f) {
  const empresaId = Number(f.empresa_id || EMPRESA_PADRAO);
  return {
    ref: refFuncionarioMeeting(empresaId, f.matricula),
    tipo: 'funcionario',
    nome: f.nome || '',
    usuario: f.nome || '',
    matricula: String(f.matricula || ''),
    cargo: f.cargo || f.role || 'Funcionário',
    empresa_id: empresaId,
    empresa_nome: nomePublicoEmpresa(empresaId)
  };
}
function pessoaDiretorMeeting(diretor) {
  const grupo = grupoPorId(diretor.grupo_id);
  return {
    ref: refDiretorMeeting(diretor.id),
    tipo: 'diretoria',
    nome: nomeExibicaoDiretorMeeting(diretor),
    nome_puro: diretor.nome || '',
    usuario: nomeExibicaoDiretorMeeting(diretor),
    matricula: String(diretor.matricula || ''),
    cargo: (ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel) + ' do grupo' + (grupo && grupo.nome ? ' ' + grupo.nome : ''),
    papel: diretor.papel,
    papel_rotulo: ROTULOS_PAPEL_DIRETORIA[diretor.papel] || diretor.papel,
    grupo_id: Number(diretor.grupo_id),
    grupo_nome: grupo ? grupo.nome : '',
    empresa_id: null,
    empresa_nome: grupo ? grupo.nome : ''
  };
}
// Identidade de quem está na sessão, sempre do cadastro atual.
function identidadeMeeting(u) {
  if (!u) return null;
  if (u.tipo_usuario === 'diretoria') {
    const diretor = diretorPorId(u.diretor_id);
    const grupo = diretor ? grupoPorId(diretor.grupo_id) : null;
    if (!diretor || diretor.ativo === false || !grupo || grupo.ativo === false) return null;
    return {
      tipo: 'diretoria', ref: refDiretorMeeting(diretor.id),
      nome: nomeExibicaoDiretorMeeting(diretor), matricula: String(diretor.matricula || ''),
      diretor, grupo, papel: diretor.papel, empresa_id: null
    };
  }
  const empresaId = Number(u.empresa_id || EMPRESA_PADRAO);
  const empresa = registroEmpresaGrupo(empresaId);
  const grupo = empresa && empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
  return {
    tipo: 'funcionario', ref: refFuncionarioMeeting(empresaId, u.matricula),
    nome: u.nome || '', matricula: String(u.matricula || ''),
    empresa_id: empresaId, empresa, grupo: grupo && grupo.ativo !== false ? grupo : null,
    gerencial: ehGerencialMeeting(u)
  };
}
function diretoresAtivosGrupoMeeting(grupoId) {
  return (DB.grupo_diretores || []).filter(d => Number(d.grupo_id) === Number(grupoId) && d.ativo !== false);
}
function funcionariosAtivosEmpresaMeeting(empresaId) {
  return daEmpresa(empresaId, DB.funcionarios || []).filter(funcionarioAtivoMeeting);
}
// Lista de pessoas do escopo de quem pede — a regra central do pedido.
function pessoasEscopoMeeting(idt) {
  if (!idt) return [];
  if (idt.tipo === 'diretoria') {
    const diretoria = diretoresAtivosGrupoMeeting(idt.grupo.id).map(pessoaDiretorMeeting);
    if (idt.papel !== 'CEO') return diretoria;
    const funcionarios = empresasDoGrupo(idt.grupo.id)
      .flatMap(e => funcionariosAtivosEmpresaMeeting(e.id).map(pessoaFuncionarioMeeting));
    return [...funcionarios, ...diretoria]
      .sort((a, b) => String(a.empresa_nome).localeCompare(String(b.empresa_nome), 'pt-BR') || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  }
  return funcionariosAtivosEmpresaMeeting(idt.empresa_id).map(pessoaFuncionarioMeeting);
}
function resolverPessoaRefMeeting(ref) {
  const bruto = String(ref || '').trim();
  const mDir = bruto.match(/^D:(\d+)$/i);
  if (mDir) {
    const diretor = diretorPorId(Number(mDir[1]));
    const grupo = diretor ? grupoPorId(diretor.grupo_id) : null;
    if (!diretor || diretor.ativo === false || !grupo || grupo.ativo === false) return null;
    return { ...pessoaDiretorMeeting(diretor), diretor, grupo };
  }
  const mFunc = bruto.match(/^F:(\d+):(.+)$/i);
  if (mFunc) {
    const empresaId = Number(mFunc[1]);
    const matricula = mFunc[2].trim().toUpperCase();
    const f = funcionariosAtivosEmpresaMeeting(empresaId)
      .find(x => String(x.matricula || '').trim().toUpperCase() === matricula);
    if (!f) return null;
    const empresa = registroEmpresaGrupo(empresaId);
    const grupo = empresa && empresa.grupo_id ? grupoPorId(empresa.grupo_id) : null;
    return { ...pessoaFuncionarioMeeting(f), funcionario: f, empresa, grupo: grupo && grupo.ativo !== false ? grupo : null };
  }
  return null;
}
function chaveDmGrupoMeeting(refA, refB) {
  return 'GRP|' + [String(refA), String(refB)].sort().join('|');
}
function refsDaChaveDmMeeting(chave) {
  const bruto = String(chave || '');
  if (!bruto.startsWith('GRP|')) return null;
  const partes = bruto.split('|').slice(1);
  return partes.length === 2 ? partes : null;
}
// O CEO abriu conversa com este funcionário? (recado dele já existe)
function ceoJaChamouMeeting(idtFuncionario, pessoaDiretor) {
  const chave = chaveDmGrupoMeeting(idtFuncionario.ref, pessoaDiretor.ref);
  return (DB.meeting_dms || []).some(d => String(d.chave || '') === chave
    && String(d.de_matricula || '').trim().toUpperCase() === String(pessoaDiretor.matricula || '').trim().toUpperCase());
}
// Quem pode chamar quem no meeting (DM). Reunião usa podeConvidarMeeting.
function podeChamarMeeting(idt, destino) {
  if (!idt || !destino) return { ok: false, erro: 'Destinatário não encontrado.' };
  if (destino.ref === idt.ref) return { ok: false, erro: 'Você não manda recado para si mesmo.' };
  if (idt.tipo === 'diretoria' && idt.papel === 'CEO') {
    if (destino.tipo === 'diretoria' && Number(destino.grupo_id) === Number(idt.grupo.id)) return { ok: true };
    if (destino.tipo === 'funcionario' && destino.grupo && Number(destino.grupo.id) === Number(idt.grupo.id)) return { ok: true };
    return { ok: false, erro: 'O CEO só chama pessoas do grupo dele.' };
  }
  if (idt.tipo === 'diretoria') {
    if (destino.tipo === 'diretoria' && Number(destino.grupo_id) === Number(idt.grupo.id)) return { ok: true };
    return { ok: false, erro: 'A diretoria conversa no meeting só com a diretoria e a gestão do grupo. Quem chama funcionários é o CEO.' };
  }
  // Funcionário/ADM de empresa.
  if (destino.tipo === 'funcionario' && Number(destino.empresa_id) === Number(idt.empresa_id)) return { ok: true };
  if (destino.tipo === 'diretoria' && destino.papel === 'CEO' && idt.grupo
      && Number(destino.grupo_id) === Number(idt.grupo.id) && ceoJaChamouMeeting(idt, destino)) {
    return { ok: true }; // responder ao CEO na conversa que ele abriu
  }
  if (destino.tipo === 'diretoria') {
    return { ok: false, erro: 'Você conversa no meeting só com a sua empresa. Se o CEO do grupo te chamar, o recado chega aqui e você responde por ele.' };
  }
  return { ok: false, erro: 'Você conversa no meeting só com pessoas da sua empresa.' };
}
function podeConvidarMeeting(idt, destino) {
  if (!idt || !destino || destino.ref === idt.ref) return false;
  if (idt.tipo === 'diretoria' && idt.papel === 'CEO') {
    return (destino.tipo === 'diretoria' && Number(destino.grupo_id) === Number(idt.grupo.id))
      || (destino.tipo === 'funcionario' && destino.grupo && Number(destino.grupo.id) === Number(idt.grupo.id));
  }
  if (idt.tipo === 'diretoria') {
    return destino.tipo === 'diretoria' && Number(destino.grupo_id) === Number(idt.grupo.id);
  }
  return destino.tipo === 'funcionario' && Number(destino.empresa_id) === Number(idt.empresa_id);
}
function dmVisivelMeeting(d, idt) {
  if (!idt) return false;
  const refs = refsDaChaveDmMeeting(d.chave);
  if (refs) return refs.includes(idt.ref);
  // DM legada, só da empresa: como antes.
  return idt.tipo === 'funcionario'
    && Number(d.empresa_id || EMPRESA_PADRAO) === Number(idt.empresa_id)
    && (String(d.de) === idt.nome || String(d.para) === idt.nome);
}
function dmRespostaMeeting(d) {
  const refs = refsDaChaveDmMeeting(d.chave);
  const saida = { ...d };
  if (refs) {
    // de_ref é quem mandou (casa pela matrícula do remetente).
    const deRef = refs.find(r => {
      const p = resolverPessoaRefMeeting(r);
      return p && String(p.matricula || '').trim().toUpperCase() === String(d.de_matricula || '').trim().toUpperCase();
    }) || refs[0];
    saida.de_ref = deRef;
    saida.para_ref = refs.find(r => r !== deRef) || refs[1];
  }
  return saida;
}
function dmsVisiveisMeeting(idt) {
  return (DB.meeting_dms || []).filter(d => dmVisivelMeeting(d, idt)).map(dmRespostaMeeting);
}
// Participantes podem ser nomes (legado, só empresa) ou {ref, nome}
// (reunião de grupo). Devolve sempre as referências resolvidas.
function refsParticipantesMeeting(m) {
  const refs = [];
  for (const p of (Array.isArray(m.participantes) ? m.participantes : [])) {
    if (p && typeof p === 'object' && p.ref) { refs.push(String(p.ref)); continue; }
    const nome = String(p || '');
    const f = funcionariosAtivosEmpresaMeeting(m.empresa_id || EMPRESA_PADRAO).find(x => String(x.nome || '') === nome);
    if (f) refs.push(refFuncionarioMeeting(m.empresa_id || EMPRESA_PADRAO, f.matricula));
  }
  // Criador: matrícula de diretoria é única na plataforma; a de
  // funcionário vale dentro da empresa da reunião.
  const matCriador = String(m.criador_matricula || '').trim().toUpperCase();
  if (matCriador) {
    const diretor = (DB.grupo_diretores || []).find(d => String(d.matricula || '').trim().toUpperCase() === matCriador);
    refs.push(diretor ? refDiretorMeeting(diretor.id) : refFuncionarioMeeting(m.empresa_id || EMPRESA_PADRAO, matCriador));
  }
  return [...new Set(refs)];
}
function ehMeetingGrupo(m) {
  if ((Array.isArray(m.participantes) ? m.participantes : []).some(p => p && typeof p === 'object' && p.ref)) return true;
  return refsParticipantesMeeting(m).some(r => r.startsWith('D:'));
}
function meetingVisivelPara(m, u) {
  const idt = identidadeMeeting(u);
  if (!idt) return false;
  if (ehMeetingGrupo(m)) return refsParticipantesMeeting(m).includes(idt.ref);
  if (idt.tipo !== 'funcionario') return false;
  if (Number(m.empresa_id || EMPRESA_PADRAO) !== Number(idt.empresa_id)) return false;
  if (idt.gerencial) return true;
  const nome = idt.nome;
  return (Array.isArray(m.participantes) && m.participantes.includes(nome)) || String(m.criador || '') === nome;
}
function meetingRespostaMeeting(m) {
  const participantes = Array.isArray(m.participantes) ? m.participantes : [];
  return {
    ...m,
    participantes_nomes: participantes.map(p => (p && typeof p === 'object') ? String(p.nome || '') : String(p || '')),
    participantes_refs: refsParticipantesMeeting(m),
    grupo: ehMeetingGrupo(m)
  };
}
app.get('/api/meetings', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  const meetings = (DB.meetings || []).filter(m => meetingVisivelPara(m, req.usuario));
  const ids = new Set(meetings.map(m => Number(m.id)));
  const mensagens = {};
  for (const msg of (DB.meeting_mensagens || [])) {
    if (!ids.has(Number(msg.meeting_id))) continue;
    (mensagens[msg.meeting_id] = mensagens[msg.meeting_id] || []).push(msg);
  }
  res.json({ meetings: meetings.map(meetingRespostaMeeting), mensagens, dms: dmsVisiveisMeeting(idt) });
});
app.post('/api/meetings', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  if (idt.tipo === 'funcionario' && !idt.gerencial) {
    return res.status(403).json({ sucesso: false, erro: 'Só administrador e gerente criam reuniões.' });
  }
  const titulo = String(req.body.titulo || '').trim();
  const data = String(req.body.data || '').trim();
  const hora = String(req.body.hora || '').trim();
  if (!titulo || !data || !hora) return res.json({ sucesso: false, erro: 'Informe título, data e hora da reunião.' });
  // Participantes: referências (grupo) ou nomes (legado da empresa).
  const pedidos = Array.isArray(req.body.participantes) ? req.body.participantes : [];
  const resolvidos = [];
  for (const pedido of pedidos) {
    const ref = (pedido && typeof pedido === 'object') ? String(pedido.ref || '') : String(pedido || '');
    let pessoa = /^[FD]:/i.test(ref) ? resolverPessoaRefMeeting(ref) : null;
    if (!pessoa && idt.tipo === 'funcionario') {
      const f = funcionariosAtivosEmpresaMeeting(idt.empresa_id).find(x => String(x.nome || '') === String(pedido || ''));
      if (f) pessoa = resolverPessoaRefMeeting(refFuncionarioMeeting(idt.empresa_id, f.matricula));
    }
    if (!pessoa && idt.tipo === 'diretoria') {
      const candidatos = pessoasEscopoMeeting(idt).filter(p => p.nome === String(pedido || '') || p.nome_puro === String(pedido || ''));
      if (candidatos.length === 1) pessoa = resolverPessoaRefMeeting(candidatos[0].ref);
    }
    if (!pessoa) {
      // Nome legado desconhecido só da empresa continua aceito como
      // antes; referência fora do escopo, nunca.
      if (idt.tipo === 'funcionario' && !/^[FD]:/i.test(ref) && String(pedido || '').trim()) {
        resolvidos.push({ legado: String(pedido).trim() });
        continue;
      }
      return res.status(403).json({ sucesso: false, erro: 'Participante fora do seu escopo no meeting: ' + String((pedido && pedido.nome) || pedido || '') });
    }
    if (pessoa.ref === idt.ref) continue;
    if (!podeConvidarMeeting(idt, pessoa)) {
      return res.status(403).json({ sucesso: false, erro: idt.tipo === 'diretoria' && idt.papel !== 'CEO'
        ? 'A diretoria reúne no meeting só a diretoria e a gestão do grupo. Quem chama funcionários é o CEO.'
        : 'Participante fora do seu escopo no meeting: ' + pessoa.nome });
    }
    if (!resolvidos.some(r => r.pessoa && r.pessoa.ref === pessoa.ref)) resolvidos.push({ pessoa });
  }
  const deGrupo = idt.tipo === 'diretoria'
    || resolvidos.some(r => r.pessoa && (r.pessoa.tipo === 'diretoria' || Number(r.pessoa.empresa_id) !== Number(idt.empresa_id)));
  const participantes = deGrupo
    ? resolvidos.filter(r => r.pessoa).map(r => ({ ref: r.pessoa.ref, nome: r.pessoa.nome }))
    : resolvidos.map(r => r.legado || r.pessoa.nome);
  DB.meetings = DB.meetings || [];
  const m = {
    id: nextId('meetings'), titulo, data, hora, duracao: Number(req.body.duracao || 60),
    participantes, sala: String(req.body.sala || ''), pauta: String(req.body.pauta || ''),
    lembrete: String(req.body.lembrete || ''), criador: idt.nome, criador_matricula: idt.matricula,
    status: 'agendada', criado_em: agora(),
    empresa_id: idt.tipo === 'funcionario' ? idt.empresa_id : Number(idt.grupo.dono_empresa_id || EMPRESA_PADRAO)
  };
  DB.meetings.push(m);
  saveDB();
  res.json({ sucesso: true, meeting: meetingRespostaMeeting(m) });
});
app.post('/api/meetings/:id/mensagens', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  const m = (DB.meetings || []).find(x => String(x.id) === String(req.params.id));
  if (!m) return res.json({ sucesso: false, erro: 'Reunião não encontrada.' });
  if (!meetingVisivelPara(m, req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Você não participa desta reunião.' });
  const texto = String(req.body.texto || '').trim();
  if (!texto) return res.json({ sucesso: false, erro: 'Escreva uma mensagem.' });
  DB.meeting_mensagens = DB.meeting_mensagens || [];
  const msg = {
    id: nextId('meeting_mensagens'), meeting_id: Number(m.id), autor: idt.nome,
    autor_matricula: idt.matricula, texto, data: agora(),
    empresa_id: Number(m.empresa_id || EMPRESA_PADRAO)
  };
  DB.meeting_mensagens.push(msg);
  saveDB();
  res.json({ sucesso: true, mensagem: msg });
});
app.get('/api/meeting/dms', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  res.json({ dms: dmsVisiveisMeeting(idt) });
});
app.post('/api/meeting/dms', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  const texto = String(req.body.texto || '').trim();
  if (!texto) return res.json({ sucesso: false, erro: 'Informe a mensagem.' });
  let destino = req.body.para_ref ? resolverPessoaRefMeeting(req.body.para_ref) : null;
  const paraNome = String(req.body.para || '').trim();
  if (!destino && paraNome) {
    if (idt.tipo === 'funcionario') {
      const f = funcionariosAtivosEmpresaMeeting(idt.empresa_id).find(x => String(x.nome || '') === paraNome);
      if (f) destino = resolverPessoaRefMeeting(refFuncionarioMeeting(idt.empresa_id, f.matricula));
      if (!destino && idt.grupo) {
        // Nome da diretoria do grupo: resolve para a regra barrar (ou
        // liberar a resposta ao CEO) com a mensagem certa.
        const d = diretoresAtivosGrupoMeeting(idt.grupo.id)
          .find(x => nomeExibicaoDiretorMeeting(x) === paraNome || String(x.nome || '') === paraNome);
        if (d) destino = resolverPessoaRefMeeting(refDiretorMeeting(d.id));
      }
    } else {
      const candidatos = pessoasEscopoMeeting(idt).filter(p => p.nome === paraNome || p.nome_puro === paraNome);
      if (candidatos.length > 1) return res.status(400).json({ sucesso: false, erro: 'Mais de uma pessoa com esse nome no grupo — escolha pela lista (referência).' });
      if (candidatos.length === 1) destino = resolverPessoaRefMeeting(candidatos[0].ref);
    }
  }
  if (!destino) return res.status(404).json({ sucesso: false, erro: 'Destinatário não encontrado no seu escopo do meeting.' });
  const permissao = podeChamarMeeting(idt, destino);
  if (!permissao.ok) return res.status(403).json({ sucesso: false, erro: permissao.erro });
  DB.meeting_dms = DB.meeting_dms || [];
  const deGrupo = idt.tipo === 'diretoria' || destino.tipo === 'diretoria'
    || Number(destino.empresa_id) !== Number(idt.empresa_id);
  const chave = deGrupo ? chaveDmGrupoMeeting(idt.ref, destino.ref) : [idt.nome, destino.nome].sort().join(' <> ');
  const msg = {
    id: nextId('meeting_dms'), chave, de: idt.nome, de_matricula: idt.matricula,
    para: destino.nome, texto, data: agora(),
    empresa_id: destino.tipo === 'funcionario' ? Number(destino.empresa_id)
      : (idt.tipo === 'funcionario' ? idt.empresa_id : Number(idt.grupo.dono_empresa_id || EMPRESA_PADRAO))
  };
  DB.meeting_dms.push(msg);
  saveDB();
  res.json({ sucesso: true, mensagem: dmRespostaMeeting(msg) });
});
app.post('/api/presenca', (req, res) => {
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  const matricula = String(idt.matricula || '').trim().toUpperCase();
  if (!matricula) return res.status(400).json({ sucesso: false, erro: 'Matrícula não informada.' });
  // Presença da diretoria mora na empresa dona do grupo (a chave é
  // matrícula+empresa); a listagem filtra pelo escopo, então o
  // funcionário da dona nunca lista a diretoria.
  const empresaId = idt.tipo === 'funcionario' ? idt.empresa_id : Number(idt.grupo.dono_empresa_id || EMPRESA_PADRAO);
  DB.meeting_presenca = DB.meeting_presenca || [];
  let row = DB.meeting_presenca.find(r => Number(r.empresa_id || EMPRESA_PADRAO) === empresaId
    && String(r.matricula || '').trim().toUpperCase() === matricula);
  const agoraIso = new Date().toISOString();
  if (!row) {
    row = { matricula, usuario: idt.nome, cargo: '', tela: '', entrada: '', ultimo_sinal: agoraIso, empresa_id: empresaId };
    DB.meeting_presenca.push(row);
  }
  row.usuario = idt.nome;
  row.cargo = idt.tipo === 'diretoria'
    ? (ROTULOS_PAPEL_DIRETORIA[idt.papel] || idt.papel) + ' do grupo ' + (idt.grupo.nome || '')
    : ((req.usuario && (req.usuario.cargo || req.usuario.role)) || row.cargo || '');
  row.tela = String(req.body.tela || row.tela || 'dashboard');
  if (!row.entrada) row.entrada = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  row.ultimo_sinal = agoraIso;
  saveDB();
  res.json({ sucesso: true });
});
app.get('/api/presenca', (req, res) => {
  // Pessoas do escopo (online e offline — recado para offline fica
  // guardado) + `usuarios` online no formato de sempre.
  const idt = identidadeMeeting(req.usuario);
  if (!idt) return res.status(403).json({ sucesso: false, erro: 'Sessão sem acesso ao meeting.' });
  const limite = Date.now() - 120000;
  const presencas = DB.meeting_presenca || [];
  const presencaDaPessoa = (pessoa) => presencas.find(r => {
    if (new Date(r.ultimo_sinal || 0).getTime() < limite) return false;
    if (String(r.matricula || '').trim().toUpperCase() !== String(pessoa.matricula || '').trim().toUpperCase()) return false;
    // Funcionário: presença é da empresa dele. Diretoria: matrícula
    // única na plataforma, presença gravada na empresa dona.
    return pessoa.tipo === 'diretoria'
      || Number(r.empresa_id || EMPRESA_PADRAO) === Number(pessoa.empresa_id);
  });
  const pessoas = pessoasEscopoMeeting(idt).map(pessoa => {
    const row = presencaDaPessoa(pessoa);
    return {
      ...pessoa,
      online: !!row,
      tela: row ? (row.tela || 'dashboard') : '—',
      entrada: row ? (row.entrada || '') : '',
      ultimo_sinal: row ? row.ultimo_sinal : null
    };
  });
  const usuarios = pessoas.filter(p => p.online).map(p => ({
    usuario: p.nome, matricula: p.matricula, cargo: p.cargo, tela: p.tela,
    entrada: p.entrada, online: true, ultimo_sinal: p.ultimo_sinal,
    ref: p.ref, tipo: p.tipo, empresa_id: p.empresa_id, empresa_nome: p.empresa_nome
  }));
  res.json({ usuarios, pessoas, escopo: idt.tipo === 'diretoria' ? (idt.papel === 'CEO' ? 'grupo-todo' : 'diretoria') : 'empresa' });
});

// ===== CONFIGURAÇÕES DO ADM =====
// Só o ADM vê/edita: dados da pessoa administradora, troca da senha
// do ADM e designação de outro administrador. Nenhuma resposta expõe
// senha ou hash — a troca de senha é só em /api/admin/alterar-senha.
function adminSemSenha(f) {
  if (!f) return null;
  const { senha_hash, ultimas_senhas, senha, ...resto } = f;
  return resto;
}
function configSistema(chave, empresaId) {
  const empresa = empresaIdDe(empresaId);
  const row = (DB.configuracoes_sistema || []).find(r => String(r.chave || '') === String(chave) && Number(r.empresa_id || EMPRESA_PADRAO) === empresa);
  return row ? row.valor : null;
}
function salvarConfigSistema(chave, valor, empresaId) {
  const empresa = empresaIdDe(empresaId);
  DB.configuracoes_sistema = DB.configuracoes_sistema || [];
  let row = DB.configuracoes_sistema.find(r => String(r.chave || '') === String(chave) && Number(r.empresa_id || EMPRESA_PADRAO) === empresa);
  if (!row) { row = { chave, valor, empresa_id: empresa, atualizado_em: agora() }; DB.configuracoes_sistema.push(row); }
  else { row.valor = valor; row.atualizado_em = agora(); }
}
// Filiais liberadas por funcionário (permissão por filial): mapa guardado
// em `configuracoes_sistema`, chave `filiais_por_funcionario`, valor JSON
// `{ "<funcionario_id>": [unidade_id, ...] }`. Sem o mapa, o comportamento
// é exatamente o de hoje. `unidadesVisiveisDoUsuario` devolve `null`
// quando o usuário vê todas as filiais (matriz/admin) ou a lista de ids
// que ele pode ver e operar (a própria unidade sempre incluída).
function lerMapaFiliaisServidor(empresaId) {
  return lerMapaFiliais(DB.configuracoes_sistema || [], empresaIdDe(empresaId));
}
function unidadesVisiveisDoUsuario(usuario) {
  return unidadesVisiveis(usuario, lerMapaFiliaisServidor(usuario), daEmpresa(usuario, DB.unidades || []));
}
function podeOperarUnidade(usuario, unidadeId) {
  const visiveis = unidadesVisiveisDoUsuario(usuario);
  if (visiveis === null) return true;
  return visiveis.includes(Number(unidadeId));
}
// Conjunto de unidades visíveis nas rotas que hoje liberam tudo só para
// a matriz (ehMatrizERP): a própria unidade + as liberadas no mapa.
// Sem mapa, é exatamente a própria unidade — o comportamento de hoje.
// (O atalho de administrador total NÃO vale aqui: nessas rotas, hoje,
// um admin de filial só vê a própria unidade.)
function unidadesVisiveisSemAdmin(usuario) {
  const own = Number(usuario?.unidade_id);
  const ids = (Number.isFinite(own) && own > 0) ? [own] : [];
  const mapa = lerMapaFiliaisServidor(usuario);
  const liberadas = (mapa && mapa[String(usuario?.id)]) || [];
  for (const n of liberadas) {
    const id = Number(n);
    if (Number.isFinite(id) && id > 0) ids.push(id);
  }
  const unidades = daEmpresa(usuario, DB.unidades || []);
  const validas = unidades.length ? ids.filter(id => unidades.some(u => Number(u.id) === Number(id))) : ids;
  return [...new Set(validas)];
}
// Dados da matriz/empresa (Configurações do ADM): começam vazios, o dono
// preenche. Usados como emitente da NF-e/CT-e (dadosEmitente).
function empresaMatriz(empresaId){
  try { return JSON.parse(configSistema('empresa_matriz', empresaId) || '{}') || {}; } catch (e) { return {}; }
}
// Categorias de produtos da empresa (aba Segmento > modelos): lista de
// nomes guardada como JSON na mesma chave/valor. O formulário de produto
// usa essa lista quando ela existe; sem ela, usa a lista padrão.
function lerCategoriasEmpresa(empresaId){
  try {
    const v = JSON.parse(configSistema('empresa_categorias', empresaId) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : [];
  } catch (e) { return []; }
}
// Segmento da empresa (aba Segmento nas Configurações do ADM): o segmento
// decide quais módulos aparecem no menu — os módulos de alimentação só
// aparecem para segmentos de alimentação — e a logo publicada vale para
// todos os usuários e para a tela de login.
const SEGMENTOS_EMPRESA = {
  acougue: 'Açougue e Casa de Carnes',
  mercearia: 'Mercearia e Mercado',
  padaria: 'Padaria e Confeitaria',
  restaurante: 'Restaurante e Lanchonete',
  vestuario: 'Vestuário e Calçados',
  autopecas: 'Autopeças e Mecânica',
  farmacia: 'Farmácia e Drogaria',
  papelaria: 'Papelaria e Livraria',
  eletronicos: 'Eletrônicos e Informática',
  moveis: 'Móveis e Decoração',
  geral: 'Comércio em Geral'
};
const SEGMENTOS_ALIMENTACAO = ['acougue', 'mercearia', 'padaria', 'restaurante'];
const EMPRESA_LOGO_MAX_BYTES = 700 * 1024; // data URI da logo enviada (coluna valor é text)
app.get('/api/admin/configuracoes', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador acessa as Configurações.' });
  const admin = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.usuario.id));
  // Aviso quando a tabela de configurações não existe no Supabase: sem ela,
  // o acesso remoto configurado não fica salvo após reiniciar o servidor.
  const avisoConfig = (STATUS_BANCO.tabelas_com_erro || []).includes('configuracoes_sistema')
    ? 'A tabela configuracoes_sistema não foi encontrada no Supabase — rode a migração sql/15-folha-pagamento.sql (ela também cria essa tabela). Sem ela, o acesso remoto configurado não fica salvo após reiniciar.'
    : null;
  res.json({ sucesso: true, admin: adminSemSenha(admin), acesso_remoto_url: configSistema('acesso_remoto_url', empresaIdDe(req)), empresa_matriz: empresaMatriz(empresaIdDe(req)), empresa_segmento: configSistema('empresa_segmento', empresaIdDe(req)) || '', empresa_logo: configSistema('empresa_logo', empresaIdDe(req)) || '', empresa_categorias: lerCategoriasEmpresa(empresaIdDe(req)), loja_slug: slugLojaEmpresa(empresaIdDe(req)), loja_url: caminhoLojaEmpresa(empresaIdDe(req)), versao_registro: versaoAtualRegistro(req, 'configuracoes_empresa', empresaIdDe(req)), aviso_config: avisoConfig });
});
app.post('/api/admin/configuracoes', async (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador altera as Configurações.' });
  // Edição simultânea das configurações (segmento/logo/categorias):
  // versão velha = 409 em vez de uma aba sobrescrever a outra.
  if (!conferirVersaoRegistro(req, res, 'configuracoes_empresa', { id: empresaIdDe(req) })) return;
  const admin = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.usuario.id));
  if (!admin) return res.status(404).json({ sucesso: false, erro: 'Administrador não encontrado.' });
  const b = req.body || {};
  // Atualização parcial: dá para salvar só o acesso remoto sem
  // reenviar os dados da pessoa. Senha nunca entra por aqui — a
  // troca é só em /api/admin/alterar-senha.
  const temDadosPessoa = b.nome !== undefined || b.matricula !== undefined || b.email !== undefined || b.telefone !== undefined || b.cargo !== undefined || b.unidade_id !== undefined;
  if (temDadosPessoa) {
    const nome = String(b.nome || '').trim();
    const matricula = String(b.matricula || '').trim();
    if (!nome) return res.status(400).json({ sucesso: false, erro: 'Nome é obrigatório.' });
    if (!matricula) return res.status(400).json({ sucesso: false, erro: 'Matrícula é obrigatória.' });
    const dup = daEmpresa(req, DB.funcionarios || []).find(f => String(f.matricula || '').trim() === matricula && String(f.id) !== String(admin.id));
    if (dup) return res.status(400).json({ sucesso: false, erro: 'Matrícula já cadastrada para ' + (dup.nome || '') + '.' });
    if (b.email !== undefined && b.email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email))) return res.status(400).json({ sucesso: false, erro: 'E-mail inválido.' });
    // Gravação direta e aguardada no Supabase ANTES de mexer na memória:
    // o saveDB() em fila é assíncrono e silencioso — se a coluna/tabela
    // não existir no Supabase, o dado sumia no restart sem nenhum erro
    // visível (foi o que aconteceu com o telefone do ADM e com o acesso
    // remoto: a tela respondia sucesso, mas nada persistia). O upsert
    // direto falha na hora e devolve o motivo exato. Em modo local
    // (sem Supabase) o saveDB() já grava o arquivo e o upsert é pulado.
    if (USAR_SUPABASE) {
      try {
        const rowFunc = { id: admin.id, nome, matricula };
        if (b.email !== undefined) rowFunc.email = String(b.email || '').trim();
        if (b.telefone !== undefined) rowFunc.telefone = String(b.telefone || '').trim();
        if (b.cargo !== undefined) rowFunc.cargo = String(b.cargo || '').trim();
        if (b.unidade_id !== undefined && b.unidade_id !== null && b.unidade_id !== '') rowFunc.unidade_id = Number(b.unidade_id);
        const { error: erroFunc } = await supabase.from('funcionarios').upsert(rowFunc, { onConflict: 'id' });
        if (erroFunc) throw erroFunc;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar os dados do ADM no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    admin.nome = nome; admin.matricula = matricula;
    if (b.email !== undefined) admin.email = String(b.email || '').trim();
    if (b.telefone !== undefined) admin.telefone = String(b.telefone || '').trim();
    if (b.cargo !== undefined) admin.cargo = String(b.cargo || '').trim();
    if (b.unidade_id !== undefined && b.unidade_id !== null && b.unidade_id !== '') admin.unidade_id = Number(b.unidade_id);
    admin.atualizado_em = agora();
  }
  if (b.acesso_remoto_url !== undefined) {
    const urlRemoto = String(b.acesso_remoto_url || '').trim();
    if (USAR_SUPABASE) {
      try {
        const { error: erroCfg } = await upsertConfigSistema('acesso_remoto_url', urlRemoto, empresaIdDe(req));
        if (erroCfg) throw erroCfg;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar o acesso remoto no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    salvarConfigSistema('acesso_remoto_url', urlRemoto, empresaIdDe(req));
  }
  // Segmento da empresa: só aceita um valor da lista SEGMENTOS_EMPRESA.
  // Gravado com upsert aguardado no Supabase (mesmo padrão do acesso
  // remoto — sem sucesso falso).
  if (b.empresa_segmento !== undefined) {
    const segmento = String(b.empresa_segmento || '').trim();
    if (segmento && !SEGMENTOS_EMPRESA[segmento]) return res.status(400).json({ sucesso: false, erro: 'Segmento inválido.' });
    // Limite suave de plano: segmento avançado novo é do Completo.
    // O segmento já publicado continua valendo (só a troca é recusada).
    const segmentoAtual = String(configSistema('empresa_segmento', empresaIdDe(req)) || '').trim();
    if (segmento && segmento !== segmentoAtual) {
      const recusa = recusaLimitePlano(req, 'segmento_avancado', { segmento });
      if (recusa) return res.status(403).json({ sucesso: false, plano_limite: true, erro: recusa });
    }
    if (USAR_SUPABASE) {
      try {
        const { error: erroSeg } = await upsertConfigSistema('empresa_segmento', segmento, empresaIdDe(req));
        if (erroSeg) throw erroSeg;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar o segmento no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    salvarConfigSistema('empresa_segmento', segmento, empresaIdDe(req));
  }
  // Logo enviada da empresa: data URI de imagem (PNG, JPG, WEBP, GIF ou
  // SVG), no máximo ~700 KB. Vazio limpa a logo enviada (volta a valer a
  // logo pronta). Mesmo padrão de upsert aguardado — sem sucesso falso.
  if (b.empresa_logo !== undefined) {
    const logo = String(b.empresa_logo || '').trim();
    if (logo && !/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/.test(logo)) return res.status(400).json({ sucesso: false, erro: 'Logo inválida — envie uma imagem (PNG, JPG, WEBP, GIF ou SVG).' });
    if (logo && Buffer.byteLength(logo, 'utf8') > EMPRESA_LOGO_MAX_BYTES) return res.status(400).json({ sucesso: false, erro: 'Logo muito grande — no máximo 700 KB.' });
    if (USAR_SUPABASE) {
      try {
        const { error: erroLogo } = await upsertConfigSistema('empresa_logo', logo, empresaIdDe(req));
        if (erroLogo) throw erroLogo;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar a logo no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    salvarConfigSistema('empresa_logo', logo, empresaIdDe(req));
  }
  // Categorias de produtos (aba Segmento > modelos): lista de nomes
  // (array JSON). Só aceita textos curtos, sem duplicar, no máximo 40.
  // Mesmo padrão de upsert aguardado — sem sucesso falso.
  if (b.empresa_categorias !== undefined) {
    const lista = Array.isArray(b.empresa_categorias) ? b.empresa_categorias : null;
    if (!lista) return res.status(400).json({ sucesso: false, erro: 'Categorias inválidas.' });
    const categorias = [...new Set(lista.filter(x => typeof x === 'string').map(x => x.trim()).filter(x => x))].slice(0, 40);
    if (categorias.some(c => c.length > 80)) return res.status(400).json({ sucesso: false, erro: 'Categoria muito longa — no máximo 80 caracteres.' });
    if (USAR_SUPABASE) {
      try {
        const { error: erroCat } = await upsertConfigSistema('empresa_categorias', JSON.stringify(categorias), empresaIdDe(req));
        if (erroCat) throw erroCat;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar as categorias no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    salvarConfigSistema('empresa_categorias', JSON.stringify(categorias), empresaIdDe(req));
  }
  // Dados da matriz/empresa: validados e gravados com upsert aguardado
  // no Supabase (mesmo padrão do acesso remoto — sem sucesso falso).
  if (b.empresa_matriz !== undefined && b.empresa_matriz !== null) {
    const m = b.empresa_matriz || {};
    const empresa = {
      razao_social: String(m.razao_social || '').trim().slice(0, 200),
      nome_fantasia: String(m.nome_fantasia || '').trim().slice(0, 200),
      cnpj: String(m.cnpj || '').replace(/\D/g, '').slice(0, 14),
      ie: String(m.ie || '').trim().slice(0, 20),
      endereco: String(m.endereco || '').trim().slice(0, 300),
      telefone: String(m.telefone || '').trim().slice(0, 30),
      email: String(m.email || '').trim().slice(0, 120)
    };
    if (empresa.cnpj && empresa.cnpj.length !== 14) return res.status(400).json({ sucesso: false, erro: 'CNPJ inválido — precisa ter 14 dígitos.' });
    if (empresa.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(empresa.email)) return res.status(400).json({ sucesso: false, erro: 'E-mail da empresa inválido.' });
    if (USAR_SUPABASE) {
      try {
        const { error: erroEmp } = await upsertConfigSistema('empresa_matriz', JSON.stringify(empresa), empresaIdDe(req));
        if (erroEmp) throw erroEmp;
      } catch (e) {
        return res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar os dados da matriz no Supabase: ' + (e.message || e) + ' — rode a migração sql/15-folha-pagamento.sql.' });
      }
    }
    salvarConfigSistema('empresa_matriz', JSON.stringify(empresa), empresaIdDe(req));
  }
  saveDB();
  res.json({ sucesso: true, admin: adminSemSenha(admin), acesso_remoto_url: configSistema('acesso_remoto_url', empresaIdDe(req)), empresa_matriz: empresaMatriz(empresaIdDe(req)), empresa_segmento: configSistema('empresa_segmento', empresaIdDe(req)) || '', empresa_logo: configSistema('empresa_logo', empresaIdDe(req)) || '', empresa_categorias: lerCategoriasEmpresa(empresaIdDe(req)), loja_slug: slugLojaEmpresa(empresaIdDe(req)), loja_url: caminhoLojaEmpresa(empresaIdDe(req)), versao_registro: avancarVersaoRegistro(req, 'configuracoes_empresa', empresaIdDe(req)) });
});
// Identidade pública da empresa — SEM autenticação (rota pública em
// permissoes.js): só nome fantasia, segmento, logo e categorias, para a
// tela de login e para o dashboard aplicarem antes/depois do login.
// Nada secreto aqui.
app.get('/api/empresa-publica', (req, res) => {
  const identidade = identidadePublicaEmpresa(req);
  // Sem ?loja=, a resposta continua a da Assados como hoje (nome fantasia
  // só quando publicado); com ?loja=, é a identidade daquela empresa.
  if (!req.loja_empresa_id) identidade.nome_fantasia = empresaMatriz(EMPRESA_PADRAO).nome_fantasia || '';
  res.json(identidade);
});
app.post('/api/admin/alterar-senha', async (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador altera a senha do ADM.' });
  const admin = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.usuario.id));
  if (!admin) return res.status(404).json({ sucesso: false, erro: 'Administrador não encontrado.' });
  const b = req.body || {};
  const atual = String(b.senha_atual || '');
  const nova = String(b.nova_senha || '');
  const confirmar = String(b.confirmar_senha || '');
  if (!atual || !nova || !confirmar) return res.status(400).json({ sucesso: false, erro: 'Informe a senha atual, a nova senha e a confirmação.' });
  if (!verificarSenha(admin.senha_hash, atual)) return res.status(401).json({ sucesso: false, erro: 'Senha atual incorreta.' });
  if (nova.length < 8) return res.status(400).json({ sucesso: false, erro: 'A nova senha precisa ter no mínimo 8 caracteres.' });
  if (nova !== confirmar) return res.status(400).json({ sucesso: false, erro: 'A confirmação não confere com a nova senha.' });
  admin.senha_hash = hashSenha(nova);
  admin.atualizado_em = agora();
  if (USAR_SUPABASE) {
    try { await supabase.from('funcionarios').update({ senha_hash: admin.senha_hash }).eq('id', admin.id); } catch (e) { console.error('Não foi possível salvar a nova senha do ADM no Supabase:', e.message); }
  }
  saveDB();
  res.json({ sucesso: true, mensagem: 'Senha do ADM alterada. Use a nova senha no próximo login.' });
});
app.post('/api/admin/designar', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador designa outro administrador.' });
  const alvo = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.body.funcionario_id));
  if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  if (String(alvo.status || '').toUpperCase() === 'INATIVO') return res.status(400).json({ sucesso: false, erro: 'Funcionário inativo não pode ser administrador.' });
  alvo.role = 'admin'; alvo.nivel_permissao = 6; alvo.atualizado_em = agora();
  saveDB();
  res.json({ sucesso: true, mensagem: (alvo.nome || alvo.matricula) + ' agora é administrador (perfil admin, nível 6).' });
});

// ===== CHAMADAS DE SUPORTE REMOTO (AnyDesk) =====
// O ERP cria a chamada para a pessoa do suporte; clicar na chamada
// abre a sessão remota com o endereço AnyDesk configurado. A chamada
// fica registrada no servidor (tabela chamadas_suporte) com status
// aberta → em_atendimento → encerrada. O ERP não embute a sessão no
// navegador e não avisa a pessoa do suporte sozinho: o cliente
// AnyDesk precisa estar instalado e a outra ponta precisa aceitar
// (ou ter senha de acesso autônomo configurada no AnyDesk).
app.get('/api/suporte/chamadas', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador vê as chamadas de suporte.' });
  res.json({ sucesso: true, chamadas: daEmpresa(req, DB.chamadas_suporte || []).slice().reverse().slice(0, 50) });
});
app.post('/api/suporte/chamadas', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador cria chamadas de suporte.' });
  const admin = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.usuario && req.usuario.id));
  const chamada = {
    id: nextId('chamadas_suporte'),
    solicitante_matricula: (req.usuario && req.usuario.matricula) || (req.body && req.body.matricula) || '',
    solicitante_nome: (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '',
    telefone: (admin && admin.telefone) || (req.body && req.body.telefone) || '',
    status: 'aberta',
    endereco_anydesk: configSistema('acesso_remoto_url', empresaIdDe(req)) || '',
    criado_em: agora(),
    atendido_por: null,
    encerrada_em: null,
    encerrada_por: null
  };
  DB.chamadas_suporte = DB.chamadas_suporte || [];
  DB.chamadas_suporte.push(carimbarEmpresa(req, chamada));
  saveDB();
  res.json({ sucesso: true, chamada });
});
app.post('/api/suporte/chamadas/:id/atender', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador atende chamadas de suporte.' });
  const c = daEmpresa(req, DB.chamadas_suporte || []).find(x => String(x.id) === String(req.params.id));
  if (!c) return res.status(404).json({ sucesso: false, erro: 'Chamada não encontrada.' });
  if (c.status === 'encerrada') return res.status(400).json({ sucesso: false, erro: 'Chamada já encerrada.' });
  c.status = 'em_atendimento';
  c.atendido_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || c.atendido_por || null;
  saveDB();
  res.json({ sucesso: true, chamada: c });
});
app.post('/api/suporte/chamadas/:id/encerrar', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Somente o administrador encerra chamadas de suporte.' });
  const c = daEmpresa(req, DB.chamadas_suporte || []).find(x => String(x.id) === String(req.params.id));
  if (!c) return res.status(404).json({ sucesso: false, erro: 'Chamada não encontrada.' });
  if (c.status === 'encerrada') return res.status(400).json({ sucesso: false, erro: 'Chamada já encerrada.' });
  c.status = 'encerrada';
  c.encerrada_em = agora();
  c.encerrada_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || null;
  saveDB();
  res.json({ sucesso: true, chamada: c });
});

// ===== HEALTH CHECK =====
app.get('/api/health', (req, res) => res.status(STATUS_BANCO.conectado ? 200 : 503).json({ status: STATUS_BANCO.conectado ? 'ok' : 'degradado', sistema: controleSistemaDe(EMPRESA_PADRAO).status_geral, ...STATUS_BANCO, hora: agora() }));

// Operações administrativas não usam dados de navegador nem ficam públicas.
// O backup cobre a plataforma inteira (todas as empresas): só o admin da
// empresa padrão (empresa 1) configura e dispara; admin de outra empresa
// recebe 403 claro. As rotas /api/admin/backups* por token são de
// infraestrutura e não mudam.
function backupPermitido(req) { return empresaIdDe(req) === EMPRESA_PADRAO; }
const ERRO_BACKUP_EMPRESA = 'Backup é da plataforma e só pode ser acessado pela empresa principal.';
app.get('/api/backup/configuracoes', async (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Configuração de backup é exclusiva do administrador.' });
  if (!backupPermitido(req)) return res.status(403).json({ sucesso: false, erro: ERRO_BACKUP_EMPRESA });
  const status = await statusBackups();
  const config = status.configuracao || getBackupSettings();
  res.json({ sucesso: true, configuracao: config, status });
});
app.post('/api/backup/configuracoes', (req, res) => {
  if (!ehAdminTotal(req.usuario)) return res.status(403).json({ sucesso: false, erro: 'Configuração de backup é exclusiva do administrador.' });
  if (!backupPermitido(req)) return res.status(403).json({ sucesso: false, erro: ERRO_BACKUP_EMPRESA });
  const payload = req.body || {};
  const config = setBackupSettings({
    habilitado: payload.habilitado,
    destino: payload.destino,
    intervalo_horas: payload.intervalo_horas,
    retencao: payload.retencao
  });
  res.json({ sucesso: true, configuracao: config });
});
app.post('/api/backup/criar', async (req, res) => {
  if (!backupPermitido(req)) return res.status(403).json({ sucesso: false, erro: ERRO_BACKUP_EMPRESA });
  const resultado = await criarBackup();
  res.status(resultado.sucesso ? 201 : 503).json(resultado);
});
app.get('/api/admin/backups', async (req, res) => {
  if (!segredoValido(req.get('x-backup-admin-token'), BACKUP_ADMIN_TOKEN)) return res.status(403).json({ erro: 'Operação não autorizada.' });
  res.json(await statusBackups());
});
app.post('/api/admin/backups/criar', async (req, res) => {
  if (!segredoValido(req.get('x-backup-admin-token'), BACKUP_ADMIN_TOKEN)) return res.status(403).json({ erro: 'Operação não autorizada.' });
  const resultado = await criarBackup();
  res.status(resultado.sucesso ? 201 : 503).json(resultado);
});

// ===== SESSÃO / TOKEN / PDV =====
function usuarioPorToken(req) {
  try {
    const token = tokenDaRequisicao(req);
    const sessao = sessaoValida(token);
    if (!sessao) return null;
    if (sessao.tipo_sessao === 'diretoria') {
      const diretor = diretorPorId(sessao.diretor_id);
      const grupo = diretor ? grupoPorId(diretor.grupo_id) : null;
      if (!diretor || diretor.ativo === false || !grupo || grupo.ativo === false || Number(diretor.grupo_id) !== Number(sessao.grupo_id)) {
        revogarSessao(token);
        return null;
      }
      return {
        ...usuarioDiretoria(diretor, grupo),
        sessao: { criada_em: sessao.criada_em, expira_em: new Date(sessao.expira_em).toISOString() }
      };
    }
    // Autenticação: a empresa vem do funcionário da sessão (req.usuario
    // ainda não existe aqui), por isso a busca é em todas as empresas.
    const f = (DB.funcionarios || []).find(x => String(x.id) === String(sessao.funcionario_id)
      && Number(x.empresa_id || EMPRESA_PADRAO) === (Number(sessao.empresa_id) || Number(x.empresa_id) || EMPRESA_PADRAO));
    if (!f) { revogarSessao(token); return null; }
    if (String(f.status || '').toUpperCase() === 'INATIVO') { revogarSessao(token); return null; }
    const un = daEmpresa(f, DB.unidades || []).find(u => u.id === f.unidade_id) || {};
    const { senha_hash, ...usuario } = f;
    return {
      ...usuario,
      empresa_id: Number(f.empresa_id || sessao.empresa_id) || EMPRESA_PADRAO,
      unidade_tipo: un.tipo || usuario.unidade_tipo || '',
      unidade_nome: un.nome || '',
      sessao: { criada_em: sessao.criada_em, expira_em: new Date(sessao.expira_em).toISOString() }
    };
  } catch { return null; }
}

app.get('/api/session', (req, res) => {
  const u = usuarioPorToken(req);
  if (!u) return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada.' });
  // filiais_visiveis: null = todas (matriz/admin); senão, a lista de ids
  // que o usuário pode ver e operar (a própria unidade sempre incluída).
  // assinatura/plataforma_admin alimentam o banner e o menu da plataforma.
  const empresaSessao = (u.tipo_usuario === 'diretoria' || u.tipo_sessao === 'diretoria')
    ? null : empresaAssinaturaDe(empresaIdDe(u));
  res.json({
    sucesso: true,
    usuario: { ...u, filiais_visiveis: unidadesVisiveisDoUsuario(u), plataforma_admin: ehPlataformaAdmin(u) },
    assinatura: empresaSessao ? resumoAssinatura(empresaSessao, u) : null,
    // Verificação em 2 etapas: o painel usa para conduzir quem está
    // sob exigência vencida à tela de ativação e avisar quem está no prazo.
    dois_fatores: empresaSessao ? statusDoisFatoresDe(u) : null
  });
});

app.post('/api/logout', (req, res) => {
  // Revogação real: o token deixa de existir no servidor.
  const revogado = revogarSessao(tokenDaRequisicao(req));
  res.clearCookie('assados_session', { httpOnly: true, sameSite: 'lax', path: '/' });
  res.json({ sucesso: true, revogado });
});

// Configuração do PDV por empresa: guardada em configuracoes_sistema
// (chave pdv_configuracao, valor JSON) e persistida no Supabase — antes era
// um objeto global em memória que vazava entre empresas e sumia no restart.
// Sem configuração salva, devolve o padrão de sempre. O objeto legado
// DB.pdv_configuracao (arquivo local antigo) continua valendo para a
// empresa 1 até a primeira gravação nova.
const PDV_CONFIG_PADRAO = {
  fundo_inicial: 100, formas_pagamento: ['DINHEIRO','PIX','CARTAO','BOLETO','IFOOD'],
  forma_padrao: 'DINHEIRO', habilitar_balanca: true, rodape_cupom: 'Obrigado, volte sempre!'
};
function pdvConfiguracaoDe(req) {
  try {
    const salva = JSON.parse(configSistema('pdv_configuracao', empresaIdDe(req)) || 'null');
    if (salva && typeof salva === 'object') return { ...PDV_CONFIG_PADRAO, ...salva };
  } catch {}
  if (empresaIdDe(req) === EMPRESA_PADRAO && DB.pdv_configuracao) return DB.pdv_configuracao;
  return { ...PDV_CONFIG_PADRAO };
}
app.get('/api/pdv/configuracoes', (req, res) => {
  res.json({ configuracao: pdvConfiguracaoDe(req) });
});

app.post('/api/pdv/configuracoes', async (req, res) => {
  const c = req.body || {};
  const configuracao = {
    fundo_inicial: Number(c.fundo_inicial || 100),
    formas_pagamento: Array.isArray(c.formas_pagamento) ? c.formas_pagamento : ['DINHEIRO','PIX','CARTAO','BOLETO','IFOOD'],
    forma_padrao: String(c.forma_padrao || 'DINHEIRO'),
    habilitar_balanca: Boolean(c.habilitar_balanca),
    rodape_cupom: String(c.rodape_cupom || 'Obrigado, volte sempre!')
  };
  if (USAR_SUPABASE) {
    const { error } = await upsertConfigSistema('pdv_configuracao', JSON.stringify(configuracao), empresaIdDe(req));
    if (error) return res.status(500).json({ sucesso: false, erro: 'Falha ao salvar configuração do PDV: ' + error.message + ' Execute sql/15-folha-pagamento.sql e sql/23-multinegocio-chaves.sql no Supabase.' });
  }
  salvarConfigSistema('pdv_configuracao', JSON.stringify(configuracao), empresaIdDe(req));
  if (empresaIdDe(req) === EMPRESA_PADRAO) DB.pdv_configuracao = configuracao;
  saveDB();
  res.json({ sucesso: true, configuracao });
});

app.get('/api/pdv/usuario/ponto', (req, res) => {
  // Correção 09/12/2026: a matrícula vem da sessão — um usuário não pode
  // consultar o ponto de outro funcionário.
  const mat = String((req.usuario && req.usuario.matricula) || '');
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.matricula) === mat);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado.' });
  const meus = daEmpresa(req, DB.ponto || []).filter(p => String(p.funcionario_matricula) === mat || Number(p.funcionario_id) === Number(f.id));
  // Funde linhas duplicadas do mesmo dia (legado do bug data_registro:
  // cada marcação virou uma linha) numa só, para o front achar o
  // registro de hoje e mostrar saída/intervalo, não só entrada.
  const porDia = {};
  for (const p of meus) {
    const dia = String(p.data_registro || '');
    if (!dia) continue;
    if (!porDia[dia]) porDia[dia] = { ...p };
    else for (const campo of ['entrada','saida_almoco','retorno_almoco','saida','horas_trabalhadas','horas_extras','saldo_horas','situacao']) if (!porDia[dia][campo] && p[campo]) porDia[dia][campo] = p[campo];
  }
  res.json({ registros: Object.values(porDia) });
});

app.post('/api/pdv/usuario/ponto', (req, res) => {
  // Correção 09/12/2026: a matrícula vem da sessão — um usuário não pode
  // bater ponto por outro funcionário.
  const { acao } = req.body || {};
  const matricula = (req.usuario && req.usuario.matricula) || '';
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.matricula) === String(matricula || ''));
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado.' });
  if (!['entrada','saida_almoco','retorno_almoco','saida'].includes(acao)) return res.status(400).json({ erro: 'Ação inválida.' });
  const dataHoje = hoje();
  const hora = horaSP();
  if (!DB.ponto) DB.ponto = [];
  // BUG 2026-12-10: aqui era `data_registro: hoje` — `hoje` é a FUNÇÃO
  // (linha 557), não a data de hoje. O registro nascia com data_registro
  // igual a uma função: o find() nunca achava o registro do dia (função
  // !== "2026-12-10"), cada marcação criava uma linha nova só com aquela
  // ação, e ao serializar para JSON/Supabase a função sumia — o front
  // nunca encontrava o registro de hoje e só oferecia "Registrar entrada".
  // Correção: data_registro é a string dataHoje, e o registro passa a
  // carregar funcionario_id (coluna da tabela ponto) para casar com o
  // endpoint /api/rh/ponto/registrar.
  // Registros duplicados do dia (um por marcação, criados pelo bug) são
  // fundidos no primeiro: nenhuma marcação antiga se perde.
  const doDia = daEmpresa(req, DB.ponto || []).filter(p => (String(p.funcionario_matricula) === String(f.matricula) || Number(p.funcionario_id) === Number(f.id)) && String(p.data_registro) === dataHoje);
  let reg = doDia[0];
  if (!reg) { reg = { id: nextId('ponto'), funcionario_id: f.id, funcionario_matricula: f.matricula, funcionario_nome: f.nome, data_registro: dataHoje, entrada: null, saida_almoco: null, retorno_almoco: null, saida: null, horas_trabalhadas: 0, horas_extras: 0, saldo_horas: 0, situacao: 'incompleto', created_at: agora() }; DB.ponto.push(carimbarEmpresa(req, reg)); }
  for (const dup of doDia.slice(1)) {
    for (const campo of ['entrada','saida_almoco','retorno_almoco','saida']) if (!reg[campo] && dup[campo]) reg[campo] = dup[campo];
    DB.ponto = DB.ponto.filter(p => p !== dup);
  }
  reg.funcionario_id = f.id; reg.funcionario_matricula = f.matricula; reg.funcionario_nome = f.nome; reg.data_registro = dataHoje;
  reg[acao] = hora;
  if (reg.entrada && reg.saida) {
    const e = new Date('1970-01-01T' + reg.entrada); const s = new Date('1970-01-01T' + reg.saida);
    let intervalo = 0;
    if (reg.saida_almoco && reg.retorno_almoco) intervalo = (new Date('1970-01-01T' + reg.retorno_almoco) - new Date('1970-01-01T' + reg.saida_almoco)) / 3600000;
    const horas = ((s - e) / 3600000) - intervalo;
    reg.horas_trabalhadas = Number(horas.toFixed(2)); reg.horas_extras = Number(Math.max(0, horas - (f.jornada_diaria || 8)).toFixed(2)); reg.saldo_horas = Number((horas - (f.jornada_diaria || 8)).toFixed(2)); reg.situacao = 'completo';
  } else reg.situacao = 'incompleto';
  saveDB();
  res.json({ sucesso: true, registro: reg });
});

app.get('/api/pdv/usuario/consultas', (req, res) => {
  // Correção 09/12/2026: a matrícula vem da sessão — um usuário não pode
  // consultar as vendas de outro funcionário.
  const mat = String((req.usuario && req.usuario.matricula) || '');
  const vendas = daEmpresa(req, DB.vendas || []).filter(v => String(v.operador_matricula) === mat);
  res.json({ vendas });
});

// ===== MÓDULOS DE GESTÃO (Contabilidade / EDRAS / Jurídico) =====
// Exigem Supabase: as tabelas estão em sql/03-modulos-gestao.sql (RLS service_role only).
// Em modo local (JSON) as rotas respondem 503 com mensagem explicativa.
(function ativarModulosGestao() {
  const authenticateGestao = (req, res, next) => {
    const u = usuarioPorToken(req);
    if (!u) return res.status(401).json({ sucesso: false, erro: 'Autenticação necessária. Faça login novamente.' });
    req.user = u;
    if (req.user.pode_ver_todas_filiais === undefined) {
      const ehAdmin = String(req.user.role || '').toLowerCase() === 'admin';
      const ehMatriz = String(req.user.unidade_tipo || '').toLowerCase() === 'matriz';
      if (ehAdmin || ehMatriz) req.user.pode_ver_todas_filiais = true;
    }
    req.unidadesPermitidas = [Number(req.user.unidade_id)].filter(n => Number.isFinite(n) && n > 0);
    next();
  };
  const authorizeGestao = (modulo, acao = 'consultar') => (req, res, next) => {
    const role = String(req.user.role || '').toLowerCase();
    const ehMatriz = String(req.user.unidade_tipo || '').toLowerCase() === 'matriz';
    if (role === 'admin' || ehMatriz) return next();
    // Módulos pessoais: qualquer usuário autenticado acessa os próprios registros.
    if (modulo === 'edras' || modulo === 'dashboard_usuario') return next();
    const permissoes = Array.isArray(req.user.permissoes) ? req.user.permissoes.map(p => String(p).toLowerCase()) : [];
    if (permissoes.includes(String(modulo).toLowerCase())) return next();
    return res.status(403).json({ sucesso: false, erro: `Sem permissão para o módulo ${modulo} (ação: ${acao}). Contate o administrador.` });
  };
  if (USAR_SUPABASE && supabase) {
    try {
      const createGestaoRouter = require('./gestao-router');
      app.use('/api/gestao', createGestaoRouter({ supabase, authenticate: authenticateGestao, authorize: authorizeGestao }));
      console.log('📊 Módulos de gestão ativados: Contabilidade · EDRAS · Jurídico em /api/gestao');
    } catch (e) {
      console.error('⚠️  Não foi possível ativar os módulos de gestão:', e.message);
    }
  } else {
    app.use('/api/gestao', (req, res) => res.status(503).json({ sucesso: false, erro: 'Módulos de gestão (Contabilidade/EDRAS/Jurídico) exigem banco Supabase. Defina SUPABASE_URL e SUPABASE_KEY e aplique sql/03-modulos-gestao.sql.' }));
    console.log('📊 Módulos de gestão desativados: exigem Supabase (SUPABASE_URL + SUPABASE_KEY + migração sql/03-modulos-gestao.sql).');
  }
})();

// ===== STARTUP (carrega Supabase antes de subir) =====
(async () => {
  await loadDB();
  // Foto do que o Supabase confirmou: base do diff por registro e da
  // detecção de exclusões (persistencia.js).
  if (persistencia) persistencia.registrarFotoInicial();
  iniciarHeartbeatInstancia();
  // Sessões persistidas (F5): depois de um restart do Render, as
  // sessões ainda válidas voltam do Supabase para a memória — o F5
  // não desloga enquanto a sessão for válida (8h padrão).
  try {
    const agoraMs = Date.now();
    let restauradas = 0;
    for (const s of (DB.sessoes || [])) {
      if (!s || !s.token) continue;
      const expira = new Date(s.expira_em || 0).getTime();
      if (!Number.isFinite(expira) || expira <= agoraMs) continue;
      SESSOES.set(String(s.token), {
        funcionario_id: s.funcionario_id ?? null,
        empresa_id: s.tipo_sessao === 'diretoria' ? null : (Number(s.empresa_id) || EMPRESA_PADRAO),
        matricula: s.matricula || null,
        tipo_sessao: s.tipo_sessao || null,
        grupo_id: s.grupo_id ? Number(s.grupo_id) : null,
        diretor_id: s.diretor_id ?? null,
        papel_grupo: s.papel_grupo || null,
        regiao_grupo: s.regiao_grupo || null,
        criada_em: s.criada_em || new Date(agoraMs).toISOString(), expira_em: expira, ip: s.ip || null
      });
      restauradas++;
    }
    if (restauradas) console.log(`🔑 ${restauradas} sessão(ões) restaurada(s) do banco.`);
  } catch (e) { console.error('Falha ao restaurar sessões do banco:', e.message); }
  // Unifica nomes: código interno usa pedidos_site; migração Supabase cria site_pedidos.
  if (!DB.site_pedidos) DB.site_pedidos = DB.pedidos_site || [];
  DB.pedidos_site = DB.site_pedidos;
  if (!DB.site_clientes) DB.site_clientes = [];
  if (!DB.site_acessos) DB.site_acessos = [];
  if (!process.env.WHATSAPP_WEBHOOK_TOKEN && !process.env.ATENDIMENTO_WEBHOOK_TOKEN) {
    console.warn('⚠️ Webhook de atendimento sem token: defina WHATSAPP_WEBHOOK_TOKEN para aceitar apenas chamadas autenticadas.');
  }
  app.listen(PORT, '0.0.0.0', () => {
    console.log('🍖 Assados ERP rodando na porta ' + PORT + ' | Banco: ' + (USAR_SUPABASE ? 'Supabase ✅' : 'Arquivo local (defina SUPABASE_URL e SUPABASE_KEY)'));
    console.log('   Dashboard: http://localhost:' + PORT + '/dashboard.html');
    console.log('   Site:      http://localhost:' + PORT + '/site.html');
    console.log('   Bot webhook: POST /api/bot/webhook');
    if (BACKUP_ENABLED) {
      console.log(`🗄️ Backups automáticos ativos: intervalo ${BACKUP_INTERVAL_HOURS}h, retenção ${BACKUP_RETENTION}`);
      backupTimer = setInterval(() => { void criarBackup(); }, BACKUP_INTERVAL_HOURS * 60 * 60 * 1000);
      setTimeout(() => { void criarBackup(); }, 15000).unref();
    } else console.log('⚠️ Backups automáticos desativados; configure BACKUP_ENABLED=true no ambiente.');
  });
  // ==========================================
// 👤 FUNCIONÁRIOS COMPLETOS
// ==========================================

// Rota antiga sem nenhum chamador (a tela de Cadastro Completo usa
// GET /api/funcionarios, já escopado por empresa). Consultava o Supabase
// direto com colunas inexistentes (usuario/ativo/foto_url) e SEM filtro
// de empresa — corrigir só a coluna vazaria funcionário de outra empresa.
// Desativada de propósito; não reativar sem escopo por empresa da sessão.
app.get('/api/funcionarios/completo', (req, res) => res.status(410).json({ sucesso: false, erro: 'Rota desativada. Use GET /api/funcionarios.' }));

// Editar funcionário: rota antiga sem nenhum chamador (o painel edita via
// POST /api/funcionarios/salvar, já escopado por empresa). Atualizava direto
// no Supabase por id, SEM filtro de empresa — admin/gerente de uma empresa
// alterava funcionário de outra (inclusive a senha) chutando o id.
// Desativada de propósito; não reativar sem escopo por empresa da sessão.
app.put('/api/funcionarios/:id', (req, res) => res.status(410).json({ sucesso: false, erro: 'Rota desativada. Use POST /api/funcionarios/salvar.' }));

// Dados sensíveis (nível 5 e 6): a autoridade vem da SESSÃO (nível do
// funcionário logado), nunca de cabeçalho enviado pelo cliente — o antigo
// 'nivel-permissao' era forjável por qualquer um. O painel (botão Sigilo,
// nível >= 5) ainda pede a senha de um administrador da própria empresa,
// conferida aqui; o alvo é buscado só dentro da empresa da sessão, então
// funcionário de outra empresa responde como inexistente.
app.get('/api/funcionarios/:id/sensiveis', (req, res) => {
  const nivel = Number((req.usuario && req.usuario.nivel_permissao) || 0);
  if (!ehAdminTotal(req.usuario) && nivel < 5) {
    return res.status(403).json({ sucesso: false, erro: 'Acesso restrito a Gerente e Administrador' });
  }
  const alvo = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(req.params.id));
  if (!alvo) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
  const senhaAdm = senhaAdministradorDe(req);
  const adm = senhaAdm && daEmpresa(req, DB.funcionarios || []).find(f =>
    verificarSenha(f.senha_hash, senhaAdm) &&
    (['admin', 'adm', 'administrador', 'administrador geral'].includes(String(f.role || '').toLowerCase()) || Number(f.nivel_permissao || 0) >= 6));
  if (!adm) return res.status(403).json({ sucesso: false, erro: 'Senha do administrador inválida.' });
  const funcionario = {
    id: alvo.id, nome: alvo.nome || null, matricula: alvo.matricula || null,
    cpf: alvo.cpf || null, data_nascimento: alvo.data_nascimento || null,
    telefone: alvo.telefone || null, email: alvo.email || null,
    endereco: alvo.endereco || null, banco: alvo.banco || null,
    agencia: alvo.agencia || null, conta: alvo.conta || null,
    pix: alvo.pix || null, contato_emergencia: alvo.contato_emergencia || null,
    pis: alvo.pis || null, titulo: alvo.titulo || null, dep: alvo.dep ?? null
  };
  res.json({ sucesso: true, funcionario, dados: funcionario });
});

// Endpoint antigo era público; desabilitado para impedir tomada de conta.
app.put('/api/funcionarios/:id/trocar-senha', (req, res) => res.status(410).json({ sucesso: false, erro: 'Rota desativada. Solicite a redefinição segura ao administrador.' }));

// Redefinição emergencial: exige segredo configurado apenas no ambiente do servidor.
app.post('/api/admin/funcionarios/:id/reset-senha', async (req, res) => {
  if (!segredoValido(req.get('x-admin-recovery-token'), ADMIN_RECOVERY_TOKEN)) {
    return res.status(403).json({ sucesso: false, erro: 'Operação não autorizada.' });
  }
  try {
    const { id } = req.params;
    const { nova_senha } = req.body;
    if (typeof nova_senha !== 'string' || nova_senha.length < 12 || nova_senha.length > 200) {
      return res.status(400).json({ sucesso: false, erro: 'A nova senha deve ter entre 12 e 200 caracteres.' });
    }
    let funcionario;
    if (USAR_SUPABASE) {
      const { data, error } = await supabase.from('funcionarios').update({ senha_hash: hashSenha(nova_senha) }).eq('id', id).select('id, nome, email, matricula').maybeSingle();
      if (error) throw error;
      funcionario = data;
    } else {
      funcionario = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(id));
      if (funcionario) { funcionario.senha_hash = hashSenha(nova_senha); saveDB(); }
    }
    if (!funcionario) return res.status(404).json({ sucesso: false, erro: 'Funcionário não encontrado.' });
    const estado = await obterSegurancaLogin(funcionario.matricula);
    estado.tentativas = 0;
    estado.bloqueado_ate = null;
    await guardarSegurancaLogin(estado);
    let emailAviso = false;
    if (transporter && funcionario.email) {
      try {
        await transporter.sendMail({ from: SMTP_USER, to: funcionario.email, subject: 'Sua senha do Assados ERP foi redefinida', text: 'Um administrador redefiniu sua senha. Por segurança, a senha não é enviada por e-mail ou SMS. Entre em contato com a administração para recebê-la por um canal seguro.' });
        emailAviso = true;
      } catch (e) { console.error('Falha ao notificar funcionário sobre redefinição:', e.message); }
    }
    res.json({ sucesso: true, mensagem: 'Senha redefinida. A credencial não foi enviada por email ou SMS.', funcionario_id: funcionario.id, email_aviso_enviado: emailAviso });
  } catch (erro) {
    console.error('Falha na redefinição de senha:', erro.message);
    res.status(500).json({ sucesso: false, erro: 'Não foi possível redefinir a senha. Consulte os logs do servidor.' });
  }
});

// ==========================================
// 💰 FOLHA DE PAGAMENTO
// ==========================================

// ==========================================
// 💰 FOLHA DE PAGAMENTO (dentro do RH)
// ==========================================
// A folha é emitida e configurada na aba RH → "Folha de pagamento"
// (só ADM/RH — ver permissoes.js) e fica gravada no servidor
// (tabelas folha_pagamento e folha_config, no espelho TABELAS).
// Nada fica só no navegador: a aba do RH lê e grava por estas rotas.
//
// CÁLCULO (rubricas): o salário-base e os benefícios vêm do cadastro
// do servidor (cargo/salário, dependentes, VT, VA, saúde, jornada).
// Proventos: salário-base − desconto de faltas + horas extras
// (salário ÷ divisor_horas × multiplicador) + adicional noturno.
// Descontos: INSS (progressivo, sobre os proventos), IRRF (progressivo,
// com dedução por dependente e redução da Lei 15.270/2025), VT
// (percentual do salário, limitado ao benefício), VA, saúde, VR,
// combustível e passagens (valores do cadastro). FGTS (8% sobre os
// proventos) é CUSTO DO EMPREGADOR — aparece na folha, mas NÃO entra
// nos descontos nem no líquido (o código antigo somava o FGTS aos
// descontos; isso foi corrigido). Líquido = proventos − descontos.
// As horas extras são informadas na emissão (não há registro de ponto
// de extras no sistema); as faltas também são informadas na emissão.
// Todos os parâmetros (alíquotas, faixas, divisores, percentuais) são
// configuráveis na tela "Configuração da folha de pagamento" e ficam
// salvos em folha_config (id 1); sem configuração salva, valem os
// padrões 2026 (INSS Portaria MPS/MF 13/2026; IRRF tabela 2026).

// Padrões 2026 (mesmos números da prévia que o RH já mostrava).
const FOLHA_CONFIG_PADRAO = {
  inss_faixas: [[1621.00, 0.075], [2902.84, 0.09], [4354.27, 0.12], [8475.55, 0.14]],
  inss_teto: 8475.55,
  irrf_faixas: [[2428.80, 0.075, 182.16], [2826.65, 0.15, 394.16], [3751.05, 0.225, 675.49], [4664.68, 0.275, 908.73]],
  irrf_deducao_dependente: 189.59,
  irrf_reducao_ate_5000: 312.89,
  irrf_reducao_base: 978.62,
  irrf_reducao_fator: 0.133145,
  vt_percentual: 0.06,
  extra_multiplicador: 1.5,
  divisor_horas: 220,
  divisor_faltas: 30,
  fgts_percentual: 0.08
};

// Erro padrão quando a migração sql/15 ainda não foi rodada.
function tabelaFolhaFalta() {
  if (!DB.folha_pagamento || (STATUS_BANCO.tabelas_com_erro || []).includes('folha_pagamento')
    || !DB.folha_config || (STATUS_BANCO.tabelas_com_erro || []).includes('folha_config'))
    return 'Tabela da folha de pagamento não encontrada no Supabase — rode a migração sql/15-folha-pagamento.sql.';
  return null;
}

// Lê a configuração salva (linha id 1) mesclada com os padrões.
function lerFolhaConfig(empresaId) {
  const row = daEmpresa(empresaId, DB.folha_config || []).find(r => Number(r.id) === 1) || daEmpresa(empresaId, DB.folha_config || [])[0] || {};
  const cfg = { ...FOLHA_CONFIG_PADRAO };
  for (const k of Object.keys(FOLHA_CONFIG_PADRAO)) {
    if (row[k] !== undefined && row[k] !== null && row[k] !== '') cfg[k] = row[k];
  }
  for (const k of ['inss_faixas', 'irrf_faixas']) {
    if (typeof cfg[k] === 'string') { try { cfg[k] = JSON.parse(cfg[k]); } catch (e) { cfg[k] = FOLHA_CONFIG_PADRAO[k]; } }
    if (!Array.isArray(cfg[k]) || !cfg[k].length) cfg[k] = FOLHA_CONFIG_PADRAO[k];
    else cfg[k] = cfg[k].map(fx => (Array.isArray(fx) ? fx.map(Number) : fx)).sort((a, b) => (a[0] || 0) - (b[0] || 0));
  }
  return cfg;
}

// Valida uma configuração enviada pelo navegador (parcial: só o que veio).
function validarFolhaConfig(body, empresaId) {
  const atual = lerFolhaConfig(empresaId);
  const cfg = { ...atual };
  const checarNum = (v, min, max, nome) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return nome + ' inválido.';
    if (min !== null && n < min) return nome + ' não pode ser menor que ' + min + '.';
    if (max !== null && n > max) return nome + ' não pode ser maior que ' + max + '.';
    return n;
  };
  const campos = [
    ['vt_percentual', 'VT', 0, 1], ['fgts_percentual', 'FGTS', 0, 1],
    ['extra_multiplicador', 'Multiplicador de horas extras', 0.1, 10],
    ['divisor_horas', 'Divisor de horas', 1, 1000], ['divisor_faltas', 'Divisor de faltas', 1, 100],
    ['irrf_deducao_dependente', 'Dedução por dependente (R$)', 0, 10000],
    ['inss_teto', 'Teto do INSS (R$)', 0, 100000],
    ['irrf_reducao_ate_5000', 'Redução do IRRF até R$ 5.000', 0, 10000],
    ['irrf_reducao_base', 'Base da redução do IRRF', 0, 10000],
    ['irrf_reducao_fator', 'Fator da redução do IRRF', 0, 1]
  ];
  for (const [chave, nome, min, max] of campos) {
    if (body[chave] === undefined) continue;
    const r = checarNum(body[chave], min, max, nome);
    if (typeof r === 'string') return { ok: false, erro: r };
    if (r !== null) cfg[chave] = r;
  }
  for (const chave of ['inss_faixas', 'irrf_faixas']) {
    if (body[chave] === undefined) continue;
    let arr = body[chave];
    if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { return { ok: false, erro: 'Tabela ' + chave + ' inválida.' }; } }
    if (!Array.isArray(arr) || !arr.length || arr.length > 10) return { ok: false, erro: 'Tabela ' + chave + ' inválida.' };
    const nCol = chave === 'inss_faixas' ? 2 : 3;
    for (const fx of arr) {
      if (!Array.isArray(fx) || fx.length < nCol) return { ok: false, erro: 'Tabela ' + chave + ' inválida.' };
      if (!Number.isFinite(Number(fx[0])) || Number(fx[0]) <= 0) return { ok: false, erro: 'Tabela ' + chave + ': limite inválido.' };
      if (!Number.isFinite(Number(fx[1])) || Number(fx[1]) < 0 || Number(fx[1]) > 1) return { ok: false, erro: 'Tabela ' + chave + ': alíquota inválida (0 a 1).' };
      if (nCol === 3 && (!Number.isFinite(Number(fx[2])) || Number(fx[2]) < 0)) return { ok: false, erro: 'Tabela ' + chave + ': dedução inválida.' };
    }
    cfg[chave] = arr.map(fx => fx.map(Number)).sort((a, b) => a[0] - b[0]);
  }
  return { ok: true, config: cfg };
}

function inssProgressivo(base, faixas, teto) {
  const b = Math.min(Number(base) || 0, Number(teto) || 0);
  let total = 0, ant = 0;
  for (const fx of faixas) {
    const limite = Number(fx[0]), aliq = Number(fx[1]);
    if (!Number.isFinite(limite) || !Number.isFinite(aliq)) continue;
    if (b > ant) { total += (Math.min(b, limite) - ant) * aliq; ant = limite; }
  }
  return arred2(total);
}

function irrfProgressivo(bruto, inss, dep, cfg) {
  const bc = (Number(bruto) || 0) - (Number(inss) || 0) - (Number(dep) || 0) * (Number(cfg.irrf_deducao_dependente) || 0);
  let v = 0;
  for (const fx of cfg.irrf_faixas) {
    const limite = Number(fx[0]), aliq = Number(fx[1]), ded = Number(fx[2]) || 0;
    if (!Number.isFinite(limite) || !Number.isFinite(aliq)) continue;
    if (bc > limite) v = bc * aliq - ded;
  }
  if (v > 0) {
    let red = 0;
    if (bc <= 5000) red = Math.min(Number(cfg.irrf_reducao_ate_5000) || 0, v);
    else if (bc <= 7350) red = Math.min(Math.max(0, (Number(cfg.irrf_reducao_base) || 0) - (Number(cfg.irrf_reducao_fator) || 0) * bc), v);
    v -= red;
  }
  return arred2(Math.max(0, v));
}

// Calcula a folha de UM funcionário a partir do cadastro do servidor.
function calcularFolhaServidor(f, cfg, faltas, extrasHoras) {
  const salario = Number(f.salario ?? f.salario_base ?? 0) || 0;
  const dep = Number(f.dep ?? f.dependentes ?? 0) || 0;
  const vtBeneficio = Number(f.vt ?? f.vale_transporte ?? 0) || 0;
  const va = Number(f.va ?? f.vale_alimentacao ?? 0) || 0;
  const saude = Number(f.saude ?? f.plano_saude ?? 0) || 0;
  const adicNoturno = Number(f.adicional_noturno ?? 0) || 0;
  const vr = Number(f.vr ?? 0) || 0;
  const combustivel = Number(f.combustivel ?? 0) || 0;
  const passagens = Number(f.passagens ?? 0) || 0;
  const faltaDesc = arred2(salario / (Number(cfg.divisor_faltas) || 30) * (Number(faltas) || 0));
  const extraVal = arred2(salario / (Number(cfg.divisor_horas) || 220) * (Number(cfg.extra_multiplicador) || 1.5) * (Number(extrasHoras) || 0));
  const bruto = arred2(salario - faltaDesc + extraVal + adicNoturno);
  const inss = inssProgressivo(bruto, cfg.inss_faixas, cfg.inss_teto);
  const irrf = irrfProgressivo(bruto, inss, dep, cfg);
  const vtDesc = arred2(Math.min(salario * (Number(cfg.vt_percentual) || 0), vtBeneficio));
  const descontos = arred2(inss + irrf + vtDesc + va + saude + vr + combustivel + passagens);
  const liquido = arred2(bruto - descontos);
  const fgts = arred2(bruto * (Number(cfg.fgts_percentual) || 0));
  return {
    salario_base: salario, faltas_dias: Number(faltas) || 0, horas_extras_qtd: Number(extrasHoras) || 0,
    falta_desc: faltaDesc, horas_extras: extraVal, extra_valor: extraVal, adicional_noturno: adicNoturno,
    total_proventos: bruto, inss, irrf, fgts, vr, va, combustivel, passagens,
    vt_desconto: vtDesc, saude, dependentes: dep,
    total_descontos: descontos, liquido_receber: liquido
  };
}

function somarFolha(rows) {
  const s = { funcionarios: (rows || []).length, proventos: 0, descontos: 0, liquido: 0, fgts: 0 };
  for (const r of rows || []) {
    s.proventos = arred2(s.proventos + (Number(r.total_proventos) || 0));
    s.descontos = arred2(s.descontos + (Number(r.total_descontos) || 0));
    s.liquido = arred2(s.liquido + (Number(r.liquido_receber) || 0));
    s.fgts = arred2(s.fgts + (Number(r.fgts) || 0));
  }
  return s;
}

// Ler a configuração da folha (padrões 2026 quando nunca foi salva).
app.get('/api/folha/config', (req, res) => {
  const falta = tabelaFolhaFalta();
  if (falta) return res.status(500).json({ sucesso: false, erro: falta });
  res.json({ sucesso: true, config: lerFolhaConfig(empresaIdDe(req)) });
});

// Salvar a configuração da folha (ADM/RH; só os campos enviados mudam).
app.post('/api/folha/config', (req, res) => {
  const falta = tabelaFolhaFalta();
  if (falta) return res.status(500).json({ sucesso: false, erro: falta });
  const v = validarFolhaConfig(req.body || {}, empresaIdDe(req));
  if (!v.ok) return res.status(400).json({ sucesso: false, erro: v.erro });
  let row = daEmpresa(req, DB.folha_config || []).find(r => Number(r.id) === 1);
  if (!row) { row = { id: 1 }; DB.folha_config.push(carimbarEmpresa(req, row)); }
  Object.assign(row, v.config, { atualizado_em: agora(), atualizado_por: (req.usuario && req.usuario.matricula) || '' });
  saveDB();
  res.json({ sucesso: true, config: lerFolhaConfig(empresaIdDe(req)) });
});

// Gerar folha (emitir — servidor)
// O navegador envia só {competencia, funcionarios:[{id, faltas, extras}]}.
// Salário, dependentes, VT/VA/saúde e jornada vêm do cadastro do servidor.
// A reemissão da mesma competência atualiza a linha existente (volta para 'gerada').
app.post('/api/folha/gerar', async (req, res) => {
  const falta = tabelaFolhaFalta();
  if (falta) return res.status(500).json({ sucesso: false, erro: falta });
  try {
    const b = req.body || {};
    const competencia = String(b.competencia || '').trim();
    if (!/^\d{4}-\d{2}$/.test(competencia)) return res.status(400).json({ sucesso: false, erro: 'Competência inválida — use o formato AAAA-MM.' });
    const lista = Array.isArray(b.funcionarios) ? b.funcionarios : [];
    if (!lista.length) return res.status(400).json({ sucesso: false, erro: 'Nenhum funcionário informado para gerar a folha.' });
    const cfg = lerFolhaConfig(empresaIdDe(req));
    const geradas = [], puladas = [];
    for (const item of lista) {
      const func = daEmpresa(req, DB.funcionarios || []).find(f => String(f.id) === String(item.id));
      if (!func) { puladas.push({ id: item.id, motivo: 'Funcionário não encontrado.' }); continue; }
      if (String(func.status || '').toUpperCase() === 'INATIVO') { puladas.push({ id: func.id, nome: func.nome, motivo: 'Funcionário inativo.' }); continue; }
      if (!podeVerTodasFiliais(req.usuario) && req.usuario && Number(req.usuario.unidade_id) > 0 && Number(func.unidade_id) !== Number(req.usuario.unidade_id)) { puladas.push({ id: func.id, nome: func.nome, motivo: 'Funcionário de outra unidade.' }); continue; }
      const c = calcularFolhaServidor(func, cfg, item.faltas, item.extras);
      const existente = daEmpresa(req, DB.folha_pagamento || []).find(r => String(r.funcionario_id) === String(func.id) && String(r.competencia) === competencia);
      const base = { funcionario_id: String(func.id), competencia, unidade_id: func.unidade_id || null, ...c, status: 'gerada' };
      if (existente) { Object.assign(existente, base, { conferida_por_id: null, conferida_em: null }); geradas.push({ ...existente, _reemitida: true }); }
      else { const row = { id: nextId('folha_pagamento'), ...base }; DB.folha_pagamento.push(carimbarEmpresa(req, row)); geradas.push(row); }
    }
    saveDB();
    res.json({ sucesso: true, competencia, geradas, puladas, totais: somarFolha(geradas) });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// Listar folhas (servidor) — com nome/matrícula/cargo e totais da competência
app.get('/api/folha', async (req, res) => {
  const falta = tabelaFolhaFalta();
  if (falta) return res.status(500).json({ sucesso: false, erro: falta });
  try {
    const { competencia, status } = req.query;
    let lista = daEmpresa(req, DB.folha_pagamento || []).slice();
    if (competencia) lista = lista.filter(r => String(r.competencia) === String(competencia));
    if (status) lista = lista.filter(r => String(r.status) === String(status));
    // Escopo por unidade: quem não vê todas as filiais só vê a folha da própria unidade.
    if (!podeVerTodasFiliais(req.usuario) && req.usuario && Number(req.usuario.unidade_id) > 0) {
      lista = lista.filter(r => Number(r.unidade_id) === Number(req.usuario.unidade_id));
    }
    lista.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
    const dados = lista.map(r => {
      const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.id) === String(r.funcionario_id));
      return { ...r, nome: f ? f.nome : '', matricula: f ? f.matricula : '', cargo: f ? f.cargo : '' };
    });
    res.json({ sucesso: true, dados, totais: somarFolha(dados) });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// Conferir folha
app.put('/api/folha/:id/conferir', async (req, res) => {
  const falta = tabelaFolhaFalta();
  if (falta) return res.status(500).json({ sucesso: false, erro: falta });
  try {
    const id = req.params.id;
    const row = daEmpresa(req, DB.folha_pagamento || []).find(r => String(r.id) === String(id));
    if (!row) return res.status(404).json({ sucesso: false, erro: 'Folha não encontrada.' });
    row.status = 'conferida';
    row.conferida_por_id = String((req.body && req.body.conferente_matricula) || (req.usuario && req.usuario.matricula) || '');
    row.conferida_em = agora();
    saveDB();
    res.json({ sucesso: true, dados: row });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// vendedor_id/funcionario_id são text SEM chave estrangeira: join
// PostgREST nunca funcionou (400 cru em inglês). Nome resolvido em
// memória, só entre funcionários da empresa da sessão (padrão suporte).
function funcionarioResumo(req, referencia) {
  if (referencia === null || referencia === undefined || referencia === '') return null;
  const ref = String(referencia);
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.matricula) === ref || String(x.id) === ref);
  return f ? { nome: f.nome || null, matricula: f.matricula || null } : null;
}
// Descontos de parceiros
app.get('/api/descontos-parceiros', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('descontos_parceiros')
      .select('*')
      .eq('empresa_id', empresaIdDe(req))
      .eq('ativo', true);
    if (error) throw error;
    res.json({ sucesso: true, dados: (data || []).map(d => ({ ...d, funcionarios: funcionarioResumo(req, d.funcionario_id) })) });
  } catch (erro) {
    console.error('Erro ao listar descontos de parceiros:', erro && erro.message);
    res.status(400).json({ sucesso: false, erro: 'Não foi possível listar os descontos de parceiros.' });
  }
});

// ==========================================
// 📞 CRM / LEADS
// ==========================================

// Listar leads com status
app.get('/api/leads', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('leads')
      .select('*')
      .eq('empresa_id', empresaIdDe(req))
      .order('created_at', { ascending: false });
    if (error) throw error;
    // Marca expirados e resolve o vendedor em memória (sem join)
    const agora = new Date();
    const comStatus = (data || []).map(lead => ({
      ...lead,
      funcionarios: funcionarioResumo(req, lead.vendedor_id),
      esta_expirado: lead.expira_em ? new Date(lead.expira_em) < agora : false
    }));
    res.json({ sucesso: true, dados: comStatus });
  } catch (erro) {
    console.error('Erro ao listar leads:', erro && erro.message);
    res.status(400).json({ sucesso: false, erro: 'Não foi possível listar os leads.' });
  }
});

// Novo lead
app.post('/api/leads', async (req, res) => {
  try {
    const { nome, telefone, email, origem, vendedor_id } = req.body || {};
    if (!String(nome || '').trim()) return res.status(400).json({ sucesso: false, erro: 'Informe o nome do lead.' });

    // Expira em 24h por padrão
    const expira_em = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const { data, error } = await supabase
      .from('leads')
      .insert({
        nome, telefone, email, origem, vendedor_id,
        empresa_id: empresaIdDe(req),
        status: 'novo',
        expira_em
      })
      .select();

    if (error) throw error;
    res.json({ sucesso: true, dados: data[0] });
  } catch (erro) {
    console.error('Erro ao criar lead:', erro && erro.message);
    res.status(400).json({ sucesso: false, erro: 'Não foi possível salvar o lead. Confira os dados e tente novamente.' });
  }
});

// Registrar contato e controlar tempo
app.post('/api/leads/:id/contato', async (req, res) => {
  try {
    const { id } = req.params;
    const { funcionario_id, tipo, resultado, gerou_fruto, anotacoes, duracao_segundos } = req.body;

    // Isolamento: o contato só é gravado se o lead for da empresa da
    // sessão. Lead de outra empresa responde 404 (não vaza existência)
    // e nada é gravado — antes o contato nascia carimbado com a empresa
    // de quem chamou, apontando para lead alheio.
    const { data: lead, error: erroLead } = await supabase
      .from('leads')
      .select('id')
      .eq('id', id)
      .eq('empresa_id', empresaIdDe(req))
      .maybeSingle();
    if (erroLead) throw erroLead;
    if (!lead) return res.status(404).json({ sucesso: false, erro: 'Lead não encontrado.' });

    const { error } = await supabase
      .from('leads_contatos')
      .insert({
        empresa_id: empresaIdDe(req),
        lead_id: id,
        funcionario_id,
        tipo,
        resultado,
        gerou_fruto,
        anotacoes,
        duracao_segundos
      });

    if (error) throw error;

    // Atualiza status do lead
    await supabase.from('leads').update({ status: 'em_atendimento' }).eq('id', id).eq('empresa_id', empresaIdDe(req));

    res.json({ sucesso: true, mensagem: 'Contato registrado' });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// Redistribuir lead expirado
app.put('/api/leads/:id/redistribuir', async (req, res) => {
  try {
    const { id } = req.params;
    const { novo_vendedor_id } = req.body;

    const { data, error } = await supabase
      .from('leads')
      .update({
        vendedor_id: novo_vendedor_id,
        status: 'redistribuido'
      })
      .eq('id', id)
      .eq('empresa_id', empresaIdDe(req))
      .select('id');

    if (error) throw error;
    // Lead de outra empresa (ou inexistente): nada foi alterado.
    if (!data || !data.length) return res.status(404).json({ sucesso: false, erro: 'Lead não encontrado.' });
    res.json({ sucesso: true, mensagem: 'Redistribuído com sucesso' });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// ==========================================
// 📚 TREINAMENTOS & VIAGENS
// ==========================================

function arquivoTreinamentoSeguro(valor, tipo){
  const file = String(valor || '');
  if (!file || file.length > 6 * 1024 * 1024) return '';
  if (tipo === 'pdf' && /^data:application\/pdf;base64,[a-z0-9+/=]+$/i.test(file)) return file;
  if (tipo === 'video' && /^data:video\/(mp4|webm|quicktime);base64,[a-z0-9+/=]+$/i.test(file)) return file;
  try { const u = new URL(file); return u.protocol === 'https:' ? file : ''; } catch { return ''; }
}
app.get('/api/treinamentos', (req, res) => res.status(403).json({ erro: 'Acesso restrito à equipe.' }));
app.post('/api/treinamentos/listar', (req, res) => {
  if (!funcionarioERP(req)) return res.status(401).json({ erro: 'Confirme sua senha para acessar os treinamentos.' });
  const dados = daEmpresa(req, DB.treinamentos || []).filter(t => t.ativo !== false).slice().sort((a,b) => String(b.data_inicio || '').localeCompare(String(a.data_inicio || '')))
    .map(t => ({ ...t, avaliacao: (t.avaliacao || []).map(q => ({ pergunta: q.pergunta })) }));
  res.json({ sucesso: true, dados });
});
app.post('/api/treinamentos', (req, res) => {
  const admin = adminERP(req);
  if (!admin) return res.status(403).json({ sucesso: false, erro: 'Apenas administrador da matriz pode cadastrar cursos. Confirme sua senha.' });
  const b = req.body || {};
  const titulo = textoSite(b.titulo, 120);
  const avaliacao = Array.isArray(b.avaliacao) ? b.avaliacao.slice(0, 20).map(q => ({ pergunta: textoSite(q.pergunta, 300), resposta: textoSite(q.resposta, 200) })).filter(q => q.pergunta && q.resposta) : [];
  if (!titulo || !avaliacao.length) return res.status(400).json({ sucesso: false, erro: 'Informe o título e ao menos uma pergunta com resposta correta.' });
  const material = arquivoTreinamentoSeguro(b.material_dados, 'pdf');
  const video = arquivoTreinamentoSeguro(b.video_dados, 'video');
  if ((b.material_dados && !material) || (b.video_dados && !video)) return res.status(400).json({ sucesso: false, erro: 'Arquivo inválido. Use cartilha PDF de até 4 MB e vídeo MP4/WebM de até 4 MB, ou URL HTTPS.' });
  DB.treinamentos = DB.treinamentos || [];
  const curso = { id: nextId('treinamentos'), titulo, descricao: textoSite(b.descricao, 1000), data_inicio: textoSite(b.data_inicio, 20), material_nome: textoSite(b.material_nome, 150), material_dados: material, video_nome: textoSite(b.video_nome, 150), video_dados: video, avaliacao, ativo: true, criado_por: admin.matricula, criado_em: agora() };
  DB.treinamentos.push(carimbarEmpresa(req, curso)); saveDB();
  res.json({ sucesso: true, dados: { ...curso, avaliacao: avaliacao.map(q => ({ pergunta: q.pergunta })) } });
});
app.post('/api/treinamentos/avaliar', (req, res) => {
  // Mesmo motivo do /api/site/config: a senha chega no cabeçalho
  // X-Confirm-Password (o apiPOST apaga senha_usuario e usuario do corpo).
  const { matricula, senha } = dadosConfirmacao(req);
  const funcionario = daEmpresa(req, DB.funcionarios || []).find(f => f.matricula === matricula && f.status !== 'INATIVO');
  if (!funcionario || !verificarSenha(funcionario.senha_hash, senha)) return res.status(401).json({ sucesso: false, erro: 'Confirme sua senha para registrar a avaliação.' });
  const curso = daEmpresa(req, DB.treinamentos || []).find(t => String(t.id) === String(req.body.treinamento_id) && t.ativo !== false);
  if (!curso) return res.status(404).json({ sucesso: false, erro: 'Curso não encontrado.' });
  const respostas = Array.isArray(req.body.respostas) ? req.body.respostas : [];
  const questoes = curso.avaliacao || [];
  if (!questoes.length || respostas.length !== questoes.length) return res.status(400).json({ sucesso: false, erro: 'Responda todas as questões.' });
  const acertos = questoes.reduce((s, q, i) => s + (textoSite(respostas[i], 200).toLowerCase() === textoSite(q.resposta, 200).toLowerCase() ? 1 : 0), 0);
  const nota = Math.round(acertos / questoes.length * 100);
  DB.avaliacoes_treinamento = DB.avaliacoes_treinamento || [];
  const registro = { id: nextId('avaliacoes_treinamento'), treinamento_id: curso.id, matricula, respostas, nota, criado_em: agora() };
  DB.avaliacoes_treinamento.push(carimbarEmpresa(req, registro)); saveDB();
  res.json({ sucesso: true, nota, aprovado: nota >= 70, total: questoes.length });
});

app.get('/api/almoxarifado', (req, res) => res.status(403).json({ erro: 'Acesso restrito ao painel.' }));
app.post('/api/almoxarifado/listar', (req, res) => {
  if (!adminERP(req)) return res.status(403).json({ erro: 'Confirme sua senha de administrador para consultar o almoxarifado.' });
  const itens = daEmpresa(req, DB.almoxarifado || []);
  const alertas = itens.filter(i => Number(i.quantidade) <= Number(i.quantidade_minima)).map(i => ({ id: i.id, nome: i.nome, quantidade: i.quantidade, quantidade_minima: i.quantidade_minima, mensagem: `Reposição necessária: ${i.nome} tem ${i.quantidade} ${i.unidade} (mínimo ${i.quantidade_minima}).` }));
  res.json({ itens, alertas, mensagem_ia: alertas.length ? `Atenção: ${alertas.length} material(is) no limite ou abaixo do estoque mínimo. Priorize a reposição: ${alertas.map(a => a.nome).join(', ')}.` : 'Estoque de almoxarifado dentro dos níveis mínimos.' });
});
app.post('/api/almoxarifado/salvar', (req, res) => {
  const admin = adminERP(req);
  if (!admin) return res.status(403).json({ sucesso: false, erro: 'Apenas administrador da matriz pode alterar o almoxarifado. Confirme sua senha.' });
  const b = req.body || {}; const nome = textoSite(b.nome, 120); const minimo = Number(b.quantidade_minima); const quantidade = Number(b.quantidade);
  if (!nome || !Number.isFinite(quantidade) || quantidade < 0 || !Number.isFinite(minimo) || minimo < 0) return res.status(400).json({ sucesso: false, erro: 'Informe nome, quantidade e estoque mínimo válidos.' });
  DB.almoxarifado = DB.almoxarifado || [];
  const item = { id: b.id ? Number(b.id) : nextId('almoxarifado'), nome, codigo: textoSite(b.codigo, 60), categoria: textoSite(b.categoria, 80), quantidade, quantidade_minima: minimo, unidade: textoSite(b.unidade, 20) || 'un', atualizado_em: agora() };
  const indice = daEmpresa(req, DB.almoxarifado || []).findIndex(x => x.id === item.id && pertenceEmpresa(req, x));
  if (indice >= 0) DB.almoxarifado[indice] = item; else DB.almoxarifado.push(carimbarEmpresa(req, item));
  saveDB(); res.json({ sucesso: true, item });
});
app.post('/api/almoxarifado/movimentar', (req, res) => {
  if (!adminERP(req)) return res.status(403).json({ sucesso: false, erro: 'Apenas administrador da matriz pode movimentar estoque. Confirme sua senha.' });
  const item = daEmpresa(req, DB.almoxarifado || []).find(x => x.id == req.body.item_id); const qtd = Number(req.body.quantidade);
  if (!item || !Number.isFinite(qtd) || qtd <= 0 || !['entrada','saida'].includes(req.body.tipo)) return res.status(400).json({ sucesso: false, erro: 'Movimentação inválida.' });
  if (req.body.tipo === 'saida' && qtd > Number(item.quantidade)) return res.status(400).json({ sucesso: false, erro: 'Quantidade insuficiente no almoxarifado.' });
  item.quantidade = Number(item.quantidade) + (req.body.tipo === 'entrada' ? qtd : -qtd); item.atualizado_em = agora(); saveDB(); res.json({ sucesso: true, item });
});

app.get('/api/endomarketing', (req, res) => res.status(403).json({ erro: 'Acesso restrito à equipe.' }));
app.post('/api/endomarketing/listar', (req, res) => {
  if (!funcionarioERP(req)) return res.status(401).json({ erro: 'Confirme sua senha para consultar comunicados.' });
  res.json({ comunicados: daEmpresa(req, DB.endomarketing || []).slice().sort((a,b) => String(b.criado_em).localeCompare(String(a.criado_em))) });
});
app.post('/api/endomarketing', (req, res) => {
  const admin = adminERP(req);
  if (!admin) return res.status(403).json({ sucesso: false, erro: 'Apenas administrador da matriz pode publicar comunicados. Confirme sua senha.' });
  const b = req.body || {}; const titulo = textoSite(b.titulo, 120); const mensagem = textoSite(b.mensagem, 1500);
  const tipo = ['informativo','convocacao_curso','comunicado'].includes(b.tipo) ? b.tipo : 'informativo';
  if (!titulo || !mensagem) return res.status(400).json({ sucesso: false, erro: 'Preencha título e mensagem.' });
  DB.endomarketing = DB.endomarketing || [];
  const comunicado = { id: nextId('endomarketing'), titulo, tipo, mensagem, publico: textoSite(b.publico, 80) || 'todos', data_evento: textoSite(b.data_evento, 20), curso_id: Number(b.curso_id) || null, status: 'PUBLICADO', criado_por: admin.nome, criado_em: agora() };
  DB.endomarketing.push(carimbarEmpresa(req, comunicado)); saveDB(); res.json({ sucesso: true, comunicado });
});

// ===== COMUNICADO ÀS FILIAIS (voz/painel, 2026-12-13) =====
// Fluxo seguro: a tela mostra a prévia (título, texto e destinatários) e
// só envia com confirmação explícita (`confirmado: true`) — sem isso,
// nada é gravado. Destinatários são validados aqui contra as filiais que
// o remetente pode ver (matriz/admin total: todas as da empresa; filial:
// a própria + liberadas). Fica registrado quem enviou, quando e para
// quem. Entrega pelo canal existente: aviso no painel da filial (aqui e
// na tela Endomarketing). E-mail/celular NÃO é enviado por esta rota —
// só quando a frente de notificações estiver publicada e ativada pelo
// destinatário; até lá a resposta diz isso com todas as letras.
app.post('/api/comunicados-filiais/enviar', (req, res) => {
  const usuario = req.usuario;
  if (!usuario) return res.status(401).json({ sucesso: false, erro: 'Sessão necessária para enviar comunicado.' });
  const b = req.body || {};
  if (b.confirmado !== true) {
    return res.status(400).json({ sucesso: false, erro: 'Comunicado não enviado: confira a prévia e confirme explicitamente na tela antes de enviar.' });
  }
  const titulo = textoSite(b.titulo, 120);
  const mensagem = textoSite(b.mensagem, 1500);
  if (!titulo || !mensagem) return res.status(400).json({ sucesso: false, erro: 'Preencha título e texto do comunicado.' });
  const visiveis = unidadesVisiveisDoUsuario(usuario);
  const unidadesEmpresa = daEmpresa(req, DB.unidades || []);
  const podeVer = (u) => visiveis === null || visiveis.includes(Number(u.id));
  let destinatarios;
  if (Array.isArray(b.unidade_ids) && b.unidade_ids.length) {
    const ids = [...new Set(b.unidade_ids.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0))];
    destinatarios = ids.map(id => unidadesEmpresa.find(u => Number(u.id) === id));
    if (destinatarios.some(u => !u || !podeVer(u))) {
      return res.status(403).json({ sucesso: false, erro: 'Comunicado não enviado: há filial destinatária que você não pode ver.' });
    }
  } else {
    destinatarios = unidadesEmpresa.filter(u => podeVer(u) && String(u.tipo || '').toLowerCase() !== 'matriz');
    if (!destinatarios.length) destinatarios = unidadesEmpresa.filter(podeVer);
  }
  if (!destinatarios.length) {
    return res.status(400).json({ sucesso: false, erro: 'Comunicado não enviado: nenhuma filial destinatária entre as que você pode ver.' });
  }
  DB.endomarketing = DB.endomarketing || [];
  const comunicado = {
    id: nextId('endomarketing'), titulo, tipo: 'comunicado_filial', mensagem,
    publico: destinatarios.map(u => u.nome || ('Unidade ' + u.id)).join('; ').slice(0, 500),
    data_evento: '', curso_id: null, status: 'PUBLICADO',
    destinatarios: destinatarios.map(u => ({ unidade_id: Number(u.id), nome: u.nome || ('Unidade ' + u.id), cidade: u.cidade || '' })),
    enviado_por: { id: usuario.id || null, nome: usuario.nome || '', matricula: usuario.matricula || '', unidade_id: usuario.unidade_id || null },
    criado_por: usuario.nome || '', criado_em: agora(),
    origem: b.origem === 'voz' ? 'voz' : 'painel', canal: 'painel',
    auditoria: { acao: 'comunicado_filiais_enviado', em: agora(), por: usuario.nome || '', matricula: usuario.matricula || '', para_unidades: destinatarios.map(u => Number(u.id)) }
  };
  DB.endomarketing.push(carimbarEmpresa(req, comunicado));
  saveDB();
  res.json({
    sucesso: true, comunicado,
    entrega: { canal: 'painel', notificacao_externa: 'nao_enviada', motivo: 'E-mail/celular só com a frente de notificações publicada e ativada pelo destinatário; por enquanto o aviso fica no painel da filial.' }
  });
});

// Caixa de entrada do painel: comunicados destinados à unidade do
// funcionário (matriz/admin total e o remetente veem também os enviados).
app.get('/api/comunicados-filiais', (req, res) => {
  const usuario = req.usuario;
  if (!usuario) return res.status(401).json({ sucesso: false, erro: 'Sessão necessária.' });
  const veTodas = podeVerTodasFiliais(usuario);
  const minhaUnidade = Number(usuario.unidade_id);
  const lista = daEmpresa(req, DB.endomarketing || [])
    .filter(c => c.tipo === 'comunicado_filial')
    .filter(c => veTodas
      || (c.enviado_por && String(c.enviado_por.id) === String(usuario.id))
      || (Array.isArray(c.destinatarios) && c.destinatarios.some(d => Number(d.unidade_id) === minhaUnidade)))
    .slice().sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))
    .slice(0, 50);
  res.json({ sucesso: true, comunicados: lista });
});

app.get('/api/viagens', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('viagens')
      .select('*')
      .eq('empresa_id', empresaIdDe(req))
      .order('data_saida', { ascending: false });
    if (error) throw error;
    res.json({ sucesso: true, dados: (data || []).map(v => ({ ...v, funcionarios: funcionarioResumo(req, v.funcionario_id) })) });
  } catch (erro) {
    console.error('Erro ao listar viagens:', erro && erro.message);
    res.status(400).json({ sucesso: false, erro: 'Não foi possível listar as viagens.' });
  }
});

app.post('/api/viagens', async (req, res) => {
  try {
    const { data, error } = await supabase.from('viagens').insert({ ...corpoSemChaves(req.body), empresa_id: empresaIdDe(req) }).select();
    if (error) throw error;
    res.json({ sucesso: true, dados: data[0] });
  } catch (erro) {
    console.error('Erro ao salvar viagem:', erro && erro.message);
    res.status(400).json({ sucesso: false, erro: 'Não foi possível salvar a viagem. Confira os dados e tente novamente.' });
  }
});

// ==========================================
// 🔧 SUPORTE TÉCNICO
// ==========================================

// Isolamento: chamado de suporte é da empresa da sessão. A tabela
// suporte_chamados ficou fora da sql/22 e não tinha empresa_id — a
// sql/27 adiciona a coluna. Na janela deploy -> migração, estas rotas
// respondem 503 pedindo a sql/27 em vez de listar/fechar chamado de
// outra empresa sem filtro (e ligam sozinhas depois da migração, sem
// restart). As chamadas de suporte remoto do painel são outra rota
// (/api/suporte/chamadas, já escopada) e não mudam.
const ERRO_SUPORTE_MIGRACAO = 'Chamados de suporte ainda não ativados neste servidor: rode a migração sql/27-suporte-empresa.sql no Supabase.';
function suporteSemMigracao(res, erro) {
  if (!erroSemColunaEmpresa(erro)) return false;
  res.status(503).json({ sucesso: false, erro: ERRO_SUPORTE_MIGRACAO });
  return true;
}
// Colunas reais da tabela (sql/02 + sql/27). solicitante_id e
// responsavel_id são text SEM chave estrangeira: join PostgREST
// (solicitante: solicitante_id (nome)) nunca funcionou contra o
// Supabase real — respondia 400 "Could not find a relationship".
// O nome é resolvido em memória, só entre funcionários da empresa
// da sessão. O campo do chamado é `assunto` (não `titulo`); `titulo`
// é aceito na entrada e devolvido como apelido por compatibilidade.
const COLUNAS_SUPORTE = 'id, empresa_id, unidade_id, protocolo, solicitante_id, responsavel_id, assunto, descricao, categoria, prioridade, status, solucao_aplicada, data_resolucao, created_at';
function nomeFuncionarioSuporte(req, referencia) {
  if (referencia === null || referencia === undefined || referencia === '') return null;
  const ref = String(referencia);
  const f = daEmpresa(req, DB.funcionarios || []).find(x => String(x.matricula) === ref || String(x.id) === ref);
  return f ? { nome: f.nome || null } : null;
}
function enriquecerChamadoSuporte(req, chamado) {
  if (!chamado || typeof chamado !== 'object') return chamado;
  return {
    ...chamado,
    titulo: chamado.assunto ?? null,
    solicitante: nomeFuncionarioSuporte(req, chamado.solicitante_id),
    responsavel: nomeFuncionarioSuporte(req, chamado.responsavel_id)
  };
}

app.get('/api/suporte', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('suporte_chamados')
      .select(COLUNAS_SUPORTE)
      .eq('empresa_id', empresaIdDe(req))
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ sucesso: true, dados: (data || []).map(c => enriquecerChamadoSuporte(req, c)) });
  } catch (erro) {
    if (suporteSemMigracao(res, erro)) return;
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

app.post('/api/suporte', async (req, res) => {
  try {
    const corpo = req.body || {};
    // Só colunas reais entram: campo desconhecido (ex.: titulo sem
    // mapeamento) derrubaria o insert com erro de schema cache.
    const registro = { protocolo: `SUP-${Date.now().toString().slice(-8)}`, empresa_id: empresaIdDe(req) };
    const assunto = corpo.assunto ?? corpo.titulo;
    if (assunto !== undefined) registro.assunto = assunto;
    for (const campo of ['descricao', 'categoria', 'prioridade', 'status', 'responsavel_id']) {
      if (corpo[campo] !== undefined && corpo[campo] !== null && corpo[campo] !== '') registro[campo] = String(corpo[campo]);
    }
    if (corpo.unidade_id !== undefined && corpo.unidade_id !== null && corpo.unidade_id !== '') {
      const unidadeId = Number(corpo.unidade_id);
      if (Number.isFinite(unidadeId)) registro.unidade_id = unidadeId;
    }
    const solicitante = corpo.solicitante_id ?? (req.usuario && (req.usuario.matricula || req.usuario.id));
    if (solicitante !== undefined && solicitante !== null && solicitante !== '') registro.solicitante_id = String(solicitante);
    const { data, error } = await supabase
      .from('suporte_chamados')
      .insert(registro)
      .select(COLUNAS_SUPORTE);
    if (error) throw error;
    res.json({ sucesso: true, dados: enriquecerChamadoSuporte(req, data[0]) });
  } catch (erro) {
    if (suporteSemMigracao(res, erro)) return;
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

app.put('/api/suporte/:id/fechar', async (req, res) => {
  try {
    const { id } = req.params;
    const corpo = req.body || {};
    const solucao_aplicada = corpo.solucao_aplicada ?? corpo.solucao ?? null;

    const { data, error } = await supabase
      .from('suporte_chamados')
      .update({
        status: 'resolvido',
        solucao_aplicada,
        data_resolucao: new Date().toISOString()
      })
      .eq('id', id)
      .eq('empresa_id', empresaIdDe(req))
      .select(COLUNAS_SUPORTE);

    if (error) throw error;
    // Chamado de outra empresa (ou inexistente): nada foi alterado e a
    // existência não vaza.
    if (!data || !data.length) return res.status(404).json({ sucesso: false, erro: 'Chamado não encontrado.' });
    res.json({ sucesso: true, dados: enriquecerChamadoSuporte(req, data[0]) });
  } catch (erro) {
    if (suporteSemMigracao(res, erro)) return;
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// ==========================================
// 📜 LGPD / ACEITE
// ==========================================

// Registrar aceite
app.post('/api/lgpd/aceitar', async (req, res) => {
  try {
    const { entidade_tipo, entidade_id, canal, ip } = req.body;
    
    // Vence em 6 meses
    const proximo_vencimento = new Date();
    proximo_vencimento.setMonth(proximo_vencimento.getMonth() + 6);

    const { error } = await supabase
      .from('lgpd_termos')
      .insert({
        empresa_id: empresaIdDe(req),
        entidade_tipo,
        entidade_id,
        aceitou: true,
        canal,
        ip_aceite: ip,
        proximo_vencimento
      });

    if (error) throw error;

    // Atualiza funcionário
    if (entidade_tipo === 'funcionario') {
      await supabase.from('funcionarios').update({
        ultimo_aceite_lgpd: new Date(),
        proximo_vencimento_lgpd: proximo_vencimento
      }).eq('id', entidade_id).eq('empresa_id', empresaIdDe(req));
    }

    res.json({ sucesso: true, proximo_vencimento });
  } catch (erro) {
    res.status(400).json({ sucesso: false, erro: erro.message });
  }
});

// Verificar se precisa aceitar
app.get('/api/lgpd/verificar/:tipo/:id', async (req, res) => {
  try {
    const { tipo, id } = req.params;
    const hoje = new Date();

    const { data, error } = await supabase
      .from('lgpd_termos')
      .select('proximo_vencimento, aceitou, data_aceite')
      .eq('entidade_tipo', tipo)
      .eq('entidade_id', id)
      .eq('empresa_id', empresaIdDe(req))
      .order('data_aceite', { ascending: false })
      .limit(1)
      .single();

    if (error) throw error;

    const precisa_aceitar = !data?.aceitou || new Date(data.proximo_vencimento) < hoje;

    res.json({ 
      sucesso: true, 
      precisa_aceitar,
      proximo_vencimento: data?.proximo_vencimento
    });
  } catch (erro) {
    // Sem registro → precisa aceitar
    res.json({ sucesso: true, precisa_aceitar: true });
  }
});

// ========== ROTAS PARA LOJA COM LOGIN DE CLIENTE - COLE NO server-supabase.js ==========

// 1. CADASTRO COM VERIFICAÇÃO DE DUPLICIDADE NOME+EMAIL/TELEFONE
app.post('/api/site/cliente/cadastro', async (req,res)=>{
  try{
    const empresaId = empresaIdDe(req);
    const {nome, telefone, email, senha} = req.body;
    if(!nome||!telefone||!email||!senha) return res.status(400).json({sucesso:false, erro:'Preencha nome, telefone, e-mail e senha'});
    const emailNorm = String(email).toLowerCase();
    if(!USAR_SUPABASE){
      if(!DB.site_clientes) DB.site_clientes = [];
      const existe = daEmpresa(req, DB.site_clientes || []).find(c => String(c.telefone)===String(telefone) || String(c.email).toLowerCase()===emailNorm);
      if(existe) return res.json({sucesso:false, ja_existe:true, erro:'Já existe cadastro com este telefone ou e-mail. Faça login.'});
      const novo = {id:Date.now(), nome, telefone, email:emailNorm, senha, origem:'site', created_at:new Date().toISOString()};
      DB.site_clientes.push(carimbarEmpresa(req, novo)); saveDB();
      return res.json({sucesso:true, cliente:novo});
    }
    // Verifica se já existe por telefone ou email
    const {data:existe} = await supabase.from('site_clientes').select('id, nome, email, telefone').eq('empresa_id', empresaId).or(`telefone.eq.${telefone},email.eq.${email}`).limit(1);
    if(existe && existe.length>0){
      return res.json({sucesso:false, ja_existe:true, erro:'Já existe cadastro com este telefone ou e-mail. Faça login.'});
    }
    // Verifica nome + email igual (mesmo nome e mesmo email)
    const {data:existeNomeEmail} = await supabase.from('site_clientes').select('id').eq('empresa_id', empresaId).eq('nome', nome).eq('email', email).limit(1);
    if(existeNomeEmail && existeNomeEmail.length>0){
      return res.json({sucesso:false, ja_existe:true, erro:'Já existe cadastro com mesmo nome e e-mail.'});
    }

    const {data, error} = await supabase.from('site_clientes').insert({nome, telefone, email: email.toLowerCase(), senha, origem:'site', empresa_id: empresaId}).select().single();
    if(error) throw error;
    
    res.json({sucesso:true, cliente:data});
  }catch(e){
    console.error('cadastro cliente', e);
    res.status(500).json({sucesso:false, erro:e.message});
  }
});

// 2. LOGIN CLIENTE
app.post('/api/site/cliente/login', async (req,res)=>{
  try{
    const empresaId = empresaIdDe(req);
    const {identificador, senha} = req.body;
    if(!identificador||!senha) return res.status(400).json({sucesso:false, erro:'Informe telefone/e-mail e senha'});
    if(!USAR_SUPABASE){
      const lista = daEmpresa(req, DB.site_clientes || []);
      const cli = lista.find(c => (String(c.telefone)===String(identificador) || String(c.email).toLowerCase()===String(identificador).toLowerCase()) && String(c.senha)===String(senha));
      if(!cli) return res.status(401).json({sucesso:false, erro:'Telefone/e-mail ou senha incorretos'});
      return res.json({sucesso:true, cliente:cli});
    }
    const idLower = identificador.toLowerCase();
    const {data, error} = await supabase.from('site_clientes').select('*').eq('empresa_id', empresaId).or(`telefone.eq.${identificador},email.eq.${idLower}`).eq('senha', senha).limit(1).single();
    if(error||!data) return res.status(401).json({sucesso:false, erro:'Telefone/e-mail ou senha incorretos'});
    
    res.json({sucesso:true, cliente:data});
  }catch(e){
    res.status(500).json({sucesso:false, erro:e.message});
  }
});


// ========== SERVER-SUPABASE.JS - ROTAS COMPLETAS LOJA ONLINE ==========
// Cole tudo isso no seu server-supabase.js ANTES do app.listen

// ==================== CLIENTES DO SITE (site_clientes) ====================

// EDITAR CLIENTE (usado no ERP)
app.post('/api/site/cliente/editar', async (req,res)=>{
  try{
    const {id, nome, telefone, email, senha} = req.body;
    if(!id) return res.status(400).json({sucesso:false, erro:'ID obrigatório'});
    
    const update = {};
    if(nome) update.nome = nome;
    if(telefone) update.telefone = telefone;
    if(email) update.email = email.toLowerCase();
    if(senha) update.senha = senha;
    
    const {data, error} = await supabase.from('site_clientes').update(update).eq('id', id).eq('empresa_id', empresaIdDe(req)).select().single();
    if(error) throw error;
    
    res.json({sucesso:true, cliente:data});
  }catch(e){
    res.status(500).json({sucesso:false, erro:e.message});
  }
});

// EXCLUIR CLIENTE (usado no ERP)
app.post('/api/site/cliente/excluir', async (req,res)=>{
  try{
    const {id} = req.body;
    if(!id) return res.status(400).json({sucesso:false, erro:'ID obrigatório'});
    
    const {error} = await supabase.from('site_clientes').delete().eq('id', id).eq('empresa_id', empresaIdDe(req));
    if(error) throw error;
    
    res.json({sucesso:true});
  }catch(e){
    res.status(500).json({sucesso:false, erro:e.message});
  }
});

// LISTAR CLIENTES (para ERP e para validação)
app.get('/api/site/clientes', async (req,res)=>{
  try{
    if(!USAR_SUPABASE){
      let lista = [...daEmpresa(req, DB.site_clientes || [])].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
      const b = req.query.busca;
      if(b) lista = lista.filter(c => [c.nome,c.telefone,c.email].some(v => String(v||'').toLowerCase().includes(String(b).toLowerCase())));
      if(req.query.data) lista = lista.filter(c => dataSP(c.created_at) === String(req.query.data));
      return res.json({clientes: lista.slice(0, 500)});
    }
    let q = supabase.from('site_clientes').select('*').eq('empresa_id', empresaIdDe(req)).order('created_at',{ascending:false}).limit(500);
    if(req.query.busca){
      const b = req.query.busca;
      q = q.or(`nome.ilike.%${b}%,telefone.ilike.%${b}%,email.ilike.%${b}%`);
    }
    if(req.query.data){
      q = q.gte('created_at', req.query.data).lt('created_at', req.query.data+'T23:59:59');
    }
    const {data, error} = await q;
    if(error) throw error;
    res.json({clientes:data||[]});
  }catch(e){ 
    res.status(500).json({erro:e.message}); 
  }
});

// ==================== PRODUTOS DO SITE ====================


app.get('/api/site/pedidos', async (req,res)=>{
  try{
    if(!USAR_SUPABASE){
      const lista = [...daEmpresa(req, DB.site_pedidos || [])].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
      return res.json({pedidos: lista.slice(0,100)});
    }
    const {data, error} = await supabase.from('site_pedidos').select('*').eq('empresa_id', empresaIdDe(req)).order('created_at',{ascending:false}).limit(100);
    if(error) throw error;
    res.json({pedidos:data||[]});
  }catch(e){
    res.status(500).json({erro:e.message});
  }
});

// ==================== STATS E ACESSOS ====================

app.get('/api/site/stats', async (req,res)=>{
  try{
    if(!USAR_SUPABASE){
      const hojeSP = hoje();
      const cli = daEmpresa(req, DB.site_clientes || []), ped = daEmpresa(req, DB.site_pedidos || []), ac = daEmpresa(req, DB.site_acessos || []);
      const dia = x => dataSP(x?.created_at) === hojeSP;
      const porData = {};
      cli.forEach(c=>{const d=dataSP(c.created_at); if(d) porData[d]=(porData[d]||0)+1;});
      return res.json({acessos_hoje: ac.filter(dia).length, clientes_hoje: cli.filter(dia).length, total_clientes: cli.length, pedidos_hoje: ped.filter(dia).length, por_data: Object.entries(porData).sort().map(([data,qtd])=>({data,qtd}))});
    }
    const hojeSP = inicioHojeSPISO();
    const {count:a}=await supabase.from('site_acessos').select('*',{count:'exact',head:true}).eq('empresa_id', empresaIdDe(req)).gte('created_at', hojeSP);
    const {count:c}=await supabase.from('site_clientes').select('*',{count:'exact',head:true}).eq('empresa_id', empresaIdDe(req)).gte('created_at', hojeSP);
    const {count:t}=await supabase.from('site_clientes').select('*',{count:'exact',head:true}).eq('empresa_id', empresaIdDe(req));
    const {data:por_data}=await supabase.rpc('clientes_por_data'); // multinegócio: RPC ainda soma todas as empresas (ajustar a função SQL em fase posterior)
    const {count:p}=await supabase.from('site_pedidos').select('*',{count:'exact',head:true}).eq('empresa_id', empresaIdDe(req)).gte('created_at', hojeSP);
    res.json({acessos_hoje:a||0, clientes_hoje:c||0, total_clientes:t||0, pedidos_hoje:p||0, por_data:por_data||[]});
  }catch(e){
    res.json({acessos_hoje:0, clientes_hoje:0, total_clientes:0, pedidos_hoje:0, por_data:[], erro:e.message});
  }
});

app.post('/api/site/acesso', async (req,res)=>{
  try{
    const empresaId = empresaIdDe(req);
    if(!USAR_SUPABASE){
      if(!DB.site_acessos) DB.site_acessos = [];
      DB.site_acessos.push(carimbarEmpresa(req, {id:Date.now(), pagina:req.body.pagina, referrer:req.body.referrer, user_agent:req.headers['user-agent'], created_at:new Date().toISOString()}));
      saveDB();
      return res.json({sucesso:true});
    }
    await supabase.from('site_acessos').insert({pagina:req.body.pagina, referrer:req.body.referrer, user_agent:req.headers['user-agent'], ip:req.ip, empresa_id: empresaId});
    res.json({sucesso:true});
  }catch(e){
    res.json({sucesso:true});
  }
});

// ==================== COMPATIBILIDADE COM ROTAS ANTIGAS ====================

// Rota antiga que o site.html antigo usava
app.post('/api/site/cliente', async (req,res)=>{
  // Redireciona para cadastro
  req.body.senha = req.body.senha || '1234'; // senha padrão se não veio
  // Chama mesma lógica de cadastro mas sem erro de duplicidade para compatibilidade
  try{
    const empresaId = empresaIdDe(req);
    const {nome, telefone, email} = req.body;
    if(!telefone) return res.json({sucesso:true});
    if(!USAR_SUPABASE){
      if(!DB.site_clientes) DB.site_clientes = [];
      const existeLocal = daEmpresa(req, DB.site_clientes || []).find(c => String(c.telefone)===String(telefone));
      if(existeLocal) return res.json({sucesso:true, ja_existe:true});
      const novoLocal = {id:Date.now(), nome, telefone, email: email?.toLowerCase(), senha:req.body.senha, origem:'site', created_at:new Date().toISOString()};
      DB.site_clientes.push(carimbarEmpresa(req, novoLocal)); saveDB();
      return res.json({sucesso:true, cliente:novoLocal});
    }
    const {data:existe} = await supabase.from('site_clientes').select('id').eq('empresa_id', empresaId).eq('telefone', telefone).limit(1);
    if(existe && existe.length>0){
      return res.json({sucesso:true, ja_existe:true});
    }

    const {data, error} = await supabase.from('site_clientes').insert({nome, telefone, email: email?.toLowerCase(), origem:'site', empresa_id: empresaId}).select().single();
    if(error) throw error;
    res.json({sucesso:true, cliente:data});
  }catch(e){
    res.json({sucesso:true}); // não quebra o site mesmo se falhar
  }
});

  // ===== 404 e TRATAMENTO DE ERRO (nunca devolve stack trace) =====
  app.use('/api', (req, res) => res.status(404).json({ sucesso: false, erro: 'Rota não encontrada.' }));
  app.use((req, res) => {
    if (req.method === 'GET' || req.method === 'HEAD') return res.status(404).type('text/plain').send('Página não encontrada.');
    return res.status(404).json({ sucesso: false, erro: 'Rota não encontrada.' });
  });
  app.use((err, req, res, next) => {
    const status = Number(err && (err.status || err.statusCode)) || 500;
    console.error('[ERRO]', req.method, req.originalUrl, '-', (err && err.message) || err);
    if (res.headersSent) return next(err);
    const mensagem = status >= 500
      ? 'Erro interno do servidor. Tente novamente ou contate o suporte.'
      : (status === 413 ? 'Conteúdo enviado é muito grande.' : 'Requisição inválida.');
    return res.status(status).json({ sucesso: false, erro: mensagem });
  });

})();

// Multinegócio (fase 1): acessor mínimo para middleware/auth.js conferir a
// unidade do header contra a empresa da sessão (o servidor não exportava nada).
module.exports = { usuarioPorToken, obterDB: () => DB, EMPRESA_PADRAO, empresaIdDe, daEmpresa, pertenceEmpresa };
