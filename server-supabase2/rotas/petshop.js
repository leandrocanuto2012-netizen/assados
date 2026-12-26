'use strict';

// Petshop (Leandro, 2026-12-26, 2o de 7): varejo + servicos, diferente
// da Veterinaria (clinica). Tutores/pets, produtos (racao/acessorios)
// com estoque/validade/lote, tabela banho/tosa por porte/pelagem com
// preco so cadastrado, agenda por profissional com conflito, creche/
// hotel pet com diaria e check-in/check-out, adestramento em pacotes
// de sessoes, taxi pet, assinatura de racao com recorrencia (conta a
// receber), vacinas (aviso, sem prontuario clinico), fidelidade,
// venda vinculada ao PDV/caixa existente sem duplicar, comissao do
// banhista/tosador (conta a pagar) e lead do site so com LGPD.
// Integrado aos genericos (integracao-segmentos): tutor vira cliente
// generico, produto vira produto generico, fornecedor vira fornecedor
// generico, compra vira conta a pagar e entra no estoque, assinatura
// vira conta a receber, comissao conta a pagar vinculada ao
// funcionario, lead vai ao CRM — dados reais, preco so o cadastrado/
// informado, nada forcado.

const { integrarSalvar, erroExcluirReferencial } = require('./integracao-segmentos');
const SEGMENTO = 'petshop';
const COLECOES = [
  'tutores_pet', 'pets_pet', 'produtos_pet', 'fornecedores_pet',
  'compras_pet', 'servicos_pet', 'profissionais_pet', 'agenda_pet',
  'creche_hotel_pet', 'adestramento_pet', 'taxi_pet', 'assinaturas_pet',
  'vacinas_pet', 'fidelidade_pet', 'vendas_pet', 'comissoes_pet', 'leads_pet'
];
const ESCRITA = {
  'gerente-petshop': null,
  'atendente-petshop': ['tutores_pet', 'pets_pet', 'agenda_pet', 'creche_hotel_pet',
    'adestramento_pet', 'taxi_pet', 'assinaturas_pet', 'vacinas_pet',
    'fidelidade_pet', 'vendas_pet', 'leads_pet'],
  'banhista-petshop': ['agenda_pet', 'pets_pet'],
  'tosador-petshop': ['agenda_pet', 'pets_pet'],
  'caixa-petshop': ['vendas_pet', 'fidelidade_pet', 'assinaturas_pet', 'tutores_pet'],
  caixa: ['vendas_pet', 'assinaturas_pet'],
  'estoquista-petshop': ['produtos_pet', 'fornecedores_pet', 'compras_pet'],
  estoquista: ['produtos_pet', 'compras_pet'],
  financeiro: ['servicos_pet', 'assinaturas_pet', 'comissoes_pet', 'compras_pet',
    'vendas_pet', 'tutores_pet'],
  'tutor-petshop': []
};
const LEITURA_EQUIPE = ['gerente', 'gerente-petshop', 'atendente-petshop',
  'banhista-petshop', 'tosador-petshop', 'caixa-petshop', 'caixa',
  'estoquista-petshop', 'estoquista', 'financeiro', 'vendedor',
  'supervisor', 'atendente'];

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

function podeColecaoPetshop(req, colecao, escrita) {
  if (ehAdmin(req)) return true;
  const role = roleDe(req);
  if (role === 'gerente') return true;
  if (!escrita) return LEITURA_EQUIPE.includes(role) || role === 'tutor-petshop';
  if (!(role in ESCRITA)) return false;
  if (ESCRITA[role] === null) return true;
  return ESCRITA[role].includes(colecao);
}

// Tutor (login pela matricula_acesso) so ve os dados dele e dos pets
// dele; produtos/servicos sao vitrine (sem custo/estoque); compra,
// comissao, fornecedor, profissional e lead nao vao.
function filtrarDadosPetshop(req, dados) {
  const role = roleDe(req);
  const mat = txt(req && req.usuario && req.usuario.matricula).toLowerCase();
  const saida = {};
  const amplo = ehAdmin(req) || LEITURA_EQUIPE.includes(role);
  if (amplo) {
    for (const c of COLECOES) saida[c] = (dados[c] || []).map(r => ({ ...r }));
    return saida;
  }
  if (role !== 'tutor-petshop') {
    for (const c of COLECOES) saida[c] = [];
    return saida;
  }
  const tutores = (dados.tutores_pet || []).filter(r => mat && txt(r.matricula_acesso).toLowerCase() === mat);
  const ids = new Set(tutores.map(r => String(r.id)));
  const pets = (dados.pets_pet || []).filter(r => ids.has(String(r.tutor_id || '')));
  const petIds = new Set(pets.map(r => String(r.id)));
  const meu = r => ids.has(String(r.tutor_id || '')) || petIds.has(String(r.pet_id || ''));
  for (const c of COLECOES) {
    if (c === 'tutores_pet') saida[c] = tutores.map(r => { const x = { ...r }; delete x.documento; return x; });
    else if (c === 'pets_pet') saida[c] = pets.map(r => ({ ...r }));
    else if (c === 'produtos_pet') {
      saida[c] = (dados[c] || []).map(r => {
        const x = { ...r }; delete x.custo; delete x.estoque_atual; delete x.lote; return x;
      });
    } else if (c === 'servicos_pet') saida[c] = (dados[c] || []).map(r => ({ ...r }));
    else if (['agenda_pet', 'creche_hotel_pet', 'adestramento_pet', 'taxi_pet',
      'assinaturas_pet', 'vacinas_pet', 'fidelidade_pet', 'vendas_pet'].includes(c)) {
      saida[c] = (dados[c] || []).filter(meu).map(r => {
        const x = { ...r }; delete x.comissao_percentual; delete x.valor_comissao; return x;
      });
    } else saida[c] = [];
  }
  return saida;
}

function validarRegistroPetshop(colecao, registro, dados, extras) {
  const ex = extras || {};
  const existentes = dados[colecao] || [];
  const existente = existentes.find(r => String(r.id) === String(registro.id || '')) || null;
  const dup = (campo, rotulo) => {
    const v = norm(registro[campo]);
    if (!v) return null;
    return existentes.some(r => String(r.id) !== String(registro.id || '') && norm(r[campo]) === v)
      ? rotulo + ' já cadastrado neste petshop. Edite o registro existente em vez de duplicar.' : null;
  };
  const porId = (col, id) => (dados[col] || []).find(r => String(r.id) === txt(id)) || null;
  const tutorExiste = (obrigatorio) => {
    if (!txt(registro.tutor_id)) return obrigatorio ? 'Informe o ID do tutor (cadastre em Tutores).' : null;
    const t = porId('tutores_pet', registro.tutor_id);
    if (!t) return 'Tutor não encontrado neste petshop. Confira o ID em Tutores.';
    if (!txt(registro.tutor)) registro.tutor = t.nome || '';
    return null;
  };
  const petExiste = (obrigatorio) => {
    if (!txt(registro.pet_id)) return obrigatorio ? 'Informe o ID do pet (cadastre em Pets).' : null;
    const p = porId('pets_pet', registro.pet_id);
    if (!p) return 'Pet não encontrado neste petshop. Confira o ID em Pets.';
    if (!txt(registro.pet)) registro.pet = p.nome || '';
    if (!txt(registro.tutor_id) && txt(p.tutor_id)) registro.tutor_id = String(p.tutor_id);
    if (txt(registro.tutor_id) && String(p.tutor_id || '') !== txt(registro.tutor_id)) {
      return 'Este pet pertence a outro tutor. Confira tutor e pet.';
    }
    return tutorExiste(false);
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
    'nascimento', 'proxima_vacina', 'proxima_dose', 'checkin', 'checkout',
    'proxima_entrega', 'ultima_entrega']) {
    const v = txt(registro[campo]);
    if (v && !dataValida(v)) return 'Data inválida em ' + campo + ': use AAAA-MM-DD.';
  }
  const naoNegativo = (campo, rotulo) => {
    const v = num(registro[campo]);
    return (v !== null && (!Number.isFinite(v) || v < 0)) ? rotulo + ' inválido (não pode ser negativo).' : null;
  };

  if (colecao === 'tutores_pet') {
    if (!txt(registro.nome)) return 'Informe o nome do tutor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do tutor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do tutor') || dup('matricula_acesso', 'Matrícula de acesso do tutor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Tutor(a) ' + txt(registro.nome) +
      (txt(registro.matricula_acesso) ? ', acesso ao site pela matrícula ' + txt(registro.matricula_acesso) : '') + '.';
    return null;
  }
  if (colecao === 'pets_pet') {
    if (!txt(registro.nome)) return 'Informe o nome do pet.';
    const e = tutorExiste(true) || dup('microchip', 'Microchip do pet');
    if (e) return e;
    if (!txt(registro.especie)) return 'Informe a espécie do pet (ex.: cachorro, gato).';
    const peso = num(registro.peso_kg);
    if (peso !== null && (!Number.isFinite(peso) || peso <= 0)) return 'Peso do pet inválido (kg, maior que zero).';
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      String(r.tutor_id || '') === txt(registro.tutor_id) &&
      norm(r.nome) === norm(registro.nome) && norm(r.especie) === norm(registro.especie));
    if (duplicado) return 'Pet ' + txt(registro.nome) + ' já cadastrado para este tutor. Edite o registro existente em vez de duplicar.';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Pet ' + txt(registro.nome) + ' (' + txt(registro.especie) +
      (txt(registro.raca) ? ', ' + txt(registro.raca) : '') +
      (txt(registro.porte) ? ', porte ' + txt(registro.porte) : '') +
      (txt(registro.pelagem) ? ', pelagem ' + txt(registro.pelagem) : '') +
      ') do tutor ' + txt(registro.tutor) +
      (dataValida(registro.proxima_vacina) ? ', próxima vacina em ' + txt(registro.proxima_vacina) : '') + '.';
    return null;
  }
  if (colecao === 'produtos_pet') {
    if (!txt(registro.nome)) return 'Informe o nome do produto (ração, acessório, higiene...).';
    const e = dup('sku', 'SKU/código do produto') || dup('codigo', 'Código do produto');
    if (e) return e;
    const preco = num(registro.preco_venda ?? registro.preco);
    if (preco === null) return 'Informe o preço de venda cadastrado do produto — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco < 0) return 'Preço de venda do produto inválido.';
    registro.preco_venda = String(arred(preco));
    const estoque = num(registro.estoque_atual);
    if (estoque !== null && (!Number.isFinite(estoque) || estoque < 0)) return 'Estoque atual do produto inválido (nunca negativo).';
    if (estoque === null && existente) registro.estoque_atual = existente.estoque_atual || '0';
    if (estoque === null && !existente) registro.estoque_atual = '0';
    const minimo = num(registro.estoque_minimo);
    if (minimo !== null && (!Number.isFinite(minimo) || minimo < 0)) return 'Estoque mínimo do produto inválido.';
    const erroCusto = naoNegativo('custo', 'Custo do produto'); if (erroCusto) return erroCusto;
    if (!txt(registro.categoria)) registro.categoria = 'Petshop';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Produto ' + txt(registro.nome) + ' (' + txt(registro.categoria) + '): R$ ' +
      preco.toFixed(2) + ', estoque ' + txt(registro.estoque_atual) +
      (txt(registro.lote) ? ', lote ' + txt(registro.lote) : '') +
      (dataValida(registro.validade) ? ', validade ' + txt(registro.validade) : '') + '.';
    return null;
  }
  if (colecao === 'fornecedores_pet') {
    if (!txt(registro.nome)) return 'Informe o nome do fornecedor.';
    const doc = txt(registro.documento).replace(/\D/g, '');
    if (doc && ![11, 14].includes(doc.length)) return 'Documento do fornecedor precisa ter 11 (CPF) ou 14 (CNPJ) dígitos, ou ficar em branco.';
    const e = dup('documento', 'Documento do fornecedor') || dup('nome', 'Fornecedor');
    if (e) return e;
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Fornecedor ' + txt(registro.nome) + ' cadastrado (também no cadastro genérico, sem duplicar).';
    return null;
  }
  if (colecao === 'compras_pet') {
    if (!dataValida(registro.data)) return 'Informe a data da compra (AAAA-MM-DD).';
    if (!txt(registro.fornecedor_id) && !txt(registro.fornecedor)) return 'Informe o fornecedor da compra (ID ou nome).';
    if (txt(registro.fornecedor_id)) {
      const f = porId('fornecedores_pet', registro.fornecedor_id);
      if (!f) return 'Fornecedor não encontrado neste petshop. Confira o ID em Fornecedores.';
      registro.fornecedor = f.nome || '';
      if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id);
    }
    if (!txt(registro.produto_id)) return 'Informe o ID do produto comprado.';
    const produto = porId('produtos_pet', registro.produto_id);
    if (!produto) return 'Produto não encontrado neste petshop. Confira o ID em Produtos.';
    if (existente && String(existente.produto_id || '') !== txt(registro.produto_id)) {
      return 'Produto da compra não muda em edição (o estoque já entrou). Cancele e lance outra compra.';
    }
    registro.produto = produto.nome || '';
    const qtd = num(registro.quantidade);
    if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade comprada (maior que zero).';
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
      txt(registro.fornecedor) + ': ' + qtd + ' × R$ ' + custo.toFixed(2) + ' = R$ ' +
      num(registro.valor_total).toFixed(2) +
      (canc ? ' (cancelada, estoque estornado)' : ', estoque agora ' + produto.estoque_atual) + '.';
    return null;
  }
  if (colecao === 'servicos_pet') {
    if (!txt(registro.nome) && !txt(registro.tipo)) return 'Informe o serviço (ex.: banho, tosa, banho e tosa).';
    if (!txt(registro.nome)) registro.nome = txt(registro.tipo);
    const preco = num(registro.preco ?? registro.preco_venda ?? registro.valor);
    if (preco === null) return 'Informe o preço cadastrado do serviço — nenhum preço é inventado.';
    if (!Number.isFinite(preco) || preco <= 0) return 'Preço do serviço inválido (maior que zero).';
    registro.preco = String(arred(preco));
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.porte) === norm(registro.porte) &&
      norm(r.pelagem) === norm(registro.pelagem));
    if (duplicado) return 'Serviço ' + txt(registro.nome) + ' já cadastrado para este porte/pelagem. Edite a tabela existente em vez de duplicar.';
    const duracao = inteiro(registro.duracao_min);
    if (duracao !== null && (!Number.isFinite(duracao) || duracao <= 0)) return 'Duração do serviço em minutos inválida.';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Serviço ' + txt(registro.nome) +
      (txt(registro.porte) ? ' porte ' + txt(registro.porte) : '') +
      (txt(registro.pelagem) ? ' pelagem ' + txt(registro.pelagem) : '') +
      ': preço cadastrado R$ ' + preco.toFixed(2) +
      (duracao ? ', duração ' + duracao + ' min' : '') + '.';
    return null;
  }
  if (colecao === 'profissionais_pet') {
    if (!txt(registro.nome)) return 'Informe o nome do profissional (banhista, tosador, adestrador...).';
    const e = dup('matricula', 'Matrícula do profissional');
    if (e) return e;
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      norm(r.nome) === norm(registro.nome) && norm(r.funcao) === norm(registro.funcao));
    if (duplicado) return 'Profissional ' + txt(registro.nome) + ' já cadastrado nesta função. Edite o registro existente.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão do profissional entre 0 e 100% (só a cadastrada).';
    if (!txt(registro.status)) registro.status = 'Ativo';
    registro.resultado = 'Profissional ' + txt(registro.nome) +
      (txt(registro.funcao) ? ' (' + txt(registro.funcao) + ')' : '') +
      (pct !== null ? ', comissão cadastrada de ' + pct + '%' : '') + '.';
    return null;
  }
  if (colecao === 'agenda_pet') {
    if (!dataValida(registro.data)) return 'Informe a data do agendamento (AAAA-MM-DD).';
    let e = petExiste(true); if (e) return e;
    const pet = porId('pets_pet', registro.pet_id);
    // Preco so o da tabela cadastrada (servico_id ou nome+porte/pelagem do pet).
    let servico = null;
    if (txt(registro.servico_id)) {
      servico = porId('servicos_pet', registro.servico_id);
      if (!servico) return 'Serviço não encontrado na tabela do petshop. Confira o ID em Serviços (tabela).';
    } else {
      const nomeServico = txt(registro.servico || registro.tipo);
      if (!nomeServico) return 'Informe o serviço agendado (ID da tabela ou nome, ex.: banho e tosa).';
      const candidatos = (dados.servicos_pet || []).filter(s =>
        norm(s.nome) === norm(nomeServico) && norm(s.status || 'Ativo') !== 'inativo');
      servico = candidatos.find(s =>
        (!txt(s.porte) || norm(s.porte) === norm(registro.porte || (pet && pet.porte))) &&
        (!txt(s.pelagem) || norm(s.pelagem) === norm(registro.pelagem || (pet && pet.pelagem)))) ||
        candidatos.find(s => !txt(s.porte) && !txt(s.pelagem)) || null;
      if (!servico) {
        return 'Sem preço cadastrado de ' + nomeServico + ' para porte ' +
          (txt(registro.porte || (pet && pet.porte)) || 'não informado') + ' / pelagem ' +
          (txt(registro.pelagem || (pet && pet.pelagem)) || 'não informada') +
          '. Cadastre na tabela de serviços — nenhum preço é inventado.';
      }
      registro.servico_id = String(servico.id);
    }
    registro.servico = servico.nome || '';
    if (!txt(registro.porte)) registro.porte = txt(servico.porte || (pet && pet.porte));
    if (!txt(registro.pelagem)) registro.pelagem = txt(servico.pelagem || (pet && pet.pelagem));
    const preco = num(servico.preco);
    if (preco === null || !(preco > 0)) return 'Serviço sem preço cadastrado na tabela. Cadastre o preço antes de agendar.';
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > preco) return 'Desconto do agendamento inválido.';
    registro.preco_tabela = String(preco);
    registro.valor_total = String(arred(preco - desconto));
    if (!txt(registro.profissional) && !txt(registro.responsavel)) {
      return 'Informe o profissional responsável (banhista/tosador).';
    }
    if (!txt(registro.profissional)) registro.profissional = txt(registro.responsavel);
    registro.responsavel = txt(registro.profissional);
    const inicio = horaMin(registro.hora || registro.horario);
    if (inicio === null) return 'Informe a hora do agendamento (HH:MM).';
    registro.hora = txt(registro.hora || registro.horario);
    const duracao = inteiro(registro.duracao_min) || inteiro(servico.duracao_min) || 60;
    if (!Number.isFinite(duracao) || duracao <= 0) return 'Duração do agendamento em minutos inválida.';
    registro.duracao_min = String(duracao);
    const fim = inicio + duracao;
    const canc = cancelado(registro);
    if (!canc) {
      const conflito = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        !cancelado(r) && txt(r.data) === txt(registro.data) &&
        norm(r.profissional || r.responsavel) === norm(registro.profissional) &&
        (() => {
          const i2 = horaMin(r.hora || r.horario);
          if (i2 === null) return false;
          const f2 = i2 + (inteiro(r.duracao_min) || 60);
          return inicio < f2 && i2 < fim;
        })());
      if (conflito) {
        return 'Conflito de agenda: ' + txt(registro.profissional) + ' já tem pet agendado em ' +
          txt(registro.data) + ' neste horário (' + txt(registro.hora) + ', ' + duracao +
          ' min). Escolha outro horário/profissional.';
      }
      const conflitoPet = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        !cancelado(r) && txt(r.data) === txt(registro.data) &&
        String(r.pet_id || '') === txt(registro.pet_id) &&
        (() => {
          const i2 = horaMin(r.hora || r.horario);
          if (i2 === null) return false;
          const f2 = i2 + (inteiro(r.duracao_min) || 60);
          return inicio < f2 && i2 < fim;
        })());
      if (conflitoPet) return 'Conflito de agenda: o pet ' + txt(registro.pet) + ' já tem agendamento neste dia/horário.';
    }
    if (num(registro.comissao_percentual) === null) {
      const prof = (dados.profissionais_pet || []).find(p => norm(p.nome) === norm(registro.profissional));
      if (prof && num(prof.comissao_percentual) !== null) {
        registro.comissao_percentual = String(num(prof.comissao_percentual));
      }
    }
    e = pdvConfere(); if (e) return e;
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Agendado';
    registro.resultado = txt(registro.servico) + ' do pet ' + txt(registro.pet) +
      ' (tutor ' + txt(registro.tutor) + ') em ' + txt(registro.data) + ' às ' + txt(registro.hora) +
      ' com ' + txt(registro.profissional) + ': preço de tabela R$ ' + preco.toFixed(2) +
      (desconto ? ' − desconto R$ ' + arred(desconto).toFixed(2) : '') +
      ', total R$ ' + num(registro.valor_total).toFixed(2) + ' (' + txt(registro.status) + ').';
    return null;
  }
  if (colecao === 'creche_hotel_pet') {
    let e = petExiste(true); if (e) return e;
    if (!txt(registro.tipo)) registro.tipo = 'Hotel';
    if (!dataValida(registro.checkin)) return 'Informe o check-in (AAAA-MM-DD).';
    if (!dataValida(registro.checkout)) return 'Informe o check-out previsto (AAAA-MM-DD).';
    if (txt(registro.checkout) < txt(registro.checkin)) return 'Check-out precisa ser depois do check-in.';
    const diaria = num(registro.valor_diaria ?? registro.diaria);
    if (diaria === null) return 'Informe o valor da diária cadastrado — nenhum preço é inventado.';
    if (!Number.isFinite(diaria) || diaria <= 0) return 'Valor da diária inválido (maior que zero).';
    registro.valor_diaria = String(arred(diaria));
    const diarias = Math.max(1, diasEntre(txt(registro.checkin), txt(registro.checkout)));
    registro.diarias = String(diarias);
    const desconto = num(registro.desconto) || 0;
    if (!Number.isFinite(desconto) || desconto < 0 || desconto > diarias * diaria) return 'Desconto da hospedagem inválido.';
    registro.valor_total = String(arred(diarias * diaria - desconto));
    const canc = cancelado(registro);
    if (!canc) {
      const conflito = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        !cancelado(r) && String(r.pet_id || '') === txt(registro.pet_id) &&
        dataValida(r.checkin) && dataValida(r.checkout) &&
        txt(registro.checkin) < txt(r.checkout) && txt(r.checkin) < txt(registro.checkout));
      if (conflito) return 'Conflito: o pet ' + txt(registro.pet) + ' já tem creche/hotel neste período. Confira check-in/check-out.';
    }
    e = pdvConfere(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Reservado';
    registro.resultado = txt(registro.tipo) + ' do pet ' + txt(registro.pet) + ': check-in ' +
      txt(registro.checkin) + ', check-out ' + txt(registro.checkout) + ', ' + diarias +
      ' diária(s) × R$ ' + diaria.toFixed(2) + ' = R$ ' + num(registro.valor_total).toFixed(2) +
      ' (' + txt(registro.status) + ').';
    return null;
  }
  if (colecao === 'adestramento_pet') {
    let e = petExiste(true); if (e) return e;
    const sessoes = inteiro(registro.sessoes_total ?? registro.sessoes);
    if (sessoes === null || !Number.isFinite(sessoes) || sessoes <= 0) return 'Informe o total de sessões do pacote (maior que zero).';
    registro.sessoes_total = String(sessoes);
    const realizadas = inteiro(registro.sessoes_realizadas) || 0;
    if (!Number.isFinite(realizadas) || realizadas < 0 || realizadas > sessoes) {
      return 'Sessões realizadas acima do total do pacote. Confira.';
    }
    registro.sessoes_realizadas = String(realizadas);
    registro.sessoes_restantes = String(sessoes - realizadas);
    const valor = num(registro.valor_total ?? registro.valor_pacote ?? registro.valor);
    if (valor === null) return 'Informe o valor do pacote de adestramento — nenhum preço é inventado.';
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor do pacote de adestramento inválido.';
    registro.valor_total = String(arred(valor));
    registro.valor_sessao = String(arred(valor / sessoes));
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) registro.inicio = '';
    e = pdvConfere(); if (e) return e;
    if (!txt(registro.status)) registro.status = realizadas >= sessoes ? 'Concluído' : 'Ativo';
    registro.resultado = 'Adestramento do pet ' + txt(registro.pet) +
      (txt(registro.profissional || registro.responsavel) ? ' com ' + txt(registro.profissional || registro.responsavel) : '') +
      ': pacote de ' + sessoes + ' sessão(ões), ' + realizadas + ' realizada(s), ' +
      registro.sessoes_restantes + ' restante(s), R$ ' + valor.toFixed(2) +
      ' (R$ ' + registro.valor_sessao + '/sessão).';
    return null;
  }
  if (colecao === 'taxi_pet') {
    if (!dataValida(registro.data)) return 'Informe a data do táxi pet (AAAA-MM-DD).';
    let e = petExiste(true); if (e) return e;
    if (!txt(registro.origem) || !txt(registro.destino)) return 'Informe origem e destino do táxi pet.';
    let valor = num(registro.valor_total ?? registro.valor);
    const km = num(registro.km);
    const valorKm = num(registro.valor_km);
    if (valor === null && km !== null && valorKm !== null) valor = arred(km * valorKm);
    if (valor === null) {
      return 'Informe o valor do táxi pet, ou km + valor por km cadastrado — nenhum preço é inventado.';
    }
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor do táxi pet inválido.';
    if (km !== null && (!Number.isFinite(km) || km < 0)) return 'Km do táxi pet inválido.';
    registro.valor_total = String(arred(valor));
    const inicio = horaMin(registro.hora || registro.horario);
    if (txt(registro.hora || registro.horario) && inicio === null) return 'Hora do táxi pet inválida (HH:MM).';
    if (inicio !== null && !cancelado(registro)) {
      const conflito = existentes.some(r => String(r.id) !== String(registro.id || '') &&
        !cancelado(r) && txt(r.data) === txt(registro.data) &&
        String(r.pet_id || '') === txt(registro.pet_id) &&
        horaMin(r.hora || r.horario) === inicio);
      if (conflito) return 'Conflito: já existe táxi pet para ' + txt(registro.pet) + ' neste dia/hora.';
    }
    e = pdvConfere(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Agendado';
    registro.resultado = 'Táxi pet de ' + txt(registro.pet) + ' em ' + txt(registro.data) +
      (txt(registro.hora || registro.horario) ? ' às ' + txt(registro.hora || registro.horario) : '') +
      ': ' + txt(registro.origem) + ' → ' + txt(registro.destino) +
      (km !== null && valorKm !== null ? ' (' + km + ' km × R$ ' + valorKm.toFixed(2) + ')' : '') +
      ', R$ ' + valor.toFixed(2) + ' (' + txt(registro.status) + ').';
    return null;
  }
  if (colecao === 'assinaturas_pet') {
    let e = tutorExiste(true); if (e) return e;
    e = petExiste(false); if (e) return e;
    if (!txt(registro.produto_id) && !txt(registro.produto)) return 'Informe o produto da assinatura (ração) — ID ou nome.';
    let produto = null;
    if (txt(registro.produto_id)) {
      produto = porId('produtos_pet', registro.produto_id);
      if (!produto) return 'Produto da assinatura não encontrado. Confira o ID em Produtos.';
      registro.produto = produto.nome || '';
    }
    const qtd = num(registro.quantidade) || 1;
    if (!Number.isFinite(qtd) || qtd <= 0) return 'Quantidade da assinatura inválida.';
    registro.quantidade = String(qtd);
    let valor = num(registro.valor_mensal ?? registro.valor_total ?? registro.valor);
    if (valor === null && produto && num(produto.preco_venda) !== null) {
      valor = arred(qtd * num(produto.preco_venda));
    }
    if (valor === null) {
      return 'Informe o valor mensal da assinatura, ou vincule produto com preço cadastrado — nenhum preço é inventado.';
    }
    if (!Number.isFinite(valor) || valor <= 0) return 'Valor mensal da assinatura inválido.';
    registro.valor_mensal = String(arred(valor));
    registro.valor_total = registro.valor_mensal;
    const periodicidade = inteiro(registro.periodicidade_dias) || 30;
    if (!Number.isFinite(periodicidade) || periodicidade <= 0 || periodicidade > 365) {
      return 'Periodicidade da assinatura em dias inválida (1 a 365).';
    }
    registro.periodicidade_dias = String(periodicidade);
    if (!dataValida(registro.inicio) && !dataValida(registro.data)) {
      return 'Informe o início da assinatura (AAAA-MM-DD).';
    }
    if (!dataValida(registro.inicio)) registro.inicio = txt(registro.data);
    if (!dataValida(registro.proxima_entrega)) {
      const baseEntrega = dataValida(registro.ultima_entrega) ? txt(registro.ultima_entrega) : txt(registro.inicio);
      registro.proxima_entrega = somarDias(baseEntrega, periodicidade);
    }
    if (!dataValida(registro.vencimento)) registro.vencimento = txt(registro.proxima_entrega);
    const duplicado = existentes.some(r => String(r.id) !== String(registro.id || '') &&
      !cancelado(r) && norm(r.status || 'Ativa') !== 'inativa' &&
      String(r.tutor_id || '') === txt(registro.tutor_id) &&
      ((txt(registro.produto_id) && String(r.produto_id || '') === txt(registro.produto_id)) ||
        (!txt(registro.produto_id) && norm(r.produto) === norm(registro.produto))));
    if (duplicado && !cancelado(registro)) {
      return 'Tutor já tem assinatura ativa deste produto. Edite a assinatura existente em vez de duplicar.';
    }
    if (!txt(registro.status)) registro.status = 'Ativa';
    registro.resultado = 'Assinatura de ' + txt(registro.produto) + ' p/ ' + txt(registro.tutor) +
      ': ' + qtd + ' × a cada ' + periodicidade + ' dia(s), R$ ' + valor.toFixed(2) +
      '/ciclo, próxima entrega ' + txt(registro.proxima_entrega) +
      ', vencimento ' + txt(registro.vencimento) + ' (' + txt(registro.status) +
      '). Estoque baixa na entrega/venda, não na assinatura.';
    return null;
  }
  if (colecao === 'vacinas_pet') {
    const e = petExiste(true); if (e) return e;
    if (!txt(registro.vacina) && !txt(registro.nome)) return 'Informe a vacina registrada (aviso de vencimento; prontuário é da Veterinária).';
    if (!txt(registro.vacina)) registro.vacina = txt(registro.nome);
    if (!dataValida(registro.data)) return 'Informe a data da vacina (AAAA-MM-DD).';
    if (dataValida(registro.proxima_dose) && txt(registro.proxima_dose) <= txt(registro.data)) {
      return 'Próxima dose precisa ser depois da data desta vacina.';
    }
    if (!txt(registro.status)) registro.status = 'Registrada';
    registro.resultado = 'Vacina ' + txt(registro.vacina) + ' do pet ' + txt(registro.pet) +
      ' registrada em ' + txt(registro.data) +
      (dataValida(registro.proxima_dose) ? ', próxima dose em ' + txt(registro.proxima_dose) : '') + '.';
    return null;
  }
  if (colecao === 'fidelidade_pet') {
    const e = tutorExiste(true); if (e) return e;
    const pontos = num(registro.pontos);
    if (pontos === null || !Number.isFinite(pontos) || pontos < 0) return 'Informe os pontos de fidelidade (não negativos).';
    const resgatados = num(registro.pontos_resgatados) || 0;
    if (!Number.isFinite(resgatados) || resgatados < 0 || resgatados > pontos) {
      return 'Pontos resgatados acima do saldo de fidelidade. Confira.';
    }
    registro.saldo_pontos = String(arred(pontos - resgatados));
    registro.resultado = 'Fidelidade de ' + txt(registro.tutor) + ': saldo de ' +
      registro.saldo_pontos + ' ponto(s)' +
      (dataValida(registro.vencimento) ? ', vence em ' + txt(registro.vencimento) : '') + '.';
    return null;
  }
  if (colecao === 'vendas_pet') {
    if (!dataValida(registro.data)) return 'Informe a data da venda (AAAA-MM-DD).';
    let e = tutorExiste(false); if (e) return e;
    e = petExiste(false); if (e) return e;
    e = pdvConfere(); if (e) return e;
    const canc = cancelado(registro);
    if (txt(registro.produto_id)) {
      const produto = porId('produtos_pet', registro.produto_id);
      if (!produto) return 'Produto não encontrado neste petshop. Confira o ID em Produtos.';
      if (existente && String(existente.produto_id || '') !== txt(registro.produto_id)) {
        return 'Produto da venda não muda em edição (o estoque já baixou). Cancele e lance outra venda.';
      }
      const qtd = num(registro.quantidade);
      if (qtd === null || !Number.isFinite(qtd) || qtd <= 0) return 'Informe a quantidade vendida (maior que zero).';
      const preco = num(produto.preco_venda);
      if (preco === null) return 'Produto sem preço cadastrado. Cadastre o preço antes de vender.';
      if (dataValida(produto.validade) && txt(produto.validade) < txt(registro.data) && !canc) {
        return 'Produto ' + (produto.nome || '') + ' vencido em ' + produto.validade +
          ' — venda recusada. Retire do estoque/validade antes.';
      }
      registro.produto = produto.nome || '';
      registro.preco_unitario = String(preco);
      const qtdAntiga = existente && !cancelado(existente) ? (num(existente.quantidade) || 0) : 0;
      const delta = arred3((canc ? 0 : qtd) - qtdAntiga);
      const estoque = num(produto.estoque_atual) || 0;
      if (delta > estoque) {
        return 'Estoque insuficiente: ' + estoque + ' unidade(s) de ' + (produto.nome || '') +
          ' para baixar ' + delta + '. Confira o estoque antes de gravar.';
      }
      produto.estoque_atual = String(arred3(estoque - delta));
      registro.estoque_apos = produto.estoque_atual;
      if (!txt(registro.descricao)) registro.descricao = produto.nome || '';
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
    e = comissao(); if (e) return e;
    if (!txt(registro.status)) registro.status = 'Paga';
    registro.resultado = 'Venda de R$ ' + num(registro.valor_total).toFixed(2) +
      (txt(registro.descricao) ? ' (' + txt(registro.descricao) + ')' : '') +
      (txt(registro.venda_pdv_id)
        ? ' vinculada à venda do PDV ' + txt(registro.venda_pdv_id) + ' (caixa é o existente, sem duplicar)'
        : ' sem vínculo com o PDV — finalize no PDV/caixa existente e informe o nº aqui') +
      (canc ? ' (cancelada, estoque estornado)' : '') + '.';
    return null;
  }
  if (colecao === 'comissoes_pet') {
    if (!txt(registro.responsavel) && !txt(registro.profissional)) {
      return 'Informe o profissional da comissão (banhista/tosador).';
    }
    if (!txt(registro.responsavel)) registro.responsavel = txt(registro.profissional);
    if (!/^\d{4}-\d{2}$/.test(txt(registro.periodo))) return 'Informe o período da comissão em AAAA-MM.';
    const pct = num(registro.comissao_percentual);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return 'Comissão entre 0 e 100% (só a informada).';
    let realizado = num(registro.realizado);
    let fonte = 'informado';
    if (realizado === null) {
      const comp = txt(registro.periodo);
      const agenda = (dados.agenda_pet || []).filter(r =>
        norm(r.profissional || r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      const vendas = (dados.vendas_pet || []).filter(r =>
        norm(r.responsavel) === norm(registro.responsavel) &&
        txt(r.data).slice(0, 7) === comp && !cancelado(r));
      realizado = agenda.reduce((s, r) => s + (num(r.valor_total) || 0), 0) +
        vendas.reduce((s, r) => s + (num(r.valor_total) || 0), 0);
      fonte = 'somado da agenda (banho/tosa) e das vendas do profissional no período';
      registro.realizado = String(arred(realizado));
      registro.atendimentos_qtd = String(agenda.length);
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
  if (colecao === 'leads_pet') {
    if (!txt(registro.nome)) return 'Informe o nome de quem solicitou contato do petshop.';
    if (!txt(registro.telefone) && !txt(registro.email)) return 'Informe telefone ou e-mail de contato da solicitação.';
    if (!sim(registro.consentimento_lgpd)) {
      return 'Solicitação do site só é registrada com consentimento LGPD do solicitante.';
    }
    if (!txt(registro.status)) registro.status = 'Novo';
    registro.resultado = 'Solicitação de ' + txt(registro.nome) + ' registrada como lead' +
      (txt(registro.interesse) ? ' (' + txt(registro.interesse) + ')' : '') +
      ' — preço e disponibilidade são confirmados pela equipe, nada é prometido pelo site.';
    return null;
  }
  return 'Módulo inválido.';
}

function avisosPetshop(dados, hojeISO) {
  const avisos = [];
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  for (const v of dados.vacinas_pet || []) {
    if (!dataValida(v.proxima_dose)) continue;
    const dias = diasEntre(hoje, txt(v.proxima_dose));
    if (dias <= 30) avisos.push({ colecao: 'vacinas_pet', id: v.id, campo: 'proxima_dose',
      rotulo: dias < 0 ? 'Vacina vencida' : 'Vacina vencendo', data: v.proxima_dose,
      situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Vacina ' + (v.vacina || '') + ' do pet ' + (v.pet || '') +
        ' com próxima dose em ' + v.proxima_dose + ' (' + dias + ' dia(s)) — avisar o tutor.' });
  }
  for (const p of dados.pets_pet || []) {
    if (!dataValida(p.proxima_vacina)) continue;
    const dias = diasEntre(hoje, txt(p.proxima_vacina));
    if (dias <= 30) avisos.push({ colecao: 'pets_pet', id: p.id, campo: 'proxima_vacina',
      rotulo: dias < 0 ? 'Vacina vencida' : 'Vacina vencendo', data: p.proxima_vacina,
      situacao: dias < 0 ? 'vencido' : 'vencendo',
      mensagem: 'Pet ' + (p.nome || '') + ' com próxima vacina em ' + p.proxima_vacina +
        ' (' + dias + ' dia(s)) — avisar o tutor ' + (p.tutor || '') + '.' });
  }
  for (const p of dados.produtos_pet || []) {
    const estoque = num(p.estoque_atual) || 0;
    const minimo = num(p.estoque_minimo);
    if (minimo !== null && estoque <= minimo) {
      avisos.push({ colecao: 'produtos_pet', id: p.id, campo: 'estoque_atual',
        rotulo: 'Estoque baixo / ração acabando', data: hoje, situacao: 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + ' com estoque ' + estoque +
          ' (mínimo ' + minimo + ') — programar compra antes de acabar.' });
    }
    if (dataValida(p.validade)) {
      const dias = diasEntre(hoje, txt(p.validade));
      if (dias <= 30) avisos.push({ colecao: 'produtos_pet', id: p.id, campo: 'validade',
        rotulo: dias < 0 ? 'Produto vencido' : 'Validade vencendo', data: p.validade,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Produto ' + (p.nome || '') + (p.lote ? ' lote ' + p.lote : '') +
          ' com validade em ' + p.validade + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const a of dados.agenda_pet || []) {
    if (cancelado(a) || !dataValida(a.data)) continue;
    const dias = diasEntre(hoje, txt(a.data));
    if (dias === 0 && !['concluido', 'concluida', 'entregue'].includes(norm(a.status))) {
      avisos.push({ colecao: 'agenda_pet', id: a.id, campo: 'data',
        rotulo: 'Agenda de hoje', data: a.data, situacao: 'hoje',
        mensagem: (a.servico || 'Serviço') + ' do pet ' + (a.pet || '') + ' hoje às ' +
          (a.hora || '') + ' com ' + (a.profissional || '') + ' (' + (a.status || '') + ').' });
    } else if (dias < 0 && ['agendado', 'confirmado'].includes(norm(a.status))) {
      avisos.push({ colecao: 'agenda_pet', id: a.id, campo: 'data',
        rotulo: 'Agenda atrasada', data: a.data, situacao: 'vencido',
        mensagem: (a.servico || 'Serviço') + ' do pet ' + (a.pet || '') + ' era em ' +
          a.data + ' e segue ' + (a.status || '') + ' — confirmar/remarcar com o tutor.' });
    }
  }
  for (const a of dados.assinaturas_pet || []) {
    if (cancelado(a) || norm(a.status || 'Ativa') === 'inativa') continue;
    if (dataValida(a.proxima_entrega)) {
      const dias = diasEntre(hoje, txt(a.proxima_entrega));
      if (dias <= 7) avisos.push({ colecao: 'assinaturas_pet', id: a.id, campo: 'proxima_entrega',
        rotulo: dias < 0 ? 'Entrega da assinatura atrasada' : 'Ração da assinatura acabando',
        data: a.proxima_entrega, situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Assinatura de ' + (a.produto || '') + ' de ' + (a.tutor || '') +
          ' com próxima entrega em ' + a.proxima_entrega + ' (' + dias + ' dia(s)).' });
    }
  }
  for (const c of dados.creche_hotel_pet || []) {
    if (cancelado(c)) continue;
    if (dataValida(c.checkin) && txt(c.checkin) === hoje) {
      avisos.push({ colecao: 'creche_hotel_pet', id: c.id, campo: 'checkin',
        rotulo: 'Check-in de hoje', data: c.checkin, situacao: 'hoje',
        mensagem: (c.tipo || 'Hospedagem') + ' do pet ' + (c.pet || '') + ' com check-in hoje, check-out ' + (c.checkout || '') + '.' });
    }
    if (dataValida(c.checkout) && txt(c.checkout) === hoje && norm(c.status) !== 'entregue') {
      avisos.push({ colecao: 'creche_hotel_pet', id: c.id, campo: 'checkout',
        rotulo: 'Check-out de hoje', data: c.checkout, situacao: 'hoje',
        mensagem: (c.tipo || 'Hospedagem') + ' do pet ' + (c.pet || '') + ' com check-out hoje — preparar entrega ao tutor.' });
    }
  }
  for (const f of dados.fidelidade_pet || []) {
    if (!dataValida(f.vencimento)) continue;
    const dias = diasEntre(hoje, txt(f.vencimento));
    if (dias <= 30 && (num(f.saldo_pontos) || 0) > 0) {
      avisos.push({ colecao: 'fidelidade_pet', id: f.id, campo: 'vencimento',
        rotulo: dias < 0 ? 'Fidelidade vencida' : 'Fidelidade vencendo', data: f.vencimento,
        situacao: dias < 0 ? 'vencido' : 'vencendo',
        mensagem: 'Fidelidade de ' + (f.tutor || '') + ' com saldo ' + (f.saldo_pontos || 0) +
          ' ponto(s) vencendo em ' + f.vencimento + '.' });
    }
  }
  for (const l of dados.leads_pet || []) {
    if (norm(l.status) === 'novo') avisos.push({ colecao: 'leads_pet', id: l.id, campo: 'status',
      rotulo: 'Solicitação do site', data: hoje, situacao: 'hoje',
      mensagem: 'Lead do site aguardando retorno: ' + (l.nome || '') +
        (l.interesse ? ' (' + l.interesse + ')' : '') + '.' });
  }
  return avisos;
}

function resumoPetshop(dados, hojeISO) {
  const hoje = dataValida(hojeISO) ? hojeISO : new Date().toISOString().slice(0, 10);
  const mes = hoje.slice(0, 7);
  const vivos = lista => (lista || []).filter(r => !cancelado(r));
  const agenda = vivos(dados.agenda_pet);
  const vendas = vivos(dados.vendas_pet);
  const creche = vivos(dados.creche_hotel_pet);
  const assinaturas = vivos(dados.assinaturas_pet)
    .filter(a => norm(a.status || 'Ativa') !== 'inativa');
  const somaMes = lista => arred(lista.filter(r => txt(r.data || r.checkin || r.inicio).slice(0, 7) === mes)
    .reduce((t, r) => t + (num(r.valor_total) || 0), 0));
  return {
    data: hoje,
    tutores_total: (dados.tutores_pet || []).length,
    pets_total: (dados.pets_pet || []).length,
    agenda_hoje_qtd: agenda.filter(r => txt(r.data) === hoje).length,
    agenda_mes_qtd: agenda.filter(r => txt(r.data).slice(0, 7) === mes).length,
    hospedados_agora: creche.filter(r => dataValida(r.checkin) && dataValida(r.checkout) &&
      txt(r.checkin) <= hoje && hoje < txt(r.checkout)).length,
    assinaturas_ativas: assinaturas.length,
    receita_mes: arred(somaMes(agenda) + somaMes(vendas) + somaMes(creche)),
    leads_novos: (dados.leads_pet || []).filter(l => norm(l.status) === 'novo').length,
    fonte: 'registros reais do petshop; receita do mes = agenda banho/tosa + vendas + creche/hotel do mes (sem duplicar PDV; assinatura e conta a receber)'
  };
}
function paginarPetshop(lista, query) {
  const q = query || {};
  let itens = lista.slice();
  const de = txt(q.de), ate = txt(q.ate);
  if (de || ate) itens = itens.filter(r => {
    const d = txt(r.data || r.checkin || r.vencimento || r.criado_em).slice(0, 10);
    return (!de || d >= de) && (!ate || d <= ate);
  });
  const total = itens.length;
  const porPagina = Math.min(200, Math.max(1, parseInt(q.por_pagina || q.limite || '50', 10) || 50));
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(paginas, Math.max(1, parseInt(q.pagina || '1', 10) || 1));
  return { itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
    paginacao: { total, pagina, por_pagina: porPagina, paginas } };
}

function registrarPetshop(app, contexto) {
  function empresaDoPetshop(req, res) {
    const empresaId = contexto.empresaIdDe(req);
    const segmento = typeof contexto.segmentoEmpresa === 'function' ? contexto.segmentoEmpresa(empresaId) : '';
    const master = req.usuario && req.usuario.master === true;
    if (segmento !== SEGMENTO && !master) {
      res.status(400).json({ sucesso: false, erro: 'Este módulo só vale para o segmento Petshop. Publique o segmento em Configurações > Segmento ou peça a liberação do administrador.' });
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
    const saida = filtrarDadosPetshop(req, dados);
    res.json({ sucesso: true, segmento: SEGMENTO, dados: saida,
      avisos: avisosPetshop(saida), resumo: resumoPetshop(saida) });
  }

  app.get('/api/v2/petshop', (req, res) => {
    try {
      const empresaId = empresaDoPetshop(req, res);
      if (!empresaId) return;
      if (!podeColecaoPetshop(req, COLECOES[0], false)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para o Petshop.' });
      }
      const dados = lerDados(empresaId);
      const q = req.query || {};
      if (txt(q.resumo) === '1') {
        const saida = filtrarDadosPetshop(req, dados);
        return res.json({ sucesso: true, segmento: SEGMENTO, resumo: resumoPetshop(saida),
          avisos: avisosPetshop(saida) });
      }
      if (txt(q.colecao) && COLECOES.includes(txt(q.colecao))) {
        const saida = filtrarDadosPetshop(req, dados);
        const pagina = paginarPetshop(saida[txt(q.colecao)] || [], q);
        return res.json({ sucesso: true, segmento: SEGMENTO, colecao: txt(q.colecao),
          itens: pagina.itens, paginacao: pagina.paginacao, resumo: resumoPetshop(saida) });
      }
      responder(req, res, dados);
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível carregar o Petshop agora.' }); }
  });

  app.post('/api/v2/petshop/salvar', (req, res) => {
    try {
      const empresaId = empresaDoPetshop(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoPetshop(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para gravar nesta função do Petshop.' });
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
      const erro = validarRegistroPetshop(colecao, base, dados, { vendasExistentes: vendasDoPdv(empresaId) });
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

  app.post('/api/v2/petshop/excluir', (req, res) => {
    try {
      const empresaId = empresaDoPetshop(req, res);
      if (!empresaId) return;
      if (typeof contexto.confirmarSenhaDaSessao === 'function' && !contexto.confirmarSenhaDaSessao(req, res)) return;
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const colecao = txt(b.colecao);
      if (!COLECOES.includes(colecao)) return res.status(400).json({ sucesso: false, erro: 'Módulo inválido.' });
      if (!podeColecaoPetshop(req, colecao, true)) {
        return res.status(403).json({ sucesso: false, erro: 'Seu cargo não tem permissão para excluir nesta função do Petshop.' });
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

  // Solicitacao pelo site (banho/tosa, creche/hotel, assinatura): lead so com LGPD, vai ao CRM.
  app.post('/api/v2/petshop/solicitacao-site', (req, res) => {
    try {
      const empresaId = empresaDoPetshop(req, res);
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
        origem: 'site-petshop',
        status: 'Novo'
      };
      const dados = lerDados(empresaId);
      const erro = validarRegistroPetshop('leads_pet', registro, dados, {});
      if (erro) return res.status(400).json({ sucesso: false, erro });
      const duplicado = dados.leads_pet.some(l => norm(l.status) === 'novo' &&
        ((registro.telefone && txt(l.telefone) === registro.telefone) ||
          (registro.email && txt(l.email).toLowerCase() === registro.email.toLowerCase())) &&
        norm(l.interesse) === norm(registro.interesse));
      if (!duplicado) {
        registro.criado_em = contexto.agora();
        integrarSalvar(contexto, empresaId, SEGMENTO, 'leads_pet', registro, dados);
        dados.leads_pet.push(registro);
        contexto.salvarSegmentoNovo(SEGMENTO, dados, empresaId);
      }
      res.json({ sucesso: true, lead_registrado: true, ja_registrado: duplicado,
        mensagem: 'Solicitação registrada. A equipe confirma preço e disponibilidade pelo contato informado — nada está confirmado ainda.' });
    } catch (e) { res.status(500).json({ sucesso: false, erro: 'Não foi possível registrar a solicitação agora.' }); }
  });
}

module.exports = {
  registrarPetshop, COLECOES, validarRegistroPetshop,
  filtrarDadosPetshop, podeColecaoPetshop, avisosPetshop, resumoPetshop
};
