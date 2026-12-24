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

const VERSAO_PARAMETROS = '2026-12-17.2';

// Parametros por ano (LC 214/2025 + NT 2025.002-RTC). cbs_referencia e
// parametro auditavel: 2027 = referencia 10,5% - 0,1 p.p. = 10,4%
// (confirmar com contador na virada; ADM/master pode ajustar por empresa).
const PARAMETROS_ANO = {
  2025: { cbs: 0, ibs_uf: 0, ibs_mun: 0, teste: false, recolhe: false, pis_cofins: true, fator_icms_iss: 1 },
  2026: { cbs: 0.9, ibs_uf: 0.1, ibs_mun: 0, teste: true, recolhe: false, pis_cofins: true, fator_icms_iss: 1 },
  2027: { cbs: 10.4, cbs_referencia: 10.5, ibs_uf: 0.05, ibs_mun: 0.05, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 1 },
  2028: { cbs: 10.4, cbs_referencia: 10.5, ibs_uf: 0.05, ibs_mun: 0.05, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 1 },
  2029: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.9 },
  2030: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.8 },
  2031: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.7 },
  2032: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0.6 },
  2033: { cbs: null, ibs_uf: null, ibs_mun: null, teste: false, recolhe: true, pis_cofins: false, fator_icms_iss: 0 }
};

// Categorias com tratamento diferenciado previsto na LC 214/2025.
// reducao = % de reducao da aliquota IBS/CBS. Toda categoria especifica
// exige confirmacao do contador (enquadramento e por item/CNAE, nao chute).
const FONTE_LC214 = 'https://planalto.gov.br/ccivil_03/leis/lcp/lcp214compilado.htm';
const CATEGORIAS_FISCAIS = {
  padrao:          { rotulo: 'Padrão (tributação integral)', reducao: 0, cst_ibscbs: '000', cclasstrib: '000001', confirmar_contador: false, base_legal: 'LC 214/2025 regra geral', fonte: FONTE_LC214 },
  cesta_basica:    { rotulo: 'Cesta básica nacional (alíquota zero)', reducao: 100, confirmar_contador: true, base_legal: 'LC 214/2025 art. 125 e Anexo I (item listado)', fonte: FONTE_LC214 },
  saude:           { rotulo: 'Saúde (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 art. 130 e Anexo III', fonte: FONTE_LC214 },
  medicamentos:    { rotulo: 'Medicamentos (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 art. 133 (lista); zero só na categoria medicamentos_zero', fonte: FONTE_LC214 },
  medicamentos_zero:{ rotulo: 'Medicamentos/dispositivos lista zero (alíquota zero)', reducao: 100, confirmar_contador: true, base_legal: 'LC 214/2025 arts. 144/146 e anexos (item listado)', fonte: FONTE_LC214 },
  educacao:        { rotulo: 'Educação (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 art. 129 e Anexo II', fonte: FONTE_LC214 },
  transporte_coletivo: { rotulo: 'Transporte público coletivo (isento)', reducao: 100, isento: true, confirmar_contador: true, base_legal: 'LC 214/2025 art. 157 (urbano/semiurbano/metropolitano, concessão/permissão)', fonte: FONTE_LC214 },
  agro:            { rotulo: 'Agropecuário in natura/insumos (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 regimes diferenciados (produtos agropecuários in natura e insumos listados)', fonte: FONTE_LC214 },
  alimentos:       { rotulo: 'Alimentos consumo humano Anexo VII (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 art. 135 e Anexo VII (item listado; refeição/restaurante não entra)', fonte: FONTE_LC214 },
  higiene_baixa_renda:{ rotulo: 'Higiene/limpeza baixa renda (redução 60%)', reducao: 60, confirmar_contador: true, base_legal: 'LC 214/2025 regimes diferenciados (item listado)', fonte: FONTE_LC214 },
  profissional_liberal: { rotulo: 'Profissional liberal regulamentado (redução 30%)', reducao: 30, confirmar_contador: true, base_legal: 'LC 214/2025 art. 127 (profissão fiscalizada por conselho, condições da sociedade)', fonte: FONTE_LC214 },
  imoveis:         { rotulo: 'Imóveis (regime específico — escolher operação/locação)', reducao: null, confirmar_contador: true, base_legal: 'LC 214/2025 arts. 251-270; sem tipo de operação usa padrão de transição', fonte: FONTE_LC214 },
  imoveis_operacao:{ rotulo: 'Operação com imóvel (redução 50%)', reducao: 50, confirmar_contador: true, base_legal: 'LC 214/2025 art. 261 (operações com bens imóveis em geral)', fonte: FONTE_LC214 },
  imoveis_locacao: { rotulo: 'Locação/cessão/arrendamento imóvel (redução 70%)', reducao: 70, confirmar_contador: true, base_legal: 'LC 214/2025 art. 261; redutor social locação residencial art. 260 confirmar', fonte: FONTE_LC214 },
  financeiro:      { rotulo: 'Serviços financeiros (regime específico)', reducao: null, confirmar_contador: true, base_legal: 'LC 214/2025 regime específico financeiro; sem parâmetro comprovado usa padrão de transição', fonte: FONTE_LC214 },
  religioso_sem_fins: { rotulo: 'Entidade sem fins lucrativos/religiosa', reducao: null, confirmar_contador: true, base_legal: 'Imunidade/enquadramento próprio — confirmar com contador; padrão de transição', fonte: FONTE_LC214 },
  simples:         { rotulo: 'Simples Nacional (gTribSN)', reducao: null, confirmar_contador: true, base_legal: 'LC 214/2025 + NT Simples; recolhimento pelo DAS salvo opção regime regular', fonte: FONTE_LC214 }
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
  logistica_armazens:{ categoria: 'padrao', cnaes: ['5211-7/01', '4930-2/02'] },
  educacao:   { categoria: 'educacao', cnaes: ['8511-2/00', '8512-1/00', '8513-9/00'] },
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
  // Enquadramento e por item listado na lei: so categoria explicita do
  // item ou padrao definido pela empresa aplica reducao. CNAE/segmento
  // apenas SUGERE (nao puxa reducao para item sem classificacao).
  const porCnae = categoriaPorCnae(emp.cnae_principal) || (emp.cnaes_secundarios || []).map(categoriaPorCnae).find(Boolean);
  const seg = SEGMENTO_FISCAL[emp.segmento];
  const sugerida = porCnae || (seg && seg.categoria !== 'padrao' ? seg.categoria : null);
  const origemSugestao = porCnae ? 'cnae' : (sugerida ? 'segmento' : null);
  if (it.categoria_fiscal && CATEGORIAS_FISCAIS[it.categoria_fiscal]) return { categoria: it.categoria_fiscal, origem: 'item', sugerida, origem_sugestao: origemSugestao };
  if (emp.categoria_fiscal_padrao && CATEGORIAS_FISCAIS[emp.categoria_fiscal_padrao]) return { categoria: emp.categoria_fiscal_padrao, origem: 'empresa', sugerida, origem_sugestao: origemSugestao };
  return { categoria: 'padrao', origem: 'padrao', sugerida, origem_sugestao: origemSugestao };
}
function calcularNova(valor, empresa, item, competencia) {
  const emp = empresa || {}, it = item || {};
  const ano = anoCompetencia(competencia);
  const p = parametrosAno(ano, emp.parametros_ibscbs);
  const { categoria, origem, sugerida, origem_sugestao } = resolverCategoria(emp, it);
  const cat = CATEGORIAS_FISCAIS[categoria] || CATEGORIAS_FISCAIS.padrao;
  const avisos = [];
  let reducao = cat.reducao;
  if (it.reducao_ibscbs !== undefined && it.reducao_ibscbs !== null && it.reducao_ibscbs !== '') {
    const r = Number(it.reducao_ibscbs);
    if (Number.isFinite(r) && r >= 0 && r <= 100) reducao = r;
    else avisos.push('confirmar com contador: redução IBS/CBS do item inválida (' + String(it.reducao_ibscbs) + ') — ignorada, usada a da categoria');
  }
  if (sugerida && origem === 'padrao') avisos.push('confirmar com contador: categoria sugerida por ' + origem_sugestao + ' (' + (CATEGORIAS_FISCAIS[sugerida] || {}).rotulo + ') não aplicada sem classificação do item/empresa');
  if (cat.confirmar_contador) avisos.push('confirmar com contador: enquadramento ' + cat.rotulo);
  if (!emp.cnae_principal) avisos.push('confirmar com contador: CNAE principal da empresa não cadastrado');
  if (reducao === null || reducao === undefined) avisos.push('confirmar com contador: regime específico sem redução parametrizada — usando padrão de transição');
  const fatorReducao = reducao === null || reducao === undefined ? 1 : Math.max(0, 1 - Number(reducao) / 100);
  const aliq = (v) => (v === null || v === undefined ? null : r2(Number(v) * fatorReducao * 10000) / 10000);
  const pCbs = aliq(p.cbs), pUf = aliq(p.ibs_uf), pMun = aliq(p.ibs_mun);
  if (pCbs === null || pUf === null || pMun === null) avisos.push('confirmar com contador: alíquota de referência IBS/CBS de ' + ano + ' não parametrizada');
  else if (ano >= 2027) avisos.push('confirmar com contador: alíquota de referência IBS/CBS de ' + ano + ' parametrizada');
  const v = (a) => (a === null ? null : r2(valor * a / 100));
  const vCbs = v(pCbs), vUf = v(pUf), vMun = v(pMun);
  const vIbs = (vUf === null || vMun === null) ? null : r2(vUf + vMun);
  const destaque = (vCbs === null || vIbs === null) ? null : r2(vCbs + vIbs);
  return {
    normativa: 'nova', ano, categoria_fiscal: categoria, categoria_rotulo: cat.rotulo,
    categoria_origem: origem, categoria_sugerida: sugerida || null, categoria_sugestao_origem: origem_sugestao || null, base_legal: cat.base_legal || null, fonte: cat.fonte || null, isento: !!cat.isento, reducao_percentual: reducao === undefined ? null : reducao,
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
  const dig = v => String(v === undefined || v === null ? '' : v).replace(/\D/g, '');
  if (!/^\d{8}$/.test(dig(it.ncm))) falta.push('NCM (8 dígitos)');
  if (it.cest !== undefined && it.cest !== null && it.cest !== '' && !/^\d{7}$/.test(dig(it.cest))) falta.push('CEST (7 dígitos)');
  if (!/^\d{4}$/.test(dig(it.cfop))) falta.push('CFOP (4 dígitos)');
  if (!it.cst && !it.csosn) falta.push('CST/CSOSN');
  else if (!/^\d{2,3}$/.test(dig(it.cst || it.csosn))) falta.push('CST/CSOSN válido (2-3 dígitos)');
  if (it.origem === undefined || it.origem === null || it.origem === '') falta.push('origem da mercadoria');
  else if (!/^[0-8]$/.test(String(it.origem).trim())) falta.push('origem da mercadoria válida (0-8)');
  if (!it.categoria_fiscal) falta.push('categoria fiscal IBS/CBS');
  else if (!CATEGORIAS_FISCAIS[it.categoria_fiscal]) falta.push('categoria fiscal IBS/CBS válida');
  if (it.cst_ibscbs && !/^\d{3}$/.test(dig(it.cst_ibscbs))) falta.push('CST IBS/CBS (3 dígitos)');
  if (it.cclasstrib && !/^\d{6}$/.test(dig(it.cclasstrib))) falta.push('cClassTrib (6 dígitos)');
  if (it.codigo_servico && !/^\d{1,2}\.\d{2}$|^\d{3,4}$/.test(String(it.codigo_servico).trim())) falta.push('código de serviço válido (ex.: 01.01)');
  if (it.reducao_ibscbs !== undefined && it.reducao_ibscbs !== null && it.reducao_ibscbs !== '' && !(Number.isFinite(Number(it.reducao_ibscbs)) && Number(it.reducao_ibscbs) >= 0 && Number(it.reducao_ibscbs) <= 100)) falta.push('redução IBS/CBS válida (0-100%)');
  return falta;
}

// ===== LOTE 2 (2026-12-17): apuracao, NFC-e/NFS-e, Simples, transmissao =====
// Apuracao IBS/CBS por competencia: debitos das saidas, creditos das
// entradas, saldo credor carregado. Antiga segue lado a lado; periodo
// anterior usa snapshot/antiga e nunca recalcula com regra nova.
function _somaNova(lista, empresa, competencia) {
  const tot = { base: 0, cbs: 0, ibs_uf: 0, ibs_mun: 0, ibs: 0, destaque: 0, antiga_imposto: 0, documentos: 0 };
  for (const d of lista || []) {
    const valor = Number(d.valor || d.valor_bruto || 0);
    const calc = d.calculo && d.calculo.nova ? d.calculo
      : calcularFiscal({ valor, empresa: { ...(empresa || {}), ...(d.empresa || {}) }, item: d.item || d, competencia: d.competencia || competencia });
    const v = calc.nova.valores || {};
    tot.base = r2(tot.base + valor);
    tot.cbs = r2(tot.cbs + Number(v.cbs || 0));
    tot.ibs_uf = r2(tot.ibs_uf + Number(v.ibs_uf || 0));
    tot.ibs_mun = r2(tot.ibs_mun + Number(v.ibs_mun || 0));
    tot.ibs = r2(tot.ibs + Number(v.ibs || 0));
    tot.destaque = r2(tot.destaque + Number(v.destaque_total || 0));
    tot.antiga_imposto = r2(tot.antiga_imposto + Number(calc.antiga.valor_imposto || 0));
    tot.documentos++;
  }
  return tot;
}
function apurarIbsCbs({ competencia, empresa, saidas, entradas, saldo_anterior_credor }) {
  const comp = competencia || new Date().toISOString().slice(0, 7);
  const ano = anoCompetencia(comp);
  const p = parametrosAno(ano, empresa && empresa.parametros_ibscbs);
  const debitos = _somaNova(saidas, empresa, comp);
  const creditos = _somaNova(entradas, empresa, comp);
  const saldoAnterior = r2(Math.max(0, Number(saldo_anterior_credor || 0)));
  const liquido = r2(debitos.destaque - creditos.destaque - saldoAnterior);
  const aRecolher = p.recolhe ? Math.max(0, liquido) : 0;
  const saldoCredorFinal = Math.max(0, r2(-liquido));
  return {
    competencia: comp, ano, teste: !!p.teste, recolhe: !!p.recolhe,
    normativa_efetiva: normativaEfetiva(empresa && empresa.normativa_fiscal, comp),
    segmento: (empresa && empresa.segmento) || null,
    cnae_principal: (empresa && empresa.cnae_principal) || null,
    debitos, creditos, saldo_anterior_credor: saldoAnterior,
    liquido, a_recolher: r2(aRecolher), saldo_credor_final: saldoCredorFinal,
    antiga: { imposto_estimado_saidas: debitos.antiga_imposto, pis_cofins_vigente: !!p.pis_cofins },
    dre: [
      { conta: 'IBS/CBS a recolher', natureza: 'passivo', valor: r2(aRecolher) },
      { conta: 'IBS/CBS a recuperar (créditos)', natureza: 'ativo', valor: creditos.destaque },
      { conta: 'Saldo credor IBS/CBS a compensar', natureza: 'ativo', valor: saldoCredorFinal },
      { conta: 'Impostos normativa antiga (estimado)', natureza: 'despesa', valor: debitos.antiga_imposto }
    ],
    observacao: p.teste
      ? 'Ano de teste: destaque IBS/CBS sem recolhimento para quem cumpre as obrigações acessórias.'
      : 'Apuração gerencial IBS/CBS (débitos − créditos − saldo anterior); conciliar com a apuração assistida e o contador.',
    parametros_versao: VERSAO_PARAMETROS
  };
}

// Simples Nacional: grupo gTribSN (NT 2026.005) parametrizado por empresa
// (tpRegimeIBSCBS/cAtivSN confirmam com o contador; sem chute de codigo).
function grupoTribSnXml(calcNova, empresa, escape) {
  const esc = escape || (s => String(s));
  const n = calcNova || {}, a = n.aliquotas || {}, v = n.valores || {};
  if (a.cbs === null || a.cbs === undefined) return '';
  const f4 = x => Number(x || 0).toFixed(4), f2 = x => Number(x || 0).toFixed(2);
  const tp = (empresa && empresa.tp_regime_ibscbs) || '1';
  const cAtiv = (empresa && empresa.cativsn) || '';
  return '<gTribSN><tpRegimeIBSCBS>' + esc(tp) + '</tpRegimeIBSCBS>'
    + (cAtiv ? '<cAtivSN>' + esc(cAtiv) + '</cAtivSN>' : '')
    + '<gIBSSN><pIBS>' + f4(Number(a.ibs_uf || 0) + Number(a.ibs_mun || 0)) + '</pIBS><vIBS>' + f2(v.ibs) + '</vIBS></gIBSSN>'
    + '<gCBSSN><pCBS>' + f4(a.cbs) + '</pCBS><vCBS>' + f2(v.cbs) + '</vCBS></gCBSSN></gTribSN>';
}
function grupoFiscalItemXml(calc, empresa, escape) {
  if (!calc || calc.normativa_efetiva === 'antiga') return '';
  const simples = ((empresa && empresa.regime) || 'simples_nacional') === 'simples_nacional';
  const ano = anoCompetencia(calc.competencia);
  if (simples && ano >= 2027) return grupoTribSnXml(calc.nova, empresa, escape);
  return grupoIbsCbsXml(calc.nova, escape);
}

// NFC-e (modelo 65): XML gerado aguardando transmissao — nunca autorizada
// sem assinatura A1 + SEFAZ. Estrutura/campos/calculo prontos.
function xmlNfce({ numero, serie, chave, emitente, valor, calculo, empresa, ambiente, dataEmissao }, escape) {
  const esc = escape || (s => String(s == null ? '' : s));
  const f2 = x => Number(x || 0).toFixed(2);
  const grupo = grupoFiscalItemXml(calculo, empresa, esc);
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe' + esc(chave || '') + '">'
    + '<ide><cUF>' + esc((emitente && emitente.cuf) || '') + '</cUF><natOp>VENDA AO CONSUMIDOR</natOp><mod>65</mod>'
    + '<serie>' + esc(serie || 1) + '</serie><nNF>' + esc(numero || 0) + '</nNF><dhEmi>' + esc(dataEmissao || '') + '</dhEmi>'
    + '<tpNF>1</tpNF><idDest>1</idDest><cMunFG>' + esc((emitente && emitente.cMun) || '') + '</cMunFG><tpImp>4</tpImp><tpEmis>1</tpEmis>'
    + '<tpAmb>' + (Number(ambiente) === 1 ? 1 : 2) + '</tpAmb><finNFe>1</finNFe><indFinal>1</indFinal><indPres>1</indPres><procEmi>0</procEmi><verProc>LcA-ERP 1.0</verProc></ide>'
    + '<emit><CNPJ>' + esc(String((emitente && emitente.cnpj) || '').replace(/\D/g, '')) + '</CNPJ><xNome>' + esc((emitente && emitente.razao_social) || '') + '</xNome>'
    + '<IE>' + esc((emitente && emitente.ie) || '') + '</IE><CRT>' + (((empresa && empresa.regime) || 'simples_nacional') === 'simples_nacional' ? 1 : 3) + '</CRT></emit>'
    + '<det nItem="1"><prod><cProd>1</cProd><cEAN>SEM GTIN</cEAN><xProd>VENDA</xProd><NCM>00000000</NCM><CFOP>5102</CFOP>'
    + '<uCom>UN</uCom><qCom>1</qCom><vUnCom>' + f2(valor) + '</vUnCom><vProd>' + f2(valor) + '</vProd><indTot>1</indTot></prod>'
    + '<imposto><ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS>' + grupo + '</imposto></det>'
    + '<total>' + (calculo && calculo.normativa_efetiva !== 'antiga' ? totaisIbsCbsXml([calculo.nova]) : '')
    + '<ICMSTot><vProd>' + f2(valor) + '</vProd><vNF>' + f2(valor) + '</vNF></ICMSTot></total>'
    + '<transp><modFrete>9</modFrete></transp><pag><detPag><tPag>01</tPag><vPag>' + f2(valor) + '</vPag></detPag></pag>'
    + '<infAdic><infCpl>NFC-E GERADA PELO LcA-ERP.</infCpl></infAdic>'
    + '</infNFe></NFe>';
}
// NFS-e padrao nacional: DPS gerada aguardando transmissao (NT 009).
function xmlNfseDps({ numero, emitente, tomador, valor, calculo, empresa, ambiente, competencia, codigoServico }, escape) {
  const esc = escape || (s => String(s == null ? '' : s));
  const f2 = x => Number(x || 0).toFixed(2);
  const grupo = grupoFiscalItemXml(calculo, empresa, esc);
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02"><infDPS Id="DPS' + esc(numero || 0) + '">'
    + '<tpAmb>' + (Number(ambiente) === 1 ? 1 : 2) + '</tpAmb><dhEmi>' + esc(new Date().toISOString()) + '</dhEmi>'
    + '<verAplic>LcA-ERP 1.0</verAplic><serie>1</serie><nDPS>' + esc(numero || 0) + '</nDPS>'
    + '<dCompet>' + esc((competencia || '') + '-01') + '</dCompet>'
    + '<prest><CNPJ>' + esc(String((emitente && emitente.cnpj) || '').replace(/\D/g, '')) + '</CNPJ><xNome>' + esc((emitente && emitente.razao_social) || '') + '</xNome></prest>'
    + '<toma><xNome>' + esc((tomador && tomador.nome) || 'TOMADOR') + '</xNome></toma>'
    + '<serv><cServ><cTribNac>' + esc(codigoServico || '') + '</cTribNac><xDescServ>SERVICO</xDescServ></cServ></serv>'
    + '<valores><vServPrest><vReceb>' + f2(valor) + '</vReceb><vServ>' + f2(valor) + '</vServ></vServPrest>'
    + (grupo ? '<trib>' + grupo + '</trib>' : '') + '</valores>'
    + '<infAdic>NFS-E DPS GERADA PELO LcA-ERP — AGUARDANDO TRANSMISSAO PADRAO NACIONAL (A1/HOMOLOGACAO).</infAdic>'
    + '</infDPS></DPS>';
}

// Camada de assinatura/transmissao: pronta, DESLIGADA ate o dono
// providenciar A1 + homologacao. Segredo nunca volta pela API nem vai
// para o codigo: certificado vem de ambiente/cofre ou config protegida.
function estadoTransmissao(cfg, env) {
  const c = cfg || {}, e = env || {};
  const certificadoPresente = !!(c.certificado_base64 || e.FISCAL_A1_BASE64);
  const senhaPresente = !!(c.certificado_senha || e.FISCAL_A1_SENHA);
  const faltando = [];
  if (!certificadoPresente) faltando.push('certificado digital A1 (e-CNPJ)');
  if (certificadoPresente && !senhaPresente) faltando.push('senha do certificado A1');
  if (!c.transmissao_ativa) faltando.push('ativação da transmissão (homologação SEFAZ)');
  return {
    ativa: faltando.length === 0,
    ambiente: Number(c.ambiente || 2) === 1 ? 'producao' : 'homologacao',
    certificado_presente: certificadoPresente,
    certificado_origem: e.FISCAL_A1_BASE64 ? 'ambiente/cofre' : (c.certificado_base64 ? 'config protegida' : null),
    faltando,
    mensagem: faltando.length
      ? 'Transmissão desligada — falta: ' + faltando.join(', ') + '. Documento gerado com XML, aguardando transmissão; nada foi autorizado.'
      : 'Cliente SEFAZ pronto no sistema; efetiva apos certificado A1 real da empresa credenciada, teste de comunicacao e ativacao.'
  };
}

// Validacao do cadastro do certificado A1 (campo pronto p/ quando o
// dono providenciar): arquivo .pfx/.p12 legivel, senha confere,
// validade e CNPJ do certificado x empresa. Senha nunca e logada nem
// retornada. Extrai metadados via openssl (senha por variavel de
// ambiente do processo filho, nunca em argv/log); sem openssl, valida
// legibilidade/senha via TLS e declara validade nao verificada.
function validarCertificadoA1(base64, senha, cnpjEmpresa, agoraMs) {
  const b64 = String(base64 || '').replace(/\s/g, '');
  if (!b64) return { ok: false, status: 'nao_cadastrado', erro: 'Nenhum certificado cadastrado.' };
  if (!/^[A-Za-z0-9+/=]+$/.test(b64) || b64.length < 200) return { ok: false, status: 'invalido', erro: 'Arquivo do certificado inválido: envie o .pfx/.p12 original.' };
  let der;
  try { der = Buffer.from(b64, 'base64'); } catch (e) { der = null; }
  if (!der || der.length < 200 || der[0] !== 0x30) return { ok: false, status: 'invalido', erro: 'Arquivo do certificado inválido: envie o .pfx/.p12 original.' };
  const tls = require('node:tls');
  try { tls.createSecureContext({ pfx: der, passphrase: String(senha || '') }); }
  catch (e) { return { ok: false, status: 'invalido', erro: 'Certificado não abriu: arquivo inválido ou senha do certificado não confere.' }; }
  let validade = null, inicio = null, cnpjCert = '', titular = '';
  try {
    const { spawnSync } = require('node:child_process');
    const env = Object.assign({}, process.env, { LCA_A1_SENHA_TMP: String(senha || '') });
    const r = spawnSync('openssl', ['pkcs12', '-clcerts', '-nokeys', '-passin', 'env:LCA_A1_SENHA_TMP'], { input: der, env, timeout: 10000, maxBuffer: 1024 * 1024 });
    const pem = r && r.stdout ? r.stdout.toString('utf8') : '';
    const m = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
    if (m) {
      const x = new (require('node:crypto').X509Certificate)(m[0]);
      validade = x.validTo ? new Date(x.validTo).toISOString() : null;
      inicio = x.validFrom ? new Date(x.validFrom).toISOString() : null;
      titular = String(x.subject || '').replace(/\n/g, ' ').slice(0, 200);
      const digitos = (titular + ' ' + String(x.subjectAltName || '')).replace(/\D/g, ' ');
      const achado = digitos.match(/\b\d{14}\b/);
      if (achado) cnpjCert = achado[0];
    }
  } catch (e) { /* sem openssl: validade fica nao verificada, declarado */ }
  const agora = agoraMs || Date.now();
  const cnpjEmp = String(cnpjEmpresa || '').replace(/\D/g, '');
  if (cnpjCert && cnpjEmp && cnpjCert !== cnpjEmp) return { ok: false, status: 'cnpj_divergente', erro: 'CNPJ do certificado não confere com o CNPJ da empresa.', validade, cnpj_certificado: cnpjCert, titular };
  if (validade && new Date(validade).getTime() < agora) return { ok: false, status: 'vencido', erro: 'Certificado A1 vencido.', validade, cnpj_certificado: cnpjCert, titular };
  const dias = validade ? Math.floor((new Date(validade).getTime() - agora) / 86400000) : null;
  return { ok: true, status: !validade ? 'cadastrado_validade_nao_verificada' : (dias <= 30 ? 'vencendo' : 'valido'),
    validade, inicio, dias_restantes: dias, cnpj_certificado: cnpjCert, titular,
    cnpj_conferido: !!(cnpjCert && cnpjEmp) };
}
function statusCertificadoA1(cfg, env, cnpjEmpresa, agoraMs) {
  const c = cfg || {}, e = env || {};
  const b64 = c.certificado_base64 || e.FISCAL_A1_BASE64 || '';
  const senha = c.certificado_senha || e.FISCAL_A1_SENHA || '';
  if (!b64) return { status: 'nao_cadastrado', rotulo: 'Não cadastrado', presente: false };
  const v = validarCertificadoA1(b64, senha, cnpjEmpresa || c.cnpj, agoraMs);
  const rotulos = { valido: 'Cadastrado e válido', vencendo: 'Cadastrado — vencendo em até 30 dias', vencido: 'Cadastrado — vencido', invalido: 'Cadastrado — inválido ou senha não confere', cnpj_divergente: 'Cadastrado — CNPJ divergente', cadastrado_validade_nao_verificada: 'Cadastrado — validade não verificada' };
  return Object.assign({ presente: true, rotulo: rotulos[v.status] || v.status }, v, { ok: undefined });
}
function assinarETransmitir() {
  const erro = new Error('Transmissão SEFAZ não ativada: providencie o certificado A1 real da empresa credenciada, teste a comunicação e ative. Nenhum documento foi autorizado.');
  erro.codigo = 'transmissao_desligada';
  throw erro;
}

module.exports = {
  VERSAO_PARAMETROS, PARAMETROS_ANO, CATEGORIAS_FISCAIS, SEGMENTO_FISCAL, SEGMENTOS,
  categoriaPorCnae, mascaraCnae, cnaeValido, normativaEfetiva, parametrosAno,
  calcularAntiga, calcularNova, calcularFiscal, resolverCategoria,
  grupoIbsCbsXml, totaisIbsCbsXml, pendenciasClassificacao,
  apurarIbsCbs, grupoTribSnXml, grupoFiscalItemXml, xmlNfce, xmlNfseDps,
  estadoTransmissao, assinarETransmitir, validarCertificadoA1, statusCertificadoA1
};
