'use strict';
/**
 * Testes unitários do backend de atendimento WhatsApp -> ERP.
 * Executar: node --test testes/atendimento-unit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const atendimento = require('../atendimento');

const RAIZ = path.join(__dirname, '..');

const MATRIZ = { id: 1, matricula: 'SV-2026-0001', nome: 'Administrador', unidade_id: 1, unidade_tipo: 'matriz', role: 'admin' };
const FILIAL = { id: 2, matricula: 'SV-2026-0002', nome: 'Maria', unidade_id: 2, unidade_tipo: 'filial', role: 'operador' };

function criarAmbiente() {
  const db = {
    unidades: [
      { id: 1, nome: 'Matriz - Sede', tipo: 'matriz', e_matriz: true, ativo: true },
      { id: 2, nome: 'Filial - Centro', tipo: 'filial', e_matriz: false, ativo: true }
    ],
    produtos: [
      { id: 1, sku: 'FRA-ASS', nome: 'Frango Assado Inteiro', categoria: 'Assados', preco_venda: 12.9, status: 'ATIVO', unidade_id: 2 },
      { id: 2, sku: 'BOL-CHOC', nome: 'Bolo de Chocolate', categoria: 'Bolos', preco_venda: 4.5, status: 'ATIVO', unidade_id: 2 },
      { id: 3, sku: 'PAO-FRA', nome: 'Pão Francês 1kg', categoria: 'Pães', preco_venda: 45.9, status: 'ATIVO', unidade_id: 2 }
    ],
    clientes: [],
    site_clientes: [],
    site_pedidos: [],
    pedidos_site: [],
    bot_instancias: [],
    bot_config: [],
    bot_regras: [],
    atendimento_conversas: [],
    atendimento_mensagens: [],
    atendimento_registros: [],
    atendimento_historico: []
  };

  const persistidos = [];
  const nextId = (tabela) => {
    const lista = db[tabela] || (db[tabela] = []);
    return lista.reduce((maior, registro) => Math.max(maior, Number(registro.id) || 0), 0) + 1;
  };
  const servico = atendimento.criarServicoAtendimento({
    getDB: () => db,
    persistir: async (tabela, registro, operacao) => { persistidos.push({ tabela, id: registro.id, operacao }); },
    agora: () => '2026-11-28T12:00:00.000Z',
    nextId
  });
  return { db, servico, persistidos };
}

// =====================================================
// Classificador
// =====================================================
test('classificador identifica as cinco categorias de atendimento', () => {
  const casos = [
    ['Quero pedir 2 frangos assados para entrega', 'pedido'],
    ['Gostaria de fazer um pedido: 1 bolo de chocolate', 'pedido'],
    ['Quero encomendar 50 pães para amanhã', 'encomenda'],
    ['Preciso de 3 centos de salgados para uma festa no sábado', 'encomenda'],
    ['Parabéns, o frango estava maravilhoso!', 'elogio'],
    ['Adorei o atendimento, muito bom', 'elogio'],
    ['Sugiro incluir pão integral no cardápio', 'sugestao'],
    ['Seria bom ter entrega no domingo', 'sugestao'],
    ['O pedido atrasou e chegou frio, péssimo', 'reclamacao'],
    ['Não gostei do bolo, estava estragado', 'reclamacao'],
    ['Quero reclamar do atendimento', 'reclamacao']
  ];
  for (const [texto, esperado] of casos) {
    const resultado = atendimento.classificar(texto);
    assert.equal(resultado.categoria, esperado, `Falhou para: ${texto}`);
    assert.ok(resultado.confianca >= 0.65, `Confiança baixa para: ${texto}`);
  }
});

test('classificador não inventa categoria em mensagens neutras/ambíguas', () => {
  for (const texto of ['', 'Bom dia', 'Quanto custa o bolo?', 'Gostaria de saber o preço do pão', 'Obrigado']) {
    const resultado = atendimento.classificar(texto);
    assert.equal(resultado.categoria, 'outro', `Não deveria classificar: ${texto}`);
  }
  const vazia = atendimento.classificar('');
  assert.equal(vazia.motivo, 'mensagem_vazia');
  assert.equal(vazia.confianca, 0);
});

test('negação vence elogio (não gostei = reclamação)', () => {
  const resultado = atendimento.classificar('Não gostei, o bolo estava seco');
  assert.equal(resultado.categoria, 'reclamacao');
  assert.ok(resultado.sinais.includes('negativa'));
});

test('classificador reconhece reclamações naturais de pedido não entregue', () => {
  const casos = [
    'Meu pedido não chegou',
    'Cadê meu pedido?',
    'Não entregaram até agora',
    'Estou esperando o pedido há 2 horas',
    'O pedido veio faltando 2 pães',
    'A encomenda não ficou pronta no horário',
    'O frango estava seco e sem sabor',
    'O bolo veio todo amassado',
    'Fui mal atendido'
  ];
  for (const texto of casos) {
    assert.equal(atendimento.classificar(texto).categoria, 'reclamacao', `Falhou para: ${texto}`);
  }
});

test('classificador reconhece elogio e sugestão em frases naturais', () => {
  const casos = [
    ['Quero elogiar a equipe', 'elogio'],
    ['Parabéns pelo capricho', 'elogio'],
    ['Falta opção de bebida sem açúcar', 'sugestao'],
    ['Vocês deveriam aceitar pix', 'sugestao'],
    ['Seria ótimo ter opção sem lactose', 'sugestao'],
    ['Adorei o pão, mas poderiam ter mais opções', 'sugestao']
  ];
  for (const [texto, esperado] of casos) {
    assert.equal(atendimento.classificar(texto).categoria, esperado, `Falhou para: ${texto}`);
  }
});

// =====================================================
// Extração de dados
// =====================================================
test('extrai telefone, data, valor, endereço e itens', () => {
  const produtos = [
    { id: 3, nome: 'Pão Francês 1kg', preco_venda: 45.9, unidade_id: 2 }
  ];
  const dados = atendimento.extrairDados(
    'Quero encomendar 50 pães para amanhã, entrega em Rua das Flores 100. Telefone (41) 99999-8888, valor R$ 150,00',
    { produtos, base: new Date('2026-11-28T12:00:00Z') }
  );
  assert.equal(dados.telefone, '41999998888');
  assert.equal(dados.telefone_e164, '+5541999998888');
  assert.equal(dados.data_encomenda, '2026-11-29');
  assert.equal(dados.valor_estimado, 150);
  assert.equal(dados.quantidade, 50);
  assert.equal(dados.entrega, true);
  assert.equal(dados.endereco, 'Rua das Flores 100');
  assert.equal(dados.itens.length, 1);
  assert.equal(dados.itens[0].produto_id, 3);
  assert.equal(dados.itens[0].quantidade, 50);
  assert.equal(dados.itens[0].total, 2295);
});

test('extrai data numérica e dia da semana', () => {
  const base = new Date('2026-11-28T12:00:00Z'); // sábado
  assert.equal(atendimento.extrairDataEncomenda('para 05/12', base), '2026-12-05');
  assert.equal(atendimento.extrairDataEncomenda('para 05/12/2027', base), '2027-12-05');
  assert.equal(atendimento.extrairDataEncomenda('para sexta', base), '2026-12-04');
  assert.equal(atendimento.extrairDataEncomenda('sem data', base), null);
});

// =====================================================
// Normalização de payload do provedor
// =====================================================
test('normaliza payload Evolution v2', () => {
  const entrada = atendimento.normalizarPayloadWebhook({
    event: 'messages.upsert',
    instance: 'inst-filial',
    data: {
      key: { remoteJid: '5541999998888@s.whatsapp.net', fromMe: false, id: 'EVO-1' },
      pushName: 'João',
      message: { extendedTextMessage: { text: 'Quero pedir 1 bolo' } }
    }
  });
  assert.equal(entrada.ignorar, false);
  assert.equal(entrada.provedor, 'evolution');
  assert.equal(entrada.external_message_id, 'EVO-1');
  assert.equal(entrada.contato, '5541999998888');
  assert.equal(entrada.mensagem, 'Quero pedir 1 bolo');
  assert.equal(entrada.instancia, 'inst-filial');
});

test('ignora fromMe, grupos e status@broadcast', () => {
  assert.equal(atendimento.normalizarPayloadWebhook({
    event: 'messages.upsert',
    data: { key: { remoteJid: '5541999998888@s.whatsapp.net', fromMe: true, id: 'X' }, message: { conversation: 'oi' } }
  }).motivo, 'from_me');

  assert.equal(atendimento.normalizarPayloadWebhook({
    event: 'messages.upsert',
    data: { key: { remoteJid: '120363000000000000@g.us', fromMe: false, id: 'X' }, message: { conversation: 'oi' } }
  }).motivo, 'grupo_ou_status');

  assert.equal(atendimento.normalizarPayloadWebhook({
    event: 'messages.upsert',
    data: { key: { remoteJid: 'status@broadcast', fromMe: false, id: 'X' }, message: { conversation: 'oi' } }
  }).motivo, 'grupo_ou_status');
});

test('aceita formato legado do ERP e Z-API', () => {
  const legado = atendimento.normalizarPayloadWebhook({ message: 'oi', from: '5541999998888' });
  assert.equal(legado.provedor, 'legado');
  assert.equal(legado.mensagem, 'oi');
  assert.equal(legado.contato, '5541999998888');

  const zapi = atendimento.normalizarPayloadWebhook({ phone: '5541999998888', text: { message: 'quero pedir' } });
  assert.equal(zapi.provedor, 'zapi');
  assert.equal(zapi.mensagem, 'quero pedir');
});

test('resolve unidade por instância (tabela > env > matriz) e nunca por produto', () => {
  const db = {
    unidades: [
      { id: 1, nome: 'Matriz', tipo: 'matriz', e_matriz: true },
      { id: 2, nome: 'Filial', tipo: 'filial' }
    ],
    bot_instancias: [{ instancia: 'inst-filial', unidade_id: 2, ativo: true }],
    bot_config: []
  };
  assert.equal(atendimento.resolverUnidadePorInstancia({ db, instancia: 'inst-filial' }), 2);
  assert.equal(atendimento.resolverUnidadePorInstancia({ db, instancia: 'desconhecida' }), 1);
  assert.equal(atendimento.resolverUnidadePorInstancia({ db, instancia: 'desconhecida', fallback: 2 }), 2);

  const anterior = process.env.WHATSAPP_INSTANCIA_UNIDADE;
  process.env.WHATSAPP_INSTANCIA_UNIDADE = '{"inst-env":2}';
  try {
    const semTabela = { unidades: db.unidades, bot_instancias: [], bot_config: [] };
    assert.equal(atendimento.resolverUnidadePorInstancia({ db: semTabela, instancia: 'inst-env' }), 2);
  } finally {
    if (anterior === undefined) delete process.env.WHATSAPP_INSTANCIA_UNIDADE;
    else process.env.WHATSAPP_INSTANCIA_UNIDADE = anterior;
  }
});

// =====================================================
// Serviço: registro e classificação
// =====================================================
test('registra pedido do WhatsApp com filial, cliente, status, timestamps e histórico', async () => {
  const { db, servico } = criarAmbiente();
  const resultado = await servico.registrarEntrada({
    unidade_id: 2,
    contato: '5541999998888',
    nome_contato: 'João',
    mensagem: 'Quero pedir 2 frangos assados para entrega',
    external_message_id: 'MSG-1'
  });

  assert.equal(resultado.duplicada, false);
  assert.ok(resultado.registro);
  assert.equal(resultado.registro.categoria, 'pedido');
  assert.equal(resultado.registro.status, 'SOLICITADO');
  assert.equal(resultado.registro.unidade_id, 2);
  assert.equal(resultado.registro.cliente_nome, 'João');
  assert.equal(resultado.registro.telefone, '+5541999998888');
  assert.equal(resultado.registro.descricao, 'Quero pedir 2 frangos assados para entrega');
  assert.match(resultado.registro.protocolo, /^ATD-2026-\d{5}$/);
  assert.ok(resultado.registro.criado_em);
  assert.ok(resultado.registro.atualizado_em);
  assert.ok(resultado.registro.classificacao_confianca >= 0.65);

  assert.equal(db.atendimento_conversas.length, 1);
  assert.equal(db.atendimento_mensagens.length, 1);
  assert.equal(db.atendimento_historico.length, 1);
  assert.equal(db.atendimento_historico[0].status_anterior, null);
  assert.equal(db.atendimento_historico[0].status_novo, 'SOLICITADO');

  assert.ok(resultado.pedido);
  assert.equal(resultado.pedido.unidade_id, 2);
  assert.equal(resultado.pedido.origem, 'whatsapp');
  assert.equal(resultado.pedido.status, 'SOLICITADO');
  assert.equal(resultado.pedido.tipo_entrega, 'entrega');
  assert.equal(resultado.pedido.itens.length, 1);
  assert.equal(resultado.pedido.itens[0].nome, 'Frango Assado Inteiro');
  assert.equal(resultado.pedido.total, 25.8);
  assert.equal(resultado.registro.pedido_id, resultado.pedido.id);
  assert.equal(resultado.registro.dados_json.pedido_id, resultado.pedido.id);
  assert.equal(db.site_pedidos.length, 1);
  assert.equal(db.site_clientes.length, 1);
  assert.equal(db.site_clientes[0].unidade_id, 2);
});

test('webhook é idempotente pelo external_message_id', async () => {
  const { db, servico } = criarAmbiente();
  const entrada = {
    unidade_id: 2,
    contato: '5541999998888',
    nome_contato: 'João',
    mensagem: 'Quero pedir 2 frangos assados para entrega',
    external_message_id: 'MSG-DUP'
  };
  const primeira = await servico.registrarEntrada(entrada);
  const segunda = await servico.registrarEntrada(entrada);

  assert.equal(primeira.duplicada, false);
  assert.equal(segunda.duplicada, true);
  assert.equal(segunda.registro.id, primeira.registro.id);
  assert.equal(db.atendimento_mensagens.length, 1);
  assert.equal(db.atendimento_registros.length, 1);
  assert.equal(db.site_pedidos.length, 1);
  assert.equal(db.atendimento_historico.length, 1);
});

test('registra encomenda com data e status próprios', async () => {
  const { db, servico } = criarAmbiente();
  const resultado = await servico.registrarEntrada({
    unidade_id: 2,
    contato: '5541888887777',
    nome_contato: 'Ana',
    mensagem: 'Quero encomendar 50 pães para amanhã, entrega em Rua das Flores 100',
    external_message_id: 'ENC-1'
  });
  assert.equal(resultado.registro.categoria, 'encomenda');
  assert.equal(resultado.registro.status, 'SOLICITADA');
  assert.equal(resultado.registro.data_encomenda, '2026-11-29');
  assert.equal(resultado.pedido.tipo_entrega, 'encomenda');
  assert.equal(resultado.pedido.data_encomenda, '2026-11-29');
  assert.equal(resultado.pedido.endereco, 'Rua das Flores 100');
  assert.equal(db.site_pedidos.length, 1);
});

test('registra elogio, sugestão e reclamação com status inicial correto', async () => {
  const { db, servico } = criarAmbiente();
  const casos = [
    ['Parabéns, o frango estava maravilhoso!', 'elogio', 'REGISTRADO', '5511111111111'],
    ['Sugiro incluir pão integral no cardápio', 'sugestao', 'REGISTRADA', '5522222222222'],
    ['O pedido atrasou e chegou frio, péssimo', 'reclamacao', 'ABERTA', '5533333333333']
  ];
  for (const [mensagem, categoria, status, contato] of casos) {
    const resultado = await servico.registrarEntrada({
      unidade_id: 2,
      contato,
      mensagem,
      external_message_id: 'CAT-' + categoria
    });
    assert.equal(resultado.registro.categoria, categoria);
    assert.equal(resultado.registro.status, status);
  }
  assert.equal(db.atendimento_registros.length, 3);
  assert.equal(db.site_pedidos.length, 0, 'manifestações não devem criar pedido');
});

test('mensagem sem intenção é registrada como conversa, sem registro de categoria', async () => {
  const { db, servico } = criarAmbiente();
  const resultado = await servico.registrarEntrada({
    unidade_id: 2,
    contato: '5541999998888',
    mensagem: 'Bom dia',
    external_message_id: 'NEUTRA-1'
  });
  assert.equal(resultado.registro, null);
  assert.equal(db.atendimento_mensagens.length, 1);
  assert.equal(db.atendimento_registros.length, 0);
});

// =====================================================
// Isolamento filial x matriz
// =====================================================
test('filial vê apenas seus registros; matriz vê todas as unidades', async () => {
  const { servico } = criarAmbiente();
  await servico.registrarEntrada({ unidade_id: 1, contato: '5511333334444', mensagem: 'Sugiro incluir pão integral', external_message_id: 'M-1' });
  await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'Parabéns, adorei o atendimento', external_message_id: 'F-1' });

  const listaFilial = await servico.listar({ usuario: FILIAL });
  assert.equal(listaFilial.total, 1);
  assert.ok(listaFilial.registros.every((r) => r.unidade_id === 2));

  const listaMatriz = await servico.listar({ usuario: MATRIZ });
  assert.equal(listaMatriz.total, 2);
  assert.deepEqual(listaMatriz.unidades_visiveis.map((u) => u.id).sort(), [1, 2]);
});

test('filial não pode filtrar, abrir ou alterar registro de outra unidade', async () => {
  const { servico } = criarAmbiente();
  const matriz = await servico.registrarEntrada({ unidade_id: 1, contato: '5511333334444', mensagem: 'Sugiro incluir pão integral', external_message_id: 'M-2' });
  const filial = await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'O pedido atrasou, péssimo', external_message_id: 'F-2' });

  await assert.rejects(
    () => servico.listar({ usuario: FILIAL, filtros: { unidade_id: 1 } }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );
  await assert.rejects(
    () => servico.obter({ id: matriz.registro.id, usuario: FILIAL }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );
  await assert.rejects(
    () => servico.atualizarStatus({ id: matriz.registro.id, status: 'RESOLVIDA', usuario: FILIAL }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );

  const proprio = await servico.atualizarStatus({ id: filial.registro.id, status: 'RESOLVIDA', usuario: FILIAL, observacao: 'Cliente atendido' });
  assert.equal(proprio.registro.status, 'RESOLVIDA');
  assert.equal(proprio.registro.unidade_id, 2);
});

test('matriz pode abrir e alterar registro de qualquer filial', async () => {
  const { servico } = criarAmbiente();
  const filial = await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'O pedido atrasou, péssimo', external_message_id: 'F-3' });
  const detalhe = await servico.obter({ id: filial.registro.id, usuario: MATRIZ });
  assert.equal(detalhe.registro.unidade_id, 2);
  assert.equal(detalhe.registro.unidade_nome, 'Filial - Centro');

  const atualizado = await servico.atualizarStatus({ id: filial.registro.id, status: 'RESOLVIDA', usuario: MATRIZ });
  assert.equal(atualizado.registro.status, 'RESOLVIDA');
  assert.equal(atualizado.historico.status_anterior, 'ABERTA');
  assert.equal(atualizado.historico.status_novo, 'RESOLVIDA');
});

// =====================================================
// Status / histórico / pedido
// =====================================================
test('atualização de status valida categoria, grava histórico e sincroniza o pedido', async () => {
  const { db, servico } = criarAmbiente();
  const criado = await servico.registrarEntrada({
    unidade_id: 2,
    contato: '5541999998888',
    mensagem: 'Quero pedir 2 frangos assados para entrega',
    external_message_id: 'P-STATUS'
  });

  await assert.rejects(
    () => servico.atualizarStatus({ id: criado.registro.id, status: 'RESOLVIDA', usuario: FILIAL }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 400
  );

  const confirmado = await servico.atualizarStatus({ id: criado.registro.id, status: 'CONFIRMADO', usuario: FILIAL, observacao: 'Pedido confirmado por telefone' });
  assert.equal(confirmado.registro.status, 'CONFIRMADO');
  assert.equal(confirmado.pedido.status, 'CONFIRMADO');
  assert.equal(db.atendimento_historico.length, 2);
  assert.equal(db.atendimento_historico[1].status_anterior, 'SOLICITADO');
  assert.equal(db.atendimento_historico[1].status_novo, 'CONFIRMADO');
  assert.equal(db.atendimento_historico[1].usuario_id, FILIAL.matricula);

  const entregue = await servico.atualizarStatus({ id: criado.registro.id, status: 'ENTREGUE', usuario: MATRIZ });
  assert.equal(entregue.registro.status, 'ENTREGUE');
  assert.equal(entregue.pedido.status, 'ENTREGUE');
  assert.equal(db.atendimento_historico.length, 3);
});

test('histórico manual é append-only e não altera o status', async () => {
  const { db, servico } = criarAmbiente();
  const criado = await servico.registrarEntrada({
    unidade_id: 2,
    contato: '5541999998888',
    mensagem: 'Sugiro incluir pão integral',
    external_message_id: 'H-1'
  });
  const resultado = await servico.adicionarHistorico({
    id: criado.registro.id,
    usuario: FILIAL,
    observacao: 'Sugestão encaminhada ao responsável de produção'
  });
  assert.equal(resultado.registro.status, 'REGISTRADA');
  assert.equal(db.atendimento_historico.length, 2);
  assert.equal(db.atendimento_historico[1].status_anterior, 'REGISTRADA');
  assert.equal(db.atendimento_historico[1].status_novo, 'REGISTRADA');

  await assert.rejects(
    () => servico.adicionarHistorico({ id: criado.registro.id, usuario: FILIAL, observacao: '' }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 400
  );
});

// =====================================================
// Criação manual pelo painel
// =====================================================
test('painel cria registro manual na própria filial e não em outra', async () => {
  const { db, servico } = criarAmbiente();
  const resultado = await servico.registrarManual({
    usuario: FILIAL,
    dados: {
      categoria: 'sugestao',
      descricao: 'Criar combo de almoço',
      cliente_nome: 'Cliente Painel',
      telefone: '41977776666'
    }
  });
  assert.equal(resultado.registro.unidade_id, 2);
  assert.equal(resultado.registro.origem, 'painel');
  assert.equal(resultado.registro.criado_por, FILIAL.matricula);
  assert.equal(resultado.registro.status, 'REGISTRADA');
  assert.equal(db.atendimento_historico.length, 1);

  await assert.rejects(
    () => servico.registrarManual({ usuario: FILIAL, dados: { unidade_id: 1, categoria: 'elogio', descricao: 'Tentativa indevida' } }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );
  await assert.rejects(
    () => servico.registrarManual({ usuario: FILIAL, dados: { categoria: 'invalida', descricao: 'Categoria errada' } }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 400
  );
});

// =====================================================
// Estatísticas / conversas / instâncias
// =====================================================
test('estatísticas respeitam o escopo da filial e da matriz', async () => {
  const { servico } = criarAmbiente();
  await servico.registrarEntrada({ unidade_id: 1, contato: '5511333334444', mensagem: 'Sugiro incluir pão integral', external_message_id: 'S-M' });
  await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'Quero pedir 1 bolo', external_message_id: 'S-F1' });
  await servico.registrarEntrada({ unidade_id: 2, contato: '5541888887777', mensagem: 'O pedido atrasou, péssimo', external_message_id: 'S-F2' });

  const filial = await servico.estatisticas({ usuario: FILIAL });
  assert.equal(filial.total, 2);
  assert.equal(filial.por_categoria.pedido, 1);
  assert.equal(filial.por_categoria.reclamacao, 1);
  assert.equal(filial.por_unidade.length, 1);
  assert.equal(filial.por_unidade[0].unidade_id, 2);

  const matriz = await servico.estatisticas({ usuario: MATRIZ });
  assert.equal(matriz.total, 3);
  assert.equal(matriz.por_unidade.length, 2);
});

test('conversas listam mensagens e registros com escopo', async () => {
  const { servico } = criarAmbiente();
  await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'Bom dia', external_message_id: 'C-1' });
  await servico.registrarEntrada({ unidade_id: 2, contato: '5541999998888', mensagem: 'Quero pedir 1 bolo', external_message_id: 'C-2' });

  const lista = await servico.listarConversas({ usuario: FILIAL });
  assert.equal(lista.total, 1);
  assert.equal(lista.conversas[0].mensagens_count, 2);
  assert.equal(lista.conversas[0].registros_count, 1);

  const detalhe = await servico.obterConversa({ id: lista.conversas[0].id, usuario: FILIAL });
  assert.equal(detalhe.mensagens.length, 2);
  assert.equal(detalhe.registros.length, 1);
});

test('somente a matriz vincula instância do WhatsApp a uma unidade', async () => {
  const { db, servico } = criarAmbiente();
  assert.throws(
    () => servico.listarInstancias({ usuario: FILIAL }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );
  await assert.rejects(
    () => servico.salvarInstancia({ usuario: FILIAL, instancia: 'inst-x', unidade_id: 2 }),
    (erro) => erro.name === 'ErroAtendimento' && erro.status === 403
  );

  const registro = await servico.salvarInstancia({ usuario: MATRIZ, instancia: 'inst-filial', unidade_id: 2 });
  assert.equal(registro.unidade_id, 2);
  assert.equal(db.bot_instancias.length, 1);
  assert.equal(servico.listarInstancias({ usuario: MATRIZ }).length, 1);
});

// =====================================================
// Garantias de escopo do escopo: nenhum envio de WhatsApp
// =====================================================
test('módulo de atendimento não contém nenhuma chamada de envio/HTTP', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'atendimento.js'), 'utf8');
  const proibidos = ['fetch(', 'axios.', "require('axios')", 'http.request(', 'https.request(', 'sendMessage(', 'api.whatsapp.com', 'graph.facebook.com', 'sendText('];
  for (const termo of proibidos) {
    assert.ok(!fonte.includes(termo), `Atendimento não pode conter ${termo}`);
  }
});

test('servidor expõe rotas de atendimento e mantém envio desativado', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  assert.ok(fonte.includes("app.use('/api/atendimento'"), 'Router de atendimento não montado');
  assert.ok(fonte.includes("app.post('/api/bot/webhook'"), 'Webhook ausente');
  assert.ok(fonte.includes('enviado: false'), 'Webhook/chat devem informar enviado: false');
  assert.ok(fonte.includes('WHATSAPP_WEBHOOK_TOKEN'), 'Token do webhook deve ser suportado');
  for (const termo of ['api.whatsapp.com/send', 'graph.facebook.com', '/message/sendText', 'sendText(']) {
    assert.ok(!fonte.includes(termo), `Servidor não pode conter envio WhatsApp: ${termo}`);
  }
  assert.ok(!/api\/seguranca[^\n]*whatsapp/i.test(fonte), 'Pânico/segurança não pode referenciar WhatsApp');
});

test('migração SQL cria as tabelas, RLS, idempotência e unidade em site_pedidos', () => {
  const sql = fs.readFileSync(path.join(RAIZ, 'sql', '06-atendimento-whatsapp.sql'), 'utf8');
  for (const tabela of ['bot_instancias', 'atendimento_conversas', 'atendimento_mensagens', 'atendimento_registros', 'atendimento_historico']) {
    assert.ok(sql.includes('public.' + tabela), `Tabela ausente na migração: ${tabela}`);
  }
  assert.ok(sql.includes('enable row level security'), 'RLS não habilitado');
  assert.ok(sql.includes('ux_atendimento_mensagem_externa'), 'Índice único de idempotência ausente');
  assert.ok(sql.includes("categoria in ('pedido','encomenda','elogio','sugestao','reclamacao')"), 'CHECK de categoria ausente');
  assert.ok(sql.includes('add column if not exists unidade_id'), 'Migração deve adicionar unidade_id em site_pedidos');
  assert.ok(sql.includes('unidade_id bigint not null'), 'Tabelas de atendimento exigem unidade_id');
});

test('módulo de pânico (quando presente) permanece sem WhatsApp', () => {
  const arquivo = path.join(RAIZ, 'seguranca-router.js');
  if (!fs.existsSync(arquivo)) return;
  const fonte = fs.readFileSync(arquivo, 'utf8');
  assert.ok(!/whatsapp|bot_|sendText|enviarMensagem/i.test(fonte), 'Pânico não pode usar WhatsApp');
});
