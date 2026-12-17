// Indicadores da plataforma para o ADM Master (decisao do Leandro
// 2026-12-17): o Master e a loja de ERPs — enxerga todos os ERPs de
// todos os segmentos. O caixa dele e individual, sem vinculo com
// nenhuma empresa (nem Assados): o dashboard dele mostra a plataforma
// (total, ligadas, descadastradas, online, saldo somado das ativas),
// nunca o saldo de uma empresa so. ADM de empresa comum nao usa isto.
//
// Separacao de papeis (decisao do Leandro 2026-12-17): o Master e o
// administrador de todos os ERPs, nao um ERP. Um eventual registro de
// empresa-plataforma do Master nao entra em lista/contagem alguma de
// ERPs clientes. A Assados Nobre, quando existe como cliente, continua
// sendo uma empresa cliente comum: listada, contada e acessivel.
'use strict';
const SITUACOES_LIGADAS = new Set(['ativa', 'ativo', 'trial', 'isenta', 'sem_plano']); // sem_plano opera e nunca bloqueia: ligada, entra no saldo
const STATUS_INATIVOS = new Set(['INATIVO', 'INATIVA', 'DESCADASTRADA', 'DESCADASTRADO', 'CANCELADA', 'CANCELADO', 'EXCLUIDA', 'EXCLUIDO', 'ARQUIVADA', 'ARQUIVADO']);
const PAPEIS_PLATAFORMA_MASTER = new Set([
  'master', 'plataforma', 'plataforma_master', 'master_plataforma',
  'administrador_plataforma', 'admin_plataforma', 'empresa_plataforma'
]);
function normalizarPapel(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/[\s-]+/g, '_');
}
function ehEmpresaPlataformaMaster(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.plataforma_master === true || e.empresa_plataforma === true
    || e.master_plataforma === true || e.eh_plataforma === true
    || e.conta_como_erp === false || e.conta_como_empresa === false) return true;
  return [e.papel, e.tipo, e.tipo_empresa, e.origem, e.categoria_empresa]
    .some(v => PAPEIS_PLATAFORMA_MASTER.has(normalizarPapel(v)));
}
function empresasClienteMaster(empresas) {
  return (empresas || []).filter(e => e && Number(e.empresa_id ?? e.id) > 0 && !ehEmpresaPlataformaMaster(e));
}
function sessaoEhMaster(s, masterFuncionarioIds) {
  if (!s) return false;
  if (s.master === true || s.acesso_geral === true) return true;
  if (String(s.matricula || '').trim().toLowerCase().startsWith('geral:')) return true;
  const ids = masterFuncionarioIds instanceof Set ? masterFuncionarioIds : new Set(masterFuncionarioIds || []);
  return ids.has(String(s.funcionario_id));
}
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
function indicadoresMaster({ empresas = [], movCaixa = [], sessoes = [], agoraMs = Date.now(), empresaPadrao = 1, masterFuncionarioIds = [] } = {}) {
  const lista = empresasClienteMaster(empresas);
  const ligadas = lista.filter(empresaLigada);
  const limiteOnline = agoraMs - 30 * 60 * 1000;
  const onlineIds = new Set();
  for (const s of sessoes || []) {
    // A sessao do Master administrando/visitando nao torna a empresa
    // cliente "online": online e usuario da propria empresa.
    if (!s || s.tipo_sessao === 'diretoria' || s.tipo_sessao === 'corretor' || sessaoEhMaster(s, masterFuncionarioIds)) continue;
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
    empresas_online: ligadas.filter(e => onlineIds.has(Number(e.empresa_id))).length, // online nunca passa de ligadas
    online_janela_min: 30,
    saldo_total_ativas: Math.round(saldoTotalAtivas * 100) / 100,
    segmentos: [...new Set(lista.map(e => e.segmento).filter(Boolean))].sort()
  };
}
module.exports = {
  indicadoresMaster, empresaLigada, saldoBancosEmpresa,
  ehEmpresaPlataformaMaster, empresasClienteMaster, sessaoEhMaster
};
