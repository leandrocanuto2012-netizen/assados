'use strict';

// Mecanica / oficina (Leandro, 2026-12-26, segundo lote apos Lava Car):
// clientes, veiculos/placa/chassi/km, agenda por elevador/box com
// conflito, ordem de servico (diagnostico, orcamento pecas + mao de
// obra so com precos cadastrados/informados, aprovacao do cliente
// registrada, execucao, teste, pronto, entregue), checklist de
// entrada/avarias/combustivel, pecas com estoque e aplicacao por
// veiculo, fornecedores/compras, garantia de servicos/pecas com
// vencimento calculado da data informada, revisao preventiva por
// km/data com avisos, venda vinculada ao PDV/caixa existente (sem
// duplicar), comissao do mecanico e assinatura/plano de manutencao
// opcional. Funcao nova: nasce no server-supabase2. Dados reais, nada
// forcado: preco, taxa, prazo de garantia e comissao so os
// cadastrados/informados. Cliente no site so le os dados dele (a
// aprovacao do orcamento e registrada pela equipe com o canal
// informado — cliente nao escreve).

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'mecanica';
const COLECOES = [
  'clientes_mec', 'veiculos_mec', 'servicos_mec', 'agenda_mec',
  'ordens_mec', 'pecas_mec', 'consumos_mec', 'fornecedores_mec',
  'compras_mec', 'garantias_mec', 'revisoes_mec', 'assinaturas_mec',
  'vendas_mec', 'comissoes_mec'
];
const ETAPAS_OS = ['diagnostico', 'orcamento', 'aguardando_aprovacao',
  'aprovada', 'execucao', 'teste', 'pronto', 'entregue', 'cancelada'];

const ESCRITA = {
  'gerente-mecanica': null,
  'atendente-mecanica': ['clientes_mec', 'veiculos_mec', 'servicos_mec', 'agenda_mec',
    'ordens_mec', 'garantias_mec', 'revisoes_mec', 'assinaturas_mec', 'vendas_mec'],
  atendente: ['clientes_mec', 'veiculos_mec', 'agenda_mec', 'ordens_mec',
    'revisoes_mec', 'assinaturas_mec', 'vendas_mec'],
  mecanico: ['agenda_mec', 'ordens_mec', 'consumos_mec', 'garantias_mec', 'revisoes_mec'],
  'auxiliar-mecanica': ['ordens_mec', 'consumos_mec', 'pecas_mec'],
  'caixa-mecanica': ['clientes_mec', 'assinaturas_mec', 'vendas_mec', 'ordens_mec'],
  caixa: ['assinaturas_mec', 'vendas_mec'],
  financeiro: ['assinaturas_mec', 'vendas_mec', 'comissoes_mec', 'pecas_mec',
    'fornecedores_mec', 'compras_mec'],
  'cliente-mecanica': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-mecanica', 'atendente-mecanica', 'atendente',
  'mecanico', 'auxiliar-mecanica', 'caixa-mecanica', 'caixa', 'financeiro', 'vendedor', 'supervisor'];

function txt(v) { return String(v == null ? '' : v).trim(); }
function norm(v) {
  return txt(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
function num(v) {
  if (v === null || v === undefined || txt(v) === '') return null;
  const n = Number(txt(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function inteiro(v) {
  const n = num(v);
  return n === null ? null : (Number.isInteger(n) ? n : NaN);
}
function arred(v) { return Math.round(v * 100) / 100; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function somaDias(iso, dias) {
  const d = new Date(Date.parse(iso + 'T00:00:00Z') + dias * 86400000);
  return d.toISOString().slice(0, 10);
}
function sim(v) { return ['sim', 's', 'true', '1'].includes(txt(v).toLowerCase()); }
function nao(v) { return ['nao', 'não', 'n', 'false', '0'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
function horaMin(v) {
  const m = txt(v).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
function placaNorm(v) { return txt(v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function placaValida(v) {
  return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placaNorm(v)); // ABC1234 e Mercosul ABC1D23
}
function chassiNorm(v) { return txt(v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function etapaNorm(v) {
  const e = norm(v);
  const mapa = { diagnostico: 'diagnostico', avaliacao: 'diagnostico', orcamento: 'orcamento',
    aguardandoaprovacao: 'aguardando_aprovacao', aguardando: 'aguardando_aprovacao',
    aprovada: 'aprovada', aprovado: 'aprovada', execucao: 'execucao', executando: 'execucao',
    servico: 'execucao', teste: 'teste', testando: 'teste', pronto: 'pronto', pronta: 'pronto',
    entregue: 'entregue', retirado: 'entregue', cancelada: 'cancelada', cancelado: 'cancelada' };
  return mapa[e] || '';
}
function aprovacaoNorm(v) {
  const a = norm(v);
  if (['aprovado', 'aprovada', 'sim'].includes(a)) return 'Aprovado';
  if (['recusado', 'recusada', 'nao'].includes(a)) return 'Recusado';
  if (['pendente', 'aguardando', ''].includes(a)) return 'Pendente';
  return '';
}

function podeColecaoMec(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-mecanica';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente da mecanica (login pela matricula_acesso) so ve os dados
// dele; catalogo de servicos (mao de obra) com preco cadastrado;
// pecas/estoque, fornecedores, compras, consumos e comissoes nao vao
// para a area do cliente. Cliente nao escreve (aprovacao registrada
// pela equipe com o canal informado).
function filtrarDadosMec(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-mecanica') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_mec || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || '')) || (mat && txt(r.cliente_matricula).toLowerCase() === mat);
  for (const c of COLECOES) {
    if (c === 'clientes_mec') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'servicos_mec') saida[c] = (dados[c] || []).map(r => { const x = { ...r }; delete x.custo; return x; });
    else if (['veiculos_mec', 'agenda_mec', 'ordens_mec', 'garantias_mec', 'revisoes_mec',
      'assinaturas_mec', 'vendas_mec'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

// extras: { vendasExistentes: [ids/numeros das vendas do PDV] }
function validarRegistroMec(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta mecânica. Edite o registro existente em vez de duplicar.' : null;
  };
  const existeId = (col, id) => (dados[col] || []).some(r => String(r.id) === txt(id));
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes da mecânica).' : null;
    return existeId('clientes_mec', registro.cliente_id) ? null : 'Cliente não encontrado nesta mecânica. Confira o ID em Clientes.';
  };
  const veiculoExiste = (obrigatorio) => {
    if (!txt(registro.veiculo_id)) return obrigatorio ? 'Informe o ID do veículo (cadastre em Veículos/placa).' : null;
    const v = porId('veiculos_mec', registro.veiculo_id);
    if (!v) return 'Veículo não encontrado nesta mecânica. Confira o ID em Veículos/placa.';
    if (txt(registro.cliente_id) && String(v.cliente_id || '') !== txt(registro.cliente_id)) {
      return 'Este veículo pertence a outro cliente. Confira cliente e veículo antes de gravar.';
    }
    if (!txt(registro.cliente_id) && txt(v.cliente_id)) registro.cliente_id = String(v.cliente_id);
    if (!txt(registro.placa)) registro.placa = v.placa || '';
    return null;
  };
  const ordemExiste = (obrigatorio) => {
    if (!txt(registro.ordem_id)) return obrigatorio ? 'Informe o ID da ordem de serviço.' : null;
    const o = porId('ordens_mec', registro.ordem_id);
    if (!o) return 'Ordem de serviço não encontrada nesta mecânica. Confira o ID em Ordens de serviço.';
    if (txt(registro.cliente_id) && String(o.cliente_id || '') !== txt(registro.cliente_id)) {
      return 'Esta ordem de serviço pertence a outro cliente. Confira antes de gravar.';
    }
    if (!txt(registro.cliente_id) && txt(o.cliente_id)) registro.cliente_id = String(o.cliente_id);
    if (!txt(registro.veiculo_id) && txt(o.veiculo_id)) registro.veiculo_id = String(o.veiculo_id);
    if (!txt(registro.placa) && txt(o.placa)) registro.placa = o.placa;
    return null;
  };
  const pdvConfere = () => {
    if (!txt(registro.venda_pdv_id)) return null;
    const doPdv = (ex.vendasExistentes || []).map(String);
    return doPdv.includes(txt(registro.venda_pdv_id)) ? null
      : 'Venda do PDV não encontrada nesta empresa. Confira o nº/id no PDV existente — aqui não se cria caixa duplicado.';
  };
  const comissao = () => {
    const pct = num(registro.comissao_percentual);
    if (pct === null) return null;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão do mecânico entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'nascimento', 'previsao_pronto',
    'validade', 'data_inicio', 'data_proxima', 'aprovacao_data', 'previsao_entrega', 'data_entrega']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_mec') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' cadastrado na mecânica.';
    return null;
  }
  if (colecao === 'veiculos_mec') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.placa)) return 'Informe a placa do veículo.';
    if (!placaValida(registro.placa)) return 'Placa inválida: use o formato ABC1234 ou ABC1D23 (Mercosul).';
    registro.placa = placaNorm(registro.placa);
    if (existentes.some(r => String(r.id) !== String(registro.id || '') && placaNorm(r.placa) === registro.placa)) {
      return 'Placa ' + registro.placa + ' já cadastrada nesta mecânica. Edite o veículo existente em vez de duplicar.';
    }
    if (txt(registro.chassi)) {
      registro.chassi = chassiNorm(registro.chassi);
      if (registro.chassi.length !== 17) return 'Chassi precisa ter 17 caracteres (ou ficar em branco). Confira o documento do veículo.';
      if (existentes.some(r => String(r.id) !== String(registro.id || '') && chassiNorm(r.chassi) === registro.chassi)) {
        return 'Chassi já cadastrado nesta mecânica. Edite o veículo existente em vez de duplicar.';
      }
    }
    const renavam = txt(registro.renavam).replace(/\D/g, '');
    if (renavam && ![9, 11].includes(renavam.length)) return 'Renavam precisa ter 9 ou 11 dígitos (ou ficar em branco).';
    if (renavam) registro.renavam = renavam;
    const km = num(registro.km_atual);
    if (km !== null && (!Number.isFinite(km) || km < 0)) return 'Km atual do veículo inválido (não pode ser negativo).';
    const ano = inteiro(registro.ano);
    if (ano !== null && (!Number.isFinite(ano) || ano < 1900 || ano > 2100)) return 'Ano do veículo inválido.';
    if (!txt(registro.modelo) && !txt(registro.marca)) return 'Informe marca e/ou modelo do veículo.';
    registro.resultado = 'Veículo ' + registro.placa +
      ' (' + [registro.marca, registro.modelo, registro.cor, registro.ano].map(txt).filter(Boolean).join(' ') + ')' +
      (km !== null ? ' com ' + km + ' km' : '') + ' cadastrado.';
    return null;
  }
  if (colecao === 'servicos_mec') {
    if (!txt(registro.nome)) return 'Informe o nome do serviço de mão de obra (ex.: Troca de embreagem, Revisão completa).';
    const e = dup('nome', 'Serviço'); if (e) return e;
    const erroPreco = naoNegativo('preco', 'Preço da mão de obra'); if (erroPreco) return erroPreco;
    const horas = num(registro.tempo_horas);
    if (horas !== null && (!Number.isFinite(horas) || horas <= 0)) return 'Tempo estimado do serviço em horas precisa ser maior que zero.';
    registro.resultado = 'Serviço ' + txt(registro.nome) + (num(registro.preco) !== null
      ? ' por R$ ' + num(registro.preco).toFixed(2) + ' de mão de obra (preço cadastrado)'
      : ' sem preço de mão de obra cadastrado — informe o preço antes de orçar (nenhum preço é inventado)') + '.';
    return null;
  }
  if (colecao === 'agenda_mec') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    if (txt(registro.servico_id) && !existeId('servicos_mec', registro.servico_id)) {
      return 'Serviço não encontrado nesta mecânica. Confira o ID em Serviços/mão de obra.';
    }
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    const ini = horaMin(registro.hora_inicio); const fim = horaMin(registro.hora_fim);
    if (ini === null || fim === null) return 'Informe hora de início e fim do agendamento (HH:MM).';
    if (fim <= ini) return 'A hora final do agendamento precisa ser depois da inicial.';
    if (!txt(registro.elevador) && !txt(registro.box)) return 'Informe o elevador/box do agendamento (ex.: Elevador 1).';
    if (!txt(registro.elevador)) registro.elevador = txt(registro.box);
    const ativa = s => !['cancelado', 'cancelada', 'entregue', 'concluido', 'concluida', 'faltou'].includes(norm(s));
    if (ativa(registro.status || 'Agendado')) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        txt(r.data) === txt(registro.data) && ativa(r.status) &&
        horaMin(r.hora_inicio) !== null && horaMin(r.hora_fim) !== null &&
        ini < horaMin(r.hora_fim) && horaMin(r.hora_inicio) < fim &&
        (norm(r.elevador || r.box) === norm(registro.elevador) ||
          String(r.veiculo_id || '') === txt(registro.veiculo_id) ||
          (txt(registro.mecanico) && norm(r.mecanico) === norm(registro.mecanico))));
      if (conflito) {
        if (norm(conflito.elevador || conflito.box) === norm(registro.elevador)) {
          return 'Conflito de horário: o ' + txt(registro.elevador) + ' já está ocupado em ' + txt(registro.data) +
            ' das ' + txt(conflito.hora_inicio) + ' às ' + txt(conflito.hora_fim) + '. Escolha outro elevador/box ou horário.';
        }
        if (String(conflito.veiculo_id || '') === txt(registro.veiculo_id)) {
          return 'Conflito de horário: este veículo já tem agendamento em ' + txt(registro.data) +
            ' das ' + txt(conflito.hora_inicio) + ' às ' + txt(conflito.hora_fim) + '.';
        }
        return 'Conflito de horário: o mecânico ' + txt(registro.mecanico) + ' já está ocupado em ' +
          txt(registro.data) + ' das ' + txt(conflito.hora_inicio) + ' às ' + txt(conflito.hora_fim) + '.';
      }
    }
    registro.resultado = 'Agendado ' + txt(registro.data) + ' ' + txt(registro.hora_inicio) + '–' +
      txt(registro.hora_fim) + ' no ' + txt(registro.elevador) + ' (placa ' + (txt(registro.placa) || '-') + ').';
    return null;
  }
  if (colecao === 'ordens_mec') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    e = clienteExiste(true); if (e) return e;
    if (txt(registro.servico_id) && !existeId('servicos_mec', registro.servico_id)) {
      return 'Serviço não encontrado nesta mecânica. Confira o ID em Serviços/mão de obra.';
    }
    if (!txt(registro.diagnostico) && !txt(registro.servico) && !txt(registro.servico_id)) {
      return 'Informe o diagnóstico e/ou o serviço da ordem (o que o cliente relatou e o que foi constatado).';
    }
    if (!txt(registro.checklist_entrada) && !txt(registro.checklist_avarias)) {
      return 'Informe o checklist de entrada/avarias (ex.: sem avarias, ou risco porta esquerda, amassado para-choque).';
    }
    if (!txt(registro.combustivel)) {
      return 'Informe o nível de combustível na entrada (ex.: 1/4, 1/2, reserva, cheio).';
    }
    const km = num(registro.km_entrada);
    if (km !== null && (!Number.isFinite(km) || km < 0)) return 'Km de entrada inválido (não pode ser negativo).';
    const etapa = etapaNorm(registro.etapa || registro.status || 'diagnostico');
    if (!etapa) {
      return 'Etapa da ordem inválida: diagnóstico, orçamento, aguardando aprovação, aprovada, execução, teste, pronto, entregue ou cancelada.';
    }
    registro.etapa = etapa;
    const aprovacao = aprovacaoNorm(registro.aprovacao_cliente);
    if (!aprovacao) return 'Aprovação do cliente inválida: Pendente, Aprovado ou Recusado (registre o canal em aprovação — registro).';
    registro.aprovacao_cliente = aprovacao;
    if (['aprovada', 'execucao', 'teste', 'pronto', 'entregue'].includes(etapa) && aprovacao !== 'Aprovado') {
      return 'A ordem só entra em execução/teste/pronto/entregue com a aprovação do cliente registrada (Aprovado + canal/data). Sem aprovação, deixe em diagnóstico/orçamento/aguardando aprovação.';
    }
    if (aprovacao === 'Aprovado' && !txt(registro.aprovacao_registro) && !dataValida(registro.aprovacao_data)) {
      return 'Registre como o cliente aprovou o orçamento (canal: presencial/WhatsApp/telefone/assinatura) e/ou a data da aprovação — aprovação não se inventa.';
    }
    // Orcamento: pecas (valor informado dos itens) + mao de obra
    // (informada ou preco cadastrado do servico) - desconto informado.
    // Total sempre calculado dos itens informados.
    let pecas = num(registro.valor_pecas);
    if (pecas !== null && (!Number.isFinite(pecas) || pecas < 0)) return 'Valor das peças do orçamento inválido (não pode ser negativo).';
    if (pecas === null) pecas = 0;
    let maoObra = num(registro.valor_mao_obra);
    let fonteMaoObra = 'informada';
    if (maoObra !== null && (!Number.isFinite(maoObra) || maoObra < 0)) return 'Valor da mão de obra inválido (não pode ser negativo).';
    if (maoObra === null) {
      const serv = txt(registro.servico_id) ? porId('servicos_mec', registro.servico_id) : null;
      const preco = serv ? num(serv.preco) : null;
      if (preco !== null && Number.isFinite(preco) && preco >= 0) {
        maoObra = preco; fonteMaoObra = 'preço cadastrado do serviço';
      }
    }
    const totalInformado = num(registro.valor_total);
    if (totalInformado !== null && (!Number.isFinite(totalInformado) || totalInformado < 0)) {
      return 'Valor total da ordem inválido (não pode ser negativo).';
    }
    if (maoObra === null && totalInformado === null && pecas === 0) {
      if (['diagnostico', 'orcamento', 'aguardando_aprovacao'].includes(etapa)) {
        registro.valor_pecas = '0'; registro.valor_total = '0';
        registro.orcamento_fonte = 'orçamento ainda sem valores — informe peças/mão de obra (nenhum preço é inventado)';
      } else {
        return 'Informe o orçamento (peças e/ou mão de obra) ou cadastre o preço do serviço — nenhum preço é inventado.';
      }
    } else {
      if (maoObra === null) maoObra = 0;
      let desconto = num(registro.desconto);
      if (desconto !== null && (!Number.isFinite(desconto) || desconto < 0)) return 'Desconto do orçamento inválido.';
      if (desconto === null) desconto = 0;
      const total = arred(pecas + maoObra - desconto);
      if (total < 0) return 'Desconto maior que peças + mão de obra: o total do orçamento não pode ficar negativo.';
      registro.valor_pecas = String(arred(pecas));
      registro.valor_mao_obra = String(arred(maoObra));
      registro.desconto = String(arred(desconto));
      registro.valor_total = String(total);
      registro.orcamento_fonte = 'peças informadas + mão de obra (' + fonteMaoObra + ')' +
        (desconto > 0 ? ' − desconto informado' : '');
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'OS da placa ' + (txt(registro.placa) || '-') + ' na etapa ' + etapa +
      ': orçamento R$ ' + num(registro.valor_total).toFixed(2) +
      ' (peças R$ ' + num(registro.valor_pecas).toFixed(2) +
      ' + mão de obra R$ ' + num(registro.valor_mao_obra || 0).toFixed(2) + ')' +
      '; aprovação do cliente: ' + aprovacao +
      (registro.valor_comissao ? '; comissão do mecânico R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'pecas_mec') {
    if (!txt(registro.nome)) return 'Informe o nome da peça (ex.: Pastilha de freio dianteira, Filtro de óleo).';
    const e = dup('codigo', 'Código da peça'); if (e) return e;
    for (const [campo, rotulo] of [['quantidade', 'Quantidade em estoque'], ['estoque_minimo', 'Estoque mínimo'],
      ['custo', 'Custo da peça'], ['preco_venda', 'Preço de venda da peça']]) {
      const erro = naoNegativo(campo, rotulo); if (erro) return erro;
    }
    if (num(registro.quantidade) === null) return 'Informe a quantidade em estoque da peça (nunca negativa).';
    registro.resultado = 'Peça ' + txt(registro.nome) + ': ' + num(registro.quantidade) +
      ' ' + (txt(registro.unidade) || 'un') + ' em estoque' +
      (txt(registro.aplicacao) ? '; aplicação: ' + txt(registro.aplicacao) : '') + '.';
    return null;
  }
  if (colecao === 'consumos_mec') {
    if (!txt(registro.peca_id)) return 'Informe o ID da peça aplicada.';
    const peca = porId('pecas_mec', registro.peca_id);
    if (!peca) return 'Peça não encontrada nesta mecânica. Cadastre em Peças/estoque.';
    let e = ordemExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade aplicada (maior que zero).';
    if (!txt(registro.peca)) registro.peca = peca.nome || '';
    let precoUnit = num(registro.preco_unitario);
    if (precoUnit !== null && (!Number.isFinite(precoUnit) || precoUnit < 0)) return 'Preço unitário da peça inválido.';
    if (precoUnit === null) precoUnit = num(peca.preco_venda);
    if (precoUnit !== null && Number.isFinite(precoUnit)) {
      registro.preco_unitario = String(arred(precoUnit));
      registro.valor_total = String(arred(qtd * precoUnit));
    }
    registro.resultado = 'Peça aplicada: ' + qtd + ' ' + (txt(registro.unidade) || peca.unidade || 'un') +
      ' de ' + (txt(registro.peca) || 'peça') +
      (registro.valor_total ? ' = R$ ' + Number(registro.valor_total).toFixed(2) : ' (sem preço de venda cadastrado/informado)') +
      (nao(registro.baixar_estoque) ? ' (sem baixar o estoque)' : ' com baixa do estoque (nunca negativo)') + '.';
    return null;
  }
  if (colecao === 'fornecedores_mec') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor de peças.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor'); if (e) return e;
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado.';
    return null;
  }
  if (colecao === 'compras_mec') {
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) {
      return 'Informe o fornecedor da compra (ID cadastrado ou nome).';
    }
    if (txt(registro.fornecedor_id) && !existeId('fornecedores_mec', registro.fornecedor_id)) {
      return 'Fornecedor não encontrado nesta mecânica. Cadastre em Fornecedores.';
    }
    let peca = null;
    if (txt(registro.peca_id)) {
      peca = porId('pecas_mec', registro.peca_id);
      if (!peca) return 'Peça não encontrada nesta mecânica. Cadastre em Peças/estoque.';
      if (!txt(registro.peca)) registro.peca = peca.nome || '';
    }
    if (!txt(registro.peca)) return 'Informe a peça comprada (ID cadastrado ou descrição).';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade comprada (maior que zero).';
    const custoUnit = num(registro.custo_unitario);
    if (custoUnit !== null && (!Number.isFinite(custoUnit) || custoUnit < 0)) return 'Custo unitário da compra inválido.';
    let total = num(registro.valor_total);
    if (total !== null && (!Number.isFinite(total) || total < 0)) return 'Valor total da compra inválido.';
    if (total === null && custoUnit !== null) total = arred(qtd * custoUnit);
    if (total === null) return 'Informe o custo unitário ou o valor total da compra — nenhum custo é inventado.';
    registro.valor_total = String(arred(total));
    if (sim(registro.entrar_estoque) && !peca) {
      return 'Para dar entrada no estoque, informe o ID da peça cadastrada (a compra sem peça cadastrada fica só registrada).';
    }
    registro.resultado = 'Compra de ' + qtd + ' × ' + txt(registro.peca) + ' por R$ ' +
      num(registro.valor_total).toFixed(2) +
      (sim(registro.entrar_estoque) ? ' com entrada no estoque da peça' : ' (sem entrada no estoque — marque Sim ao receber)') + '.';
    return null;
  }
  if (colecao === 'garantias_mec') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    e = ordemExiste(false); if (e) return e;
    if (!txt(registro.descricao) && !txt(registro.servico) && !txt(registro.peca)) {
      return 'Informe o que tem garantia (serviço e/ou peça).';
    }
    if (!dataValida(registro.data_inicio)) return 'Informe a data de início da garantia (AAAA-MM-DD) — o vencimento é calculado dela.';
    const dias = inteiro(registro.garantia_dias);
    if (dias !== null && (!Number.isFinite(dias) || dias <= 0)) return 'Prazo de garantia em dias precisa ser maior que zero (só o informado).';
    if (dias === null && !dataValida(registro.vencimento)) {
      return 'Informe o prazo de garantia em dias ou o vencimento — nenhum prazo é inventado.';
    }
    if (dias !== null) {
      const calculado = somaDias(txt(registro.data_inicio), dias);
      if (dataValida(registro.vencimento) && txt(registro.vencimento) !== calculado) {
        return 'Vencimento informado (' + txt(registro.vencimento) + ') não bate com início + ' + dias +
          ' dia(s) (' + calculado + '). Confira o prazo informado.';
      }
      registro.vencimento = calculado;
    }
    const kmGarantia = num(registro.garantia_km);
    if (kmGarantia !== null && (!Number.isFinite(kmGarantia) || kmGarantia <= 0)) return 'Garantia em km precisa ser maior que zero (só a informada).';
    registro.resultado = 'Garantia de ' + (txt(registro.descricao) || txt(registro.servico) || txt(registro.peca)) +
      ' de ' + txt(registro.data_inicio) + ' até ' + txt(registro.vencimento) +
      (dias !== null ? ' (' + dias + ' dia(s) informados)' : '') +
      (kmGarantia !== null ? ' ou ' + kmGarantia + ' km' : '') + '.';
    return null;
  }
  if (colecao === 'revisoes_mec') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    e = clienteExiste(true); if (e) return e;
    if (!txt(registro.tipo) && !txt(registro.descricao)) {
      return 'Informe o tipo da revisão preventiva (ex.: Troca de óleo, Revisão 10.000 km, Correia dentada).';
    }
    const kmAtual = num(registro.km_atual);
    const kmProxima = num(registro.km_proxima);
    if (kmAtual !== null && (!Number.isFinite(kmAtual) || kmAtual < 0)) return 'Km atual inválido.';
    if (kmProxima !== null && (!Number.isFinite(kmProxima) || kmProxima <= 0)) return 'Km da próxima revisão inválido.';
    if (kmProxima === null && !dataValida(registro.data_proxima)) {
      return 'Informe a próxima revisão por km e/ou por data — nenhum prazo é inventado.';
    }
    if (kmAtual !== null && kmProxima !== null && kmProxima <= kmAtual) {
      return 'Km da próxima revisão (' + kmProxima + ') precisa ser maior que o km atual (' + kmAtual + ').';
    }
    registro.resultado = 'Revisão preventiva ' + (txt(registro.tipo) || txt(registro.descricao)) +
      ' da placa ' + (txt(registro.placa) || '-') +
      (kmProxima !== null ? ' aos ' + kmProxima + ' km' : '') +
      (dataValida(registro.data_proxima) ? ' até ' + txt(registro.data_proxima) : '') + '.';
    return null;
  }
  if (colecao === 'assinaturas_mec') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.plano)) return 'Informe o plano de manutenção (ex.: Manutenção mensal, Revisões programadas).';
    const valor = num(registro.valor_mensal);
    if (valor === null) return 'Informe o valor mensal do plano — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor mensal do plano inválido (não pode ser negativo).';
    if (!dataValida(registro.vencimento)) return 'Informe o vencimento do plano (AAAA-MM-DD).';
    const incluidas = inteiro(registro.revisoes_incluidas);
    const usadas = inteiro(registro.revisoes_usadas);
    if (incluidas !== null && (!Number.isFinite(incluidas) || incluidas < 0)) return 'Revisões incluídas inválidas.';
    if (usadas !== null && (!Number.isFinite(usadas) || usadas < 0)) return 'Revisões usadas inválidas.';
    if (incluidas !== null && incluidas > 0 && usadas !== null && usadas > incluidas) {
      return 'Revisões usadas (' + usadas + ') acima das incluídas no plano (' + incluidas + '). Confira o plano.';
    }
    registro.proximo_vencimento = txt(registro.vencimento);
    registro.resultado = 'Plano de manutenção ' + txt(registro.plano) + ' de R$ ' + valor.toFixed(2) +
      '/mês, vence em ' + txt(registro.vencimento) +
      (incluidas !== null && incluidas > 0 ? '; ' + (usadas || 0) + '/' + incluidas + ' revisão(ões) usada(s)' : '') + '.';
    return null;
  }
  if (colecao === 'vendas_mec') {
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    e = ordemExiste(false); if (e) return e;
    if (!txt(registro.ordem_id) && !txt(registro.servico) && !txt(registro.peca)) {
      return 'Informe a ordem de serviço, o serviço ou a peça da venda.';
    }
    const ordem = txt(registro.ordem_id) ? porId('ordens_mec', registro.ordem_id) : null;
    if (ordem && num(registro.valor_total) === null && num(ordem.valor_total) !== null) {
      registro.valor_total = String(arred(num(ordem.valor_total)));
      registro.valor_fonte = 'valor do orçamento da ordem de serviço';
    }
    const valor = num(registro.valor_total);
    if (valor === null) return 'Informe o valor da venda ou vincule a ordem com orçamento — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido (não pode ser negativo).';
    registro.valor_total = String(arred(valor));
    if (!txt(registro.mecanico) && ordem && txt(ordem.mecanico)) registro.mecanico = ordem.mecanico;
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Venda de R$ ' + valor.toFixed(2) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (registro.valor_comissao ? '; comissão do mecânico R$ ' + Number(registro.valor_comissao).toFixed(2) : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_mec') {
    if (!txt(registro.mecanico)) return 'Informe o mecânico da comissão.';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão do mecânico entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const doPeriodo = r => norm(r.mecanico) === norm(registro.mecanico) &&
        txt(r.data).slice(0, 7) === txt(registro.periodo) &&
        !['cancelada', 'cancelado'].includes(norm(r.etapa || r.status));
      realizado = [...(dados.vendas_mec || []), ...(dados.ordens_mec || [])]
        .filter(doPeriodo).reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das vendas/ordens do mecânico no período';
      registro.realizado = String(arred(realizado));
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão do mecânico ou o valor da comissão — nenhum percentual é inventado.';
    }
    registro.resultado = 'Comissão de ' + txt(registro.mecanico) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + realizado.toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  return 'Módulo inválido.';
}

// Peca aplicada baixa o estoque (padrao Sim; "Nao" registra sem
// baixar) e compra com entrar_estoque=Sim da entrada. Idempotente:
// registro ja movimentado nao movimenta de novo ao editar. Estoque
// nunca fica negativo.
function aplicarEfeitosEstoqueMec(colecao, registro, dados) {
  if (colecao === 'consumos_mec') {
    if (sim(registro.estoque_movimentado) || nao(registro.baixar_estoque)) return null;
    const peca = (dados.pecas_mec || []).find(r => String(r.id) === txt(registro.peca_id));
    if (!peca) return 'Peça não encontrada para baixar o estoque.';
    const atual = num(peca.quantidade) || 0;
    const qtd = num(registro.quantidade) || 0;
    if (atual - qtd < 0) {
      return 'Peça aplicada em quantidade maior que o estoque de ' + (peca.nome || '') + ' (' + atual +
        ' ' + (peca.unidade || 'un') + '): o estoque nunca fica negativo. Compre a peça ou confira a quantidade.';
    }
    peca.quantidade = String(arred(atual - qtd));
    registro.estoque_movimentado = 'Sim';
    registro.estoque_restante = peca.quantidade;
    return null;
  }
  if (colecao === 'compras_mec') {
    if (!sim(registro.entrar_estoque) || sim(registro.estoque_movimentado)) return null;
    const peca = (dados.pecas_mec || []).find(r => String(r.id) === txt(registro.peca_id));
    if (!peca) return 'Peça não encontrada para dar entrada no estoque.';
    const atual = num(peca.quantidade) || 0;
    const qtd = num(registro.quantidade) || 0;
    peca.quantidade = String(arred(atual + qtd));
    registro.estoque_movimentado = 'Sim';
    registro.estoque_restante = peca.quantidade;
    return null;
  }
  return null;
}

function avisosMec(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const o of dados.ordens_mec || []) {
    const etapa = etapaNorm(o.etapa || o.status);
    if (etapa === 'pronto') {
      avisos.push({ colecao: 'ordens_mec', id: o.id, campo: 'etapa', rotulo: 'Veículo pronto', data: txt(o.data),
        situacao: 'pronto', mensagem: 'Veículo pronto para retirada: placa ' + (o.placa || '-') +
          '. Avise o cliente.' });
    } else if (etapa === 'aguardando_aprovacao' || (etapa === 'orcamento' && aprovacaoNorm(o.aprovacao_cliente) === 'Pendente')) {
      avisos.push({ colecao: 'ordens_mec', id: o.id, campo: 'aprovacao_cliente', rotulo: 'Orçamento aguardando aprovação',
        data: txt(o.data), situacao: 'aguardando',
        mensagem: 'Orçamento aguardando aprovação do cliente: placa ' + (o.placa || '-') +
          ' no valor de R$ ' + (num(o.valor_total) || 0).toFixed(2) + '.' });
    } else if (etapa && !['entregue', 'cancelada'].includes(etapa) && dataValida(o.previsao_pronto)) {
      const dias = diasEntre(hoje, txt(o.previsao_pronto));
      if (dias < 0) avisos.push({ colecao: 'ordens_mec', id: o.id, campo: 'previsao_pronto', rotulo: 'OS atrasada',
        data: o.previsao_pronto, situacao: 'vencido',
        mensagem: 'OS atrasada: placa ' + (o.placa || '-') + ' na etapa ' + etapa +
          ' com previsão de pronto vencida em ' + o.previsao_pronto + '.' });
    }
  }
  for (const a of dados.agenda_mec || []) {
    if (['cancelado', 'cancelada', 'entregue', 'concluido', 'concluida', 'faltou'].includes(norm(a.status))) continue;
    if (!dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias < 0) avisos.push({ colecao: 'agenda_mec', id: a.id, campo: 'data', rotulo: 'Agendamento atrasado',
      data: a.data, situacao: 'vencido',
      mensagem: 'Agendamento atrasado: placa ' + (a.placa || '-') + ' em ' + a.data + ' ' + (a.hora_inicio || '') +
        ' (' + (a.elevador || a.box || '') + ') ainda não concluído.' });
    else if (dias === 0) avisos.push({ colecao: 'agenda_mec', id: a.id, campo: 'data', rotulo: 'Agendamento hoje',
      data: a.data, situacao: 'hoje',
      mensagem: 'Agendamento hoje: placa ' + (a.placa || '-') + ' às ' + (a.hora_inicio || '') +
        ' (' + (a.elevador || a.box || '') + ').' });
  }
  for (const g of dados.garantias_mec || []) {
    if (['encerrada', 'encerrado', 'cancelada', 'cancelado'].includes(norm(g.status))) continue;
    if (!dataValida(g.vencimento)) continue;
    const dias = diasEntre(hoje, txt(g.vencimento));
    const oQue = g.descricao || g.servico || g.peca || 'serviço/peça';
    if (dias < 0) avisos.push({ colecao: 'garantias_mec', id: g.id, campo: 'vencimento', rotulo: 'Garantia vencida',
      data: g.vencimento, situacao: 'vencido',
      mensagem: 'Garantia vencida: ' + oQue + ' (placa ' + (g.placa || '-') + ') venceu em ' + g.vencimento + '.' });
    else if (dias <= 30) avisos.push({ colecao: 'garantias_mec', id: g.id, campo: 'vencimento', rotulo: 'Garantia vencendo',
      data: g.vencimento, situacao: 'vencendo',
      mensagem: 'Garantia vencendo: ' + oQue + ' (placa ' + (g.placa || '-') + ') vence em ' + g.vencimento +
        ' (' + dias + ' dia(s)).' });
  }
  const veiculoPorId = id => (dados.veiculos_mec || []).find(v => String(v.id) === String(id || '')) || null;
  for (const r of dados.revisoes_mec || []) {
    if (['feita', 'feito', 'concluida', 'concluido', 'cancelada', 'cancelado'].includes(norm(r.status))) continue;
    const tipo = r.tipo || r.descricao || 'revisão';
    let avisou = false;
    if (dataValida(r.data_proxima)) {
      const dias = diasEntre(hoje, txt(r.data_proxima));
      if (dias < 0) {
        avisos.push({ colecao: 'revisoes_mec', id: r.id, campo: 'data_proxima', rotulo: 'Revisão vencida',
          data: r.data_proxima, situacao: 'vencido',
          mensagem: 'Revisão preventiva vencida: ' + tipo + ' da placa ' + (r.placa || '-') +
            ' era até ' + r.data_proxima + '. Avise o cliente.' });
        avisou = true;
      } else if (dias <= 30) {
        avisos.push({ colecao: 'revisoes_mec', id: r.id, campo: 'data_proxima', rotulo: 'Revisão vencendo',
          data: r.data_proxima, situacao: 'vencendo',
          mensagem: 'Revisão preventiva vencendo: ' + tipo + ' da placa ' + (r.placa || '-') +
            ' até ' + r.data_proxima + ' (' + dias + ' dia(s)).' });
        avisou = true;
      }
    }
    const kmProxima = num(r.km_proxima);
    if (!avisou && kmProxima !== null) {
      const veiculo = veiculoPorId(r.veiculo_id);
      const kmVeiculo = veiculo ? num(veiculo.km_atual) : num(r.km_atual);
      if (kmVeiculo !== null && Number.isFinite(kmVeiculo)) {
        if (kmVeiculo >= kmProxima) {
          avisos.push({ colecao: 'revisoes_mec', id: r.id, campo: 'km_proxima', rotulo: 'Revisão vencida (km)',
            data: txt(r.data_proxima), situacao: 'vencido',
            mensagem: 'Revisão preventiva vencida por km: ' + tipo + ' da placa ' + (r.placa || '-') +
              ' era aos ' + kmProxima + ' km e o veículo está com ' + kmVeiculo + ' km.' });
        } else if (kmProxima - kmVeiculo <= 1000) {
          avisos.push({ colecao: 'revisoes_mec', id: r.id, campo: 'km_proxima', rotulo: 'Revisão vencendo (km)',
            data: txt(r.data_proxima), situacao: 'vencendo',
            mensagem: 'Revisão preventiva chegando: ' + tipo + ' da placa ' + (r.placa || '-') +
              ' aos ' + kmProxima + ' km (veículo com ' + kmVeiculo + ' km, faltam ' +
              (kmProxima - kmVeiculo) + ' km).' });
        }
      }
    }
  }
  for (const s of dados.assinaturas_mec || []) {
    if (['cancelada', 'cancelado', 'inativa', 'inativo'].includes(norm(s.status))) continue;
    const venc = txt(s.proximo_vencimento || s.vencimento);
    if (!dataValida(venc)) continue;
    const dias = diasEntre(hoje, venc);
    if (dias < 0) avisos.push({ colecao: 'assinaturas_mec', id: s.id, campo: 'vencimento', rotulo: 'Plano de manutenção vencido',
      data: venc, situacao: 'vencido',
      mensagem: 'Plano de manutenção ' + (s.plano || '') + ' do cliente ' + (s.cliente_id || '') + ' venceu em ' + venc + '.' });
    else if (dias <= 7) avisos.push({ colecao: 'assinaturas_mec', id: s.id, campo: 'vencimento', rotulo: 'Plano de manutenção vencendo',
      data: venc, situacao: 'vencendo',
      mensagem: 'Plano de manutenção ' + (s.plano || '') + ' do cliente ' + (s.cliente_id || '') +
        ' vence em ' + venc + ' (' + dias + ' dia(s)).' });
  }
  for (const p of dados.pecas_mec || []) {
    const minimo = num(p.estoque_minimo);
    const qtd = num(p.quantidade) || 0;
    if (minimo !== null && qtd <= minimo) {
      avisos.push({ colecao: 'pecas_mec', id: p.id, campo: 'quantidade', rotulo: 'Estoque baixo', data: '',
        situacao: qtd === 0 ? 'zerado' : 'baixo',
        mensagem: 'Estoque ' + (qtd === 0 ? 'zerado' : 'baixo') + ': ' + (p.nome || 'peça') + ' com ' + qtd +
          ' ' + (p.unidade || 'un') + ' (mínimo ' + minimo + ').' });
    }
  }
  return avisos;
}

function registrarMecanica(app, contexto) {
  function empresaDaMec(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Mecânica. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
      return null;
    }
    return empresaId;
  }
  function lerDados(empresaId) {
    const dados = contexto.lerSegmentoNovo(SEGMENTO, empresaId);
    for (const c of COLECOES) if (!Array.isArray(dados[c])) dados[c] = [];
    return dados;
  }
  function vendasDoPdv(empresaId) {
    try {
      const db = contexto.obterDB() || {};
      const lista = typeof contexto.daEmpresa === 'function'
        ? contexto.daEmpresa(empresaId, db.vendas || []) : (db.vendas || []);
      const ids = [];
      for (const v of lista) { if (v.id != null) ids.push(String(v.id)); if (v.numero != null) ids.push(String(v.numero)); }
      return ids;
    } catch (e) { return []; }
  }
  function responder(req, res, dados) {
    const saida = filtrarDadosMec(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida, avisos: avisosMec(saida) });
  }

  app.get('/api/v2/mecanica', (req, res) => {
    try {
      const empresaId = empresaDaMec(req, res);
      if (!empresaId) return;
      if (!podeColecaoMec(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Mecânica.' });
      }
      responder(req, res, lerDados(empresaId));
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Mecânica agora.' }); }
  });

  app.post('/api/v2/mecanica/salvar', (req, res) => {
    try {
      const empresaId = empresaDaMec(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoMec(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Mecânica.' });
      }
      const entrada = (b.registro && typeof b.registro === 'object' && !Array.isArray(b.registro)) ? b.registro : {};
      const registro = {};
      for (const [k, v] of Object.entries(entrada)) {
        if (k === 'senha_hash' || k === 'senha') continue;
        if (typeof v === 'string') registro[k] = v.trim().slice(0, 1000);
        else if (typeof v === 'number' || typeof v === 'boolean') registro[k] = String(v);
      }
      if (!Object.keys(registro).some(k => k !== 'id' && registro[k] !== '')) {
        return res.status(400).json({ sucesso: false, erro: 'Preencha pelo menos um campo do registro.' });
      }
      if (!registro.id) registro.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const dados = lerDados(empresaId);
      const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
      const anterior = idx >= 0 ? dados[colecao][idx] : null;
      if (anterior && sim(anterior.estoque_movimentado)) registro.estoque_movimentado = 'Sim';
      const erro = validarRegistroMec(colecao, registro, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const erroEstoque = aplicarEfeitosEstoqueMec(colecao, registro, dados);
      if (erroEstoque) return res.status(400).json({ sucesso: false, erro: erroEstoque });
      registro.atualizado_em = contexto.agora();
      registro.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
      else { registro.criado_em = contexto.agora(); dados[colecao].push(registro); }
      { const alvoIntegracao = dados[colecao].find(r => String(r.id) === String(registro.id));
        if (alvoIntegracao) integrarSalvar(contexto, empresaId, SEGMENTO, colecao, alvoIntegracao, dados); }
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/mecanica/excluir', (req, res) => {
    try {
      const empresaId = empresaDaMec(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoMec(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Mecânica.' });
      }
      const dados = lerDados(empresaId);
      const erroRef = erroExcluirReferencial(contexto, empresaId, SEGMENTO, colecao, txt(b.id), dados);
      if (erroRef) return res.status(409).json({ sucesso: false, erro: erroRef });
      const antes = dados[colecao].length;
      dados[colecao] = dados[colecao].filter(r => String(r.id) !== txt(b.id));
      if (dados[colecao].length === antes) return res.status(404).json({ sucesso: false, erro: 'Registro não encontrado nesta empresa.' });
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível excluir agora.' }); }
  });
}

module.exports = {
  registrarMecanica, COLECOES, ETAPAS_OS, validarRegistroMec,
  aplicarEfeitosEstoqueMec, filtrarDadosMec, podeColecaoMec, avisosMec
};
