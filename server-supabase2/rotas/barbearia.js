'use strict';

// Barbearia (Leandro, 2026-12-26, 6o de 7): agenda por barbeiro com
// conflito recusado, servicos preco so cadastrado (corte/barba/combo/
// pigmentacao), clientes, fila de espera (posicao/tempo, chamar/
// atender/desistir), assinatura mensal (recorrencia, conta a receber,
// duplicado ativo recusa), fidelidade, venda de produtos estoque/preco
// cadastrado vinculada ao PDV sem duplicar, comissao do barbeiro
// (conta a pagar), fornecedores/compras (entrada estoque, conta a
// pagar), SORTEIOS com regras cadastradas (premio/periodo/quem
// participa/numero da sorte por atendimento ou assinatura; apuracao
// registrada so com participantes reais, ganhador nunca inventado:
// numero sorteado informado conferido ou sorteio do sistema entre os
// participantes registrados), FIGURINHAS e ALBUM de colecao (catalogo,
// figurinha ganha por atendimento/assinatura/compra conforme regra
// cadastrada e origem real, album com coladas/faltantes/repetidas,
// troca entre clientes registrada com repetida real). Lead do site so
// com LGPD -> CRM. Integrado aos genericos (integracao-segmentos).
// Dado real, preco/premio/regra so os cadastrados/informados.

const crypto = require('crypto');
const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'barbearia';
const COLECOES = [
  'clientes_barb', 'barbeiros_barb', 'servicos_barb', 'agenda_barb',
  'fila_barb', 'assinaturas_barb', 'fidelidade_barb', 'produtos_barb',
  'fornecedores_barb', 'compras_barb', 'vendas_barb', 'comissoes_barb',
  'sorteios_barb', 'participantes_sorteio_barb', 'figurinhas_barb',
  'album_barb', 'trocas_figurinhas_barb', 'leads_barb'
];
const ESCRITA = {
  'gerente-barbearia': null,
  barbeiro: ['agenda_barb', 'fila_barb', 'clientes_barb', 'fidelidade_barb'],
  'atendente-barbearia': ['clientes_barb', 'agenda_barb', 'fila_barb',
    'assinaturas_barb', 'fidelidade_barb', 'vendas_barb', 'sorteios_barb',
    'participantes_sorteio_barb', 'figurinhas_barb', 'album_barb',
    'trocas_figurinhas_barb', 'leads_barb'],
  'caixa-barbearia': ['clientes_barb', 'agenda_barb', 'fila_barb',
    'assinaturas_barb', 'fidelidade_barb', 'vendas_barb', 'album_barb',
    'participantes_sorteio_barb'],
  caixa: ['vendas_barb', 'assinaturas_barb'],
  'estoquista-barbearia': ['produtos_barb', 'fornecedores_barb', 'compras_barb'],
  estoquista: ['produtos_barb', 'compras_barb'],
  financeiro: ['clientes_barb', 'servicos_barb', 'produtos_barb', 'compras_barb',
    'assinaturas_barb', 'vendas_barb', 'comissoes_barb', 'sorteios_barb'],
  'cliente-barbearia': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-barbearia', 'barbeiro',
  'atendente-barbearia', 'caixa-barbearia', 'caixa',
  'estoquista-barbearia', 'estoquista', 'financeiro',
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
  return !cancelado(r) && !['inativo', 'inativa', 'desistiu', 'faltou', 'trocada'].includes(norm(r && r.status));
}

function podeColecaoBarbearia(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'cliente-barbearia';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Album do cliente: coladas (1a copia), repetidas (copias extras),
// faltantes (catalogo sem copia ativa). Calculado do banco real.
function resumoAlbumBarbearia(dados, clienteId) {
  const catalogo = (dados.figurinhas_barb || []).filter(ativo);
  const minhas = (dados.album_barb || []).filter(r =>
    String(r.cliente_id || '') === String(clienteId) && ativo(r));
  const porFigurinha = {};
  for (const r of minhas) porFigurinha[String(r.figurinha_id)] = (porFigurinha[String(r.figurinha_id)] || 0) + 1;
  const coladas = catalogo.filter(f => porFigurinha[String(f.id)] > 0);
  const faltantes = catalogo.filter(f => !porFigurinha[String(f.id)]);
  const repetidas = minhas.filter(r => norm(r.repetida) === 'sim' ||
    (porFigurinha[String(r.figurinha_id)] > 1 && r !== minhas.find(x => String(x.figurinha_id) === String(r.figurinha_id))));
  return {
    catalogo_total: catalogo.length,
    coladas_qtd: coladas.length,
    faltantes_qtd: faltantes.length,
    repetidas_qtd: repetidas.length,
    faltantes: faltantes.map(f => ({ figurinha_id: f.id, numero_album: f.numero_album || '', nome: f.nome || '' })),
    repetidas: repetidas.map(r => ({ album_id: r.id, figurinha_id: r.figurinha_id, figurinha: r.figurinha || '', numero_album: r.numero_album || '' }))
  };
}

// Cliente (login pela matricula_acesso) so ve os dados dele; servicos,
// produtos, barbeiros, sorteios e figurinhas sao catalogo sem custo/
// estoque/comissao; compra, comissao, fornecedor e lead nao vao.
function filtrarDadosBarbearia(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'cliente-barbearia') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const clientes = (dados.clientes_barb || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(clientes.map(r => String(r.id)));
  const meu = r => ids.has(String(r.cliente_id || ''));
  for (const c of COLECOES) {
    if (c === 'clientes_barb') saida[c] = clientes.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'produtos_barb') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.estoque_atual; delete x.estoque_minimo; delete x.custo; delete x.lote;
        return x;
      });
    } else if (c === 'barbeiros_barb') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r };
        delete x.comissao_percentual; delete x.documento; delete x.telefone; delete x.email;
        return x;
      });
    } else if (['servicos_barb', 'sorteios_barb', 'figurinhas_barb'].includes(c)) {
      saida[c] = (dados[c] || []).map(r => ({ ...r }));
    } else if (['agenda_barb', 'fila_barb', 'assinaturas_barb',
      'fidelidade_barb', 'vendas_barb', 'participantes_sorteio_barb',
      'album_barb'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu)
        .filter(r => c !== 'album_barb' || ativo(r)).map(r => {
          const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
        });
    } else if (c === 'trocas_figurinhas_barb') {
      saida[c] = (dados[c] || []).filter(r =>
        ids.has(String(r.cliente_origem_id || '')) || ids.has(String(r.cliente_destino_id || '')))
        .map(r => ({ ...r }));
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroBarbearia(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado nesta barbearia. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const clienteExiste = (obrigatorio, campo) => {
    const cId = campo || 'cliente_id';
    if (!txt(registro[cId])) return obrigatorio ? 'Informe o ID do cliente (cadastre em Clientes).' : null;
    const c = porId('clientes_barb', registro[cId]);
    if (!c) return 'Cliente não encontrado nesta barbearia. Confira o ID em Clientes.';
    const nomeCampo = cId === 'cliente_id' ? 'cliente' : cId.replace(/_id$/, '');
    if (!txt(registro[nomeCampo])) registro[nomeCampo] = c.nome || '';
    return null;
  };
  const produtoExiste = (obrigatorio) => {
    if (!txt(registro.produto_id)) return obrigatorio ? 'Informe o ID do produto (cadastre em Produtos).' : null;
    const p = porId('produtos_barb', registro.produto_id);
    if (!p) return 'Produto não encontrado nesta barbearia. Confira o ID em Produtos.';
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
  // Origem real p/ numero da sorte / figurinha: atendimento concluido
  // ou assinatura ativa (sorteio); + compra paga (figurinha).
  const origemReal = (tiposAceitos) => {
    const tipo = norm(registro.origem_tipo);
    if (!tipo) return { erro: 'Informe a origem (atendimento/assinatura' + (tiposAceitos.includes('compra') ? '/compra' : '') + ') — número/figurinha só de dado real registrado.' };
    if (!tiposAceitos.includes(tipo)) return { erro: 'Origem inválida: use ' + tiposAceitos.join(', ') + '.' };
    if (!txt(registro.origem_id)) return { erro: 'Informe o ID da origem (' + tipo + ') registrada no sistema.' };
    let origem = null;
    if (tipo === 'atendimento') {
      origem = porId('agenda_barb', registro.origem_id);
      if (!origem) return { erro: 'Atendimento (agenda) não encontrado. Confira o ID na Agenda.' };
      if (norm(origem.status) !== 'concluido') {
        return { erro: 'Atendimento ainda não concluído ("' + (origem.status || '') + '") — só atendimento concluído gera número/figurinha.' };
      }
    } else if (tipo === 'assinatura') {
      origem = porId('assinaturas_barb', registro.origem_id);
      if (!origem) return { erro: 'Assinatura não encontrada. Confira o ID em Assinaturas.' };
      if (!ativo(origem)) return { erro: 'Assinatura inativa/cancelada não gera número/figurinha.' };
    } else if (tipo === 'compra') {
      origem = porId('vendas_barb', registro.origem_id);
      if (!origem) return { erro: 'Compra (venda) não encontrada. Confira o ID em Vendas.' };
      if (cancelado(origem)) return { erro: 'Compra cancelada não gera figurinha.' };
    }
    if (String(origem.cliente_id || '') !== txt(registro.cliente_id)) {
      return { erro: 'Origem é de outro cliente (' + (origem.cliente || '') + '). Confira o cliente.' };
    }
    return { origem, tipo };
  };
  for (const campo of ['data', 'vencimento', 'inicio', 'fim', 'validade',
    'data_inicio', 'data_fim', 'data_apuracao', 'proxima_cobranca',
    'ultima_cobranca']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'clientes_barb') {
    if (!txt(registro.nome)) return 'Informe o nome do cliente.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do cliente precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do cliente') || dup('matricula_acesso', 'Matrícula de acesso do cliente');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Cliente ' + txt(registro.nome) +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'barbeiros_barb') {
    if (!txt(registro.nome)) return 'Informe o nome do barbeiro.';
    const e = dup('matricula', 'Matrícula do barbeiro') || dup('nome', 'Barbeiro');
    if (e) return e;
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) {
      return 'Comissão do barbeiro entre 0 e 100% (só a cadastrada).';
    }
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Barbeiro ' + txt(registro.nome) +
      (txt(registro.especialidade) ? ' (' + txt(registro.especialidade) + ')' : '') +
      (pct !== null ? ', comissão cadastrada de ' + pct + '%' : ', sem comissão cadastrada') + '.';
    return null;
  }
  if (colecao === 'servicos_barb') {
    if (!txt(registro.nome)) return 'Informe o serviço (ex.: corte, barba, combo corte+barba, pigmentação).';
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
  if (colecao === 'agenda_barb') {
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    let e = clienteExiste(true); if (e) return e;
    if (!txt(registro.barbeiro_id) && !txt(registro.barbeiro)) return 'Informe o barbeiro do agendamento (ID ou nome).';
    let barbeiro = null;
    if (txt(registro.barbeiro_id)) {
      barbeiro = porId('barbeiros_barb', registro.barbeiro_id);
      if (!barbeiro) return 'Barbeiro não encontrado. Confira o ID em Barbeiros.';
      registro.barbeiro = barbeiro.nome || '';
    }
    registro.responsavel = txt(registro.barbeiro);
    if (!txt(registro.servico_id) && !txt(registro.servico)) return 'Informe o serviço agendado (ID da tabela ou nome).';
    let servico = null;
    if (txt(registro.servico_id)) {
      servico = porId('servicos_barb', registro.servico_id);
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
    if (duracao === null) duracao = 30;
    if (!Number.isFinite(duracao) || duracao <= 0 || duracao > 600) return 'Duração do agendamento em minutos inválida.';
    registro.duracao_min = String(duracao);
    registro.hora_fim = String(Math.floor((inicio + duracao) / 60)).padStart(2, '0') + ':' +
      String((inicio + duracao) % 60).padStart(2, '0');
    if (!txt(registro.status)) registro.status = 'Agendado';
    const etapas = ['agendado', 'confirmado', 'ematendimento', 'concluido'];
    const canc = cancelado(registro) || norm(registro.status) === 'faltou';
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
        const d2 = inteiro(r.duracao_min) || 30;
        return inicio < i2 + d2 && i2 < inicio + duracao;
      };
      const conflitoBarbeiro = existentes.some(r =>
        String(r.id) !== String(registro.id || '') && ativo(r) &&
        txt(r.data) === txt(registro.data) &&
        ((txt(registro.barbeiro_id) && String(r.barbeiro_id || '') === txt(registro.barbeiro_id)) ||
          norm(r.barbeiro) === norm(registro.barbeiro)) && sobrepoe(r));
      if (conflitoBarbeiro) {
        return 'Conflito de agenda: ' + txt(registro.barbeiro) + ' já tem cliente agendado em ' +
          txt(registro.data) + ' neste horário (' + registro.hora + ', ' + duracao + ' min). Escolha outro horário/barbeiro.';
      }
      const conflitoCliente = existentes.some(r =>
        String(r.id) !== String(registro.id || '') && ativo(r) &&
        txt(r.data) === txt(registro.data) &&
        String(r.cliente_id || '') === txt(registro.cliente_id) && sobrepoe(r));
      if (conflitoCliente) return 'Conflito de agenda: o cliente ' + txt(registro.cliente) + ' já tem agendamento neste dia/horário.';
    }
    if (txt(registro.comissao_percentual) === '' && barbeiro && num(barbeiro.comissao_percentual) !== null) {
      registro.comissao_percentual = String(num(barbeiro.comissao_percentual));
    }
    e = comissao(); if (e) return e;
    e = pdvConfere(); if (e) return e;
    registro.resultado = 'Agenda ' + txt(registro.data) + ' ' + registro.hora + '–' + registro.hora_fim +
      ': ' + txt(registro.cliente) + ' com ' + txt(registro.barbeiro) + ' — ' +
      txt(registro.servico) + ' R$ ' + num(registro.valor_total).toFixed(2) +
      ' (' + txt(registro.status) + ')' +
      (norm(registro.status) === 'concluido'
        ? (txt(registro.venda_pdv_id) ? ', vinculado ao PDV ' + txt(registro.venda_pdv_id) + ' sem duplicar caixa'
          : ', finalize no PDV/caixa existente e informe o nº') : '') + '.';
    return null;
  }
  if (colecao === 'fila_barb') {
    if (!dataValida(registro.data)) return 'Informe a data da fila (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    if (!txt(registro.cliente_id) && !txt(registro.nome) && !txt(registro.cliente)) {
      return 'Informe o cliente da fila (ID ou nome).';
    }
    if (!txt(registro.cliente)) registro.cliente = txt(registro.nome);
    if (txt(registro.barbeiro_id)) {
      const b = porId('barbeiros_barb', registro.barbeiro_id);
      if (!b) return 'Barbeiro não encontrado. Confira o ID em Barbeiros.';
      registro.barbeiro = b.nome || '';
    }
    let servico = null;
    if (txt(registro.servico_id)) {
      servico = porId('servicos_barb', registro.servico_id);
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
    // Posicao/tempo reais da fila do dia (aguardando/chamado por chegada)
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
      (txt(registro.barbeiro) ? ' com ' + txt(registro.barbeiro) : ' (qualquer barbeiro)') +
      ' — ' + txt(registro.status) +
      (registro.posicao ? ', posição ' + registro.posicao +
        (registro.tempo_espera_estimado_min !== '' ? ', espera estimada ' + registro.tempo_espera_estimado_min + ' min (duração cadastrada)' : ', tempo só com duração cadastrada do serviço') : '') + '.';
    return null;
  }
  if (colecao === 'assinaturas_barb') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.plano)) registro.plano = 'Assinatura mensal';
    const valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null) return 'Informe o valor da assinatura mensal — nenhum preço é inventado.';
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
      return 'Cliente já tem esta assinatura ativa. Edite a existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Assinatura ' + txt(registro.plano) + ' de ' + txt(registro.cliente) +
      ': R$ ' + valor.toFixed(2) + ' a cada ' + periodicidade + ' dia(s), próxima cobrança ' +
      txt(registro.proxima_cobranca) + ', vencimento ' + txt(registro.vencimento) +
      (txt(registro.servicos_incluidos) ? ' (' + txt(registro.servicos_incluidos) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_barb') {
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
  if (colecao === 'produtos_barb') {
    if (!txt(registro.nome)) return 'Informe o produto (ex.: pomada, óleo de barba, shampoo).';
    if (!txt(registro.categoria)) registro.categoria = 'Barbearia';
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
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_barb') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_barb') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_barb', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado nesta barbearia. Confira o ID em Fornecedores.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    const e0 = produtoExiste(true); if (e0) return e0;
    const produto = porId('produtos_barb', registro.produto_id);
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
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + produto.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'vendas_barb') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = clienteExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    let produto = null, qtd = 0;
    if (txt(registro.produto_id)) {
      e = produtoExiste(true); if (e) return e;
      produto = porId('produtos_barb', registro.produto_id);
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
    if (txt(registro.barbeiro_id)) {
      const b = porId('barbeiros_barb', registro.barbeiro_id);
      if (!b) return 'Barbeiro não encontrado. Confira o ID em Barbeiros.';
      registro.barbeiro = b.nome || '';
      if (!txt(registro.responsavel)) registro.responsavel = b.nome || '';
      if (txt(registro.comissao_percentual) === '' && num(b.comissao_percentual) !== null) {
        registro.comissao_percentual = String(num(b.comissao_percentual));
      }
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
  if (colecao === 'comissoes_barb') {
    if (!txt(registro.responsavel) && !txt(registro.barbeiro)) return 'Informe o barbeiro/responsável da comissão.';
    if (!txt(registro.responsavel)) registro.responsavel = txt(registro.barbeiro);
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    let pct = num(registro.comissao_percentual);
    if (pct === null) {
      const b = (dados.barbeiros_barb || []).find(x => norm(x.nome) === norm(registro.responsavel));
      if (b && num(b.comissao_percentual) !== null) {
        pct = num(b.comissao_percentual);
        registro.comissao_percentual = String(pct);
      }
    }
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada/cadastrada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const atendimentos = (dados.agenda_barb || []).filter(r =>
        norm(r.responsavel || r.barbeiro) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && norm(r.status) === 'concluido');
      const vendas = (dados.vendas_barb || []).filter(r =>
        norm(r.responsavel || r.barbeiro) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      realizado = atendimentos.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado dos atendimentos concluídos e das vendas do barbeiro no período';
      registro.realizado = String(arred(realizado));
      registro.atendimentos_qtd = String(atendimentos.length);
    }
    if (!Number.isFinite(realizado) || realizado < 0) return 'Valor realizado inválido.';
    if (pct !== null) registro.valor_comissao = String(arred(realizado * pct / 100));
    else if (num(registro.valor_comissao) === null) {
      return 'Informe o percentual de comissão (ou cadastre no barbeiro) ou o valor da comissão — nenhum percentual é inventado.';
    }
    if (!txt(registro.status)) registro.status = 'Aberta';
    registro.resultado = 'Comissão de ' + txt(registro.responsavel) + ' em ' + txt(registro.periodo) +
      ': base R$ ' + arred(realizado).toFixed(2) + ' (' + fonte + '), comissão R$ ' +
      num(registro.valor_comissao).toFixed(2) + '.';
    return null;
  }
  if (colecao === 'sorteios_barb') {
    if (!txt(registro.nome)) return 'Informe o nome do sorteio (ex.: Sorteio do mês — combo grátis).';
    if (!txt(registro.premio)) return 'Informe o prêmio cadastrado do sorteio — nenhum prêmio é inventado.';
    if (!dataValida(registro.data_inicio)) return 'Informe o início do período do sorteio (AAAA-MM-DD).';
    if (!dataValida(registro.data_fim)) return 'Informe o fim do período/apuração do sorteio (AAAA-MM-DD).';
    if (txt(registro.data_fim) < txt(registro.data_inicio)) return 'Fim do sorteio antes do início. Confira o período.';
    if (!txt(registro.quem_participa)) {
      return 'Informe quem participa (regra clara cadastrada, ex.: cliente com atendimento concluído no período).';
    }
    if (!txt(registro.regra_numero)) {
      registro.regra_numero = '1 número da sorte por atendimento concluído ou assinatura ativa registrada';
    }
    if (!txt(registro.status)) registro.status = 'Aberto';
    const statusNorm = norm(registro.status);
    if (!['aberto', 'apurando', 'apurado', 'cancelado'].includes(statusNorm)) {
      return 'Status do sorteio inválido: Aberto, Apurando, Apurado ou Cancelado.';
    }
    const participantes = (dados.participantes_sorteio_barb || []).filter(r =>
      String(r.sorteio_id || '') === String(registro.id || '') && ativo(r));
    registro.participantes_qtd = String(participantes.length);
    if (existente && norm(existente.status) === 'apurado') {
      if (statusNorm !== 'apurado') return 'Sorteio já apurado não volta p/ "' + txt(registro.status) + '". Apuração registrada é definitiva.';
      if (txt(registro.numero_sorteado) && txt(registro.numero_sorteado) !== txt(existente.numero_sorteado)) {
        return 'Sorteio já apurado com número ' + existente.numero_sorteado + ' — ganhador não muda (nada forçado).';
      }
      registro.numero_sorteado = existente.numero_sorteado;
      registro.ganhador_participante_id = existente.ganhador_participante_id;
      registro.ganhador_cliente_id = existente.ganhador_cliente_id;
      registro.ganhador = existente.ganhador;
      registro.metodo_apuracao = existente.metodo_apuracao;
      registro.data_apuracao = existente.data_apuracao;
      registro.participantes_qtd = existente.participantes_qtd || registro.participantes_qtd;
    } else if (statusNorm === 'apurado') {
      if (!participantes.length) {
        return 'Sorteio sem participantes reais registrados — apuração recusada. Registre os números da sorte dos atendimentos/assinaturas antes de apurar.';
      }
      if (!dataValida(registro.data_apuracao)) return 'Informe a data da apuração (AAAA-MM-DD).';
      if (txt(registro.data_apuracao) < txt(registro.data_inicio)) return 'Apuração antes do início do sorteio. Confira.';
      let ganhadorPart = null;
      if (txt(registro.numero_sorteado)) {
        ganhadorPart = participantes.find(r => String(r.numero_sorte) === txt(registro.numero_sorteado)) || null;
        if (!ganhadorPart) {
          return 'Número sorteado ' + txt(registro.numero_sorteado) +
            ' não é de nenhum participante registrado — ganhador não é inventado. Confira o número apurado.';
        }
        registro.metodo_apuracao = 'número sorteado informado conferido contra os participantes registrados';
      } else {
        const indice = crypto.randomInt(participantes.length);
        ganhadorPart = participantes[indice];
        registro.numero_sorteado = String(ganhadorPart.numero_sorte);
        registro.metodo_apuracao = 'sorteio do sistema entre os ' + participantes.length + ' participante(s) reais registrados';
      }
      registro.ganhador_participante_id = String(ganhadorPart.id);
      registro.ganhador_cliente_id = String(ganhadorPart.cliente_id || '');
      registro.ganhador = ganhadorPart.cliente || '';
      registro.status = 'Apurado';
    }
    registro.resultado = 'Sorteio ' + txt(registro.nome) + ': prêmio ' + txt(registro.premio) +
      ', período ' + txt(registro.data_inicio) + ' a ' + txt(registro.data_fim) +
      ', participa: ' + txt(registro.quem_participa) +
      ' (' + registro.participantes_qtd + ' participante(s) registrado(s), ' + txt(registro.status) + ')' +
      (norm(registro.status) === 'apurado'
        ? ' — apurado em ' + txt(registro.data_apuracao) + ', número sorteado ' +
          txt(registro.numero_sorteado) + ', ganhador ' + txt(registro.ganhador) +
          ' (' + txt(registro.metodo_apuracao) + ')' : '') + '.';
    return null;
  }
  if (colecao === 'participantes_sorteio_barb') {
    if (!txt(registro.sorteio_id)) return 'Informe o ID do sorteio (cadastre em Sorteios).';
    const sorteio = porId('sorteios_barb', registro.sorteio_id);
    if (!sorteio) return 'Sorteio não encontrado. Confira o ID em Sorteios.';
    registro.sorteio = sorteio.nome || '';
    if (norm(sorteio.status) === 'apurado' || cancelado(sorteio)) {
      return 'Sorteio já ' + txt(sorteio.status).toLowerCase() + ' — número da sorte novo não entra depois da apuração.';
    }
    const e = clienteExiste(true); if (e) return e;
    const origem = origemReal(['atendimento', 'assinatura']);
    if (origem.erro) return origem.erro;
    const duplicadoOrigem = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      ativo(r) && String(r.sorteio_id || '') === txt(registro.sorteio_id) &&
      norm(r.origem_tipo) === norm(registro.origem_tipo) &&
      String(r.origem_id || '') === txt(registro.origem_id));
    if (duplicadoOrigem && ativo(registro)) {
      return 'Esta origem já gerou número da sorte neste sorteio. Um número por atendimento/assinatura registrado.';
    }
    let numero = inteiro(registro.numero_sorte);
    if (numero === null) {
      const usados = existentes.filter(r => String(r.sorteio_id || '') === txt(registro.sorteio_id))
        .map(r => inteiro(r.numero_sorte) || 0);
      numero = (usados.length ? Math.max(...usados) : 0) + 1;
    }
    if (!Number.isFinite(numero) || numero <= 0) return 'Número da sorte inválido (inteiro maior que zero).';
    const duplicadoNumero = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      ativo(r) && String(r.sorteio_id || '') === txt(registro.sorteio_id) &&
      String(r.numero_sorte) === String(numero));
    if (duplicadoNumero && ativo(registro)) {
      return 'Número da sorte ' + numero + ' já é de outro participante neste sorteio. Confira.';
    }
    registro.numero_sorte = String(numero);
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Número da sorte ' + numero + ' de ' + txt(registro.cliente) +
      ' no sorteio ' + txt(registro.sorteio) + ' (origem: ' + txt(registro.origem_tipo) +
      ' registrado ' + txt(registro.origem_id) + ').';
    return null;
  }
  if (colecao === 'figurinhas_barb') {
    if (!txt(registro.nome)) return 'Informe a figurinha (ex.: Barbeiro clássico, Navalha dourada).';
    if (!txt(registro.regra_ganho)) {
      return 'Informe a regra cadastrada de ganho (ex.: 1 figurinha por atendimento concluído).';
    }
    const origemTipo = norm(registro.origem_tipo || 'qualquer');
    if (!['atendimento', 'assinatura', 'compra', 'qualquer'].includes(origemTipo)) {
      return 'Origem da figurinha inválida: atendimento, assinatura, compra ou qualquer.';
    }
    registro.origem_tipo = origemTipo;
    const e = dup('numero_album', 'Número no álbum') || dup('nome', 'Figurinha');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Figurinha ' + (txt(registro.numero_album) ? 'nº ' + txt(registro.numero_album) + ' ' : '') +
      txt(registro.nome) + (txt(registro.raridade) ? ' (' + txt(registro.raridade) + ')' : '') +
      ' — ganha: ' + txt(registro.regra_ganho) + ' (origem: ' + origemTipo + ').';
    return null;
  }
  if (colecao === 'album_barb') {
    const e = clienteExiste(true); if (e) return e;
    if (!txt(registro.figurinha_id)) return 'Informe o ID da figurinha do catálogo (cadastre em Figurinhas).';
    const figurinha = porId('figurinhas_barb', registro.figurinha_id);
    if (!figurinha) return 'Figurinha não encontrada no catálogo. Confira o ID em Figurinhas.';
    registro.figurinha = figurinha.nome || '';
    registro.numero_album = figurinha.numero_album || '';
    if (!dataValida(registro.data)) return 'Informe a data em que ganhou a figurinha (AAAA-MM-DD).';
    if (norm(registro.origem_tipo) !== 'troca') {
      const origem = origemReal(['atendimento', 'assinatura', 'compra']);
      if (origem.erro) return origem.erro;
      const regraOrigem = norm(figurinha.origem_tipo || 'qualquer');
      if (regraOrigem !== 'qualquer' && regraOrigem !== norm(registro.origem_tipo)) {
        return 'Regra cadastrada desta figurinha é ganho por ' + regraOrigem +
          ' (' + (figurinha.regra_ganho || '') + ') — origem ' + txt(registro.origem_tipo) + ' recusada.';
      }
      const duplicadoOrigem = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        ativo(r) && String(r.figurinha_id || '') === txt(registro.figurinha_id) &&
        norm(r.origem_tipo) === norm(registro.origem_tipo) &&
        String(r.origem_id || '') === txt(registro.origem_id));
      if (duplicadoOrigem && ativo(registro)) {
        return 'Esta origem já gerou esta figurinha. Uma figurinha por atendimento/assinatura/compra registrada.';
      }
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    const copiasAntes = existentes.filter(r => String(r.id) !== String(registro.id || '') &&
      ativo(r) && String(r.cliente_id || '') === txt(registro.cliente_id) &&
      String(r.figurinha_id || '') === txt(registro.figurinha_id)).length;
    registro.copias_total = String(copiasAntes + (ativo(registro) ? 1 : 0));
    registro.repetida = copiasAntes > 0 && ativo(registro) ? 'Sim' : 'Não';
    const album = resumoAlbumBarbearia(dados, registro.cliente_id);
    registro.resultado = 'Figurinha ' + (txt(registro.numero_album) ? 'nº ' + txt(registro.numero_album) + ' ' : '') +
      txt(registro.figurinha) + ' no álbum de ' + txt(registro.cliente) +
      ' (origem: ' + txt(registro.origem_tipo) + ' registrado)' +
      (registro.repetida === 'Sim' ? ' — REPETIDA (cópia ' + registro.copias_total + ', pode trocar)' : ' — colada') +
      '. Álbum antes desta: ' + album.coladas_qtd + '/' + album.catalogo_total +
      ' colada(s), ' + album.faltantes_qtd + ' faltante(s), ' + album.repetidas_qtd + ' repetida(s).';
    return null;
  }
  if (colecao === 'trocas_figurinhas_barb') {
    if (!dataValida(registro.data)) return 'Informe a data da troca (AAAA-MM-DD).';
    let e = clienteExiste(true, 'cliente_origem_id'); if (e) return e;
    e = clienteExiste(true, 'cliente_destino_id'); if (e) return e;
    if (txt(registro.cliente_origem_id) === txt(registro.cliente_destino_id)) {
      return 'Troca precisa de dois clientes diferentes.';
    }
    if (!txt(registro.figurinha_id)) return 'Informe o ID da figurinha trocada (catálogo em Figurinhas).';
    const figurinha = porId('figurinhas_barb', registro.figurinha_id);
    if (!figurinha) return 'Figurinha não encontrada no catálogo. Confira o ID em Figurinhas.';
    registro.figurinha = figurinha.nome || '';
    registro.numero_album = figurinha.numero_album || '';
    if (!txt(registro.status)) registro.status = 'Registrada';
    const canc = cancelado(registro);
    if (existente && !cancelado(existente) && !canc) {
      registro.album_origem_id = existente.album_origem_id;
      registro.album_destino_id = existente.album_destino_id;
      registro.resultado = existente.resultado || registro.resultado;
      return null;
    }
    if (canc) {
      if (existente && !cancelado(existente)) {
        const copiaOrigem = (dados.album_barb || []).find(r => String(r.id) === txt(existente.album_origem_id));
        if (copiaOrigem && norm(copiaOrigem.status) === 'trocada') copiaOrigem.status = 'Ativa';
        const copiaDestino = (dados.album_barb || []).find(r => String(r.id) === txt(existente.album_destino_id));
        if (copiaDestino && ativo(copiaDestino)) copiaDestino.status = 'Cancelada';
      }
      registro.status = 'Cancelada';
      registro.resultado = 'Troca da figurinha ' + txt(registro.figurinha) + ' cancelada — repetida volta p/ ' +
        txt(registro.cliente_origem) + ' e sai do álbum de ' + txt(registro.cliente_destino) + '.';
      return null;
    }
    const copiasOrigem = (dados.album_barb || []).filter(r => ativo(r) &&
      String(r.cliente_id || '') === txt(registro.cliente_origem_id) &&
      String(r.figurinha_id || '') === txt(registro.figurinha_id));
    if (copiasOrigem.length < 2) {
      return txt(registro.cliente_origem) + ' não tem repetida desta figurinha no álbum (' +
        copiasOrigem.length + ' cópia(s)) — troca só com repetida real registrada.';
    }
    const repetida = copiasOrigem.find(r => norm(r.repetida) === 'sim') || copiasOrigem[copiasOrigem.length - 1];
    repetida.status = 'Trocada';
    const destinoNome = (porId('clientes_barb', registro.cliente_destino_id) || {}).nome || '';
    const novaCopia = {
      id: 'album-troca-' + txt(registro.id),
      cliente_id: txt(registro.cliente_destino_id), cliente: destinoNome,
      figurinha_id: txt(registro.figurinha_id), figurinha: registro.figurinha,
      numero_album: registro.numero_album, data: txt(registro.data),
      origem_tipo: 'troca', origem_id: txt(registro.id),
      status: 'Ativa', repetida: 'Não', copias_total: '1',
      resultado: 'Figurinha ' + txt(registro.figurinha) + ' recebida em troca de ' +
        txt(registro.cliente_origem) + ' em ' + txt(registro.data) + '.'
    };
    const copiasDestino = (dados.album_barb || []).filter(r => ativo(r) &&
      String(r.cliente_id || '') === txt(registro.cliente_destino_id) &&
      String(r.figurinha_id || '') === txt(registro.figurinha_id)).length;
    novaCopia.copias_total = String(copiasDestino + 1);
    novaCopia.repetida = copiasDestino > 0 ? 'Sim' : 'Não';
    dados.album_barb = dados.album_barb || [];
    dados.album_barb.push(novaCopia);
    registro.album_origem_id = String(repetida.id);
    registro.album_destino_id = novaCopia.id;
    registro.resultado = 'Troca registrada: repetida da figurinha ' +
      (txt(registro.numero_album) ? 'nº ' + txt(registro.numero_album) + ' ' : '') +
      txt(registro.figurinha) + ' de ' + txt(registro.cliente_origem) + ' p/ ' +
      txt(registro.cliente_destino) + ' em ' + txt(registro.data) +
      (novaCopia.repetida === 'Sim' ? ' (destino já tinha — vira repetida dele)' : ' (colada no álbum do destino)') + '.';
    return null;
  }
  if (colecao === 'leads_barb') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato da barbearia.';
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

function avisosBarbearia(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const a of dados.agenda_barb || []) {
    if (!ativo(a) || norm(a.status) === 'concluido' || !dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias === 0) {
      avisos.push({ colecao: 'agenda_barb', id: a.id, campo: 'data',
        rotulo: 'Agenda de hoje', data: a.data, situacao: 'hoje',
        mensagem: 'Hoje ' + (a.hora || '') + ': ' + (a.cliente || '') + ' com ' +
          (a.barbeiro || '') + ' — ' + (a.servico || '') + ' (' + (a.status || '') + ').' });
    } else if (dias < 0) {
      avisos.push({ colecao: 'agenda_barb', id: a.id, campo: 'data',
        rotulo: 'Agenda atrasada em aberto', data: a.data, situacao: 'vencido',
        mensagem: 'Agenda de ' + a.data + ' ' + (a.hora || '') + ' (' + (a.cliente || '') +
          ' com ' + (a.barbeiro || '') + ') segue "' + (a.status || '') + '" — concluir, faltou ou cancelar.' });
    }
  }
  for (const f of dados.fila_barb || []) {
    if (!['aguardando', 'chamado'].includes(norm(f.status)) || !dataValida(f.data)) continue;
    const dias = diasEntre(hoje, txt(f.data));
    if (dias <= 0) {
      avisos.push({ colecao: 'fila_barb', id: f.id, campo: 'data',
        rotulo: dias < 0 ? 'Fila atrasada aguardando' : 'Fila aguardando',
        data: f.data, situacao: dias < 0 ? 'vencido' : 'hoje',
        mensagem: (f.cliente || '') + ' na fila desde ' + (f.hora_chegada || '') +
          (f.posicao ? ' (posição ' + f.posicao + ')' : '') + ' — ' + (f.status || '') + '.' });
    }
  }
  for (const a of dados.assinaturas_barb || []) {
    if (!ativo(a)) continue;
    const alvo = dataValida(a.vencimento) ? txt(a.vencimento) : txt(a.proxima_cobranca);
    if (!dataValida(alvo)) continue;
    const dias = diasEntre(hoje, alvo);
    if (dias <= 7) {
      avisos.push({ colecao: 'assinaturas_barb', id: a.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Assinatura vencida' : 'Assinatura vencendo',
        data: alvo, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Assinatura ' + (a.plano || '') + ' de ' + (a.cliente || '') +
          ' vence em ' + alvo + ' (' + dias + ' dia(s)), R$ ' + (a.valor_mensal || '') + '.' });
    }
  }
  for (const s of dados.sorteios_barb || []) {
    if (cancelado(s) || norm(s.status) === 'apurado') continue;
    const participantes = (dados.participantes_sorteio_barb || []).filter(r =>
      String(r.sorteio_id || '') === String(s.id) && ativo(r)).length;
    if (norm(s.status) === 'apurando' || (dataValida(s.data_fim) && diasEntre(hoje, txt(s.data_fim)) <= 3)) {
      avisos.push({ colecao: 'sorteios_barb', id: s.id, campo: 'data_fim',
        rotulo: 'Sorteio apurando/terminando', data: s.data_fim || hoje,
        situacao: dataValida(s.data_fim) && diasEntre(hoje, txt(s.data_fim)) < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Sorteio ' + (s.nome || '') + ' (prêmio ' + (s.premio || '') + ') termina em ' +
          (s.data_fim || '') + ' com ' + participantes + ' participante(s) registrado(s) — apurar só com participantes reais.' });
    }
  }
  for (const r of dados.album_barb || []) {
    if (!ativo(r) || !dataValida(r.data)) continue;
    const dias = diasEntre(txt(r.data), hoje);
    if (dias >= 0 && dias <= 7) {
      avisos.push({ colecao: 'album_barb', id: r.id, campo: 'data',
        rotulo: 'Figurinha nova no álbum', data: r.data, situacao: 'hoje',
        mensagem: (r.cliente || '') + ' ganhou a figurinha ' + (r.figurinha || '') +
          (norm(r.repetida) === 'sim' ? ' (repetida — pode trocar)' : ' (colada)') + ' em ' + r.data + '.' });
    }
  }
  for (const p of dados.produtos_barb || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'produtos_barb', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo — produto', data: hoje, situacao: 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com estoque ' + estoque +
          ' (mínimo ' + minimo + ') — comprar antes de acabar.' });
    }
    if (dataValida(p.validade)) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 30) avisos.push({ colecao: 'produtos_barb', id: p.id, campo: 'validade',
        rotulo: dias < 0 ? 'Vencido — produto' : 'Validade vencendo — produto',
        data: p.validade, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com validade em ' + p.validade + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const f of dados.fidelidade_barb || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_barb', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo',
        data: f.vencimento, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.cliente || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_barb || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_barb', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoBarbearia(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const agenda = vivos(dados.agenda_barb);
  const concluidos = agenda.filter(r => norm(r.status) === 'concluido');
  const vendas = vivos(dados.vendas_barb);
  const somaMes = lista => arred(lista.filter(r => txt(r.data).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  const albumAtivo = (dados.album_barb || []).filter(ativo);
  return {
    data: hoje,
    clientes_total: (dados.clientes_barb || []).length,
    barbeiros_total: (dados.barbeiros_barb || []).filter(ativo).length,
    servicos_total: (dados.servicos_barb || []).length,
    agenda_hoje_qtd: agenda.filter(r => txt(r.data) === hoje && ativo(r)).length,
    agenda_aberta: agenda.filter(r => ativo(r) && norm(r.status) !== 'concluido').length,
    atendimentos_concluidos_mes: concluidos.filter(r => txt(r.data).slice(0, 7) === mes).length,
    fila_aguardando: (dados.fila_barb || []).filter(r =>
      ['aguardando', 'chamado'].includes(norm(r.status)) && txt(r.data) === hoje).length,
    assinaturas_ativas: (dados.assinaturas_barb || []).filter(ativo).length,
    sorteios_abertos: (dados.sorteios_barb || []).filter(r =>
      ['aberto', 'apurando'].includes(norm(r.status))).length,
    sorteios_apurados: (dados.sorteios_barb || []).filter(r => norm(r.status) === 'apurado').length,
    participantes_sorteio_total: (dados.participantes_sorteio_barb || []).filter(ativo).length,
    figurinhas_catalogo_total: (dados.figurinhas_barb || []).filter(ativo).length,
    album_copias_total: albumAtivo.length,
    album_repetidas_total: albumAtivo.filter(r => norm(r.repetida) === 'sim').length,
    trocas_total: (dados.trocas_figurinhas_barb || []).filter(r => !cancelado(r)).length,
    receita_mes: arred(somaMes(concluidos) + somaMes(vendas)),
    leads_novos: (dados.leads_barb || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais da barbearia; receita do mes = atendimentos concluidos + vendas do mes (sem duplicar PDV; assinatura e conta a receber)'
  };
}
function paginarBarbearia(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.data_fim || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarBarbearia(app, contexto) {
  function empresaDaBarbearia(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Barbearia. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosBarbearia(req, dados);
    const corpo = { sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosBarbearia(saida), resumo: resumoBarbearia(saida) };
    if (roleDe(req) === 'cliente-barbearia' && (saida.clientes_barb || []).length) {
      corpo.album_resumo = resumoAlbumBarbearia(dados, saida.clientes_barb[0].id);
    }
    res.json(corpo);
  }

  app.get('/api/v2/barbearia', (req, res) => {
    try {
      const empresaId = empresaDaBarbearia(req, res);
      if (!empresaId) return;
      if (!podeColecaoBarbearia(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para a Barbearia.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosBarbearia(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoBarbearia(saida),
          avisos: avisosBarbearia(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosBarbearia(req, dados);
        const pagina = paginarBarbearia(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoBarbearia(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar a Barbearia agora.' }); }
  });

  app.post('/api/v2/barbearia/salvar', (req, res) => {
    try {
      const empresaId = empresaDaBarbearia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoBarbearia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função da Barbearia.' });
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
      const erro = validarRegistroBarbearia(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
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

  app.post('/api/v2/barbearia/excluir', (req, res) => {
    try {
      const empresaId = empresaDaBarbearia(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoBarbearia(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função da Barbearia.' });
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

  // Solicitacao pelo site (agendar corte/barba, assinatura, sorteio):
  // lead so com LGPD, vai ao CRM. Preco/horario confirmados pela equipe.
  app.post('/api/v2/barbearia/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDaBarbearia(req, res);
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
        origem: 'site-barbearia',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroBarbearia('leads_barb', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_barb.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_barb', registro, dados);
        dados.leads_barb.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e horário pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarBarbearia, COLECOES, validarRegistroBarbearia,
  filtrarDadosBarbearia, podeColecaoBarbearia, avisosBarbearia,
  resumoBarbearia, resumoAlbumBarbearia
};
