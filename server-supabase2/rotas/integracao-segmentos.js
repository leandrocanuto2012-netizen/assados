'use strict';

// Integracao segmento <-> modulos genericos (Leandro, 2026-12-26):
// dados genericos conversam com o segmento cadastrado e modulo novo
// nasce integrado aos existentes — cliente/produto/fornecedor/
// financeiro/CRM genericos sao a fonte compartilhada; a colecao
// propria do segmento guarda o operacional e REFERENCIA o generico
// (cliente_generico_id, produto_generico_id, fornecedor_generico_id,
// conta_id, crm_contato_id), sem duplicar cadastro isolado.
// Dados reais, nada forcado: so vincula/cria com dado informado;
// sem documento/contato nao inventa cliente generico; preco/custo
// so os cadastrados. Financeiro emite a conta (RECEBER/PAGAR
// idempotente por origem+referencia, padrao Logistica/Educacao);
// quem recebe/paga continua sendo o Caixa existente — aqui nao se
// cria caixa nem venda duplicada. Cliente/lead discreto do Motel
// NAO entra no generico/CRM (discrecao), declarado no resultado.

const CLIENTE_COLECOES = ['tutores', 'locatarios', 'clientes_loja_veiculos',
  'cci_clientes', 'clientes_loja_dep', 'clientes_lava', 'clientes_mec',
  'hospedes_resort', 'clientes_est', 'clientes_ff', 'alunos_acad', 'clientes_posto', 'tutores_pet', 'clientes_sorv', 'clientes_borr', 'clientes_sac', 'clientes_barb', 'clientes_salao'];
const FORNECEDOR_COLECOES = ['fornecedores_loja', 'fornecedores_mec', 'fornecedores_pet', 'fornecedores_sorv', 'fornecedores_borr', 'fornecedores_sac', 'fornecedores_barb', 'fornecedores_salao'];
const PRODUTO_COLECOES = ['produtos_grade', 'pecas_mec', 'insumos_lava',
  'insumos_ff', 'cardapio_ff', 'produtos_conveniencia_posto', 'produtos_pet', 'cardapio_sorv', 'insumos_sorv', 'pneus_borr', 'produtos_sac', 'produtos_barb', 'produtos_salao'];
const LEAD_COLECOES = ['leads_resort', 'leads_est', 'leads_ff', 'leads_testdrive', 'leads_acad', 'leads_posto', 'leads_pet', 'leads_sorv', 'leads_borr', 'leads_sac', 'leads_barb', 'leads_salao'];
// Colecao do segmento -> conta generica (Financeiro). valor/vencimento
// so dos campos ja validados pela rota do segmento.
const CONTA_RECEBER = {
  crediario_loja: { valor: ['saldo_aberto', 'total', 'valor_compra'], vencimento: ['proximo_vencimento', 'primeiro_vencimento', 'vencimento'], rotulo: 'Crediário/cartão da loja' },
  mensalidades_est: { valor: ['valor'], vencimento: ['vencimento'], rotulo: 'Mensalidade de estacionamento' },
  assinaturas_lava: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proximo_vencimento'], rotulo: 'Assinatura lava car' },
  assinaturas_mec: { valor: ['valor_mensal', 'valor'], vencimento: ['vencimento', 'proximo_vencimento'], rotulo: 'Plano/assinatura mecânica' },
  contratos_locacao_veiculo: { valor: ['valor_total', 'valor'], vencimento: ['vencimento', 'fim', 'devolucao_prevista'], rotulo: 'Contrato de locação de veículo' },
  multas_veiculo: { valor: ['valor'], vencimento: ['vencimento'], rotulo: 'Multa de veículo (repasse ao locatário)' },
  mensalidades_acad: { valor: ['valor'], vencimento: ['vencimento'], rotulo: 'Mensalidade academia' },
  faturamentos_posto: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Faturamento mensal do posto (frota/cliente)' },
  assinaturas_pet: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_entrega'], rotulo: 'Assinatura de ração petshop' },
  assinaturas_sorv: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_entrega'], rotulo: 'Clube/assinatura sorveteria' },
  encomendas_sorv: { valor: ['saldo_aberto'], vencimento: ['vencimento', 'data_entrega'], rotulo: 'Saldo de encomenda sorveteria (festa)' },
  assinaturas_borr: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_entrega'], rotulo: 'Assinatura/plano de frota borracharia' },
  assinaturas_sac: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_entrega'], rotulo: 'Cesta/assinatura semanal sacolao' },
  encomendas_sac: { valor: ['saldo_aberto'], vencimento: ['vencimento', 'data_entrega'], rotulo: 'Saldo de encomenda sacolao (restaurante)' },
  assinaturas_barb: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_cobranca'], rotulo: 'Assinatura mensal barbearia' },
  assinaturas_salao: { valor: ['valor_mensal'], vencimento: ['vencimento', 'proxima_cobranca'], rotulo: 'Assinatura/clube mensal salao de beleza' },
  pacotes_salao: { valor: ['valor_total'], vencimento: ['vencimento', 'validade'], rotulo: 'Pacote/combo salao de beleza (ex.: dia da noiva)' }
};
const CONTA_PAGAR = {
  compras_loja: { valor: ['valor_total'], vencimento: ['vencimento', 'previsao_entrega'], rotulo: 'Compra loja de departamentos' },
  compras_mec: { valor: ['valor_total'], vencimento: ['vencimento', 'previsao_entrega'], rotulo: 'Compra de peças mecânica' },
  compras_pet: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra petshop (ração/acessórios)' },
  compras_sorv: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra sorveteria (insumos/sabores)' },
  compras_borr: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra borracharia (pneus)' },
  compras_sac: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra sacolao (CEASA/hortifruti)' },
  compras_barb: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra barbearia (produtos)' },
  compras_salao: { valor: ['valor_total'], vencimento: ['vencimento'], rotulo: 'Compra salao de beleza (produtos)' }
};
const COMISSAO_COLECOES = ['comissoes_lava', 'comissoes_mec', 'comissoes_resort',
  'comissoes_est', 'comissoes_ff', 'comissoes_motel', 'metas_comissoes', 'cci_comissoes', 'comissoes_acad', 'comissoes_posto', 'comissoes_pet', 'comissoes_sorv', 'comissoes_borr', 'comissoes_sac', 'comissoes_barb', 'comissoes_salao'];
const VENDA_COLECOES = ['vendas_loja', 'vendas_lava', 'vendas_mec', 'vendas_resort',
  'vendas_est', 'vendas_ff', 'vendas_motel', 'vendas_veiculo', 'vendas_acad', 'vendas_posto', 'vendas_pet', 'vendas_sorv', 'pedidos_sorv', 'vendas_borr', 'ordens_borr', 'vendas_sac', 'pedidos_sac', 'vendas_barb', 'agenda_barb', 'vendas_salao', 'agenda_salao'];

function txt(v) { return String(v == null ? '' : v).trim(); }
function norm(v) {
  return txt(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}
function digitos(v) { return txt(v).replace(/\D/g, ''); }
function num(v) {
  if (v === null || v === undefined || txt(v) === '') return null;
  const n = Number(txt(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
function arred(v) { return Math.round(v * 100) / 100; }
function dataISO(v) { return /^\d{4}-\d{2}-\d{2}$/.test(txt(v).slice(0, 10)) ? txt(v).slice(0, 10) : ''; }
function cancelado(r) {
  return ['cancelada', 'cancelado', 'quitado', 'quitada', 'pago', 'paga', 'recebido', 'recebida']
    .includes(norm(r && r.status));
}
function primeiroValor(r, campos) {
  for (const c of campos) { const v = num(r[c]); if (v !== null) return v; }
  return null;
}
function primeiraData(r, campos) {
  for (const c of campos) { const d = dataISO(r[c]); if (d) return d; }
  return '';
}
function nomeClienteSegmento(dados, registro) {
  if (txt(registro.cliente)) return txt(registro.cliente);
  if (txt(registro.cliente_nome)) return txt(registro.cliente_nome);
  for (const col of CLIENTE_COLECOES.concat(['clientes_motel'])) {
    const cAluno = (dados[col] || []).find(x => String(x.id) === txt(registro.aluno_id));
    if (cAluno) return txt(cAluno.nome || cAluno.apelido);
    const c = (dados[col] || []).find(x => String(x.id) === txt(registro.cliente_id));
    if (c) return txt(c.nome || c.apelido);
    const cTutor = (dados[col] || []).find(x => String(x.id) === txt(registro.tutor_id));
    if (cTutor) return txt(cTutor.nome || cTutor.apelido);
  }
  return '';
}

function integrarSalvar(contexto, empresaId, segmento, colecao, registro, dados) {
  const notas = [];
  const tabelas = new Set();
  try {
    const db = contexto.obterDB() || {};
    const daEmpresa = lista => (typeof contexto.daEmpresa === 'function'
      ? contexto.daEmpresa(empresaId, lista || []) : (lista || []));
    const novoId = col => (typeof contexto.nextId === 'function' ? contexto.nextId(col)
      : (db[col] || []).reduce((m, r) => Math.max(m, Number(r && r.id) || 0), 0) + 1);
    const agora = () => (typeof contexto.agora === 'function' ? contexto.agora() : new Date().toISOString());

    // ---- Cliente generico (fonte compartilhada) ----
    if (CLIENTE_COLECOES.includes(colecao)) {
      db.clientes = db.clientes || [];
      const comuns = daEmpresa(db.clientes).filter(c => String(c.origem || '') !== 'sem_conta_credito');
      const doc = digitos(registro.documento || registro.cpf_cnpj || registro.cpf || registro.cnpj);
      const email = txt(registro.email).toLowerCase();
      const tel = digitos(registro.telefone || registro.whatsapp || registro.celular);
      let generico = null;
      if (txt(registro.cliente_generico_id)) {
        generico = comuns.find(c => String(c.id) === txt(registro.cliente_generico_id)) || null;
        if (!generico) notas.push('cliente genérico nº ' + txt(registro.cliente_generico_id) +
          ' não encontrado nesta empresa — vínculo não feito, confira em Clientes');
      }
      if (!generico && doc.length >= 11) {
        generico = comuns.find(c => [c.cpf_cnpj, c.cpf, c.cnpj, c.documento]
          .some(v => digitos(v) === doc)) || null;
      }
      if (!generico && email) generico = comuns.find(c => txt(c.email).toLowerCase() === email) || null;
      if (!generico && tel.length >= 10) {
        generico = comuns.find(c => [c.telefone, c.whatsapp, c.celular]
          .some(v => digitos(v) === tel)) || null;
      }
      if (!generico && txt(registro.nome) && (doc.length >= 11 || email || tel.length >= 10)) {
        generico = {
          id: novoId('clientes'), empresa_id: Number(empresaId), nome: txt(registro.nome).slice(0, 160),
          cpf_cnpj: doc || '', telefone: txt(registro.telefone || registro.whatsapp || registro.celular),
          email, endereco: txt(registro.endereco), ativo: true,
          origem: 'segmento_' + segmento, segmento_origem: segmento,
          referencia_segmento: colecao + ':' + txt(registro.id), criado_em: agora()
        };
        db.clientes.push(generico);
        tabelas.add('clientes');
        notas.push('cliente criado também no cadastro genérico (Clientes nº ' + generico.id +
          '), mesma fonte p/ PDV/CRM/financeiro');
      }
      if (generico) {
        // Generico e a fonte: preenche so o que falta nos dois lados,
        // nunca sobrescreve dado ja cadastrado.
        let mudou = false;
        const preencher = (obj, campo, valor) => {
          if (valor && !txt(obj[campo])) { obj[campo] = valor; mudou = true; }
        };
        preencher(generico, 'cpf_cnpj', doc);
        preencher(generico, 'telefone', txt(registro.telefone || registro.whatsapp || registro.celular));
        preencher(generico, 'email', email);
        preencher(generico, 'endereco', txt(registro.endereco));
        if (mudou) tabelas.add('clientes');
        if (!txt(registro.nome)) registro.nome = generico.nome || '';
        if (!doc && digitos(generico.cpf_cnpj)) registro.documento = generico.cpf_cnpj;
        registro.cliente_generico_id = String(generico.id);
        notas.push('vinculado ao cliente genérico nº ' + generico.id + ' (Clientes/PDV/CRM), sem duplicar cadastro');
      } else if (!txt(registro.cliente_generico_id)) {
        registro.integracao_cliente = 'sem documento/contato informado — não vinculado ao cadastro genérico';
        notas.push('sem documento/contato: não vinculado ao Clientes genérico (nada inventado); informe CPF/CNPJ, telefone ou e-mail p/ vincular');
      }
    }
    if (colecao === 'clientes_motel') {
      registro.integracao_cliente = 'cliente discreto do motel: fora do cadastro genérico por discrição';
      notas.push('cliente discreto: fora do cadastro genérico/CRM por discrição (só no motel)');
    }

    // ---- Fornecedor generico ----
    if (FORNECEDOR_COLECOES.includes(colecao) && txt(registro.nome)) {
      db.fornecedores = db.fornecedores || [];
      const lista = daEmpresa(db.fornecedores);
      const doc = digitos(registro.documento || registro.cpf_cnpj || registro.cnpj);
      let generico = txt(registro.fornecedor_generico_id)
        ? lista.find(f => String(f.id) === txt(registro.fornecedor_generico_id)) : null;
      if (!generico && doc.length >= 11) {
        generico = lista.find(f => [f.cpf_cnpj, f.cnpj, f.documento].some(v => digitos(v) === doc)) || null;
      }
      if (!generico) generico = lista.find(f => norm(f.nome) === norm(registro.nome)) || null;
      if (!generico) {
        generico = {
          id: novoId('fornecedores'), empresa_id: Number(empresaId),
          nome: txt(registro.nome).slice(0, 160), cpf_cnpj: doc || '',
          telefone: txt(registro.telefone || registro.whatsapp), email: txt(registro.email).toLowerCase(),
          ativo: true, origem: 'segmento_' + segmento, criado_em: agora()
        };
        db.fornecedores.push(generico);
        tabelas.add('fornecedores');
      }
      registro.fornecedor_generico_id = String(generico.id);
      notas.push('vinculado ao fornecedor genérico nº ' + generico.id + ' (Fornecedores/Compras), sem duplicar');
    }

    // ---- Produto generico (catalogo compartilhado; saldo operacional
    // continua na colecao do segmento — estoque generico e por unidade
    // e baixa no PDV, sem duplicar saldo) ----
    if (PRODUTO_COLECOES.includes(colecao) && txt(registro.nome)) {
      db.produtos = db.produtos || [];
      const lista = daEmpresa(db.produtos);
      const sku = txt(registro.sku || registro.codigo);
      const nomeGenerico = colecao === 'produtos_grade'
        ? [registro.nome, registro.tamanho, registro.cor, registro.variacao].map(txt).filter(Boolean).join(' · ')
        : txt(registro.nome);
      let generico = txt(registro.produto_generico_id)
        ? lista.find(p => String(p.id) === txt(registro.produto_generico_id)) : null;
      if (!generico && sku) generico = lista.find(p => norm(p.sku) === norm(sku)) || null;
      if (!generico) {
        generico = lista.find(p => norm(p.nome) === norm(nomeGenerico) &&
          String(p.segmento_origem || '') === segmento) || null;
      }
      const preco = primeiroValor(registro, ['preco_venda', 'preco']);
      const custo = num(registro.custo);
      if (!generico) {
        generico = {
          id: novoId('produtos'), empresa_id: Number(empresaId),
          nome: nomeGenerico.slice(0, 160), sku: sku || ('SEG-' + segmento.toUpperCase().slice(0, 6) + '-' + txt(registro.id).slice(-8)),
          categoria: txt(registro.categoria) || ('Segmento ' + segmento),
          preco: preco !== null ? arred(preco) : 0, custo: custo !== null ? arred(custo) : 0,
          estoque: 0, unidade: txt(registro.unidade) || 'unidade', ativo: true,
          segmento_origem: segmento, referencia_segmento: colecao + ':' + txt(registro.id),
          criado_em: agora()
        };
        db.produtos.push(generico);
        tabelas.add('produtos');
      } else {
        let mudou = false;
        if (preco !== null && !(Number(generico.preco) > 0)) { generico.preco = arred(preco); mudou = true; }
        if (custo !== null && !(Number(generico.custo) > 0)) { generico.custo = arred(custo); mudou = true; }
        if (mudou) tabelas.add('produtos');
      }
      registro.produto_generico_id = String(generico.id);
      notas.push('vinculado ao produto genérico nº ' + generico.id +
        ' (Produtos/PDV/site); saldo operacional segue no segmento, sem duplicar estoque');
    }

    // ---- Financeiro: conta RECEBER/PAGAR idempotente ----
    const contaDe = (tipo, valor, vencimento, descricao, pessoa) => {
      if (valor === null || !(valor > 0)) return null;
      db.contas = db.contas || [];
      const origem = 'segmento_' + segmento + '_' + colecao;
      const referencia = txt(registro.id);
      let conta = daEmpresa(db.contas).find(c => c.origem === origem &&
        String(c.referencia || '') === referencia);
      if (conta && ['RECEBIDO', 'PAGO'].includes(txt(conta.status).toUpperCase())) {
        registro.conta_id = String(conta.id);
        notas.push('conta nº ' + conta.id + ' já ' + txt(conta.status).toLowerCase() +
          ' no Financeiro — não alterada nem duplicada');
        return conta;
      }
      if (!conta) {
        conta = {
          id: novoId('contas'), empresa_id: Number(empresaId), tipo, status: 'ABERTO',
          valor: arred(valor), vencimento: vencimento || dataISO(agora()),
          descricao: descricao.slice(0, 240), pessoa: txt(pessoa).slice(0, 120),
          cliente_nome: tipo === 'RECEBER' ? txt(pessoa).slice(0, 120) : '',
          categoria: 'Segmento ' + segmento, origem, referencia,
          forma_pagamento: tipo === 'RECEBER' ? 'A_RECEBER' : 'A_PAGAR', criado_em: agora()
        };
        db.contas.push(conta);
      } else {
        conta.valor = arred(valor);
        if (vencimento) conta.vencimento = vencimento;
        conta.descricao = descricao.slice(0, 240);
        if (txt(pessoa)) { conta.pessoa = txt(pessoa).slice(0, 120); }
        conta.status = cancelado(registro) ? 'CANCELADO' : 'ABERTO';
      }
      if (cancelado(registro) && conta.status === 'ABERTO') conta.status = 'CANCELADO';
      tabelas.add('contas');
      registro.conta_id = String(conta.id);
      notas.push((tipo === 'RECEBER' ? 'conta a receber' : 'conta a pagar') + ' nº ' + conta.id +
        ' no Financeiro (' + conta.status.toLowerCase() + ', R$ ' + arred(valor).toFixed(2) +
        (conta.vencimento ? ', vence ' + conta.vencimento : '') +
        ') — Financeiro emite, Caixa autentica no recebimento/pagamento');
      return conta;
    };

    if (CONTA_RECEBER[colecao]) {
      const cfg = CONTA_RECEBER[colecao];
      contaDe('RECEBER', primeiroValor(registro, cfg.valor), primeiraData(registro, cfg.vencimento),
        cfg.rotulo + ' — ' + (nomeClienteSegmento(dados, registro) || txt(registro.plano) || txt(registro.descricao)),
        nomeClienteSegmento(dados, registro));
    }
    if (CONTA_PAGAR[colecao]) {
      const cfg = CONTA_PAGAR[colecao];
      let fornecedor = txt(registro.fornecedor);
      if (!fornecedor && txt(registro.fornecedor_id)) {
        for (const col of FORNECEDOR_COLECOES) {
          const f = (dados[col] || []).find(x => String(x.id) === txt(registro.fornecedor_id));
          if (f) { fornecedor = txt(f.nome); if (f.fornecedor_generico_id) registro.fornecedor_generico_id = String(f.fornecedor_generico_id); }
        }
      }
      contaDe('PAGAR', primeiroValor(registro, cfg.valor), primeiraData(registro, cfg.vencimento),
        cfg.rotulo + ' — ' + (fornecedor || txt(registro.peca) || txt(registro.sku)), fornecedor);
    }
    if (COMISSAO_COLECOES.includes(colecao)) {
      const responsavel = txt(registro.responsavel || registro.lavador || registro.mecanico ||
        registro.vendedor || registro.funcionario || registro.nome);
      // Funcionario generico e a fonte: vincula se existir, nao cria.
      if (responsavel) {
        const funcs = daEmpresa(db.funcionarios || []);
        const f = funcs.find(x => norm(x.nome) === norm(responsavel) ||
          norm(x.matricula) === norm(responsavel));
        if (f) {
          registro.funcionario_id = String(f.id);
          notas.push('responsável vinculado ao funcionário genérico nº ' + f.id + ' (' + txt(f.nome) + ')');
        } else {
          notas.push('responsável "' + responsavel + '" sem funcionário genérico com esse nome/matrícula — comissão fica no Financeiro, folha só com funcionário cadastrado');
        }
      }
      const venc = dataISO(registro.vencimento) ||
        (/^\d{4}-\d{2}$/.test(txt(registro.periodo)) ? txt(registro.periodo) + '-28' : '');
      contaDe('PAGAR', num(registro.valor_comissao), venc,
        'Comissão ' + segmento + ' — ' + responsavel +
        (txt(registro.periodo) ? ' (' + txt(registro.periodo) + ')' : ''), responsavel);
    }
    if (VENDA_COLECOES.includes(colecao)) {
      const aPrazo = ['crediario', 'fiado', 'a prazo', 'prazo', 'boleto', 'carne']
        .some(t => norm(registro.forma_pagamento || registro.pagamento).includes(norm(t))) ||
        ['a receber', 'pendente'].includes(norm(registro.status_pagamento || registro.pagamento_status));
      if (txt(registro.venda_pdv_id)) {
        // Venda ja no PDV/caixa generico: cancela conta aberta da venda
        // do segmento p/ nao duplicar recebimento.
        db.contas = db.contas || [];
        const conta = daEmpresa(db.contas).find(c =>
          c.origem === 'segmento_' + segmento + '_' + colecao &&
          String(c.referencia || '') === txt(registro.id) &&
          txt(c.status).toUpperCase() === 'ABERTO');
        if (conta) {
          conta.status = 'CANCELADO';
          tabelas.add('contas');
          notas.push('conta a receber nº ' + conta.id + ' cancelada: venda vinculada ao PDV ' +
            txt(registro.venda_pdv_id) + ', recebimento é o do caixa existente');
        }
        registro.integracao_venda = 'vinculada à venda do PDV ' + txt(registro.venda_pdv_id);
      } else if (aPrazo) {
        contaDe('RECEBER', num(registro.valor_total),
          primeiraData(registro, ['vencimento', 'data_vencimento']),
          'Venda a prazo ' + segmento + ' — ' + (nomeClienteSegmento(dados, registro) || txt(registro.descricao)),
          nomeClienteSegmento(dados, registro));
      } else {
        registro.integracao_venda = 'sem vínculo com o PDV — finalizar no PDV/caixa existente e informar o nº';
      }
    }

    if (colecao === 'professores_acad' && txt(registro.nome)) {
      const funcs = daEmpresa(db.funcionarios || []);
      const f = funcs.find(x => norm(x.nome) === norm(registro.nome) ||
        (txt(registro.matricula_funcionario) && norm(x.matricula) === norm(registro.matricula_funcionario)));
      if (f) {
        registro.funcionario_id = String(f.id);
        notas.push('professor vinculado ao funcionário genérico nº ' + f.id + ' (RH/folha/ponto), sem duplicar');
      } else {
        notas.push('professor sem funcionário genérico com esse nome/matrícula — cadastre em Funcionários p/ folha/ponto');
      }
    }

    // ---- Lead do site -> CRM generico ----
    if (LEAD_COLECOES.includes(colecao) && txt(registro.nome) &&
        (txt(registro.telefone) || txt(registro.email))) {
      db.crm_contatos = db.crm_contatos || [];
      const origem = 'segmento_' + segmento + '_' + colecao;
      let contato = daEmpresa(db.crm_contatos).find(c => c.origem === origem &&
        String(c.referencia || '') === txt(registro.id));
      if (!contato) {
        contato = {
          id: novoId('crm_contatos'), empresa_id: Number(empresaId),
          nome: txt(registro.nome).slice(0, 160), telefone: txt(registro.telefone),
          email: txt(registro.email).toLowerCase(), status: 'pendente', data: agora(),
          origem, referencia: txt(registro.id),
          assunto: 'Lead do site (' + segmento + ')' +
            (txt(registro.interesse || registro.itens_desejados || registro.mensagem || registro.veiculo)
              ? ': ' + txt(registro.interesse || registro.itens_desejados || registro.mensagem || registro.veiculo).slice(0, 200) : ''),
          consentimento_lgpd: true, criado_em: agora()
        };
        db.crm_contatos.push(contato);
        tabelas.add('crm_contatos');
      }
      registro.crm_contato_id = String(contato.id);
      notas.push('lead também no CRM genérico (contato nº ' + contato.id + '), sem duplicar');
    }
    if (colecao === 'leads_motel') {
      notas.push('lead discreto do motel: fora do CRM genérico por discrição');
    }
  } catch (e) {
    notas.push('integração com módulos genéricos falhou (' + txt(e && e.message).slice(0, 120) +
      ') — registro do segmento salvo, conferir vínculo');
  }
  if (tabelas.size && typeof contexto.saveDB === 'function') {
    try { contexto.saveDB(Array.from(tabelas)); } catch (e) { /* persistencia do servidor */ }
  }
  if (notas.length) {
    registro.integracao = notas.join('; ');
    if (txt(registro.resultado)) registro.resultado = txt(registro.resultado) + ' Integração: ' + registro.integracao + '.';
  }
  return notas;
}

// Exclusao com integridade referencial: registro usado por outra
// colecao do segmento, ou com conta ja recebida/paga, nao apaga —
// orfao quebra operacao. Conta aberta e cancelada junto.
function erroExcluirReferencial(contexto, empresaId, segmento, colecao, id, dados) {
  const usos = [];
  for (const [col, lista] of Object.entries(dados || {})) {
    if (!Array.isArray(lista)) continue;
    for (const r of lista) {
      if (col === colecao && String(r.id) === txt(id)) continue;
      for (const [campo, valor] of Object.entries(r || {})) {
        if (campo.endsWith('_id') && campo !== 'cliente_generico_id' &&
            campo !== 'produto_generico_id' && campo !== 'fornecedor_generico_id' &&
            txt(valor) === txt(id) && txt(id)) {
          usos.push(col + ' (' + campo + ')');
          break;
        }
      }
    }
  }
  if (usos.length) {
    return 'Registro em uso por ' + Array.from(new Set(usos)).join(', ') +
      ' — excluir deixaria dado órfão. Cancele/arquive o registro ou exclua antes quem usa.';
  }
  try {
    const db = contexto.obterDB() || {};
    const contas = (typeof contexto.daEmpresa === 'function'
      ? contexto.daEmpresa(empresaId, db.contas || []) : (db.contas || []));
    const conta = contas.find(c => c.origem === 'segmento_' + segmento + '_' + colecao &&
      String(c.referencia || '') === txt(id));
    if (conta && ['RECEBIDO', 'PAGO'].includes(txt(conta.status).toUpperCase())) {
      return 'Registro com conta nº ' + conta.id + ' já ' + txt(conta.status).toLowerCase() +
        ' no Financeiro — não pode excluir; estorne/cancele no Financeiro antes.';
    }
    if (conta && txt(conta.status).toUpperCase() === 'ABERTO') {
      conta.status = 'CANCELADO';
      if (typeof contexto.saveDB === 'function') contexto.saveDB(['contas']);
    }
  } catch (e) { /* sem conta generica, exclusao segue a regra do segmento */ }
  return null;
}

module.exports = { integrarSalvar, erroExcluirReferencial,
  CLIENTE_COLECOES, FORNECEDOR_COLECOES, PRODUTO_COLECOES, LEAD_COLECOES };
