'use strict';
/* LcA-ERP — Reforma Tributaria IBS/CBS (Fase 0, 2026-12-17)
   Duas frentes ativas ao mesmo tempo (decisao do dono):
   - ANTIGA: ICMS/ISS/PIS/COFINS + estimador por regime, preservada como
     ativo auditavel para calculo de periodo anterior. Nada e apagado e
     lancamento/nota antiga nunca recalcula com regra nova.
   - NOVA: IBS/CBS com parametros versionados por ano/regime/categoria,
     resolvendo por CNAE + segmento + regime + produto/servico +
     competencia. Onde nao ha regra especifica comprovada, usa o padrao
     de transicao e marca "confirmar com contador" — aliquota nao se inventa.
   Transmissao SEFAZ/A1 continua Fase 1: XML gerado aguarda transmissao. */

const VERSAO_PARAMETROS = '2026-12-17.1';

// Parametros por ano (LC 214/2025 + NT 2025.002-RTC). cbs_referencia e
// parametro auditavel: 2027 = referencia 10,5% - 0,1 p.p. = 10,4%
// (confirmar com contador na virada; ADM/master pode ajustar por empresa).
const PARAMETROS_ANO = {
  2025: { cbs: 0.9, ibs_uf: 0.1, ibs_mun: 0, teste: true, recolhe: false, pis_cofins: true, fator_icms_iss: 1 },
  2026: { cbs: 0.9, ibs_uf: 0.1, ibs_mun: 0, teste: true, recolhe: false, pis_cofins: true, fator_icms_iss: 1 },
  2027: { cbs: 10.4, cbs_referencia: 10.5, ibs_uf: 0.05, ibs_mun: 0.05, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 1 },
  2028: { cbs: null, ibs_uf: 0.05, ibs_mun: 0.05, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 1 },
  2029: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.9 },
  2030: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.8 },
  2031: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.7 },
  2032: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.6 },
  2033: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0 }
};

// Categorias com tratamento diferenciado previsto na LC 214/2025.
// reducao = % de reducao da aliquota IBS/CBS. Toda categoria especifica
// exige confirmacao do contador (enquadramento e por item/CNAE, nao chute).
const CATEGORIAS_FISCAIS = {
  padrao:          { rotulo: 'Padrão (tributação integral)', reducao: 0, cst_ibscbs: '000', cclasstrib: '000001', confirmar_contador: false },
  cesta_basica:    { rotulo: 'Cesta básica nacional (alíquota zero)', reducao: 100, confirmar_contador: true },
  saude:           { rotulo: 'Saúde (redução 60%)', reducao: 60, confirmar_contador: true },
  medicamentos:    { rotulo: 'Medicamentos (redução 60%/lista zero)', reducao: 60, confirmar_contador: true },
  educacao:        { rotulo: 'Educação (redução 60%)', reducao: 60, confirmar_contador: true },
  transporte_coletivo: { rotulo: 'Transporte público coletivo (redução 60%)', reducao: 60, confirmar_contador: true },
  agro:            { rotulo: 'Agropecuário/insumos (redução 60%)', reducao: 60, confirmar_contador: true },
  alimentos:       { rotulo: 'Alimentos consumo humano (redução 60%)', reducao: 60, confirmar_contador: true },
  profissional_liberal: { rotulo: 'Profissional liberal regulamentado (redução 30%)', reducao: 30, confirmar_contador: true },
  imoveis:         { rotulo: 'Imóveis/locação (regime específico)', reducao: null, confirmar_contador: true },
  financeiro:      { rotulo: 'Serviços financeiros (regime específico)', reducao: null, confirmar_contador: true },
  religioso_sem_fins: { rotulo: 'Entidade sem fins lucrativos/religiosa', reducao: null, confirmar_contador: true },
  simples:         { rotulo: 'Simples Nacional (gTribSN)', reducao: null, confirmar_contador: true }
};

// Segmento -> categoria fiscal sugerida + CNAEs tipicos (sugestao editavel,
// nunca trava: CNAE cadastrado da empresa manda na resolucao).
const SEGMENTO_FISCAL = {
  acougue:    { categoria: 'alimentos', cnaes: ['4722-9/01', '1011-2/01'] },
  mercearia:  { categoria: 'cesta_basica', cnaes: ['4712-1/00', '4711-3/02'] },
  padaria:    { categoria: 'alimentos', cnaes: ['1091-1/02', '4721-1/02'] },
  restaurante:{ categoria: 'padrao', cnaes: ['5611-2/01', '5620-1/04'] },
  vestuario:  { categoria: 'padrao', cnaes: ['4781-4/00', '1412-6/01'] },
  autopecas:  { categoria: 'padrao', cnaes: ['4530-7/03', '4520-0/01'] },
  farmacia:   { categoria: 'medicamentos', cnaes: ['4771-7/01'] },
  papelaria:  { categoria: 'padrao', cnaes: ['4761-0/03', '4789-0/99'] },
  eletronicos:{ categoria: 'padrao', cnaes: ['4751-2/01', '4752-1/00'] },
  moveis:     { categoria: 'padrao', cnaes: ['4754-7/01', '3101-2/00'] },
  pizzaria:   { categoria: 'padrao', cnaes: ['5611-2/01', '5620-1/03'] },
  hospital:   { categoria: 'saude', cnaes: ['8610-1/01', '8630-5/03'] },
  seguranca_corporativa: { categoria: 'padrao', cnaes: ['8011-1/01', '8020-0/01'] },
  igrejas:    { categoria: 'religioso_sem_fins', cnaes: ['9491-0/00'] },
  condominios:{ categoria: 'imoveis', cnaes: ['8112-5/00', '6822-6/00'] },
  imobiliaria:{ categoria: 'imoveis', cnaes: ['6821-8/01', '6822-6/00'] },
  geral:      { categoria: 'padrao', cnaes: [] }
};
const SEGMENTOS = Object.keys(SEGMENTO_FISCAL);

// CNAE (divisao) -> categoria sugerida, quando o CNAE cadastrado indica
// tratamento diferenciado. So sugere; item/empresa podem sobrescrever.
function categoriaPorCnae(cnae) {
  const d = String(cnae || '').replace(/\D/g, '');
  if (!d) return null;
  const div = d.slice(0, 2);
  if (['86', '87', '88'].includes(div)) return 'saude';
  if (div === '85') return 'educacao';
  if (['01', '02', '03'].includes(div)) return 'agro';
  if (['64', '65', '66'].includes(div)) return 'financeiro';
  if (div === '68') return 'imoveis';
  if (div === '94') return 'religioso_sem_fins';
  if (d.startsWith('4771')) return 'medicamentos';
  if (d.startsWith('4921') || d.startsWith('4922')) return 'transporte_coletivo';
  return null;
}
function mascaraCnae(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 7);
  if (d.length <= 4) return d;
  if (d.length <= 5) return d.slice(0, 4) + '-' + d.slice(4);
  return d.slice(0, 4) + '-' + d.slice(4, 5) + '/' + d.slice(5);
}
function cnaeValido(v) { return String(v || '').replace(/\D/g, '').length === 7; }

function anoCompetencia(competencia) {
  const m = String(competencia || '').match(/^(\d{4})/);
  return m ? Number(m[1]) : new Date().getFullYear();
}
// Normativa efetiva: manual (antiga/nova/transicao) manda; automatica
// resolve pela competencia (anterior=antiga, 2026=transicao, 2027+=nova).
function normativaEfetiva(modo, competencia) {
  const m = String(modo || 'automatica').toLowerCase();
  if (['antiga', 'nova', 'transicao'].includes(m)) return m;
  const ano = anoCompetencia(competencia);
  if (ano < 2026) return 'antiga';
  if (ano === 2026) return 'transicao';
  return 'nova';
}
function parametrosAno(ano, overrides) {
  const base = PARAMETROS_ANO[ano] || (ano < 2025
    ? { cbs: 0, ibs_uf: 0, ibs_mun: 0, teste: false, recolhe: false, pis_cofins: true, fator_icms_iss: 1 }
    : { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0 });
  const o = (overrides && overrides[String(ano)]) || {};
  return { ...base, ...o, ano, versao: VERSAO_PARAMETROS };
}
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

// Frente ANTIGA (preservada): estimador por regime + breakdown por item
// quando as aliquotas antigas estao cadastradas no produto/servico.
function calcularAntiga(valor, regime, item, competencia) {
  const aliquotas = { simples_nacional: 6, lucro_presumido: 12, lucro_real: 15 };
  const aliq = aliquotas[regime] || 6;
  const it = item || {};
  const p = parametrosAno(anoCompetencia(competencia));
  const fator = p.fator_icms_iss === null || p.fator_icms_iss === undefined ? 1 : p.fator_icms_iss;
  const breakdown = {};
  if (Number(it.aliquota_icms) > 0) breakdown.icms = r2(valor * Number(it.aliquota_icms) * fator / 100);
  if (Number(it.aliquota_iss) > 0) breakdown.iss = r2(valor * Number(it.aliquota_iss) * fator / 100);
  if (p.pis_cofins && Number(it.aliquota_pis) > 0) breakdown.pis = r2(valor * Number(it.aliquota_pis) / 100);
  if (p.pis_cofins && Number(it.aliquota_cofins) > 0) breakdown.cofins = r2(valor * Number(it.aliquota_cofins) / 100);
  return {
    normativa: 'antiga', regime: regime || 'simples_nacional',
    aliquota_estimada: aliq, valor_imposto: r2(valor * aliq / 100),
    base_calculo: r2(valor), breakdown, fator_icms_iss: fator,
    pis_cofins_vigente: !!p.pis_cofins,
    observacao: 'Estimativa gerencial da normativa antiga (ativo preservado p/ período anterior); não é apuração oficial.'
  };
}

// Frente NOVA: IBS/CBS por categoria/CNAE/segmento/regime/competencia.
function resolverCategoria(empresa, item) {
  const emp = empresa || {}, it = item || {};
  if (it.categoria_fiscal && CATEGORIAS_FISCAIS[it.categoria_fiscal]) return { categoria: it.categoria_fiscal, origem: 'item' };
  const porCnae = categoriaPorCnae(emp.cnae_principal) || (emp.cnaes_secundarios || []).map(categoriaPorCnae).find(Boolean);
  if (porCnae) return { categoria: porCnae, origem: 'cnae' };
  if (emp.categoria_fiscal_padrao && CATEGORIAS_FISCAIS[emp.categoria_fiscal_padrao]) return { categoria: emp.categoria_fiscal_padrao, origem: 'empresa' };
  const seg = SEGMENTO_FISCAL[emp.segmento];
  if (seg) return { categoria: seg.categoria, origem: 'segmento' };
  return { categoria: 'padrao', origem: 'padrao' };
}
function calcularNova(valor, empresa, item, competencia) {
  const emp = empresa || {}, it = item || {};
  const ano = anoCompetencia(competencia);
  const p = parametrosAno(ano, emp.parametros_ibscbs);
  const { categoria, origem } = resolverCategoria(emp, it);
  const cat = CATEGORIAS_FISCAIS[categoria] || CATEGORIAS_FISCAIS.padrao;
  const reducao = it.reducao_ibscbs !== undefined && it.reducao_ibscbs !== null && it.reducao_ibscbs !== ''
    ? Number(it.reducao_ibscbs) : cat.reducao;
  const avisos = [];
  if (cat.confirmar_contador) avisos.push('confirmar com contador: enquadramento ' + cat.rotulo);
  if (!emp.cnae_principal) avisos.push('confirmar com contador: CNAE principal da empresa não cadastrado');
  if (reducao === null || reducao === undefined) avisos.push('confirmar com contador: regime específico sem redução parametrizada — usando padrão de transição');
  const fatorReducao = reducao === null || reducao === undefined ? 1 : Math.max(0, 1 - Number(reducao) / 100);
  const aliq = (v) => (v === null || v === undefined ? null : r2(Number(v) * fatorReducao * 10000) / 10000);
  const pCbs = aliq(p.cbs), pUf = aliq(p.ibs_uf), pMun = aliq(p.ibs_mun);
  if (pCbs === null || pUf === null || pMun === null) avisos.push('confirmar com contador: alíquota de referência IBS/CBS de ' + ano + ' não parametrizada');
  const v = (a) => (a === null ? null : r2(valor * a / 100));
  const vCbs = v(pCbs), vUf = v(pUf), vMun = v(pMun);
  const vIbs = (vUf === null || vMun === null) ? null : r2(vUf + vMun);
  const destaque = (vCbs === null || vIbs === null) ? null : r2(vCbs + vIbs);
  return {
    normativa: 'nova', ano, categoria_fiscal: categoria, categoria_rotulo: cat.rotulo,
    categoria_origem: origem, reducao_percentual: reducao === undefined ? null : reducao,
    cst_ibscbs: it.cst_ibscbs || cat.cst_ibscbs || null,
    cclasstrib: it.cclasstrib || cat.cclasstrib || null,
    base_calculo: r2(valor),
    aliquotas: { cbs: pCbs, ibs_uf: pUf, ibs_mun: pMun },
    valores: { cbs: vCbs, ibs_uf: vUf, ibs_mun: vMun, ibs: vIbs, destaque_total: destaque },
    teste: !!p.teste, recolhe: !!p.recolhe,
    valor_recolher: p.recolhe ? destaque : 0,
    regime: emp.regime || 'simples_nacional',
    simples: (emp.regime || 'simples_nacional') === 'simples_nacional'
      ? { grupo: 'gTribSN', nfse_desde: '2027-01-01', nfe_nfce_desde: '2027-03-01', confirmar_contador: true } : null,
    parametros_versao: VERSAO_PARAMETROS, avisos
  };
}

// Calculo completo nas duas frentes conforme a normativa da empresa.
function calcularFiscal({ valor, empresa, item, competencia }) {
  const emp = empresa || {};
  const comp = competencia || new Date().toISOString().slice(0, 7);
  const efetiva = normativaEfetiva(emp.normativa_fiscal, comp);
  const antiga = calcularAntiga(Number(valor) || 0, emp.regime, item, comp);
  const nova = calcularNova(Number(valor) || 0, emp, item, comp);
  return {
    competencia: comp, normativa_modo: emp.normativa_fiscal || 'automatica',
    normativa_efetiva: efetiva,
    antiga: efetiva === 'nova' ? antiga : antiga, // antiga sempre calculavel (ativo)
    nova,
    vigente: efetiva === 'antiga' ? antiga : nova,
    lado_a_lado: efetiva === 'transicao'
  };
}

// Grupo IBSCBS do item (NT 2025.002-RTC) + totais IBSCBSTot.
function grupoIbsCbsXml(calcNova, escape) {
  const esc = escape || (s => String(s));
  const n = calcNova || {};
  const a = n.aliquotas || {}, v = n.valores || {};
  if (a.cbs === null || a.ibs_uf === null || a.ibs_mun === null) return '';
  const f4 = x => Number(x || 0).toFixed(4), f2 = x => Number(x || 0).toFixed(2);
  return '<IBSCBS><CST>' + esc(n.cst_ibscbs || '000') + '</CST><cClassTrib>' + esc(n.cclasstrib || '000001') + '</cClassTrib>'
    + '<gIBSCBS><vBC>' + f2(n.base_calculo) + '</vBC>'
    + '<gIBSUF><pIBSUF>' + f4(a.ibs_uf) + '</pIBSUF><vIBSUF>' + f2(v.ibs_uf) + '</vIBSUF></gIBSUF>'
    + '<gIBSMun><pIBSMun>' + f4(a.ibs_mun) + '</pIBSMun><vIBSMun>' + f2(v.ibs_mun) + '</vIBSMun></gIBSMun>'
    + '<vIBS>' + f2(v.ibs) + '</vIBS>'
    + '<gCBS><pCBS>' + f4(a.cbs) + '</pCBS><vCBS>' + f2(v.cbs) + '</vCBS></gCBS>'
    + '</gIBSCBS></IBSCBS>';
}
function totaisIbsCbsXml(calculos) {
  const lista = (calculos || []).filter(c => c && c.valores && c.valores.cbs !== null);
  if (!lista.length) return '';
  const soma = f => r2(lista.reduce((s, c) => s + Number(f(c) || 0), 0));
  const f2 = x => Number(x || 0).toFixed(2);
  return '<IBSCBSTot><vBCIBSCBS>' + f2(soma(c => c.base_calculo)) + '</vBCIBSCBS>'
    + '<gIBS><gIBSUF><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSUF>' + f2(soma(c => c.valores.ibs_uf)) + '</vIBSUF></gIBSUF>'
    + '<gIBSMun><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSMun>' + f2(soma(c => c.valores.ibs_mun)) + '</vIBSMun></gIBSMun>'
    + '<vIBS>' + f2(soma(c => c.valores.ibs)) + '</vIBS></gIBS>'
    + '<gCBS><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vCBS>' + f2(soma(c => c.valores.cbs)) + '</vCBS></gCBS></IBSCBSTot>';
}

// Classificacao fiscal do item: o que falta p/ destacar certo.
function pendenciasClassificacao(item) {
  const it = item || {}, falta = [];
  if (!/^\d{8}$/.test(String(it.ncm || '').replace(/\D/g, ''))) falta.push('NCM (8 dígitos)');
  if (!/^\d{4}$/.test(String(it.cfop || '').replace(/\D/g, ''))) falta.push('CFOP (4 dígitos)');
  if (!it.cst && !it.csosn) falta.push('CST/CSOSN');
  if (it.origem === undefined || it.origem === null || it.origem === '') falta.push('origem da mercadoria');
  if (!it.categoria_fiscal) falta.push('categoria fiscal IBS/CBS');
  return falta;
}

module.exports = {
  VERSAO_PARAMETROS, PARAMETROS_ANO, CATEGORIAS_FISCAIS, SEGMENTO_FISCAL, SEGMENTOS,
  categoriaPorCnae, mascaraCnae, cnaeValido, normativaEfetiva, parametrosAno,
  calcularAntiga, calcularNova, calcularFiscal, resolverCategoria,
  grupoIbsCbsXml, totaisIbsCbsXml, pendenciasClassificacao
};
