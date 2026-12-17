// Indicadores da plataforma para o ADM Master (decisao do Leandro
// 2026-12-17): o Master e a loja de ERPs — enxerga todos os ERPs de
// todos os segmentos. O caixa dele e individual, sem vinculo com
// nenhuma empresa (nem Assados): o dashboard dele mostra a plataforma
// (total, ligadas, descadastradas, online, saldo somado das ativas),
// nunca o saldo de uma empresa so. ADM de empresa comum nao usa isto.
'use strict';
const SITUACOES_LIGADAS = new Set(['ativa', 'ativo', 'trial', 'isenta']);
const STATUS_INATIVOS = new Set(['INATIVO', 'INATIVA', 'DESCADASTRADA', 'DESCADASTRADO', 'CANCELADA', 'CANCELADO', 'EXCLUIDA', 'EXCLUIDO', 'ARQUIVADA', 'ARQUIVADO']);
function empresaLigada(e) {
  if (!e) return false;
  if (STATUS_INATIVOS.has(String(e.status || '').trim().toUpperCase())) return false;
  return SITUACOES_LIGADAS.has(String(e.situacao || '').trim().toLowerCase());
}
// Mesma formula do saldo em bancos da empresa: movimentacoes que nao
// sao dinheiro/especie. Legado sem empresa_id pertence a empresa 1
// (mesma regra de isolamento do servidor).
function saldoBancosEmpresa(movCaixa, empresaId, empresaPadrao = 1) {
  return (movCaixa || []).filter(m => {
    const emp = Number(m && m.empresa_id);
    const dono = Number.isFinite(emp) && emp > 0 ? emp : empresaPadrao;
    return dono === Number(empresaId) && !/dinheiro|esp[eé]cie/i.test(String((m && m.meio_pagamento) || ''));
  }).reduce((s, m) => s + (m.natureza === 'CREDITO' ? Number(m.valor || 0) : -Number(m.valor || 0)), 0);
}
function indicadoresMaster({ empresas = [], movCaixa = [], sessoes = [], agoraMs = Date.now(), empresaPadrao = 1 } = {}) {
  const lista = (empresas || []).filter(e => e && Number(e.empresa_id) > 0);
  const ligadas = lista.filter(empresaLigada);
  const limiteOnline = agoraMs - 30 * 60 * 1000;
  const onlineIds = new Set();
  for (const s of sessoes || []) {
    if (!s || s.tipo_sessao === 'diretoria') continue;
    const expira = Date.parse(s.expira_em || '');
    const uso = Date.parse(s.ultimo_uso || s.criada_em || '');
    if (Number.isFinite(expira) && expira > agoraMs && Number.isFinite(uso) && uso >= limiteOnline) {
      const emp = Number(s.empresa_id);
      if (Number.isFinite(emp) && emp > 0) onlineIds.add(emp);
    }
  }
  const saldoTotalAtivas = ligadas.reduce((s, e) => s + saldoBancosEmpresa(movCaixa, e.empresa_id, empresaPadrao), 0);
  return {
    total_empresas: lista.length,
    empresas_ligadas: ligadas.length,
    empresas_descadastradas: lista.length - ligadas.length,
    empresas_online: lista.filter(e => onlineIds.has(Number(e.empresa_id))).length,
    online_janela_min: 30,
    saldo_total_ativas: Math.round(saldoTotalAtivas * 100) / 100,
    segmentos: [...new Set(lista.map(e => e.segmento).filter(Boolean))].sort()
  };
}
module.exports = { indicadoresMaster, empresaLigada, saldoBancosEmpresa };
