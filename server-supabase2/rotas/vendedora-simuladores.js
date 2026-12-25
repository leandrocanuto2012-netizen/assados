'use strict';

// Simuladores da Vendedora de veiculos (Leandro, 2026-12-25): consorcio,
// CDC e leasing, interno e no site. Funcao nova: nasce no server-supabase2.
// Dados reais, nada forcado: taxa/custo so o informado; sem parametro
// obrigatorio a modalidade recusa em vez de inventar. Aprovacao,
// contemplacao e condicoes finais sao da financeira/administradora/
// arrendadora — aqui e estimativa de parcela/custo com o que foi digitado.

function numero(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function arred(v) { return Math.round(v * 100) / 100; }
function texto(v, max) { return String(v || '').trim().slice(0, max || 200); }

function parcelaPrice(principal, taxaMensal, meses) {
  if (taxaMensal === 0) return principal / meses;
  const f = Math.pow(1 + taxaMensal, meses);
  return principal * taxaMensal * f / (f - 1);
}

function validarBase(b) {
  const valor = numero(b.valor_veiculo);
  const entrada = numero(b.entrada) ?? 0;
  const prazo = numero(b.prazo_meses);
  const renda = numero(b.renda_mensal);
  if (!Number.isFinite(valor) || valor <= 0 || valor > 10000000) return { erro: 'Informe o valor do veículo (maior que zero).' };
  if (!Number.isFinite(entrada) || entrada < 0 || entrada >= valor) return { erro: 'Entrada/lance precisa ser menor que o valor do veículo.' };
  if (!Number.isFinite(prazo) || !Number.isInteger(prazo) || prazo < 1 || prazo > 120) return { erro: 'Prazo em meses entre 1 e 120.' };
  if (renda !== null && (!Number.isFinite(renda) || renda < 0)) return { erro: 'Renda mensal inválida.' };
  return { valor, entrada, prazo, renda };
}

function comprometimento(parcela, renda) {
  if (!renda || renda <= 0) return null;
  return arred(parcela / renda * 100);
}

function simularCDC(b, base) {
  const taxaPct = numero(b.cdc_taxa_mensal_percentual ?? b.taxa_mensal_percentual);
  if (taxaPct === null) return { erro: 'CDC: informe a taxa mensal da financeira (% ao mês). Sem taxa informada, não inventamos.' };
  if (!Number.isFinite(taxaPct) || taxaPct < 0 || taxaPct > 10) return { erro: 'CDC: taxa mensal entre 0 e 10% ao mês.' };
  const principal = base.valor - base.entrada;
  const parcela = parcelaPrice(principal, taxaPct / 100, base.prazo);
  const totalParcelas = parcela * base.prazo;
  return {
    modalidade: 'cdc', rotulo: 'CDC (financiamento)',
    valor_veiculo: arred(base.valor), entrada: arred(base.entrada),
    valor_financiado: arred(principal), prazo_meses: base.prazo,
    taxa_mensal_percentual: taxaPct, parcela: arred(parcela),
    total_parcelas: arred(totalParcelas), total_com_entrada: arred(totalParcelas + base.entrada),
    juros_total: arred(totalParcelas - principal),
    comprometimento_renda_percentual: comprometimento(parcela, base.renda),
    aviso: 'Estimativa PRICE com a taxa informada; CET, seguros, tarifas e aprovação são da financeira.'
  };
}

function simularLeasing(b, base) {
  const taxaPct = numero(b.leasing_taxa_mensal_percentual ?? b.taxa_mensal_percentual);
  if (taxaPct === null) return { erro: 'Leasing: informe a taxa mensal da arrendadora (% ao mês). Sem taxa informada, não inventamos.' };
  if (!Number.isFinite(taxaPct) || taxaPct < 0 || taxaPct > 10) return { erro: 'Leasing: taxa mensal entre 0 e 10% ao mês.' };
  let residual = numero(b.leasing_valor_residual);
  const residualPct = numero(b.leasing_residual_percentual);
  if (residual === null && residualPct !== null) {
    if (!Number.isFinite(residualPct) || residualPct < 0 || residualPct > 90) return { erro: 'Leasing: residual entre 0 e 90% do valor do veículo.' };
    residual = base.valor * residualPct / 100;
  }
  if (residual === null) return { erro: 'Leasing: informe o valor residual garantido (R$ ou % do veículo) do contrato.' };
  if (!Number.isFinite(residual) || residual < 0 || residual >= base.valor) return { erro: 'Leasing: valor residual inválido.' };
  const principal = base.valor - base.entrada;
  const i = taxaPct / 100;
  let parcela;
  if (i === 0) parcela = (principal - residual) / base.prazo;
  else {
    const desconto = Math.pow(1 + i, -base.prazo);
    parcela = (principal - residual * desconto) * i / (1 - desconto);
  }
  if (!Number.isFinite(parcela) || parcela < 0) return { erro: 'Leasing: residual/taxa geram parcela inválida; confira os valores do contrato.' };
  const totalParcelas = parcela * base.prazo;
  return {
    modalidade: 'leasing', rotulo: 'Leasing (arrendamento mercantil)',
    valor_veiculo: arred(base.valor), entrada: arred(base.entrada),
    valor_financiado: arred(principal), prazo_meses: base.prazo,
    taxa_mensal_percentual: taxaPct, valor_residual: arred(residual),
    parcela: arred(parcela), total_parcelas: arred(totalParcelas),
    total_com_entrada_e_residual: arred(base.entrada + totalParcelas + residual),
    comprometimento_renda_percentual: comprometimento(parcela, base.renda),
    aviso: 'Contraprestação estimada com taxa e residual informados; propriedade, opção de compra e condições são do contrato da arrendadora.'
  };
}

function simularConsorcio(b, base) {
  const creditoInformado = numero(b.consorcio_credito);
  const credito = creditoInformado === null ? base.valor : creditoInformado;
  if (!Number.isFinite(credito) || credito <= 0 || credito > 10000000) return { erro: 'Consórcio: carta de crédito inválida.' };
  const admPct = numero(b.consorcio_taxa_administracao_percentual);
  if (admPct === null) return { erro: 'Consórcio: informe a taxa de administração total do plano (%). Sem ela, não inventamos.' };
  if (!Number.isFinite(admPct) || admPct < 0 || admPct > 50) return { erro: 'Consórcio: taxa de administração total entre 0 e 50%.' };
  const fundoPct = numero(b.consorcio_fundo_reserva_percentual) ?? 0;
  if (!Number.isFinite(fundoPct) || fundoPct < 0 || fundoPct > 20) return { erro: 'Consórcio: fundo de reserva entre 0 e 20%.' };
  const seguroMes = numero(b.consorcio_seguro_mensal) ?? 0;
  if (!Number.isFinite(seguroMes) || seguroMes < 0 || seguroMes > 10000) return { erro: 'Consórcio: seguro mensal inválido.' };
  const taxaAdm = credito * admPct / 100;
  const fundo = credito * fundoPct / 100;
  const totalPlano = credito + taxaAdm + fundo + seguroMes * base.prazo;
  const parcela = (credito + taxaAdm + fundo) / base.prazo + seguroMes;
  const lance = base.entrada;
  const saldoAposLance = Math.max(0, totalPlano - lance);
  return {
    modalidade: 'consorcio', rotulo: 'Consórcio',
    credito: arred(credito), prazo_meses: base.prazo,
    taxa_administracao_percentual: admPct, taxa_administracao: arred(taxaAdm),
    fundo_reserva_percentual: fundoPct, fundo_reserva: arred(fundo),
    seguro_mensal: arred(seguroMes), parcela: arred(parcela),
    total_plano: arred(totalPlano), lance_informado: arred(lance),
    saldo_estimado_apos_lance: arred(saldoAposLance),
    comprometimento_renda_percentual: comprometimento(parcela, base.renda),
    aviso: 'Sem juros: parcela = crédito + taxa de administração + fundo de reserva informados, dividido pelo prazo, mais seguro informado. Contemplação (sorteio/lance) e efeito do lance são da administradora; não prometemos prazo de contemplação.'
  };
}

const SIMULADORES = { cdc: simularCDC, leasing: simularLeasing, consorcio: simularConsorcio };

function simularVeiculo(corpo) {
  const b = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : {};
  const base = validarBase(b);
  if (base.erro) return base;
  let modalidades = Array.isArray(b.modalidades) ? b.modalidades.map(m => String(m).trim().toLowerCase()) : [];
  if (!modalidades.length && b.modalidade) modalidades = [String(b.modalidade).trim().toLowerCase()];
  if (!modalidades.length) modalidades = ['consorcio', 'cdc', 'leasing'];
  modalidades = [...new Set(modalidades)];
  const invalidas = modalidades.filter(m => !SIMULADORES[m]);
  if (invalidas.length) return { erro: 'Modalidade inválida: use consorcio, cdc e/ou leasing.' };
  const resultados = [];
  for (const m of modalidades) {
    const r = SIMULADORES[m](b, base);
    if (r.erro) return r;
    resultados.push(r);
  }
  const menorParcela = resultados.slice().sort((a, b2) => a.parcela - b2.parcela)[0];
  return {
    resultados,
    menor_parcela: { modalidade: menorParcela.modalidade, parcela: menorParcela.parcela },
    aviso_geral: 'Simulação com parâmetros informados. Menor parcela não significa menor custo total nem aprovação/contemplação.'
  };
}

function resumoLead(resultado, b) {
  const fmt = v => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
  const linhas = resultado.resultados.map(r =>
    r.rotulo + ': parcela ' + fmt(r.parcela) + ' em ' + r.prazo_meses + ' meses' +
    (r.modalidade === 'consorcio' ? ', total do plano ' + fmt(r.total_plano) : '') +
    (r.modalidade === 'cdc' ? ', total com entrada ' + fmt(r.total_com_entrada) : '') +
    (r.modalidade === 'leasing' ? ', total com entrada e residual ' + fmt(r.total_com_entrada_e_residual) : ''));
  return 'Simulador do site (' + texto(b.veiculo, 120) + '): ' + linhas.join(' | ') + '. Parâmetros informados pelo visitante; conferir com a financeira/administradora/arrendadora.';
}

function registrarVendedoraSimuladores(app, contexto) {
  function empresaVendedora(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    if (segmento !== 'vendedora_veiculos') {
      res.status(400).json({ sucesso: false, erro: 'Simuladores de consórcio, CDC e leasing só na Vendedora de veículos.' });
      return null;
    }
    return empresaId;
  }

  // Interno: vendedor/gerente/ADM simulam no painel (sessao + permissao
  // do servidor atual). Calculo nao grava nada.
  app.post('/api/v2/vendedora/simuladores/simular', (req, res) => {
    try {
      if (!empresaVendedora(req, res)) return;
      const u = req.usuario || {};
      const role = String(u.role || '').trim().toLowerCase();
      const pode = u.master === true || Number(u.nivel_permissao || 0) >= 5 ||
        ['admin','adm','administrador','administrador geral','gerente','gerente-loja-veiculos','vendedor-veiculos','financeiro'].includes(role);
      if (!pode) return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para simular na loja de veículos.' });
      const resultado = simularVeiculo(req.body);
      if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
      res.json({ sucesso: true, lead_registrado: false, ...resultado });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível simular agora. Tente novamente.' }); }
  });

  // Site da loja: visitante simula; so vira lead com consentimento LGPD
  // + nome + contato. Sem consentimento, calcula e nao grava nada.
  app.post('/api/v2/vendedora/simuladores/site', (req, res) => {
    try {
      const empresaId = empresaVendedora(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const resultado = simularVeiculo(b);
      if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
      const nome = texto(b.nome, 120);
      const telefone = texto(b.telefone, 40);
      const email = texto(b.email, 120);
      const consentiu = ['sim', 'true', '1'].includes(String(b.consentimento_lgpd || '').trim().toLowerCase());
      let lead = false;
      if (consentiu && nome && (telefone || email)) {
        if (typeof contexto.lerSegmentoNovo !== 'function' || typeof contexto.salvarSegmentoNovo !== 'function') {
          return res.status(503).json({ sucesso: false, erro: 'Simulação calculada, mas o registro do lead está indisponível agora.' });
        }
        const dados = contexto.lerSegmentoNovo('vendedora_veiculos', empresaId);
        dados.leads_testdrive = Array.isArray(dados.leads_testdrive) ? dados.leads_testdrive : [];
        const contato = telefone || email;
        const duplicado = dados.leads_testdrive.some(l =>
          String(l.origem || '') === 'site-simulador-veiculos' &&
          String(l.status || '') === 'Novo' &&
          (String(l.telefone || '') === telefone && telefone || String(l.email || '').toLowerCase() === email.toLowerCase() && email));
        if (!duplicado) {
          dados.leads_testdrive.push({
            id: 'sim-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
            nome, telefone, email, tipo: 'Lead simulador', veiculo: texto(b.veiculo, 160),
            origem: 'site-simulador-veiculos', vendedor: '', status: 'Novo',
            consentimento_lgpd: 'Sim', resultado: resumoLead(resultado, b),
            observacoes: 'Contato autorizado (LGPD) para falar desta simulação. Contato: ' + contato,
            criado_em: contexto.agora()
          });
          contexto.salvarSegmentoNovo('vendedora_veiculos', dados, empresaId);
        }
        lead = true;
      }
      res.json({ sucesso: true, lead_registrado: lead, ...resultado });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível simular agora. Tente novamente.' }); }
  });
}

module.exports = { registrarVendedoraSimuladores, simularVeiculo };
