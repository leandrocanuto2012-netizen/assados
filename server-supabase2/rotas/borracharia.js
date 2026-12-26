'use strict';

// Borracharia (Leandro, 2026-12-26, 4o de 7): clientes/veiculos placa,
// pneus novos/usados/recapados por medida com estoque/lote, servicos
// conserto/remendo/vulcanizacao/balanceamento/alinhamento/rodizio com
// preco so cadastrado, agenda box/elevador com conflito, OS com
// checklist de rodas/estepe, garantia servico/pneu com vencimento,
// descarte de pneus inserviveis, fornecedores/compras, assinatura/
// plano de frotas, fidelidade, venda vinculada ao PDV existente sem
// duplicar, comissao do borracheiro (conta a pagar) e lead do site
// so com LGPD. Integrado aos genericos: cliente/fornecedor/produto,
// compra conta a pagar, assinatura conta a receber, comissao conta a
// pagar, lead CRM. Dado real, preco so o cadastrado/informado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'borracharia';
const COLECOES = [
  'clientes_borr', 'veiculos_borr', 'pneus_borr', 'servicos_borr',
  'boxes_borr', 'agenda_borr', 'ordens_borr', 'garantias_borr',
  'descartes_borr', 'fornecedores_borr', 'compras_borr',
  'assinaturas_borr', 'fidelidade_borr', 'vendas_borr',
  'comissoes_borr', 'leads_borr'
];
const ESCRITA = {
  'gerente-borracharia': null,
  'atendente-borracharia': ['clientes_borr', 'veiculos_borr', 'agenda_borr',
    'ordens_borr', 'garantias_borr', 'assinaturas_borr', 'fidelidade_borr',
    'vendas_borr', 'leads_borr'],
  borracheiro: ['veiculos_borr', 'pneus_borr', 'agenda_borr', 'ordens_borr',
    'garantias_borr', 'descartes_borr'],
  alinhador: ['veiculos_borr', 'agenda_borr', 'ordens_borr', 'garantias_borr'],
  'caixa-borracharia': ['clientes_borr', 'veiculos_borr', 'agenda_borr',
    'ordens_borr', 'assinaturas_borr', 'fidelidade_borr', 'vendas_borr'],
  caixa: ['ordens_borr', 'vendas_borr', 'assinaturas_borr'],
  'estoquista-borracharia': ['pneus_borr', 'fornecedores_borr', 'compras_borr',
    'descartes_borr'],
  estoquista: ['pneus_borr', 'compras_borr', 'descartes_borr'],
  financeiro: ['clientes_borr', 'pneus_borr', 'servicos_borr', 'compras_borr',
    'assinaturas_borr', 'vendas_borr', 'comissoes_borr'],
  'cliente-borracharia': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-borracharia', 'atendente-borracharia',
  'borracheiro', 'alinhador', 'caixa-borracharia', 'caixa',
  'estoquista-borracharia', 'estoquista', 'financeiro',
  'vendedor', 'supervisor', 'atendente'];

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
function arred3(v) { return Math.round(v * 1000) / 1000; }
function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(s))) return false;
  const d = new Date(txt(s) + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === txt(s);
}
function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / 86400000);
}
function somarDias(iso, dias) {
  const d = new Date(Date.parse(iso + 'T00:00:00Z') + dias * 86400000);
  return d.toISOString().slice(0, 10);
}
function horaMin(v) {
  const m = txt(v).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) ? h * 60 + mi : null;
}
function sim(v) { return ['sim', 's', 'true', '1'].includes(txt(v).toLowerCase()); }
function roleDe(req) {
  const u = (req && req.usuario) || {};
  return txt(u.role || u.cargo).toLowerCase();
}
function ehAdmin(req) {
  const u = (req && req.usuario) || {};
  return u.master === true || ['admin', 'adm', 'administrador', 'administrador geral'].includes(roleDe(req)) ||
    Number(u.nivel_permissao || 0) >= 6;
}
function cancelado(r) {
  return ['cancelado', 'cancelada'].includes(norm(r && r.status));
}

function podeColecaoBorracharia(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-borracharia';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; pneus e
// servicos sao catalogo sem custo/estoque/lote; compra, comissao,
// fornecedor, descarte, box e lead nao vao.
function filtrarDadosBorracharia(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-borracharia') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_borr || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_borr') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'pneus_borr') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.estoque_atual; delete x.estoque_minimo; delete x.lote; delete x.custo;
        return x;
      });
    } else if (c === 'servicos_borr') {
      saida[c] = (dados[c] || []).map(r => ({ ...r }));
    } else if (['veiculos_borr', 'agenda_borr', 'ordens_borr', 'garantias_borr',
      'assinaturas_borr', 'fidelidade_borr', 'vendas_borr'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroBorracharia(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta borracharia. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_borr', registro.cliente_id);
    if (!c) return 'Cliente não encontrado nesta borracharia. Confira o ID em Clientes.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const veiculoExiste = (obrigatorio) => {
    if (!txt(registro.veiculo_id)) return obrigatorio ? 'Informe o ID do veículo (cadastre em Veículos).' : null;
    const v = porId('veiculos_borr', registro.veiculo_id);
    if (!v) return 'Veículo não encontrado nesta borracharia. Confira o ID em Veículos.';
    if (txt(registro.cliente_id) && String(v.cliente_id || '') !== txt(registro.cliente_id)) {
      return 'Veículo ' + (v.placa || '') + ' é de outro cliente. Confira cliente e veículo.';
    }
    registro.placa = v.placa || '';
    registro.veiculo = ((v.modelo || '') + (v.placa ? ' ' + v.placa : '')).trim();
    if (!txt(registro.cliente_id) && v.cliente_id) {
      registro.cliente_id = String(v.cliente_id);
      const c = porId('clientes_borr', v.cliente_id);
      if (c && !txt(registro.cliente)) registro.cliente = c.nome || '';
    }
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
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão entre 0 e 100% (só a informada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'validade',
    'data_entrega', 'proxima_entrega', 'ultima_entrega', 'garantia_inicio',
    'garantia_vencimento', 'fabricacao']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_borr') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente (particular ou frota/empresa).';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'Particular';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) + ' (' + txt(registro.tipo) + ')' +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'veiculos_borr') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.placa)) return 'Informe a placa do veículo.';
    registro.placa = txt(registro.placa).toUpperCase();
    const e2 = dup('placa', 'Placa do veículo'); if (e2) return e2;
    const ano = inteiro(registro.ano);
    if (ano !== null && (!Number.isFinite(ano) || ano < 1950 || ano > 2100)) return 'Ano do veículo inválido.';
    const e3 = naoNegativo('km', 'Km do veículo'); if (e3) return e3;
    if (!txt(registro.medida_pneu)) registro.medida_pneu = '';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Veículo ' + txt(registro.placa) +
      (txt(registro.modelo) ? ' (' + txt(registro.modelo) + ')' : '') +
      ' de ' + txt(registro.cliente) +
      (txt(registro.medida_pneu) ? ', medida do pneu ' + txt(registro.medida_pneu) : '') + '.';
    return null;
  }
  if (colecao === 'pneus_borr') {
    if (!txt(registro.medida)) return 'Informe a medida do pneu (ex.: 205/55 R16).';
    const tipos = ['novo', 'usado', 'recapado'];
    if (!txt(registro.tipo)) return 'Informe o tipo do pneu (novo/usado/recapado).';
    if (!tipos.includes(norm(registro.tipo))) return 'Tipo do pneu inválido: novo, usado ou recapado.';
    registro.tipo = norm(registro.tipo) === 'novo' ? 'Novo' : (norm(registro.tipo) === 'usado' ? 'Usado' : 'Recapado');
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do pneu — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do pneu inválido (maior que zero).';
    registro.preco = String(arred(preco));
    registro.preco_venda = registro.preco;
    if (!txt(registro.nome)) {
      registro.nome = 'Pneu ' + registro.tipo.toLowerCase() + ' ' + txt(registro.medida) +
        (txt(registro.marca) ? ' ' + txt(registro.marca) : '') +
        (txt(registro.modelo) ? ' ' + txt(registro.modelo) : '');
    }
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.medida) === norm(registro.medida) && norm(r.tipo) === norm(registro.tipo) &&
      norm(r.marca) === norm(registro.marca) && norm(r.modelo) === norm(registro.modelo) &&
      norm(r.lote) === norm(registro.lote));
    if (duplicado) return 'Pneu ' + txt(registro.nome) + ' já cadastrado nesta medida/tipo/lote. Edite o estoque existente em vez de duplicar.';
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do pneu inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    const e = naoNegativo('estoque_minimo', 'Estoque mínimo do pneu') ||
      naoNegativo('custo', 'Custo do pneu') || naoNegativo('aro', 'Aro do pneu');
    if (e) return e;
    registro.categoria = 'Pneus ' + registro.tipo.toLowerCase() + 's';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = txt(registro.nome) + ': R$ ' + preco.toFixed(2) +
      ', estoque ' + txt(registro.estoque_atual) +
      (txt(registro.lote) ? ', lote ' + txt(registro.lote) : '') +
      (txt(registro.dot) ? ', DOT ' + txt(registro.dot) : '') + '.';
    return null;
  }
  if (colecao === 'servicos_borr') {
    if (!txt(registro.nome)) return 'Informe o serviço (ex.: remendo, vulcanização, balanceamento, alinhamento, rodízio).';
    const tipos = ['conserto', 'remendo', 'vulcanizacao', 'balanceamento',
      'alinhamento', 'rodizio', 'troca', 'montagem', 'calibragem', 'outro'];
    if (!txt(registro.tipo)) registro.tipo = 'conserto';
    if (!tipos.includes(norm(registro.tipo))) {
      return 'Tipo do serviço inválido: conserto, remendo, vulcanização, balanceamento, alinhamento, rodízio, troca, montagem, calibragem ou outro.';
    }
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do serviço — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço do serviço inválido.';
    registro.preco = String(arred(preco));
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.tipo) === norm(registro.tipo) &&
      norm(r.aplicacao) === norm(registro.aplicacao));
    if (duplicado) return 'Serviço ' + txt(registro.nome) + ' já cadastrado nesta aplicação. Edite a tabela existente em vez de duplicar.';
    const e = naoNegativo('tempo_min', 'Tempo do serviço') ||
      naoNegativo('garantia_dias', 'Garantia do serviço em dias');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Serviço ' + txt(registro.nome) + ' (' + txt(registro.tipo) +
      (txt(registro.aplicacao) ? ', ' + txt(registro.aplicacao) : '') + '): R$ ' + preco.toFixed(2) +
      (num(registro.garantia_dias) ? ', garantia informada de ' + num(registro.garantia_dias) + ' dia(s)' : '') + '.';
    return null;
  }
  if (colecao === 'boxes_borr') {
    if (!txt(registro.nome)) return 'Informe o box/elevador (ex.: Box 1, Elevador 2, Alinhamento).';
    const e = dup('nome', 'Box/elevador'); if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'Box';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = txt(registro.tipo) + ' ' + txt(registro.nome) + ' cadastrado p/ agenda e OS.';
    return null;
  }
  if (colecao === 'fornecedores_borr') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_borr') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_borr', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado nesta borracharia. Confira o ID em Fornecedores.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    if (!txt(registro.pneu_id)) return 'Informe o ID do pneu comprado (cadastre em Pneus).';
    const pneu = porId('pneus_borr', registro.pneu_id);
    if (!pneu) return 'Pneu não encontrado nesta borracharia. Confira o ID em Pneus.';
    if (existente && String(existente.pneu_id || '') !== txt(registro.pneu_id)) {
      return 'Pneu da compra não muda em edição (o estoque já entrou). Cancele e lance outra compra.';
    }
    registro.item = pneu.nome || '';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade de pneus comprada (maior que zero).';
    const custo = num(registro.custo_unitario ?? registro.custo);
    if (custo === null) return 'Informe o custo unitário da compra — nenhum custo é inventado.';
    if (!Number.isFinite(custo) || custo < 0) return 'Custo unitário da compra inválido.';
    registro.custo_unitario = String(arred(custo));
    registro.valor_total = String(arred(qtd * custo));
    const canc = cancelado(registro);
    const qtdAntiga = existente && !cancelado(existente) ? (num(existente.quantidade) || 0) : 0;
    const delta = arred3((canc ? 0 : qtd) - qtdAntiga);
    const estoque = num(pneu.estoque_atual) || 0;
    if (estoque + delta < 0) {
      return 'Cancelar/reduzir esta compra deixaria o estoque negativo (' + estoque +
        ' em estoque, delta ' + delta + '). Confira o consumo antes.';
    }
    pneu.estoque_atual = String(arred3(estoque + delta));
    if (txt(registro.lote)) pneu.lote = txt(registro.lote);
    registro.estoque_apos = pneu.estoque_atual;
    if (!txt(registro.status)) registro.status = 'Concluída';
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.data);
    registro.resultado = 'Compra de ' + qtd + ' × ' + txt(registro.item) + ' de ' +
      txt(registro.fornecedor) + ': ' + qtd + ' × R$ ' + custo.toFixed(2) + ' = R$ ' +
      num(registro.valor_total).toFixed(2) +
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + pneu.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'agenda_borr') {
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    if (!txt(registro.box_id) && !txt(registro.box)) return 'Informe o box/elevador do agendamento (ID ou nome).';
    let boxNome = txt(registro.box);
    if (txt(registro.box_id)) {
      const b = porId('boxes_borr', registro.box_id);
      if (!b) return 'Box/elevador não encontrado. Confira o ID em Boxes/elevadores.';
      boxNome = b.nome || '';
      registro.box = boxNome;
      registro.box_tipo = b.tipo || '';
    }
    if (txt(registro.servico_id)) {
      const s = porId('servicos_borr', registro.servico_id);
      if (!s) return 'Serviço não encontrado. Confira o ID em Serviços.';
      registro.servico = s.nome || '';
    }
    const ini = horaMin(registro.hora_inicio || registro.hora);
    const fim = horaMin(registro.hora_fim);
    if (ini === null) return 'Informe a hora de início do agendamento (HH:MM).';
    if (fim === null) return 'Informe a hora de fim do agendamento (HH:MM) p/ conferir conflito do box.';
    if (fim <= ini) return 'Hora de fim precisa ser depois da hora de início do agendamento.';
    registro.hora_inicio = txt(registro.hora_inicio || registro.hora);
    registro.hora = registro.hora_inicio;
    registro.duracao_min = String(fim - ini);
    if (!cancelado(registro)) {
      const conflito = existentes.find(r => String(r.id) !== String(registro.id || '') &&
        !cancelado(r) && txt(r.data) === txt(registro.data) &&
        ((txt(registro.box_id) && String(r.box_id || '') === txt(registro.box_id)) ||
          (!txt(registro.box_id) && norm(r.box) === norm(boxNome))) &&
        horaMin(r.hora_inicio || r.hora) !== null && horaMin(r.hora_fim) !== null &&
        ini < horaMin(r.hora_fim) && horaMin(r.hora_inicio || r.hora) < fim);
      if (conflito) {
        return 'Conflito de agenda: ' + boxNome + ' já está ocupado em ' + txt(registro.data) +
          ' das ' + (conflito.hora_inicio || conflito.hora) + ' às ' + conflito.hora_fim +
          (conflito.placa ? ' (' + conflito.placa + ')' : '') + '. Escolha outro horário ou box.';
      }
    }
    if (!txt(registro.status)) registro.status = 'Agendado';
    registro.resultado = 'Agenda ' + txt(registro.data) + ' ' + registro.hora_inicio + '–' +
      txt(registro.hora_fim) + ' no ' + boxNome +
      (txt(registro.placa) ? ', veículo ' + txt(registro.placa) : '') +
      (txt(registro.servico) ? ', ' + txt(registro.servico) : '') +
      (txt(registro.responsavel) ? ', responsável ' + txt(registro.responsavel) : '') + '.';
    return null;
  }
  if (colecao === 'ordens_borr') {
    if (!dataValida(registro.data)) return 'Informe a data de entrada da OS (AAAA-MM-DD).';
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(true); if (e) return e;
    if (txt(registro.box_id)) {
      const b = porId('boxes_borr', registro.box_id);
      if (!b) return 'Box/elevador não encontrado. Confira o ID em Boxes/elevadores.';
      registro.box = b.nome || '';
    }
    if (txt(registro.agenda_id)) {
      const a = porId('agenda_borr', registro.agenda_id);
      if (!a) return 'Agendamento não encontrado. Confira o ID em Agenda.';
    }
    if (!txt(registro.servico_id)) return 'Informe o ID do serviço da OS (cadastre em Serviços com preço).';
    const servico = porId('servicos_borr', registro.servico_id);
    if (!servico) return 'Serviço não encontrado. Confira o ID em Serviços.';
    if (num(servico.preco) === null) return 'Serviço sem preço cadastrado. Cadastre o preço antes da OS — nenhum preço é inventado.';
    registro.servico = servico.nome || '';
    registro.servico_tipo = servico.tipo || '';
    const qtdServ = num(registro.quantidade_servico) || 1;
    if (!Number.isFinite(qtdServ) || qtdServ <= 0) return 'Quantidade do serviço inválida (maior que zero).';
    registro.quantidade_servico = String(qtdServ);
    let pneu = null, qtdPneu = 0, totalPneu = 0;
    if (txt(registro.pneu_id)) {
      pneu = porId('pneus_borr', registro.pneu_id);
      if (!pneu) return 'Pneu não encontrado. Confira o ID em Pneus.';
      if (num(pneu.preco) === null || !(num(pneu.preco) > 0)) return 'Pneu sem preço cadastrado. Cadastre antes da OS.';
      registro.pneu = pneu.nome || '';
      registro.pneu_medida = pneu.medida || '';
      qtdPneu = num(registro.quantidade_pneu) || 1;
      if (!Number.isFinite(qtdPneu) || qtdPneu <= 0) return 'Quantidade de pneus da OS inválida.';
      registro.quantidade_pneu = String(qtdPneu);
      totalPneu = arred(qtdPneu * num(pneu.preco));
    } else {
      registro.quantidade_pneu = '0';
    }
    const subtotal = arred(qtdServ * num(servico.preco) + totalPneu);
    registro.subtotal = String(subtotal);
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > subtotal) return 'Desconto da OS inválido.';
    registro.valor_total = String(arred(subtotal - desconto));
    const eKm = naoNegativo('km_entrada', 'Km de entrada da OS'); if (eKm) return eKm;
    // Etapas da OS: avanca, nunca regride.
    const etapas = ['aberta', 'emexecucao', 'pronta', 'entregue'];
    const canc = cancelado(registro);
    if (!txt(registro.status)) registro.status = 'Aberta';
    if (!canc) {
      const idxEtapa = etapas.indexOf(norm(registro.status));
      if (idxEtapa < 0) return 'Etapa da OS inválida: Aberta, Em execução, Pronta, Entregue ou Cancelada.';
      if (existente && !cancelado(existente)) {
        const idxAntiga = etapas.indexOf(norm(existente.status || 'Aberta'));
        if (idxAntiga > idxEtapa) {
          return 'OS já está em "' + (existente.status || '') + '" — etapa não regride p/ "' +
            txt(registro.status) + '".';
        }
      }
      if (norm(registro.status) === 'entregue' && !dataValida(registro.data_entrega)) {
        registro.data_entrega = txt(registro.data);
      }
    }
    // Garantia: dias informados na OS ou cadastrados no servico.
    let garantiaDias = num(registro.garantia_dias);
    if (garantiaDias === null) garantiaDias = num(servico.garantia_dias);
    if (garantiaDias !== null && (!Number.isFinite(garantiaDias) || garantiaDias < 0)) {
      return 'Garantia em dias inválida (só a informada/cadastrada).';
    }
    if (garantiaDias !== null) registro.garantia_dias = String(garantiaDias);
    const baseGarantia = dataValida(registro.data_entrega) ? txt(registro.data_entrega) : txt(registro.data);
    if (garantiaDias !== null && garantiaDias > 0) {
      registro.garantia_inicio = baseGarantia;
      registro.garantia_vencimento = somarDias(baseGarantia, garantiaDias);
    }
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    const aplicadoAntes = existente && (num(existente.baixa_pneu_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.servico_id || '') !== txt(registro.servico_id) ||
          (num(existente.quantidade_servico) || 0) !== qtdServ ||
          String(existente.pneu_id || '') !== txt(registro.pneu_id) ||
          (num(existente.quantidade_pneu) || 0) !== qtdPneu) {
        return 'OS já baixou pneu do estoque: serviço, quantidades e pneu não mudam em edição (só a etapa/checklist). Cancele (estorna) e lance outra OS.';
      }
      registro.baixa_pneu_aplicada = existente.baixa_pneu_aplicada;
    } else if (canc) {
      if (existente && aplicadoAntes && pneu) {
        pneu.estoque_atual = String(arred3((num(pneu.estoque_atual) || 0) +
          (num(existente.baixa_pneu_aplicada) || 0)));
      }
      registro.baixa_pneu_aplicada = '0';
      registro.status = 'Cancelada';
    } else {
      if (pneu && qtdPneu > 0) {
        if ((num(pneu.estoque_atual) || 0) < qtdPneu) {
          return 'Estoque insuficiente do pneu ' + (pneu.nome || '') + ': ' +
            (num(pneu.estoque_atual) || 0) + ' p/ baixar ' + qtdPneu + '.';
        }
        pneu.estoque_atual = String(arred3((num(pneu.estoque_atual) || 0) - qtdPneu));
        registro.estoque_pneu_apos = pneu.estoque_atual;
      }
      registro.baixa_pneu_aplicada = String(qtdPneu);
    }
    registro.resultado = 'OS ' + txt(registro.placa) + ' de ' + txt(registro.cliente) + ': ' +
      qtdServ + ' × ' + txt(registro.servico) + ' R$ ' + num(servico.preco).toFixed(2) +
      (pneu ? ' + ' + qtdPneu + ' × ' + txt(registro.pneu) + ' R$ ' + num(pneu.preco).toFixed(2) : '') +
      (desconto ? ' − desconto R$ ' + desconto.toFixed(2) : '') +
      ' = R$ ' + num(registro.valor_total).toFixed(2) + ' (' + txt(registro.status) + ')' +
      (txt(registro.checklist_rodas) ? ', rodas: ' + txt(registro.checklist_rodas) : '') +
      (txt(registro.checklist_estepe) ? ', estepe: ' + txt(registro.checklist_estepe) : '') +
      (registro.garantia_vencimento ? ', garantia até ' + registro.garantia_vencimento : '') +
      (txt(registro.venda_pdv_id) ? ', vinculada ao PDV ' + txt(registro.venda_pdv_id) + ' sem duplicar caixa'
        : ', finalize no PDV/caixa existente e informe o nº') + '.';
    return null;
  }
  if (colecao === 'garantias_borr') {
    let e = clienteExiste(true); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    if (txt(registro.ordem_id)) {
      const o = porId('ordens_borr', registro.ordem_id);
      if (!o) return 'OS não encontrada. Confira o ID em Ordens de serviço.';
      if (!txt(registro.servico)) registro.servico = o.servico || '';
    }
    if (txt(registro.pneu_id)) {
      const p = porId('pneus_borr', registro.pneu_id);
      if (!p) return 'Pneu não encontrado. Confira o ID em Pneus.';
      registro.pneu = p.nome || '';
    }
    if (!txt(registro.tipo)) registro.tipo = txt(registro.pneu_id) ? 'Pneu' : 'Serviço';
    if (!['servico', 'pneu'].includes(norm(registro.tipo))) return 'Tipo da garantia: serviço ou pneu.';
    const inicio = dataValida(registro.inicio) ? txt(registro.inicio)
      : (dataValida(registro.data) ? txt(registro.data) : '');
    if (!inicio) return 'Informe o início da garantia (AAAA-MM-DD).';
    registro.inicio = inicio;
    const dias = inteiro(registro.dias ?? registro.garantia_dias);
    if (dias === null) return 'Informe os dias de garantia — nenhum prazo é inventado.';
    if (!Number.isFinite(dias) || dias <= 0) return 'Dias de garantia inválidos (maior que zero).';
    registro.dias = String(dias);
    registro.vencimento = somarDias(inicio, dias);
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Garantia de ' + txt(registro.tipo).toLowerCase() + ' de ' +
      txt(registro.cliente) + (txt(registro.placa) ? ' (' + txt(registro.placa) + ')' : '') +
      ': ' + dias + ' dia(s) desde ' + inicio + ', vence em ' + registro.vencimento + '.';
    return null;
  }
  if (colecao === 'descartes_borr') {
    if (!dataValida(registro.data)) return 'Informe a data do descarte (AAAA-MM-DD).';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe quantos pneus inservíveis foram descartados (maior que zero).';
    registro.quantidade = String(qtd);
    if (!txt(registro.medida) && !txt(registro.descricao) && !txt(registro.pneu_id)) {
      return 'Informe a medida/descrição dos pneus descartados (ou o ID do pneu).';
    }
    if (txt(registro.pneu_id)) {
      const p = porId('pneus_borr', registro.pneu_id);
      if (!p) return 'Pneu não encontrado. Confira o ID em Pneus.';
      registro.pneu = p.nome || '';
      if (!txt(registro.medida)) registro.medida = p.medida || '';
    }
    if (!txt(registro.destino)) return 'Informe o destino do descarte (recicladora, coleta, ponto de entrega...) — registro sem destino não vale.';
    if (!txt(registro.status)) registro.status = 'Registrado';
    registro.resultado = 'Descarte de ' + qtd + ' pneu(s) inservível(is)' +
      (txt(registro.medida) ? ' ' + txt(registro.medida) : '') + ' em ' + txt(registro.data) +
      ' p/ ' + txt(registro.destino) +
      (txt(registro.comprovante) ? ', comprovante ' + txt(registro.comprovante) : '') + '.';
    return null;
  }
  if (colecao === 'assinaturas_borr') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.plano)) registro.plano = 'Plano de frota';
    const valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor mensal da assinatura/plano de frota — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor mensal da assinatura inválido.';
    registro.valor_mensal = String(arred(valor));
    registro.valor_total = registro.valor_mensal;
    const periodicidade = inteiro(registro.periodicidade_dias) || 30;
    if (!Number.isFinite(periodicidade) || periodicidade <= 0 || periodicidade > 365) {
      return 'Periodicidade da assinatura em dias inválida (1 a 365).';
    }
    registro.periodicidade_dias = String(periodicidade);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início da assinatura/plano de frota (AAAA-MM-DD).';
    }
    if (!dataValida(registro.inicio)) registro.inicio = txt(registro.data);
    if (!dataValida(registro.proxima_entrega)) {
      const base = dataValida(registro.ultima_entrega) ? txt(registro.ultima_entrega) : txt(registro.inicio);
      registro.proxima_entrega = somarDias(base, periodicidade);
    }
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.proxima_entrega);
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      !cancelado(r) && norm(r.status || 'Ativa') !== 'inativa' &&
      String(r.cliente_id || '') === txt(registro.cliente_id) &&
      norm(r.plano) === norm(registro.plano));
    if (duplicado && !cancelado(registro)) {
      return 'Cliente/frota já tem este plano ativo. Edite a assinatura existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Assinatura ' + txt(registro.plano) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ' a cada ' + periodicidade + ' dia(s), próximo ciclo ' +
      txt(registro.proxima_entrega) + ', vencimento ' + txt(registro.vencimento) +
      (txt(registro.beneficios) ? ' (' + txt(registro.beneficios) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_borr') {
    const e = clienteExiste(true); if (e) return e;
    const pontos = num(registro.pontos);
    if (pontos === null || !Number.isFinite(pontos) || pontos < 0) return 'Informe os pontos de fidelidade (não negativos).';
    const resgatados = num(registro.pontos_resgatados) || 0;
    if (!Number.isFinite(resgatados) || resgatados < 0 || resgatados > pontos) {
      return 'Pontos resgatados acima do saldo de fidelidade. Confira.';
    }
    registro.saldo_pontos = String(arred(pontos - resgatados));
    registro.resultado = 'Fidelidade de ' + txt(registro.cliente) + ': saldo de ' +
      registro.saldo_pontos + ' ponto(s)' +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_borr') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = veiculoExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    let pneu = null, baixa = 0;
    if (txt(registro.pneu_id)) {
      pneu = porId('pneus_borr', registro.pneu_id);
      if (!pneu) return 'Pneu não encontrado. Confira o ID em Pneus.';
      if (num(pneu.preco) === null || !(num(pneu.preco) > 0)) return 'Pneu sem preço cadastrado. Cadastre antes de vender.';
      const qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade de pneus vendida (maior que zero).';
      registro.quantidade = String(qtd);
      registro.pneu = pneu.nome || '';
      if (!txt(registro.descricao)) registro.descricao = pneu.nome || '';
      registro.preco_unitario = String(num(pneu.preco));
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * num(pneu.preco)) return 'Desconto da venda inválido.';
      registro.valor_total = String(arred(qtd * num(pneu.preco) - desconto));
      baixa = qtd;
    } else if (txt(registro.servico_id)) {
      const servico = porId('servicos_borr', registro.servico_id);
      if (!servico) return 'Serviço não encontrado. Confira o ID em Serviços.';
      if (num(servico.preco) === null) return 'Serviço sem preço cadastrado. Cadastre antes de vender.';
      const qtd = num(registro.quantidade) || 1;
      if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade da venda inválida.';
      registro.quantidade = String(qtd);
      registro.servico = servico.nome || '';
      if (!txt(registro.descricao)) registro.descricao = servico.nome || '';
      registro.preco_unitario = String(num(servico.preco));
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * num(servico.preco)) return 'Desconto da venda inválido.';
      registro.valor_total = String(arred(qtd * num(servico.preco) - desconto));
    } else {
      if (!txt(registro.descricao)) return 'Informe o pneu/serviço ou a descrição da venda.';
      const valor = num(registro.valor_total);
      if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
      if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido.';
      registro.valor_total = String(arred(valor));
    }
    const aplicadoAntes = existente && (num(existente.baixa_pneu_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.pneu_id || '') !== txt(registro.pneu_id) ||
          (num(existente.quantidade) || 0) !== (num(registro.quantidade) || 0)) {
        return 'Venda já baixou o pneu: pneu e quantidade não mudam em edição. Cancele (estorna) e lance outra venda.';
      }
      registro.baixa_pneu_aplicada = existente.baixa_pneu_aplicada;
    } else if (canc) {
      if (existente && aplicadoAntes && pneu) {
        pneu.estoque_atual = String(arred3((num(pneu.estoque_atual) || 0) +
          (num(existente.baixa_pneu_aplicada) || 0)));
      }
      registro.baixa_pneu_aplicada = '0';
      registro.status = 'Cancelada';
    } else {
      if (pneu && baixa > 0) {
        if ((num(pneu.estoque_atual) || 0) < baixa) {
          return 'Estoque insuficiente do pneu ' + (pneu.nome || '') + ': ' +
            (num(pneu.estoque_atual) || 0) + ' p/ baixar ' + baixa + '.';
        }
        pneu.estoque_atual = String(arred3((num(pneu.estoque_atual) || 0) - baixa));
        registro.estoque_pneu_apos = pneu.estoque_atual;
      }
      registro.baixa_pneu_aplicada = String(baixa);
    }
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '') +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº') +
      (canc ? ' (cancelada, pneu estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_borr') {
    if (!txt(registro.responsavel)) return 'Informe o responsável da comissão (borracheiro/alinhador/atendente).';
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const ordens = (dados.ordens_borr || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && norm(r.status) === 'entregue');
      const vendas = (dados.vendas_borr || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      realizado = ordens.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado das OS entregues e das vendas do responsável no período';
      registro.realizado = String(arred(realizado));
      registro.ordens_qtd = String(ordens.length);
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão ou o valor da comissão — nenhum percentual é inventado.';
    }
    if (!txt(registro.status)) registro.status = 'Aberta';
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + arred(realizado).toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_borr') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato da borracharia.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço, medida e horário são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosBorracharia(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const p of dados.pneus_borr || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'pneus_borr', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo — pneu', data: hoje, situacao: 'vencendo',
        mensagem: (p.nome || 'Pneu') + ' com estoque ' + estoque +
          ' (mínimo ' + minimo + ') — comprar antes de acabar.' });
    }
  }
  for (const a of dados.agenda_borr || []) {
    if (cancelado(a) || !dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias === 0 && !['concluido', 'concluida', 'entregue'].includes(norm(a.status))) {
      avisos.push({ colecao: 'agenda_borr', id: a.id, campo: 'data',
        rotulo: 'Agenda de hoje', data: a.data, situacao: 'hoje',
        mensagem: 'Hoje ' + (a.hora_inicio || a.hora || '') + ' no ' + (a.box || 'box') +
          (a.placa ? ', veículo ' + a.placa : '') +
          (a.servico ? ', ' + a.servico : '') + '.' });
    } else if (dias < 0 && norm(a.status) === 'agendado') {
      avisos.push({ colecao: 'agenda_borr', id: a.id, campo: 'data',
        rotulo: 'Agenda atrasada', data: a.data, situacao: 'vencido',
        mensagem: 'Agendamento de ' + a.data + ' (' + (a.box || '') +
          (a.placa ? ', ' + a.placa : '') + ') segue agendado — concluir, remarcar ou cancelar.' });
    }
  }
  for (const o of dados.ordens_borr || []) {
    if (cancelado(o) || !dataValida(o.data)) continue;
    if (norm(o.status) === 'pronta') {
      avisos.push({ colecao: 'ordens_borr', id: o.id, campo: 'status',
        rotulo: 'Veículo pronto', data: hoje, situacao: 'hoje',
        mensagem: 'OS do veículo ' + (o.placa || '') + ' de ' + (o.cliente || '') +
          ' pronta p/ retirada — total R$ ' + (o.valor_total || '0') + '.' });
    } else if (norm(o.status) !== 'entregue') {
      const dias = diasEntre(txt(o.data), hoje);
      if (dias >= 3) avisos.push({ colecao: 'ordens_borr', id: o.id, campo: 'data',
        rotulo: 'OS aberta há dias', data: o.data, situacao: 'vencendo',
        mensagem: 'OS do veículo ' + (o.placa || '') + ' aberta desde ' + o.data +
          ' (' + dias + ' dia(s)) em "' + (o.status || '') + '".' });
    }
    if (dataValida(o.garantia_vencimento) && norm(o.status) === 'entregue') {
      const dias = diasEntre(hoje, txt(o.garantia_vencimento));
      if (dias <= 15) avisos.push({ colecao: 'ordens_borr', id: o.id, campo: 'garantia_vencimento',
        rotulo: dias < 0 ? 'Garantia da OS vencida' : 'Garantia da OS vencendo',
        data: o.garantia_vencimento, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Garantia da OS do veículo ' + (o.placa || '') + ' vence em ' +
          o.garantia_vencimento + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const g of dados.garantias_borr || []) {
    if (cancelado(g) || norm(g.status || 'Ativa') === 'inativa' || !dataValida(g.vencimento)) continue;
    const dias = diasEntre(hoje, txt(g.vencimento));
    if (dias <= 15) avisos.push({ colecao: 'garantias_borr', id: g.id, campo: 'vencimento',
      rotulo: dias < 0 ? 'Garantia vencida' : 'Garantia vencendo', data: g.vencimento,
      situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Garantia de ' + (g.tipo || '') + ' de ' + (g.cliente || '') +
        (g.placa ? ' (' + g.placa + ')' : '') + ' vence em ' + g.vencimento +
        ' (' + dias + ' dia(s)).' });
  }
  for (const a of dados.assinaturas_borr || []) {
    if (cancelado(a) || norm(a.status || 'Ativa') === 'inativa') continue;
    if (dataValida(a.proxima_entrega)) {
      const dias = diasEntre(hoje, txt(a.proxima_entrega));
      if (dias <= 7) avisos.push({ colecao: 'assinaturas_borr', id: a.id, campo: 'proxima_entrega',
        rotulo: dias < 0 ? 'Plano de frota vencido' : 'Plano de frota renovando',
        data: a.proxima_entrega, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Assinatura ' + (a.plano || '') + ' de ' + (a.cliente || '') +
          ' com próximo ciclo em ' + a.proxima_entrega + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const f of dados.fidelidade_borr || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_borr', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo',
        data: f.vencimento, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.cliente || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_borr || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_borr', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoBorracharia(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const ordens = vivos(dados.ordens_borr);
  const entregues = ordens.filter(r => norm(r.status) === 'entregue');
  const vendas = vivos(dados.vendas_borr);
  const somaMes = lista => arred(lista.filter(r => txt(r.data).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje,
    clientes_total: (dados.clientes_borr || []).length,
    veiculos_total: (dados.veiculos_borr || []).length,
    pneus_estoque_total: arred3((dados.pneus_borr || [])
      .reduce((t, r) => t + (num(r.estoque_atual) || 0), 0)),
    agenda_hoje_qtd: vivos(dados.agenda_borr).filter(r => txt(r.data) === hoje).length,
    ordens_abertas: ordens.filter(r => norm(r.status) !== 'entregue').length,
    ordens_prontas: ordens.filter(r => norm(r.status) === 'pronta').length,
    garantias_ativas: vivos(dados.garantias_borr)
      .filter(g => norm(g.status || 'Ativa') !== 'inativa' &&
        (!dataValida(g.vencimento) || txt(g.vencimento) >= hoje)).length,
    descartes_mes_qtd: vivos(dados.descartes_borr)
      .filter(r => txt(r.data).slice(0, 7) === mes)
      .reduce((t, r) => t + (num(r.quantidade) || 0), 0),
    assinaturas_ativas: vivos(dados.assinaturas_borr)
      .filter(a => norm(a.status || 'Ativa') !== 'inativa').length,
    receita_mes: arred(somaMes(entregues) + somaMes(vendas)),
    leads_novos: (dados.leads_borr || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais da borracharia; receita do mes = OS entregues + vendas avulsas do mes (sem duplicar PDV; assinatura e conta a receber)'
  };
}
function paginarBorracharia(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarBorracharia(app, contexto) {
  function empresaDaBorracharia(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Borracharia. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosBorracharia(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosBorracharia(saida), resumo: resumoBorracharia(saida) });
  }

  app.get('/api/v2/borracharia', (req, res) => {
    try {
      const empresaId = empresaDaBorracharia(req, res);
      if (!empresaId) return;
      if (!podeColecaoBorracharia(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Borracharia.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosBorracharia(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoBorracharia(saida),
          avisos: avisosBorracharia(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosBorracharia(req, dados);
        const pagina = paginarBorracharia(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoBorracharia(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Borracharia agora.' }); }
  });

  app.post('/api/v2/borracharia/salvar', (req, res) => {
    try {
      const empresaId = empresaDaBorracharia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoBorracharia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Borracharia.' });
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
      const base = idx >= 0 ? { ...dados[colecao][idx], ...registro } : registro;
      const erro = validarRegistroBorracharia(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
      if (erro) return res.status(400).json({ sucesso: false, erro });
      base.atualizado_em = contexto.agora();
      base.atualizado_por = (req.usuario && (req.usuario.nome || req.usuario.matricula)) || '';
      if (idx >= 0) dados[colecao][idx] = base;
      else { base.criado_em = contexto.agora(); dados[colecao].push(base); }
      integrarSalvar(contexto, empresaId, SEGMENTO, colecao, base, dados);
      contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível salvar agora. Nada foi gravado.' }); }
  });

  app.post('/api/v2/borracharia/excluir', (req, res) => {
    try {
      const empresaId = empresaDaBorracharia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoBorracharia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Borracharia.' });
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

  // Solicitacao pelo site (troca de pneu, alinhamento, frota): lead so com LGPD, vai ao CRM.
  app.post('/api/v2/borracharia/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDaBorracharia(req, res);
      if (!empresaId) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const registro = {
        id: 'lead-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        nome: txt(b.nome).slice(0, 160),
        telefone: txt(b.telefone).slice(0, 40),
        email: txt(b.email).slice(0, 160),
        interesse: txt(b.interesse).slice(0, 200),
        observacoes: txt(b.observacoes).slice(0, 500),
        consentimento_lgpd: sim(b.consentimento_lgpd) ? 'Sim' : 'Não',
        origem: 'site-borracharia',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroBorracharia('leads_borr', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_borr.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_borr', registro, dados);
        dados.leads_borr.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço, medida e horário pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarBorracharia, COLECOES, validarRegistroBorracharia,
  filtrarDadosBorracharia, podeColecaoBorracharia, avisosBorracharia, resumoBorracharia
};
