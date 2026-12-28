'use strict';

// Salao de beleza (Leandro, 2026-12-28, 7o de 7): clientes com ficha
// (alergias/preferencias/aniversario), profissionais (cabeleireiro,
// manicure, pedicure, esteticista, maquiador) com comissao cadastrada,
// servicos (corte, coloracao, escova, manicure, pedicure, depilacao,
// estetica facial/corporal, maquiagem, noiva) preco so cadastrado +
// duracao, agenda por profissional/cadeira com conflito recusado +
// etapas, fila de espera, pacotes/combos (ex.: dia da noiva) com
// sessoes e assinatura/clube mensal (conta a receber), fidelidade,
// produtos com estoque/validade/lote (esmalte, tinta, shampoo),
// fornecedores/compras (entrada estoque, conta a pagar), venda PDV
// sem duplicar, comissao do profissional (conta a pagar),
// aniversariantes e avisos, lead do site so com LGPD -> CRM.
// Integrado aos genericos (integracao-segmentos). Dado real, preco/
// comissao so os cadastrados/informados, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'salao';
const COLECOES = [
  'clientes_salao', 'profissionais_salao', 'servicos_salao', 'agenda_salao',
  'fila_salao', 'pacotes_salao', 'assinaturas_salao', 'fidelidade_salao',
  'produtos_salao', 'fornecedores_salao', 'compras_salao', 'vendas_salao',
  'comissoes_salao', 'leads_salao'
];
const EQUIPE_ATENDIMENTO = ['agenda_salao', 'fila_salao', 'clientes_salao', 'fidelidade_salao'];
const ESCRITA = {
  'gerente-salao': null,
  cabeleireiro: EQUIPE_ATENDIMENTO,
  manicure: EQUIPE_ATENDIMENTO,
  esteticista: EQUIPE_ATENDIMENTO,
  'atendente-salao': ['clientes_salao', 'agenda_salao', 'fila_salao',
    'pacotes_salao', 'assinaturas_salao', 'fidelidade_salao', 'vendas_salao', 'leads_salao'],
  'caixa-salao': ['clientes_salao', 'agenda_salao', 'fila_salao',
    'pacotes_salao', 'assinaturas_salao', 'fidelidade_salao', 'vendas_salao'],
  caixa: ['vendas_salao', 'pacotes_salao', 'assinaturas_salao'],
  'estoquista-salao': ['produtos_salao', 'fornecedores_salao', 'compras_salao'],
  estoquista: ['produtos_salao', 'compras_salao'],
  financeiro: ['clientes_salao', 'servicos_salao', 'produtos_salao', 'compras_salao',
    'pacotes_salao', 'assinaturas_salao', 'vendas_salao', 'comissoes_salao'],
  'cliente-salao': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-salao', 'cabeleireiro', 'manicure',
  'esteticista', 'atendente-salao', 'caixa-salao', 'caixa',
  'estoquista-salao', 'estoquista', 'financeiro',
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
function ativo(r) {
  return !cancelado(r) && !['inativo', 'inativa', 'desistiu', 'faltou', 'vencido', 'vencida'].includes(norm(r && r.status));
}

function podeColecaoSalao(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-salao';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Cliente (login pela matricula_acesso) so ve os dados dele; servicos,
// produtos e profissionais sao catalogo sem custo/estoque/comissao;
// compra, comissao, fornecedor e lead nao vao.
function filtrarDadosSalao(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-salao') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_salao || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_salao') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'produtos_salao') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.estoque_atual; delete x.estoque_minimo; delete x.custo; delete x.lote;
        return x;
      });
    } else if (c === 'profissionais_salao') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.comissao_percentual; delete x.documento; delete x.telefone; delete x.email;
        return x;
      });
    } else if (c === 'servicos_salao') {
      saida[c] = (dados[c] || []).map(r => ({ ...r }));
    } else if (['agenda_salao', 'fila_salao', 'pacotes_salao', 'assinaturas_salao',
      'fidelidade_salao', 'vendas_salao'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroSalao(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste salão. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio) => {
    if (!txt(registro.cliente_id)) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_salao', registro.cliente_id);
    if (!c) return 'Cliente não encontrado neste salão. Confira o ID em Clientes.';
    if (!txt(registro.cliente)) registro.cliente = c.nome || '';
    return null;
  };
  const profissionalDe = (obrigatorio) => {
    if (!txt(registro.profissional_id) && !txt(registro.profissional)) {
      return { erro: obrigatorio ? 'Informe o profissional do atendimento (ID ou nome).' : null };
    }
    let profissional = null;
    if (txt(registro.profissional_id)) {
      profissional = porId('profissionais_salao', registro.profissional_id);
      if (!profissional) return { erro: 'Profissional não encontrado. Confira o ID em Profissionais.' };
      registro.profissional = profissional.nome || '';
    }
    registro.responsavel = txt(registro.profissional);
    return { profissional };
  };
  const produtoExiste = (obrigatorio) => {
    if (!txt(registro.produto_id)) return obrigatorio ? 'Informe o ID do produto (cadastre em Produtos).' : null;
    const p = porId('produtos_salao', registro.produto_id);
    if (!p) return 'Produto não encontrado neste salão. Confira o ID em Produtos.';
    if (!txt(registro.produto)) registro.produto = p.nome || '';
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
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 'Comissão entre 0 e 100% (só a informada/cadastrada).';
    const base = num(registro.valor_total);
    if (base !== null && Number.isFinite(base)) registro.valor_comissao = String(arred(base * pct / 100));
    return null;
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'validade',
    'data_nascimento', 'proxima_cobranca', 'ultima_cobranca']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_salao') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) +
      (txt(registro.alergias) ? ', alergias na ficha: ' + txt(registro.alergias) : '') +
      (txt(registro.preferencias) ? ', preferências: ' + txt(registro.preferencias) : '') +
      (dataValida(registro.data_nascimento) ? ', aniversário ' + txt(registro.data_nascimento).slice(5) : '') +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'profissionais_salao') {
    if (!txt(registro.nome)) return 'Informe o nome do profissional.';
    if (!txt(registro.funcao)) registro.funcao = 'Cabeleireiro';
    const e = dup('matricula', 'Matrícula do profissional') || dup('nome', 'Profissional');
    if (e) return e;
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) {
      return 'Comissão do profissional entre 0 e 100% (só a cadastrada).';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Profissional ' + txt(registro.nome) + ' (' + txt(registro.funcao) + ')' +
      (txt(registro.especialidade) ? ', ' + txt(registro.especialidade) : '') +
      (pct !== null ? ', comissão cadastrada de ' + pct + '%' : ', sem comissão cadastrada') + '.';
    return null;
  }
  if (colecao === 'servicos_salao') {
    if (!txt(registro.nome)) return 'Informe o serviço (ex.: corte, coloração, escova, manicure, pedicure, depilação, estética, maquiagem, dia da noiva).';
    if (!txt(registro.tipo)) registro.tipo = 'Corte';
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do serviço — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do serviço inválido (maior que zero).';
    registro.preco = String(arred(preco));
    registro.preco_venda = registro.preco;
    const duracao = inteiro(registro.duracao_min);
    if (duracao !== null && (!Number.isFinite(duracao) || duracao <= 0 || duracao > 600)) {
      return 'Duração do serviço em minutos inválida (1 a 600).';
    }
    const e = dup('nome', 'Serviço'); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Serviço ' + txt(registro.nome) + ' (' + txt(registro.tipo) +
      '): R$ ' + preco.toFixed(2) + (duracao ? ', ' + duracao + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'agenda_salao') {
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    let e = clienteExiste(true); if (e) return e;
    const pd = profissionalDe(true); if (pd.erro) return pd.erro;
    const profissional = pd.profissional;
    if (!txt(registro.servico_id) && !txt(registro.servico)) return 'Informe o serviço agendado (ID da tabela ou nome).';
    let servico = null;
    if (txt(registro.servico_id)) {
      servico = porId('servicos_salao', registro.servico_id);
      if (!servico) return 'Serviço não encontrado. Confira o ID em Serviços.';
      registro.servico = servico.nome || '';
    }
    const preco = servico ? num(servico.preco) : num(registro.preco ?? registro.valor_total);
    if (preco === null || !(preco > 0)) {
      return 'Serviço sem preço cadastrado. Cadastre o preço em Serviços antes de agendar — nenhum preço é inventado.';
    }
    registro.preco_unitario = String(arred(preco));
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > preco) return 'Desconto do agendamento inválido.';
    registro.valor_total = String(arred(preco - desconto));
    const inicio = horaMin(registro.hora || registro.horario);
    if (inicio === null) return 'Informe a hora do agendamento (HH:MM).';
    registro.hora = txt(registro.hora || registro.horario);
    let duracao = inteiro(registro.duracao_min);
    if (duracao === null && servico) duracao = inteiro(servico.duracao_min);
    if (duracao === null) duracao = 60;
    if (!Number.isFinite(duracao) || duracao <= 0 || duracao > 600) return 'Duração do agendamento em minutos inválida.';
    registro.duracao_min = String(duracao);
    registro.hora_fim = String(Math.floor((inicio + duracao) / 60)).padStart(2, '0') + ':' +
      String((inicio + duracao) % 60).padStart(2, '0');
    if (!txt(registro.status)) registro.status = 'Agendado';
    const etapas = ['agendado', 'confirmado', 'ematendimento', 'concluido'];
    const canc = cancelado(registro) || norm(registro.status) === 'faltou';
    // Pacote/combo vinculado: confere dono/validade/sessoes; sessao
    // baixa uma vez ao concluir e estorna se cancelar depois.
    let pacote = null;
    if (txt(registro.pacote_id)) {
      pacote = porId('pacotes_salao', registro.pacote_id);
      if (!pacote) return 'Pacote não encontrado. Confira o ID em Pacotes/combos.';
      if (String(pacote.cliente_id || '') !== txt(registro.cliente_id)) {
        return 'Pacote é de outro cliente (' + (pacote.cliente || '') + '). Confira o cliente.';
      }
      registro.pacote = pacote.nome || '';
      if (!canc && dataValida(pacote.validade) && txt(pacote.validade) < txt(registro.data)) {
        return 'Pacote ' + (pacote.nome || '') + ' vencido em ' + pacote.validade + ' — agendamento recusado.';
      }
    }
    const baixaAntes = existente && norm(existente.pacote_baixa_aplicada) === 'sim';
    if (!canc) {
      const idxEtapa = etapas.indexOf(norm(registro.status));
      if (idxEtapa < 0) return 'Etapa da agenda inválida: Agendado, Confirmado, Em atendimento, Concluído, Faltou ou Cancelado.';
      if (existente && ativo(existente)) {
        const idxAntiga = etapas.indexOf(norm(existente.status || 'Agendado'));
        if (idxAntiga > idxEtapa) {
          return 'Agenda já está em "' + (existente.status || '') + '" — etapa não regride p/ "' + txt(registro.status) + '".';
        }
      }
      const sobrepoe = r => {
        const i2 = horaMin(r.hora || r.horario);
        if (i2 === null) return false;
        const d2 = inteiro(r.duracao_min) || 60;
        return inicio < i2 + d2 && i2 < inicio + duracao;
      };
      const mesmoDia = r => String(r.id) !== String(registro.id || '') && ativo(r) &&
        txt(r.data) === txt(registro.data) && sobrepoe(r);
      if (existentes.some(r => mesmoDia(r) &&
          ((txt(registro.profissional_id) && String(r.profissional_id || '') === txt(registro.profissional_id)) ||
            norm(r.profissional) === norm(registro.profissional)))) {
        return 'Conflito de agenda: ' + txt(registro.profissional) + ' já tem cliente agendado em ' +
          txt(registro.data) + ' neste horário (' + registro.hora + ', ' + duracao + ' min). Escolha outro horário/profissional.';
      }
      if (txt(registro.cadeira) && existentes.some(r => mesmoDia(r) &&
          norm(r.cadeira) === norm(registro.cadeira))) {
        return 'Conflito de agenda: cadeira/estação "' + txt(registro.cadeira) +
          '" já está ocupada em ' + txt(registro.data) + ' neste horário (' + registro.hora + '). Escolha outra cadeira/horário.';
      }
      if (existentes.some(r => mesmoDia(r) &&
          String(r.cliente_id || '') === txt(registro.cliente_id))) {
        return 'Conflito de agenda: o cliente ' + txt(registro.cliente) + ' já tem agendamento neste dia/horário.';
      }
      // Confere comissao/PDV antes de baixar sessao do pacote: erro
      // nao pode deixar mutacao no pacote sem salvar a agenda.
      if (txt(registro.comissao_percentual) === '' && profissional && num(profissional.comissao_percentual) !== null) {
        registro.comissao_percentual = String(num(profissional.comissao_percentual));
      }
      e = comissao(); if (e) return e;
      e = pdvConfere(); if (e) return e;
      if (pacote && norm(registro.status) === 'concluido' && !baixaAntes) {
        const usadas = inteiro(pacote.sessoes_usadas) || 0;
        const total = inteiro(pacote.sessoes_total) || 0;
        if (total > 0 && usadas >= total) {
          return 'Pacote ' + (pacote.nome || '') + ' sem sessões restantes (' + usadas + '/' + total + ') — conclusão recusada.';
        }
        pacote.sessoes_usadas = String(usadas + 1);
        pacote.sessoes_restantes = String(Math.max(0, total - usadas - 1));
        registro.pacote_baixa_aplicada = 'Sim';
      } else if (baixaAntes) {
        registro.pacote_baixa_aplicada = 'Sim';
      }
    } else if (baixaAntes) {
      const pacoteAntes = porId('pacotes_salao', existente.pacote_id);
      if (pacoteAntes) {
        const usadas = Math.max(0, (inteiro(pacoteAntes.sessoes_usadas) || 0) - 1);
        pacoteAntes.sessoes_usadas = String(usadas);
        pacoteAntes.sessoes_restantes = String(Math.max(0, (inteiro(pacoteAntes.sessoes_total) || 0) - usadas));
      }
      registro.pacote_baixa_aplicada = 'Não';
    }
    if (txt(registro.comissao_percentual) === '' && profissional && num(profissional.comissao_percentual) !== null) {
      registro.comissao_percentual = String(num(profissional.comissao_percentual));
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Agenda ' + txt(registro.data) + ' ' + registro.hora + '–' + registro.hora_fim +
      ': ' + txt(registro.cliente) + ' com ' + txt(registro.profissional) + ' — ' +
      txt(registro.servico) + ' R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.cadeira) ? ', cadeira ' + txt(registro.cadeira) : '') +
      ' (' + txt(registro.status) + ')' +
      (pacote ? ', pacote ' + txt(registro.pacote) +
        (norm(registro.pacote_baixa_aplicada) === 'sim' ? ' (sessão baixada, restam ' + (pacote.sessoes_restantes || '') + ')' : '') : '') +
      (norm(registro.status) === 'concluido'
        ? (txt(registro.venda_pdv_id) ? ', vinculado ao PDV ' + txt(registro.venda_pdv_id) + ' sem duplicar caixa'
          : ', finalize no PDV/caixa existente e informe o nº') : '') + '.';
    return null;
  }
  if (colecao === 'fila_salao') {
    if (!dataValida(registro.data)) return 'Informe a data da fila (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    if (!txt(registro.cliente_id) && !txt(registro.nome) && !txt(registro.cliente)) {
      return 'Informe o cliente da fila (ID ou nome).';
    }
    if (!txt(registro.cliente)) registro.cliente = txt(registro.nome);
    const pd = profissionalDe(false); if (pd.erro) return pd.erro;
    let servico = null;
    if (txt(registro.servico_id)) {
      servico = porId('servicos_salao', registro.servico_id);
      if (!servico) return 'Serviço não encontrado. Confira o ID em Serviços.';
      registro.servico = servico.nome || '';
    }
    const chegada = horaMin(registro.hora_chegada || registro.hora);
    if (chegada === null) return 'Informe a hora de chegada na fila (HH:MM).';
    registro.hora_chegada = txt(registro.hora_chegada || registro.hora);
    if (!txt(registro.status)) registro.status = 'Aguardando';
    const etapas = ['aguardando', 'chamado', 'ematendimento', 'atendido'];
    const desistiu = norm(registro.status) === 'desistiu' || cancelado(registro);
    if (!desistiu) {
      const idxEtapa = etapas.indexOf(norm(registro.status));
      if (idxEtapa < 0) return 'Etapa da fila inválida: Aguardando, Chamado, Em atendimento, Atendido ou Desistiu.';
      if (existente && !['desistiu', 'cancelado', 'cancelada'].includes(norm(existente.status))) {
        const idxAntiga = etapas.indexOf(norm(existente.status || 'Aguardando'));
        if (idxAntiga > idxEtapa) {
          return 'Fila já está em "' + (existente.status || '') + '" — etapa não regride p/ "' + txt(registro.status) + '".';
        }
      }
    } else if (existente && norm(existente.status) === 'atendido') {
      return 'Cliente já atendido na fila não pode desistir depois.';
    }
    if (desistiu) registro.status = 'Desistiu';
    const naFila = existentes.filter(r =>
      String(r.id) !== String(registro.id || '') && txt(r.data) === txt(registro.data) &&
      ['aguardando', 'chamado'].includes(norm(r.status)));
    if (['aguardando', 'chamado'].includes(norm(registro.status))) {
      const antes = naFila.filter(r => (horaMin(r.hora_chegada || r.hora) ?? 9999) < chegada).length;
      registro.posicao = String(antes + 1);
      const tempoPorAtendimento = inteiro(registro.tempo_estimado_min) ||
        (servico ? inteiro(servico.duracao_min) : null);
      registro.tempo_espera_estimado_min = tempoPorAtendimento
        ? String(antes * tempoPorAtendimento) : '';
    } else {
      registro.posicao = '';
      registro.tempo_espera_estimado_min = '';
    }
    registro.resultado = 'Fila ' + txt(registro.data) + ': ' + txt(registro.cliente) +
      ' chegou ' + registro.hora_chegada +
      (txt(registro.servico) ? ' p/ ' + txt(registro.servico) : '') +
      (txt(registro.profissional) ? ' com ' + txt(registro.profissional) : ' (qualquer profissional)') +
      ' — ' + txt(registro.status) +
      (registro.posicao ? ', posição ' + registro.posicao +
        (registro.tempo_espera_estimado_min !== '' ? ', espera estimada ' + registro.tempo_espera_estimado_min + ' min (duração cadastrada)' : ', tempo só com duração cadastrada do serviço') : '') + '.';
    return null;
  }
  if (colecao === 'pacotes_salao') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.nome)) return 'Informe o pacote/combo (ex.: Dia da noiva, Combo escova+manicure).';
    const valor = num(registro.valor_total ?? registro.valor ?? registro.preco);
    if (valor === null) return 'Informe o valor do pacote/combo — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor do pacote inválido.';
    registro.valor_total = String(arred(valor));
    const total = inteiro(registro.sessoes_total);
    if (total === null || !Number.isFinite(total) || total <= 0) {
      return 'Informe as sessões do pacote (inteiro maior que zero; dia da noiva pode ser 1).';
    }
    registro.sessoes_total = String(total);
    let usadas = inteiro(registro.sessoes_usadas);
    if (usadas === null) usadas = existente ? (inteiro(existente.sessoes_usadas) || 0) : 0;
    if (!Number.isFinite(usadas) || usadas < 0 || usadas > total) {
      return 'Sessões usadas do pacote inválidas (0 a ' + total + ').';
    }
    registro.sessoes_usadas = String(usadas);
    registro.sessoes_restantes = String(total - usadas);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início do pacote (AAAA-MM-DD).';
    }
    if (!dataValida(registro.inicio)) registro.inicio = txt(registro.data);
    if (dataValida(registro.validade) && txt(registro.validade) < txt(registro.inicio)) {
      return 'Validade do pacote antes do início. Confira.';
    }
    if (!dataValida(registro.vencimento)) {
      registro.vencimento = dataValida(registro.validade) ? txt(registro.validade) : txt(registro.inicio);
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      ativo(r) && String(r.cliente_id || '') === txt(registro.cliente_id) &&
      norm(r.nome) === norm(registro.nome) &&
      (inteiro(r.sessoes_restantes) ?? ((inteiro(r.sessoes_total) || 0) - (inteiro(r.sessoes_usadas) || 0))) > 0);
    if (duplicado && ativo(registro)) {
      return 'Cliente já tem este pacote ativo com sessões restantes. Edite o existente em vez de duplicar.';
    }
    registro.resultado = 'Pacote ' + txt(registro.nome) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ', ' + usadas + '/' + total + ' sessão(ões) usada(s), restam ' +
      registro.sessoes_restantes +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') +
      (txt(registro.servicos_incluidos) ? ' (' + txt(registro.servicos_incluidos) + ')' : '') +
      ', conta a receber vencendo ' + txt(registro.vencimento) + '.';
    return null;
  }
  if (colecao === 'assinaturas_salao') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.plano)) registro.plano = 'Clube mensal';
    const valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor da assinatura/clube mensal — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor da assinatura inválido.';
    registro.valor_mensal = String(arred(valor));
    registro.valor_total = registro.valor_mensal;
    const periodicidade = inteiro(registro.periodicidade_dias) || 30;
    if (!Number.isFinite(periodicidade) || periodicidade <= 0 || periodicidade > 365) {
      return 'Periodicidade da assinatura em dias inválida (1 a 365; mensal = 30).';
    }
    registro.periodicidade_dias = String(periodicidade);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início da assinatura (AAAA-MM-DD).';
    }
    if (!dataValida(registro.inicio)) registro.inicio = txt(registro.data);
    if (!dataValida(registro.proxima_cobranca)) {
      const base = dataValida(registro.ultima_cobranca) ? txt(registro.ultima_cobranca) : txt(registro.inicio);
      registro.proxima_cobranca = somarDias(base, periodicidade);
    }
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.proxima_cobranca);
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      ativo(r) && String(r.cliente_id || '') === txt(registro.cliente_id) &&
      norm(r.plano) === norm(registro.plano));
    if (duplicado && ativo(registro)) {
      return 'Cliente já tem esta assinatura/clube ativo. Edite a existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Assinatura/clube ' + txt(registro.plano) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ' a cada ' + periodicidade + ' dia(s), próxima cobrança ' +
      txt(registro.proxima_cobranca) + ', vencimento ' + txt(registro.vencimento) +
      (txt(registro.servicos_incluidos) ? ' (' + txt(registro.servicos_incluidos) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_salao') {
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
  if (colecao === 'produtos_salao') {
    if (!txt(registro.nome)) return 'Informe o produto (ex.: esmalte, tinta, shampoo, máscara).';
    if (!txt(registro.categoria)) registro.categoria = 'Salão de beleza';
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do produto — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do produto inválido (maior que zero).';
    registro.preco = String(arred(preco));
    registro.preco_venda = registro.preco;
    registro.unidade = txt(registro.unidade) || 'unidade';
    const e = dup('nome', 'Produto'); if (e) return e;
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque do produto inválido (nunca negativo).';
    if (estoque === null) registro.estoque_atual = existente ? (existente.estoque_atual || '0') : '0';
    const e2 = naoNegativo('estoque_minimo', 'Estoque mínimo do produto') ||
      naoNegativo('custo', 'Custo do produto');
    if (e2) return e2;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Produto ' + txt(registro.nome) + ' (' + txt(registro.categoria) +
      '): R$ ' + preco.toFixed(2) + ', estoque ' + txt(registro.estoque_atual) +
      (txt(registro.lote) ? ', lote ' + txt(registro.lote) : '') +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_salao') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_salao') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_salao', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado neste salão. Confira o ID em Fornecedores.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    const e0 = produtoExiste(true); if (e0) return e0;
    const produto = porId('produtos_salao', registro.produto_id);
    if (existente && String(existente.produto_id || '') !== txt(registro.produto_id)) {
      return 'Produto da compra não muda em edição (o estoque já entrou). Cancele e lance outra compra.';
    }
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade comprada (maior que zero).';
    registro.quantidade = String(arred3(qtd));
    const custo = num(registro.custo_unitario ?? registro.custo);
    if (custo === null) return 'Informe o custo unitário da compra — nenhum custo é inventado.';
    if (!Number.isFinite(custo) || custo < 0) return 'Custo unitário da compra inválido.';
    registro.custo_unitario = String(arred(custo));
    registro.valor_total = String(arred(qtd * custo));
    const canc = cancelado(registro);
    const qtdAntiga = existente && !cancelado(existente) ? (num(existente.quantidade) || 0) : 0;
    const delta = arred3((canc ? 0 : qtd) - qtdAntiga);
    const estoque = num(produto.estoque_atual) || 0;
    if (estoque + delta < 0) {
      return 'Cancelar/reduzir esta compra deixaria o estoque negativo (' + estoque +
        ' em estoque, delta ' + delta + '). Confira as vendas antes.';
    }
    produto.estoque_atual = String(arred3(estoque + delta));
    if (txt(registro.lote)) produto.lote = txt(registro.lote);
    if (dataValida(registro.validade)) produto.validade = txt(registro.validade);
    registro.estoque_apos = produto.estoque_atual;
    if (!txt(registro.status)) registro.status = 'Concluída';
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.data);
    registro.resultado = 'Compra de ' + qtd + ' × ' + txt(registro.produto) + ' de ' +
      txt(registro.fornecedor) + ': total R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.lote) ? ', lote ' + txt(registro.lote) : '') +
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + produto.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'vendas_salao') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    let produto = null, qtd = 0;
    if (txt(registro.produto_id)) {
      e = produtoExiste(true); if (e) return e;
      produto = porId('produtos_salao', registro.produto_id);
      qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade vendida (maior que zero).';
      registro.quantidade = String(arred3(qtd));
      if (!txt(registro.descricao)) registro.descricao = produto.nome || '';
      const preco = num(produto.preco);
      if (preco === null || !(preco > 0)) {
        return 'Produto ' + (produto.nome || '') + ' sem preço cadastrado. Cadastre o preço antes — nenhum preço é inventado.';
      }
      registro.preco_unitario = String(arred(preco));
      const desconto = num(registro.desconto) || 0;
      if (!Number.isFinite(desconto) || desconto < 0 || desconto > qtd * preco) return 'Desconto da venda inválido.';
      registro.valor_total = String(arred(qtd * preco - desconto));
    } else {
      if (!txt(registro.descricao)) return 'Informe o produto ou a descrição da venda.';
      const valor = num(registro.valor_total);
      if (valor === null) return 'Informe o valor da venda — nenhum preço é inventado.';
      if (!Number.isFinite(valor) || valor < 0) return 'Valor da venda inválido.';
      registro.valor_total = String(arred(valor));
    }
    const pd = profissionalDe(false); if (pd.erro) return pd.erro;
    if (pd.profissional && txt(registro.comissao_percentual) === '' &&
        num(pd.profissional.comissao_percentual) !== null) {
      registro.comissao_percentual = String(num(pd.profissional.comissao_percentual));
    }
    const aplicadoAntes = existente && (num(existente.baixa_aplicada) || 0) > 0;
    if (existente && aplicadoAntes && !canc) {
      if (String(existente.produto_id || '') !== txt(registro.produto_id) ||
          (num(existente.quantidade) || 0) !== qtd) {
        return 'Venda já baixou o estoque: produto e quantidade não mudam em edição. Cancele (estorna) e lance outra venda.';
      }
      registro.baixa_aplicada = existente.baixa_aplicada;
      if (produto) registro.estoque_apos = produto.estoque_atual;
    } else if (canc) {
      if (existente && aplicadoAntes && produto) {
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) +
          (num(existente.baixa_aplicada) || 0)));
      }
      registro.baixa_aplicada = '0';
      registro.status = 'Cancelada';
      if (produto) registro.estoque_apos = produto.estoque_atual;
    } else {
      if (produto && qtd > 0) {
        if (dataValida(produto.validade) && txt(produto.validade) < txt(registro.data)) {
          return 'Produto ' + (produto.nome || '') + ' vencido em ' + produto.validade + ' — venda recusada.';
        }
        if ((num(produto.estoque_atual) || 0) < qtd) {
          return 'Estoque insuficiente de ' + (produto.nome || '') + ': ' +
            (num(produto.estoque_atual) || 0) + ' em estoque p/ baixar ' + qtd + '.';
        }
        produto.estoque_atual = String(arred3((num(produto.estoque_atual) || 0) - qtd));
        registro.estoque_apos = produto.estoque_atual;
      }
      registro.baixa_aplicada = String(arred3(qtd));
    }
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (produto ? ' (' + qtd + ' × ' + (produto.nome || '') + ' a R$ ' +
        num(registro.preco_unitario).toFixed(2) + ')'
        : (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '')) +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº') +
      (canc ? ' (cancelada, estoque estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_salao') {
    if (!txt(registro.responsavel) && !txt(registro.profissional)) return 'Informe o profissional/responsável da comissão.';
    if (!txt(registro.responsavel)) registro.responsavel = txt(registro.profissional);
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    let pct = num(registro.comissao_percentual);
    if (pct === null) {
      const p = (dados.profissionais_salao || []).find(x => norm(x.nome) === norm(registro.responsavel));
      if (p && num(p.comissao_percentual) !== null) {
        pct = num(p.comissao_percentual);
        registro.comissao_percentual = String(pct);
      }
    }
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada/cadastrada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const atendimentos = (dados.agenda_salao || []).filter(r =>
        norm(r.responsavel || r.profissional) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && norm(r.status) === 'concluido');
      const vendas = (dados.vendas_salao || []).filter(r =>
        norm(r.responsavel || r.profissional) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      realizado = atendimentos.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado dos atendimentos concluídos e das vendas do profissional no período';
      registro.realizado = String(arred(realizado));
      registro.atendimentos_qtd = String(atendimentos.length);
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão (ou cadastre no profissional) ou o valor da comissão — nenhum percentual é inventado.';
    }
    if (!txt(registro.status)) registro.status = 'Aberta';
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + arred(realizado).toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'leads_salao') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato do salão.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço e horário são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosSalao(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const a of dados.agenda_salao || []) {
    if (!ativo(a) || norm(a.status) === 'concluido' || !dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias === 0) {
      avisos.push({ colecao: 'agenda_salao', id: a.id, campo: 'data',
        rotulo: 'Agenda de hoje', data: a.data, situacao: 'hoje',
        mensagem: 'Hoje ' + (a.hora || '') + ': ' + (a.cliente || '') + ' com ' +
          (a.profissional || '') + ' — ' + (a.servico || '') + ' (' + (a.status || '') + ').' });
    } else if (dias < 0) {
      avisos.push({ colecao: 'agenda_salao', id: a.id, campo: 'data',
        rotulo: 'Agenda atrasada em aberto', data: a.data, situacao: 'vencido',
        mensagem: 'Agenda de ' + a.data + ' ' + (a.hora || '') + ' (' + (a.cliente || '') +
          ' com ' + (a.profissional || '') + ') segue "' + (a.status || '') + '" — concluir, faltou ou cancelar.' });
    }
  }
  for (const f of dados.fila_salao || []) {
    if (!['aguardando', 'chamado'].includes(norm(f.status)) || !dataValida(f.data)) continue;
    const dias = diasEntre(hoje, txt(f.data));
    if (dias <= 0) {
      avisos.push({ colecao: 'fila_salao', id: f.id, campo: 'data',
        rotulo: dias < 0 ? 'Fila atrasada aguardando' : 'Fila aguardando',
        data: f.data, situacao: dias < 0 ? 'vencido' : 'hoje',
        mensagem: (f.cliente || '') + ' na fila desde ' + (f.hora_chegada || '') +
          (f.posicao ? ' (posição ' + f.posicao + ')' : '') + ' — ' + (f.status || '') + '.' });
    }
  }
  for (const p of dados.pacotes_salao || []) {
    if (!ativo(p)) continue;
    const restantes = inteiro(p.sessoes_restantes) ??
      ((inteiro(p.sessoes_total) || 0) - (inteiro(p.sessoes_usadas) || 0));
    if (dataValida(p.validade) && restantes > 0) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 15) {
        avisos.push({ colecao: 'pacotes_salao', id: p.id, campo: 'validade',
          rotulo: dias < 0 ? 'Pacote vencido com sessões' : 'Pacote vencendo',
          data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
          mensagem: 'Pacote ' + (p.nome || '') + ' de ' + (p.cliente || '') + ' vence em ' +
            p.validade + ' (' + dias + ' dia(s)) com ' + restantes + ' sessão(ões) restante(s).' });
      }
    }
    if (restantes === 1) {
      avisos.push({ colecao: 'pacotes_salao', id: p.id, campo: 'sessoes_restantes',
        rotulo: 'Pacote com 1 sessão restante', data: hoje, situacao: 'vencendo',
        mensagem: 'Pacote ' + (p.nome || '') + ' de ' + (p.cliente || '') +
          ' está na última sessão — oferecer renovação sem prometer preço.' });
    }
  }
  for (const a of dados.assinaturas_salao || []) {
    if (!ativo(a)) continue;
    const alvo = dataValida(a.vencimento) ? txt(a.vencimento) : txt(a.proxima_cobranca);
    if (!dataValida(alvo)) continue;
    const dias = diasEntre(hoje, alvo);
    if (dias <= 7) {
      avisos.push({ colecao: 'assinaturas_salao', id: a.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Assinatura/clube vencido' : 'Assinatura/clube vencendo',
        data: alvo, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Assinatura/clube ' + (a.plano || '') + ' de ' + (a.cliente || '') +
          ' vence em ' + alvo + ' (' + dias + ' dia(s)), R$ ' + (a.valor_mensal || '') + '.' });
    }
  }
  for (const c of dados.clientes_salao || []) {
    if (!ativo(c) || !dataValida(c.data_nascimento)) continue;
    const md = txt(c.data_nascimento).slice(5);
    for (let d = 0; d <= 7; d++) {
      if (somarDias(hoje, d).slice(5) === md) {
        avisos.push({ colecao: 'clientes_salao', id: c.id, campo: 'data_nascimento',
          rotulo: d === 0 ? 'Aniversariante de hoje' : 'Aniversariante da semana',
          data: somarDias(hoje, d), situacao: d === 0 ? 'hoje' : 'vencendo',
          mensagem: (c.nome || '') + ' faz aniversário em ' + somarDias(hoje, d) +
            ' — parabéns/contato só se houver consentimento.' });
        break;
      }
    }
  }
  for (const p of dados.produtos_salao || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'produtos_salao', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo — produto', data: hoje, situacao: 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com estoque ' + estoque +
          ' (mínimo ' + minimo + ') — comprar antes de acabar.' });
    }
    if (dataValida(p.validade)) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 30) avisos.push({ colecao: 'produtos_salao', id: p.id, campo: 'validade',
        rotulo: dias < 0 ? 'Vencido — produto' : 'Validade vencendo — produto',
        data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com validade em ' + p.validade + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const f of dados.fidelidade_salao || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_salao', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo',
        data: f.vencimento, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.cliente || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_salao || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_salao', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoSalao(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const agenda = vivos(dados.agenda_salao);
  const concluidos = agenda.filter(r => norm(r.status) === 'concluido');
  const vendas = vivos(dados.vendas_salao);
  const somaMes = lista => arred(lista.filter(r => txt(r.data).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje,
    clientes_total: (dados.clientes_salao || []).length,
    profissionais_total: (dados.profissionais_salao || []).filter(ativo).length,
    servicos_total: (dados.servicos_salao || []).length,
    agenda_hoje_qtd: agenda.filter(r => txt(r.data) === hoje && ativo(r)).length,
    agenda_aberta: agenda.filter(r => ativo(r) && norm(r.status) !== 'concluido').length,
    atendimentos_concluidos_mes: concluidos.filter(r => txt(r.data).slice(0, 7) === mes).length,
    fila_aguardando: (dados.fila_salao || []).filter(r =>
      ['aguardando', 'chamado'].includes(norm(r.status)) && txt(r.data) === hoje).length,
    pacotes_ativos: (dados.pacotes_salao || []).filter(ativo).length,
    assinaturas_ativas: (dados.assinaturas_salao || []).filter(ativo).length,
    aniversariantes_hoje: (dados.clientes_salao || []).filter(c =>
      ativo(c) && dataValida(c.data_nascimento) && txt(c.data_nascimento).slice(5) === hoje.slice(5)).length,
    receita_mes: arred(somaMes(concluidos) + somaMes(vendas)),
    leads_novos: (dados.leads_salao || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais do salao; receita do mes = atendimentos concluidos + vendas do mes (sem duplicar PDV; pacote/assinatura sao conta a receber)'
  };
}
function paginarSalao(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.validade || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarSalao(app, contexto) {
  function empresaDoSalao(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Salão de beleza. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosSalao(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosSalao(saida), resumo: resumoSalao(saida) });
  }

  app.get('/api/v2/salao', (req, res) => {
    try {
      const empresaId = empresaDoSalao(req, res);
      if (!empresaId) return;
      if (!podeColecaoSalao(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Salão de beleza.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosSalao(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoSalao(saida),
          avisos: avisosSalao(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosSalao(req, dados);
        const pagina = paginarSalao(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoSalao(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Salão de beleza agora.' }); }
  });

  app.post('/api/v2/salao/salvar', (req, res) => {
    try {
      const empresaId = empresaDoSalao(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSalao(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Salão de beleza.' });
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
      const erro = validarRegistroSalao(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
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

  app.post('/api/v2/salao/excluir', (req, res) => {
    try {
      const empresaId = empresaDoSalao(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoSalao(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Salão de beleza.' });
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

  // Solicitacao pelo site (agendar servico, pacote/dia da noiva,
  // clube mensal): lead so com LGPD, vai ao CRM. Preco/horario
  // confirmados pela equipe.
  app.post('/api/v2/salao/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDoSalao(req, res);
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
        origem: 'site-salao',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroSalao('leads_salao', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_salao.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_salao', registro, dados);
        dados.leads_salao.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e horário pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarSalao, COLECOES, validarRegistroSalao,
  filtrarDadosSalao, podeColecaoSalao, avisosSalao, resumoSalao
};
