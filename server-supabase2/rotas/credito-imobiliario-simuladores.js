'use strict';

// Simuladores do Credito Imobiliario (Leandro, 2026-12-25): CGI, consorcio
// imobiliario, interveniente quitante, custeio rural e Pronaf. Funcao nova
// no server-supabase2. Regras pesquisadas em fonte oficial (BCB/CMN, Caixa,
// BNDES, MDA/Mapa, legislacao) em 25/12/2026; taxa/prazo comercial/custo so
// o informado — teto normativo e aplicado como trava, nunca como promessa.
// Fontes: Res. CMN 4.676/2018 (cota CGI residencial PF 60%, aquisicao
// 80%/90% SAC), Lei 11.795/2008 + Res. BCB 285/2023 (consorcio), Caixa
// interveniente quitante + Lei 9.514/1997, MCR/Plano Safra 2026/2027 e
// BNDES Pronaf Custeio (limite R$ 250 mil/ano, tetos por cultura, prazos).

function numero(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function arred(v) { return Math.round(v * 100) / 100; }
function texto(v, max) { return String(v || '').trim().slice(0, max || 200); }
function sim(v) { return ['sim', 'true', '1'].includes(String(v || '').trim().toLowerCase()); }

function taxaMensal(b, prefixo, rotulo) {
  const mensal = numero(b[prefixo + '_taxa_mensal_percentual']);
  const anual = numero(b[prefixo + '_taxa_anual_percentual']);
  if (mensal === null && anual === null) return { erro: rotulo + ': informe a taxa do contrato (% ao mês ou % ao ano). Sem taxa informada, não inventamos.' };
  if (mensal !== null && (!Number.isFinite(mensal) || mensal < 0 || mensal > 10)) return { erro: rotulo + ': taxa mensal entre 0 e 10% ao mês.' };
  if (anual !== null && (!Number.isFinite(anual) || anual < 0 || anual > 100)) return { erro: rotulo + ': taxa anual entre 0 e 100% ao ano.' };
  if (mensal !== null) return { i: mensal / 100, taxa_mensal_percentual: mensal, taxa_anual_equivalente_percentual: arred((Math.pow(1 + mensal / 100, 12) - 1) * 100) };
  return { i: Math.pow(1 + anual / 100, 1 / 12) - 1, taxa_anual_percentual: anual, taxa_mensal_equivalente_percentual: arred((Math.pow(1 + anual / 100, 1 / 12) - 1) * 10000) / 100 };
}

function fluxoPriceSac(principal, i, meses, sistema) {
  if (sistema === 'sac') {
    const amort = principal / meses;
    const primeira = amort + principal * i;
    const ultima = amort + amort * i;
    const totalJuros = i * principal * (meses + 1) / 2;
    return { parcela_primeira: primeira, parcela_ultima: ultima, total_parcelas: principal + totalJuros, juros_total: totalJuros };
  }
  const parcela = i === 0 ? principal / meses : principal * i / (1 - Math.pow(1 + i, -meses));
  return { parcela_primeira: parcela, parcela_ultima: parcela, total_parcelas: parcela * meses, juros_total: parcela * meses - principal };
}

// CET anual aproximado: TIR mensal do fluxo (liquido recebido x prestacoes
// com seguro/tarifa informados), anualizada. Sem custo informado, CET = taxa.
function cetAnual(liquido, prestacaoMedia, meses) {
  if (!(liquido > 0) || !(prestacaoMedia > 0) || meses < 1) return null;
  let lo = -0.09, hi = 1;
  const vp = r => r === 0 ? prestacaoMedia * meses : prestacaoMedia * (1 - Math.pow(1 + r, -meses)) / r;
  if (vp(hi) > liquido) return null;
  for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (vp(mid) > liquido) lo = mid; else hi = mid; }
  return arred((Math.pow(1 + (lo + hi) / 2, 12) - 1) * 100);
}

function baseFinanciamento(b, prefixo, rotulo) {
  const prazo = numero(b[prefixo + '_prazo_meses'] ?? b.prazo_meses);
  if (!Number.isFinite(prazo) || !Number.isInteger(prazo) || prazo < 1 || prazo > 420) return { erro: rotulo + ': prazo em meses entre 1 e 420.' };
  const sistema = String(b[prefixo + '_sistema'] || b.sistema || 'price').trim().toLowerCase();
  if (!['price', 'sac'].includes(sistema)) return { erro: rotulo + ': sistema PRICE ou SAC.' };
  const taxa = taxaMensal(b, prefixo, rotulo);
  if (taxa.erro) return taxa;
  const seguro = numero(b[prefixo + '_seguro_mensal']) ?? 0;
  const tarifa = numero(b[prefixo + '_tarifa_mensal']) ?? 0;
  if (!Number.isFinite(seguro) || seguro < 0 || !Number.isFinite(tarifa) || tarifa < 0) return { erro: rotulo + ': seguro/tarifa mensal inválido.' };
  return { prazo, sistema, taxa, seguro, tarifa };
}

function resultadoFinanciamento(rotulo, modalidade, principal, base, extras) {
  const f = fluxoPriceSac(principal, base.taxa.i, base.prazo, base.sistema);
  const acrescimo = base.seguro + base.tarifa;
  const prestacaoMedia = f.total_parcelas / base.prazo + acrescimo;
  return {
    modalidade, rotulo, sistema: base.sistema.toUpperCase(), prazo_meses: base.prazo,
    principal: arred(principal),
    taxa_mensal_percentual: base.taxa.taxa_mensal_percentual ?? base.taxa.taxa_mensal_equivalente_percentual,
    taxa_anual_percentual: base.taxa.taxa_anual_percentual ?? base.taxa.taxa_anual_equivalente_percentual,
    parcela_primeira: arred(f.parcela_primeira + acrescimo),
    parcela_ultima: arred(f.parcela_ultima + acrescimo),
    seguro_tarifa_mensal: arred(acrescimo),
    total_pago: arred(f.total_parcelas + acrescimo * base.prazo),
    juros_total: arred(f.juros_total),
    ...extras
  };
}

function simularCGI(b) {
  const avaliacao = numero(b.cgi_valor_avaliacao);
  const pretendido = numero(b.cgi_valor_pretendido);
  const saldoGarantido = numero(b.cgi_saldo_ja_garantido) ?? 0;
  const despesas = numero(b.cgi_despesas_acessorias_financiadas) ?? 0;
  const custosIniciais = numero(b.cgi_custos_iniciais) ?? 0;
  if (!Number.isFinite(avaliacao) || avaliacao <= 0) return { erro: 'CGI: informe o valor de avaliação do imóvel.' };
  if (!Number.isFinite(pretendido) || pretendido <= 0) return { erro: 'CGI: informe o valor pretendido.' };
  if (![saldoGarantido, despesas, custosIniciais].every(v => Number.isFinite(v) && v >= 0)) return { erro: 'CGI: saldo/despesas/custos inválidos.' };
  if (custosIniciais >= pretendido) return { erro: 'CGI: custos iniciais maiores que o valor pretendido.' };
  // Res. CMN 4.676/2018, art. 6o, II: residencial PF, cota maxima 60%
  // (principal + despesas acessorias); soma com saldos ja garantidos.
  const teto = avaliacao * 0.60;
  const usado = pretendido + despesas + saldoGarantido;
  if (usado > teto + 0.01) return { erro: 'CGI: passa do teto normativo de 60% da avaliação (Res. CMN 4.676/2018). Teto total R$ ' + teto.toFixed(2) + '; pretendido + despesas + saldo já garantido = R$ ' + usado.toFixed(2) + '. Máximo novo ≈ R$ ' + Math.max(0, teto - saldoGarantido - despesas).toFixed(2) + '.' };
  const base = baseFinanciamento(b, 'cgi', 'CGI');
  if (base.erro) return base;
  const principal = pretendido + despesas;
  const r = resultadoFinanciamento('CGI — crédito com garantia de imóvel', 'cgi', principal, base, {
    valor_avaliacao: arred(avaliacao), valor_pretendido: arred(pretendido),
    saldo_ja_garantido: arred(saldoGarantido), despesas_acessorias_financiadas: arred(despesas),
    ltv_percentual: arred(usado / avaliacao * 100), teto_60_percentual: arred(teto),
    aviso: 'Teto de 60% da avaliação p/ imóvel residencial PF (Res. CMN 4.676/2018), somando saldo já garantido e despesas. Sujeito a avaliação, análise de crédito/renda e registro; inadimplência pode levar à consolidação/leilão do imóvel (Lei 9.514/1997). Extensão de garantia só com o mesmo credor (Lei 14.711/2023) e atraso pode vencer as demais operações.'
  });
  r.cet_anual_percentual = cetAnual(pretendido - custosIniciais, r.total_pago / base.prazo, base.prazo);
  return r;
}

function simularConsorcioImobiliario(b) {
  const credito = numero(b.consorcio_credito);
  const prazo = numero(b.consorcio_prazo_meses ?? b.prazo_meses);
  const admPct = numero(b.consorcio_taxa_administracao_percentual);
  if (!Number.isFinite(credito) || credito <= 0) return { erro: 'Consórcio imobiliário: informe o crédito (carta).' };
  if (!Number.isFinite(prazo) || !Number.isInteger(prazo) || prazo < 1 || prazo > 240) return { erro: 'Consórcio imobiliário: prazo do grupo em meses entre 1 e 240 (o do contrato).' };
  if (admPct === null) return { erro: 'Consórcio imobiliário: informe a taxa de administração total do plano (%). A lei não fixa teto; sem ela, não inventamos.' };
  if (!Number.isFinite(admPct) || admPct < 0 || admPct > 60) return { erro: 'Consórcio imobiliário: taxa de administração total entre 0 e 60%.' };
  const fundoPct = numero(b.consorcio_fundo_reserva_percentual) ?? 0;
  const seguroPct = numero(b.consorcio_seguro_percentual) ?? 0;
  const seguroMes = numero(b.consorcio_seguro_mensal) ?? 0;
  const lanceProprio = numero(b.consorcio_lance_proprio) ?? 0;
  const lanceEmbutido = numero(b.consorcio_lance_embutido) ?? 0;
  const antecipacaoAdm = numero(b.consorcio_antecipacao_adm) ?? 0;
  if (![fundoPct, seguroPct, seguroMes, lanceProprio, lanceEmbutido, antecipacaoAdm].every(v => Number.isFinite(v) && v >= 0)) return { erro: 'Consórcio imobiliário: fundo/seguro/lance/antecipação inválidos.' };
  if (fundoPct > 20 || seguroPct > 20) return { erro: 'Consórcio imobiliário: fundo de reserva/seguro percentual fora do razoável; confira o contrato.' };
  if (lanceEmbutido >= credito) return { erro: 'Consórcio imobiliário: lance embutido precisa ser menor que a carta.' };
  const taxaAdm = credito * admPct / 100;
  if (antecipacaoAdm > taxaAdm) return { erro: 'Consórcio imobiliário: antecipação da taxa de administração não pode passar da taxa total (é adiantamento deduzido, Lei 11.795/2008 art. 27).' };
  const fundo = credito * fundoPct / 100;
  const seguroTotal = credito * seguroPct / 100 + seguroMes * prazo;
  const totalPlano = credito + taxaAdm + fundo + seguroTotal;
  const parcela = (credito + taxaAdm + fundo) / prazo + credito * seguroPct / 100 / prazo + seguroMes;
  const valorImovel = numero(b.consorcio_valor_imovel);
  const despesasVinculadas = numero(b.consorcio_despesas_vinculadas) ?? 0;
  if (despesasVinculadas > 0) {
    // Res. BCB 285/2023: diferenca carta x imovel pode pagar despesas
    // vinculadas ate 10% do credito.
    if (despesasVinculadas > credito * 0.10 + 0.01) return { erro: 'Consórcio imobiliário: despesas vinculadas com a diferença da carta até 10% do crédito (Res. BCB 285/2023).' };
    if (valorImovel !== null && Number.isFinite(valorImovel) && despesasVinculadas > Math.max(0, credito - valorImovel) + 0.01) return { erro: 'Consórcio imobiliário: despesas vinculadas só até a diferença entre a carta e o valor do imóvel.' };
  }
  return {
    modalidade: 'consorcio_imobiliario', rotulo: 'Consórcio imobiliário',
    credito: arred(credito), credito_liquido_apos_lance_embutido: arred(credito - lanceEmbutido),
    prazo_meses: prazo, taxa_administracao_percentual: admPct, taxa_administracao: arred(taxaAdm),
    antecipacao_adm: arred(antecipacaoAdm), fundo_reserva: arred(fundo), seguro_total: arred(seguroTotal),
    parcela: arred(parcela), total_plano: arred(totalPlano),
    lance_proprio: arred(lanceProprio), lance_embutido: arred(lanceEmbutido),
    saldo_estimado_apos_lances: arred(Math.max(0, totalPlano - lanceProprio - lanceEmbutido)),
    indice_reajuste: texto(b.consorcio_indice_reajuste, 80) || 'não informado — valores de hoje, sem correção',
    aviso: 'Não é financiamento: sem juros, com taxa de administração/fundo/seguro do contrato (Lei 11.795/2008). Sem garantia de contemplação nem de data (sorteio/lance); crédito até o 3º dia útil após homologação (Res. BCB 285/2023). Confira se a administradora é autorizada pelo BCB.'
  };
}

function simularIntervenienteQuitante(b) {
  const preco = numero(b.iq_preco_venda);
  const avaliacao = numero(b.iq_valor_avaliacao);
  const saldo = numero(b.iq_saldo_devedor_liquidacao);
  const financiamento = numero(b.iq_valor_financiamento);
  const custosVendedor = numero(b.iq_custos_vendedor) ?? 0;
  const custosComprador = numero(b.iq_custos_comprador) ?? 0;
  if (!Number.isFinite(preco) || preco <= 0) return { erro: 'Interveniente quitante: informe o preço de venda.' };
  if (!Number.isFinite(avaliacao) || avaliacao <= 0) return { erro: 'Interveniente quitante: informe o valor de avaliação.' };
  if (!Number.isFinite(saldo) || saldo < 0) return { erro: 'Interveniente quitante: informe o saldo devedor na data da liquidação (valor da carta/boleto, não o de hoje).' };
  if (!Number.isFinite(financiamento) || financiamento <= 0) return { erro: 'Interveniente quitante: informe o valor do novo financiamento do comprador.' };
  if (![custosVendedor, custosComprador].every(v => Number.isFinite(v) && v >= 0)) return { erro: 'Interveniente quitante: custos inválidos.' };
  const base = baseFinanciamento(b, 'iq', 'Interveniente quitante');
  if (base.erro) return base;
  // Aquisicao residencial PF: cota 80%, 90% no SAC (Res. CMN 4.676/2018).
  const cotaMax = base.sistema === 'sac' ? 0.90 : 0.80;
  if (financiamento > avaliacao * cotaMax + 0.01) return { erro: 'Interveniente quitante: financiamento passa da cota de ' + (cotaMax * 100) + '% da avaliação para ' + base.sistema.toUpperCase() + ' (Res. CMN 4.676/2018). Máximo ≈ R$ ' + (avaliacao * cotaMax).toFixed(2) + '.' };
  const complemento = Math.max(0, saldo - financiamento);
  const r = resultadoFinanciamento('Interveniente quitante', 'interveniente_quitante', financiamento, base, {
    preco_venda: arred(preco), valor_avaliacao: arred(avaliacao),
    saldo_devedor_liquidacao: arred(saldo), valor_financiamento: arred(financiamento),
    ltv_percentual: arred(financiamento / avaliacao * 100),
    liquido_vendedor: arred(preco - saldo - custosVendedor),
    entrada_comprador: arred(Math.max(0, preco - financiamento) + custosComprador),
    complemento_para_quitar_saldo: arred(complemento),
    aviso: 'O novo banco quita o saldo do vendedor (carta de interveniência + boleto de liquidação); quitada a dívida, termo de quitação em até 30 dias (Lei 9.514/1997). Não é portabilidade nem transferência: assumir contrato exige anuência expressa do credor. Sujeito a aprovação do comprador, avaliação e registro.'
  });
  r.cet_anual_percentual = cetAnual(financiamento, r.total_pago / base.prazo, base.prazo);
  return r;
}

function simularCusteio(b, pronaf) {
  const prefixo = pronaf ? 'pronaf' : 'custeio';
  const rotulo = pronaf ? 'Pronaf Custeio' : 'Custeio rural';
  const anoAgricola = texto(b[prefixo + '_ano_agricola'] || b.ano_agricola, 20);
  if (!anoAgricola) return { erro: rotulo + ': informe o ano agrícola (ex.: 2026/2027). Taxa de Plano Safra muda todo 1º de julho; não fixamos sem safra.' };
  const valor = numero(b[prefixo + '_valor']);
  const prazo = numero(b[prefixo + '_prazo_meses']);
  const carencia = numero(b[prefixo + '_carencia_meses']) ?? 0;
  const taxaAnual = numero(b[prefixo + '_taxa_anual_percentual']);
  if (!Number.isFinite(valor) || valor <= 0) return { erro: rotulo + ': informe o valor do crédito/orçamento.' };
  if (!Number.isFinite(prazo) || !Number.isInteger(prazo) || prazo < 1 || prazo > 60) return { erro: rotulo + ': prazo em meses entre 1 e 60.' };
  if (!Number.isFinite(carencia) || !Number.isInteger(carencia) || carencia < 0 || carencia >= prazo) return { erro: rotulo + ': carência menor que o prazo.' };
  if (taxaAnual === null) return { erro: rotulo + ': informe a taxa efetiva anual da linha (% a.a.). Sem taxa informada, não inventamos.' };
  if (!Number.isFinite(taxaAnual) || taxaAnual < 0 || taxaAnual > 50) return { erro: rotulo + ': taxa anual entre 0 e 50% ao ano.' };
  const desconto = numero(b[prefixo + '_desconto_pp']) ?? 0;
  if (!Number.isFinite(desconto) || desconto < 0 || desconto > taxaAnual) return { erro: rotulo + ': desconto em pontos percentuais inválido.' };
  if (desconto > 0 && !sim(b[prefixo + '_condicao_desconto'])) return { erro: rotulo + ': desconto só entra com a condição da linha marcada (ex.: CAR regular/prática sustentável/adimplência).' };
  const taxaEfetiva = taxaAnual - desconto;
  const seguro = numero(b[prefixo + '_seguro_proagro']) ?? 0;
  const custos = numero(b[prefixo + '_custos_projeto']) ?? 0;
  if (![seguro, custos].every(v => Number.isFinite(v) && v >= 0)) return { erro: rotulo + ': seguro/Proagro ou custos inválidos.' };
  const forma = String(b[prefixo + '_forma'] || 'unico').trim().toLowerCase();
  if (!['unico', 'parcelado'].includes(forma)) return { erro: rotulo + ': forma único no vencimento ou parcelado.' };
  const iAnual = taxaEfetiva / 100;
  const iMensal = Math.pow(1 + iAnual, 1 / 12) - 1;
  let saida;
  if (forma === 'unico') {
    const montante = valor * Math.pow(1 + iAnual, prazo / 12);
    saida = { pagamento_unico_vencimento: arred(montante + seguro + custos), juros_total: arred(montante - valor) };
  } else {
    const principalCarencia = valor * Math.pow(1 + iMensal, carencia);
    const mesesPagando = prazo - carencia;
    const sistema = String(b[prefixo + '_sistema'] || 'price').trim().toLowerCase();
    if (!['price', 'sac'].includes(sistema)) return { erro: rotulo + ': sistema PRICE ou SAC.' };
    const f = fluxoPriceSac(principalCarencia, iMensal, mesesPagando, sistema);
    saida = { sistema: sistema.toUpperCase(), meses_pagando: mesesPagando,
      parcela_primeira: arred(f.parcela_primeira), parcela_ultima: arred(f.parcela_ultima),
      total_parcelas: arred(f.total_parcelas + seguro + custos), juros_total: arred(f.total_parcelas - valor) };
  }
  return {
    modalidade: pronaf ? 'pronaf' : 'custeio_rural', rotulo, ano_agricola: anoAgricola,
    valor_credito: arred(valor), prazo_meses: prazo, carencia_meses: carencia, forma,
    taxa_anual_percentual: taxaAnual, desconto_pp: desconto, taxa_efetiva_anual_percentual: arred(taxaEfetiva),
    seguro_proagro: arred(seguro), custos_projeto: arred(custos), ...saida,
    aviso: pronaf
      ? 'Pronaf exige CAF válido com enquadramento e contratação em instituição credenciada, que decide a concessão. Taxa/limite/prazo conferidos com as regras do Pronaf Custeio da safra informada; bônus só nas linhas e condições previstas.'
      : 'Condições dependem de programa, fonte de recursos e ano agrícola (Manual de Crédito Rural). Taxa/limite são os da linha informada; garantia, seguro/Proagro e projeto conforme o agente financeiro.'
  };
}

// Tetos Pronaf Custeio (BNDES, safra ate 30/06/2027) por categoria.
const PRONAF_TETOS = {
  biodiversidade: { teto: 1, rotulo: 'biodiversidade/sociobiodiversidade' },
  alimentos_basicos: { teto: 2, rotulo: 'alimentos básicos' },
  pequeno_pecuario: { teto: 2, rotulo: 'operações somadas até R$ 28 mil/ano ou custeio pecuário' },
  milho_outros: { teto: 5.5, rotulo: 'milho acima de R$ 28 mil e demais culturas/criações' },
  soja_algodao_bovino_corte: { teto: 7.5, rotulo: 'soja, algodão e bovinocultura de corte' }
};
const PRONAF_PRAZOS = {
  agricola_demais: 11, permanentes: 14, cafe_fruti: 20, bienais_florestal: 24,
  acafrao_palmeira: 36, pecuario_demais: 10, confinamento: 6,
  recria_extensiva: 12, engorda_extensiva: 8, avicultura: 20
};

function simularPronaf(b) {
  if (!sim(b.pronaf_caf_valido)) return { erro: 'Pronaf: sem CAF válido com enquadramento no Pronaf não há simulação válida — regularize o CAF primeiro.' };
  const area = numero(b.pronaf_area_modulos_fiscais);
  const rendaFamiliar = numero(b.pronaf_renda_bruta_familiar);
  const percRenda = numero(b.pronaf_percentual_renda_estabelecimento);
  if (!Number.isFinite(area) || area <= 0) return { erro: 'Pronaf: informe a área em módulos fiscais.' };
  if (area > 4) return { erro: 'Pronaf: área acima de 4 módulos fiscais não enquadra (MCR 10-2).' };
  if (!Number.isFinite(rendaFamiliar) || rendaFamiliar < 0) return { erro: 'Pronaf: informe a renda bruta familiar dos 12 meses anteriores ao CAF.' };
  if (rendaFamiliar > 500000) return { erro: 'Pronaf: renda bruta familiar acima de R$ 500 mil não enquadra (MCR 10-2).' };
  if (!Number.isFinite(percRenda) || percRenda < 0 || percRenda > 100) return { erro: 'Pronaf: informe o % da renda bruta familiar vindo do estabelecimento.' };
  if (percRenda < 50) return { erro: 'Pronaf: menos de 50% da renda bruta familiar do estabelecimento não enquadra (MCR 10-2).' };
  const categoria = String(b.pronaf_categoria || '').trim().toLowerCase();
  if (!PRONAF_TETOS[categoria]) return { erro: 'Pronaf: escolha a categoria/cultura — a taxa depende dela.' };
  const tipoPrazo = String(b.pronaf_tipo_prazo || '').trim().toLowerCase();
  if (!PRONAF_PRAZOS[tipoPrazo]) return { erro: 'Pronaf: escolha o tipo de cultura/criação — o prazo máximo depende dele.' };
  const valor = numero(b.pronaf_valor);
  const jaContratado = numero(b.pronaf_ja_contratado_ano) ?? 0;
  if (!Number.isFinite(jaContratado) || jaContratado < 0) return { erro: 'Pronaf: valor já contratado no ano agrícola inválido.' };
  if (Number.isFinite(valor) && valor + jaContratado > 250000) return { erro: 'Pronaf Custeio: limite de R$ 250 mil por ano agrícola e beneficiária final (BNDES/MCR). Já contratado + pretendido passa do limite.' };
  if (categoria === 'pequeno_pecuario' && Number.isFinite(valor) && valor + jaContratado > 28000 && !sim(b.pronaf_pecuario)) {
    return { erro: 'Pronaf: faixa de até 2% a.a. por valor só com operações somadas até R$ 28 mil/ano (ou custeio pecuário). Marque pecuário ou escolha a categoria certa.' };
  }
  const taxa = numero(b.pronaf_taxa_anual_percentual);
  if (taxa !== null && Number.isFinite(taxa) && taxa > PRONAF_TETOS[categoria].teto) {
    return { erro: 'Pronaf: taxa informada acima do teto de ' + PRONAF_TETOS[categoria].teto + '% a.a. para ' + PRONAF_TETOS[categoria].rotulo + ' (BNDES Pronaf Custeio). Confira a linha/categoria.' };
  }
  const prazo = numero(b.pronaf_prazo_meses);
  if (Number.isFinite(prazo) && prazo > PRONAF_PRAZOS[tipoPrazo]) {
    return { erro: 'Pronaf: prazo acima do máximo de ' + PRONAF_PRAZOS[tipoPrazo] + ' meses para esse tipo (BNDES Pronaf Custeio).' };
  }
  const r = simularCusteio(b, true);
  if (r.erro) return r;
  r.categoria = categoria; r.categoria_rotulo = PRONAF_TETOS[categoria].rotulo;
  r.teto_taxa_anual_percentual = PRONAF_TETOS[categoria].teto;
  r.prazo_maximo_meses = PRONAF_PRAZOS[tipoPrazo];
  r.limite_ano_agricola = 250000; r.ja_contratado_ano = arred(jaContratado);
  return r;
}

const SIMULADORES = {
  cgi: simularCGI,
  consorcio: simularConsorcioImobiliario,
  consorcio_imobiliario: simularConsorcioImobiliario,
  interveniente_quitante: simularIntervenienteQuitante,
  custeio_rural: b => simularCusteio(b, false),
  pronaf: simularPronaf
};

function simularCreditoImobiliario(corpo) {
  const b = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : {};
  let modalidades = Array.isArray(b.modalidades) ? b.modalidades.map(m => String(m).trim().toLowerCase()) : [];
  if (!modalidades.length && b.modalidade) modalidades = [String(b.modalidade).trim().toLowerCase()];
  if (!modalidades.length) return { erro: 'Escolha ao menos uma modalidade: cgi, consorcio, interveniente_quitante, custeio_rural ou pronaf.' };
  modalidades = [...new Set(modalidades)];
  const invalidas = modalidades.filter(m => !SIMULADORES[m]);
  if (invalidas.length) return { erro: 'Modalidade inválida: cgi, consorcio, interveniente_quitante, custeio_rural e/ou pronaf.' };
  const resultados = [];
  for (const m of modalidades) {
    const r = SIMULADORES[m](b);
    if (r.erro) return r;
    resultados.push(r);
  }
  return { resultados, aviso_geral: 'Simulação com parâmetros informados e tetos normativos conferidos. Não é aprovação, contemplação nem proposta de banco/administradora.' };
}

function resumoLead(resultado) {
  const fmt = v => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
  return 'Simulador do site: ' + resultado.resultados.map(r =>
    r.rotulo + (r.parcela ? ' parcela ' + fmt(r.parcela) : '') +
    (r.parcela_primeira ? ' primeira ' + fmt(r.parcela_primeira) : '') +
    (r.pagamento_unico_vencimento ? ' pagamento único ' + fmt(r.pagamento_unico_vencimento) : '')
  ).join(' | ') + '. Parâmetros informados pelo visitante; conferir com banco/administradora/agente financeiro.';
}

function registrarCreditoImobiliarioSimuladores(app, contexto) {
  function empresaImobiliaria(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    if (segmento !== 'imobiliaria') {
      res.status(400).json({ sucesso: false, erro: 'Simuladores CGI/consórcio/interveniente quitante/custeio/Pronaf só na Imobiliária (Crédito Imobiliário).' });
      return null;
    }
    return empresaId;
  }

  app.post('/api/v2/credito-imobiliario/simuladores/simular', (req, res) => {
    try {
      if (!empresaImobiliaria(req, res)) return;
      const u = req.usuario || {};
      const role = String(u.role || '').trim().toLowerCase();
      const pode = u.master === true || Number(u.nivel_permissao || 0) >= 5 ||
        ['admin','adm','administrador','administrador geral','gerente','gerente-locacao','corretor-imobiliario','corretor-credito-imobiliario','analista-credito-imobiliario','financeiro'].includes(role);
      if (!pode) return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para simular no Crédito Imobiliário.' });
      const resultado = simularCreditoImobiliario(req.body);
      if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
      res.json({ sucesso: true, lead_registrado: false, ...resultado });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível simular agora. Tente novamente.' }); }
  });

  app.post('/api/v2/credito-imobiliario/simuladores/site', (req, res) => {
    try {
      const empresaId = empresaImobiliaria(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const resultado = simularCreditoImobiliario(b);
      if (resultado.erro) return res.status(400).json({ sucesso: false, erro: resultado.erro });
      const nome = texto(b.nome, 120), telefone = texto(b.telefone, 40), email = texto(b.email, 120);
      let lead = false;
      if (sim(b.consentimento_lgpd) && nome && (telefone || email)) {
        if (typeof contexto.lerSegmentoNovo !== 'function' || typeof contexto.salvarSegmentoNovo !== 'function') {
          return res.status(503).json({ sucesso: false, erro: 'Simulação calculada, mas o registro do lead está indisponível agora.' });
        }
        const dados = contexto.lerSegmentoNovo('imobiliaria', empresaId);
        dados.cci_captacoes = Array.isArray(dados.cci_captacoes) ? dados.cci_captacoes : [];
        const duplicado = dados.cci_captacoes.some(l =>
          String(l.origem || '') === 'site-simuladores-cci' && String(l.status || '') === 'Novo' &&
          ((telefone && String(l.telefone || '') === telefone) || (email && String(l.email || '').toLowerCase() === email.toLowerCase())));
        if (!duplicado) {
          dados.cci_captacoes.push({
            id: 'cap-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
            nome, telefone, email, origem: 'site-simuladores-cci',
            consentimento_lgpd: 'Sim', status: 'Novo',
            resultado: resumoLead(resultado),
            observacoes: 'Contato autorizado (LGPD) para falar desta simulação.',
            criado_em: contexto.agora()
          });
          contexto.salvarSegmentoNovo('imobiliaria', dados, empresaId);
        }
        lead = true;
      }
      res.json({ sucesso: true, lead_registrado: lead, ...resultado });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível simular agora. Tente novamente.' }); }
  });
}

module.exports = { registrarCreditoImobiliarioSimuladores, simularCreditoImobiliario };
