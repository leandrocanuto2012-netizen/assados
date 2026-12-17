'use strict';
/* Painel de operação da Segurança Corporativa (decisão do dono 17/12):
   empresa de monitoramento de verdade — unidades online/offline/sem
   comunicação derivadas do último contato (heartbeat), disparos do
   dia, pânicos abertos e enlace das bases com a central. Tudo
   calculado dos dados reais; sem dado = zero/vazio honesto, nunca
   número inventado. */
const JANELA_ONLINE_MS = 30 * 60 * 1000; // heartbeat nos últimos 30 min = online

function parseDataSeg(v) {
  if (!v) return null;
  const s = String(v).trim();
  let t = Date.parse(s);
  if (!Number.isNaN(t)) return t;
  // formato pt-BR gravado por telas antigas: 17/12/2026, 18:20:00
  const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})[ ,]+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    t = Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || '00'}-03:00`);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}
function mesmoDiaSP(t, agoraMs) {
  if (t == null) return false;
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
  return fmt.format(new Date(t)) === fmt.format(new Date(agoraMs));
}
/* Estado de comunicação de uma unidade/base: online (contato recente),
   offline (já comunicou, mas passou da janela ou status offline),
   sem_comunicacao (nunca registrou contato). */
function estadoComunicacao(registro, agoraMs, equipamentosDaUnidade) {
  const status = String((registro && registro.status) || '').toLowerCase();
  if (/desligad|inativ/.test(status)) return 'offline';
  let ultimo = parseDataSeg(registro && registro.ultima_comunicacao);
  for (const e of equipamentosDaUnidade || []) {
    const t = parseDataSeg(e.ultima_comunicacao);
    if (t != null && (ultimo == null || t > ultimo)) ultimo = t;
  }
  if (ultimo != null) return (agoraMs - ultimo <= JANELA_ONLINE_MS) ? 'online' : 'offline';
  if (/online/.test(status)) return 'online';
  if (/offline|falh/.test(status)) return 'offline';
  return 'sem_comunicacao';
}
function painelOperacaoSeg(dados, agoraMs) {
  const d = dados || {};
  const agora = Number.isFinite(agoraMs) ? agoraMs : Date.now();
  const unidades = Array.isArray(d.unidades) ? d.unidades : [];
  const bases = Array.isArray(d.bases) ? d.bases : [];
  const equipamentos = Array.isArray(d.equipamentos) ? d.equipamentos : [];
  const panicos = Array.isArray(d.panicos) ? d.panicos : [];
  const disparos = Array.isArray(d.disparos) ? d.disparos : [];
  const estado = { online: 0, offline: 0, sem_comunicacao: 0 };
  const unidadesDetalhe = unidades.map(u => {
    const eqs = equipamentos.filter(e => String(e.unidade || '') === String(u.nome || ''));
    const est = estadoComunicacao(u, agora, eqs);
    estado[est]++;
    return { id: u.id, nome: u.nome || 'Unidade', cliente: u.cliente || '', base: u.base || '',
      vigilante: u.vigilante || '', escala: u.escala || '',
      ultima_comunicacao: u.ultima_comunicacao || '', comunicacao: est };
  });
  let basesOk = 0, basesFalho = 0, basesSem = 0;
  for (const b of bases) {
    const enlace = String(b.enlace || b.status || '').toLowerCase();
    const est = estadoComunicacao({ status: enlace, ultima_comunicacao: b.ultima_comunicacao }, agora, []);
    if (est === 'online') basesOk++; else if (est === 'offline') basesFalho++; else basesSem++;
  }
  const disparosHoje = disparos
    .filter(r => mesmoDiaSP(parseDataSeg(r.acionado_em || r.criado_em), agora))
    .sort((a, b) => String(b.acionado_em || '').localeCompare(String(a.acionado_em || '')));
  const panicosAbertos = panicos.filter(p => !/atendid|encerrad|resolvid/i.test(String(p.status || 'Acionado')));
  return {
    unidades_total: unidades.length,
    unidades_online: estado.online,
    unidades_offline: estado.offline,
    unidades_sem_comunicacao: estado.sem_comunicacao,
    disparos_hoje: disparosHoje.length,
    disparos_hoje_lista: disparosHoje,
    panicos_abertos: panicosAbertos.length,
    bases_total: bases.length,
    bases_enlace_ok: basesOk,
    bases_enlace_falho: basesFalho,
    bases_sem_registro: basesSem,
    unidades_detalhe: unidadesDetalhe,
    janela_online_min: JANELA_ONLINE_MS / 60000
  };
}
module.exports = { painelOperacaoSeg, estadoComunicacao, parseDataSeg, JANELA_ONLINE_MS };
