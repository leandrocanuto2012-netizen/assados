'use strict';
/**
 * Contador de visitas às páginas públicas do LcA-ERP — simples e privado.
 *
 * O que é registrado (e só isso): data/hora, página normalizada, origem
 * resumida (só o domínio do referer, ou "direto"/"interno") e dispositivo
 * resumido (mobile/desktop/outro). NÃO guarda IP (nem hash dele no estado),
 * NÃO guarda user-agent completo, NÃO usa cookie de rastreio e NÃO liga a
 * visita a nenhum usuário logado. O hash usado no servidor para não contar
 * duas vezes o salto de redirect (ex.: / -> /erp.html) vive só em memória,
 * por segundos, e nunca é persistido.
 *
 * Excluídos: métodos que não são GET (HEAD de uptime não conta), /api/*,
 * /health, assets (.js/.css/imagens/fontes...) e bots óbvios pelo
 * user-agent (bot/crawler/headless/curl/wget/monitores/previews...).
 * User-agent vazio também não conta (navegador de verdade sempre manda).
 *
 * Estado: JSON em configuracoes_sistema (chave visitas_publicas, empresa 1
 * = plataforma), com teto de registros (os mais recentes). Sem SQL novo.
 * Agregação em America/Sao_Paulo: hoje / últimos 7 dias / últimos 30 dias
 * (dias de calendário, incluindo hoje), por página/origem/dispositivo
 * (30 dias), série dos últimos 14 dias e últimos acessos (agregados, sem
 * nenhum dado pessoal).
 */

const CAP_PADRAO = 5000;
const FUSO = 'America/Sao_Paulo';

const RE_BOT = /bot|crawler|crawl|spider|slurp|headless|curl|wget|python-requests|python-urllib|go-http-client|java\/|okhttp|axios|node-fetch|undici|uptime|pingdom|statuscake|uptimerobot|monitor|scanner|semrush|ahrefs|mj12|dotbot|facebookexternalhit|whatsapp|telegrambot|slackbot|discordbot|twitterbot|linkedinbot|preview|phantom|selenium|puppeteer|playwright|lighthouse|gtmetrix|pagespeed|bingpreview|yandex|baidu|duckduck|applebot|petalbot|bytespider|gptbot|claudebot|ccbot|archive\.org/i;

function ehBot(userAgent) {
  const ua = String(userAgent || '').trim();
  if (!ua) return true; // sem UA não é navegador: não conta
  return RE_BOT.test(ua);
}

function dispositivoDe(userAgent) {
  const ua = String(userAgent || '');
  if (/ipad|tablet|playbook|silk/i.test(ua)) return 'outro';
  if (/mobi|android|iphone|ipod|windows phone|blackberry/i.test(ua)) return 'mobile';
  if (/windows nt|macintosh|mac os x|x11|linux|cros/i.test(ua)) return 'desktop';
  return 'outro';
}

function slugSeguro(valor) {
  let s = String(valor == null ? '' : valor);
  try { s = decodeURIComponent(s); } catch (e) { /* mantém cru */ }
  s = s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 40);
}

// Origem resumida: só o hostname do referer (sem caminho/query, que podem
// carregar dado pessoal). Mesmo host = "interno"; sem referer = "direto".
function origemDe(referer, hostProprio) {
  const ref = String(referer || '').trim();
  if (!ref) return 'direto';
  let host = '';
  try { host = new URL(ref).hostname.toLowerCase(); } catch (e) { return 'direto'; }
  if (!host || !/^[a-z0-9.-]+$/.test(host) || host.indexOf('..') >= 0) return 'direto';
  host = host.replace(/^www\./, '').slice(0, 80);
  const proprio = String(hostProprio || '').toLowerCase().split(':')[0].replace(/^www\./, '');
  if (proprio && host === proprio) return 'interno';
  return host;
}

/**
 * Classifica uma requisição. Devolve null quando não conta, ou
 * { pagina, grupo, origem, dispositivo }. `grupo` junta os saltos de
 * redirect da mesma visita (/, /erp e /erp.html são o mesmo grupo) para
 * o servidor deduplicar em memória por alguns segundos.
 */
function classificar({ metodo, caminho, queryLoja, userAgent, referer, host } = {}) {
  if (String(metodo || 'GET').toUpperCase() !== 'GET') return null;
  let p = String(caminho || '').split('?')[0].toLowerCase();
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1) p = p.replace(/\/$/, '');
  if (!p) p = '/';
  // API, health/uptime e assets nunca contam.
  if (p.startsWith('/api/') || p === '/api' || p === '/health' || p === '/healthz') return null;
  if (/\.(js|css|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|map|json|xml|txt|webmanifest|mp4|mp3|pdf)$/.test(p)) return null;
  if (ehBot(userAgent)) return null;

  let pagina = null;
  let grupo = null;
  if (p === '/' || p === '/erp' || p === '/erp.html') {
    pagina = p === '/' ? '/' : '/erp';
    grupo = 'erp';
  } else if (p === '/loja' || p === '/site') {
    pagina = '/loja'; grupo = 'loja';
  } else if (p === '/site.html') {
    const slug = slugSeguro(queryLoja);
    pagina = slug ? '/loja/' + slug : '/loja';
    grupo = 'loja:' + (slug || 'principal');
  } else if (p.startsWith('/loja/') || p.startsWith('/site/')) {
    const slug = slugSeguro(p.split('/')[2]);
    if (!slug) return null;
    pagina = '/loja/' + slug; grupo = 'loja:' + slug;
  } else if (p === '/login' || p === '/login.html') {
    pagina = '/login'; grupo = 'login';
  } else if (p === '/criar-conta' || p === '/criar-conta.html') {
    pagina = '/criar-conta'; grupo = 'criar-conta';
  } else if (p === '/vagas' || p === '/vagas.html') {
    pagina = '/vagas'; grupo = 'vagas';
  } else if (p.startsWith('/vagas/')) {
    const slug = slugSeguro(p.split('/')[2]);
    if (!slug) return null;
    pagina = '/vagas/' + slug; grupo = 'vagas:' + slug;
  } else if (p === '/candidato' || p === '/candidato.html') {
    pagina = '/candidato'; grupo = 'candidato'; // token fica na query: nunca registrado
  } else if (p.startsWith('/teste/') || p === '/teste-candidato' || p === '/teste-candidato.html') {
    pagina = '/teste-candidato'; grupo = 'teste-candidato'; // idem: token fora
  } else if (p === '/solicitar-senha' || p === '/solicitar-senha.html') {
    pagina = '/solicitar-senha'; grupo = 'solicitar-senha';
  } else if (p === '/termo-adesao' || p === '/termo-adesao.html') {
    pagina = '/termo-adesao'; grupo = 'termo-adesao';
  } else {
    return null; // painel, telas internas e qualquer outra rota: fora
  }
  return { pagina, grupo, origem: origemDe(referer, host), dispositivo: dispositivoDe(userAgent) };
}

function estadoVazio() {
  return { v: 1, registros: [], atualizado_em: null };
}

function registroValido(r) {
  return !!r && typeof r === 'object'
    && typeof r.em === 'string' && Number.isFinite(Date.parse(r.em))
    && typeof r.pagina === 'string' && r.pagina.startsWith('/') && r.pagina.length <= 80
    && typeof r.origem === 'string' && r.origem.length <= 80
    && ['mobile', 'desktop', 'outro'].includes(r.dispositivo);
}

// Aceita o JSON salvo (ou lixo) e devolve estado íntegro e limitado.
// Só os 4 campos conhecidos sobrevivem — qualquer dado extra gravado por
// engano (IP, UA...) é descartado aqui e some na próxima gravação.
function normalizarEstado(bruto, cap) {
  const limite = Math.max(1, Number(cap) || CAP_PADRAO);
  let v = bruto;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
  if (!v || typeof v !== 'object' || !Array.isArray(v.registros)) return estadoVazio();
  const registros = v.registros.filter(registroValido).map(r => ({
    em: r.em, pagina: r.pagina, origem: r.origem, dispositivo: r.dispositivo
  }));
  return {
    v: 1,
    registros: registros.slice(-limite),
    atualizado_em: typeof v.atualizado_em === 'string' ? v.atualizado_em : null
  };
}

function registrar(estado, visita, agoraIso, cap) {
  const limite = Math.max(1, Number(cap) || CAP_PADRAO);
  const base = normalizarEstado(estado, limite);
  const registro = {
    em: String(agoraIso || new Date().toISOString()),
    pagina: String((visita && visita.pagina) || ''),
    origem: String((visita && visita.origem) || 'direto'),
    dispositivo: ['mobile', 'desktop', 'outro'].includes(visita && visita.dispositivo) ? visita.dispositivo : 'outro'
  };
  if (!registroValido(registro)) return base;
  base.registros.push(registro);
  if (base.registros.length > limite) base.registros = base.registros.slice(-limite);
  base.atualizado_em = registro.em;
  return base;
}

const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
function diaSP(isoOuData) {
  const d = isoOuData instanceof Date ? isoOuData : new Date(isoOuData);
  if (!Number.isFinite(d.getTime())) return null;
  return fmtDia.format(d); // YYYY-MM-DD em America/Sao_Paulo
}
function somarDias(dia, deslocamento) {
  const [a, m, d] = String(dia).split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + deslocamento));
  return dt.toISOString().slice(0, 10);
}

function contarPor(registros, campo) {
  const mapa = new Map();
  for (const r of registros) mapa.set(r[campo], (mapa.get(r[campo]) || 0) + 1);
  return [...mapa.entries()]
    .map(([valor, total]) => ({ valor, total }))
    .sort((a, b) => b.total - a.total || String(a.valor).localeCompare(String(b.valor)));
}

/**
 * Agregação para o painel. Janelas por dia de calendário em
 * America/Sao_Paulo, incluindo hoje. `agora` injetável para teste.
 */
function resumir(estado, agora) {
  const base = normalizarEstado(estado);
  const hoje = diaSP(agora || new Date());
  const inicio7 = somarDias(hoje, -6);
  const inicio30 = somarDias(hoje, -29);
  const comDia = base.registros.map(r => ({ ...r, dia: diaSP(r.em) })).filter(r => r.dia);
  const deHoje = comDia.filter(r => r.dia === hoje);
  const de7 = comDia.filter(r => r.dia >= inicio7 && r.dia <= hoje);
  const de30 = comDia.filter(r => r.dia >= inicio30 && r.dia <= hoje);
  const serie14 = [];
  for (let i = 13; i >= 0; i--) {
    const dia = somarDias(hoje, -i);
    serie14.push({ dia, total: comDia.filter(r => r.dia === dia).length });
  }
  return {
    hoje: deHoje.length,
    ultimos_7_dias: de7.length,
    ultimos_30_dias: de30.length,
    por_pagina_30d: contarPor(de30, 'pagina'),
    por_origem_30d: contarPor(de30, 'origem'),
    por_dispositivo_30d: contarPor(de30, 'dispositivo'),
    serie_14_dias: serie14,
    ultimos_acessos: comDia.slice().sort((a, b) => String(b.em).localeCompare(String(a.em))).slice(0, 30).map(r => ({
      em: r.em, pagina: r.pagina, origem: r.origem, dispositivo: r.dispositivo
    })),
    total_registros: base.registros.length,
    limite_registros: CAP_PADRAO,
    desde: base.registros.length ? base.registros[0].em : null,
    atualizado_em: base.atualizado_em,
    fuso: FUSO
  };
}

module.exports = {
  CAP_PADRAO, FUSO, ehBot, dispositivoDe, origemDe, slugSeguro,
  classificar, estadoVazio, normalizarEstado, registrar, resumir, diaSP, somarDias
};
