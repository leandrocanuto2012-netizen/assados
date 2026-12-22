'use strict';
/**
 * Autopeças pronto para venda (item 2 do roteiro): aplicação veicular,
 * código do fabricante/equivalentes, busca de balcão, garantia liberada
 * para o segmento e OS de mecânica — sem afrouxar os outros segmentos.
 * Executar: node --test testes/autopecas-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-autopecas-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const MATRICULA = 'TST-AUTO-ADM';
const SENHA = 'teste-auto-123';

let child = null;
let base = '';
let porta = 0;
let logs = '';
let token = '';
let unidadeId = null;

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dia = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

async function subir() {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou ao iniciar:\n' + logs);
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch { /* subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor não subiu em 20s:\n' + logs);
}

async function parar() {
  if (!child) return;
  const atual = child; child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { atual.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function api(caminho, { method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function venderEAutenticar(itens) {
  const venda = await api('/api/venda/criar', {
    method: 'POST',
    body: { unidade_id: unidadeId, cliente_nome: 'Balcão', forma_pagamento: 'DINHEIRO', itens }
  });
  assert.equal(venda.json.sucesso, true, 'venda/criar: ' + JSON.stringify(venda.json));
  const auth = await api('/api/caixa/autenticar-pedido', {
    method: 'POST',
    body: { pedido_id: venda.json.pedido_id, matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(auth.json.sucesso, true, 'autenticar: ' + JSON.stringify(auth.json));
  return auth.json.venda_id;
}

// Estornar/aprovar são ações importantes: pedem senha_usuario de quem faz.
async function estornarEAutenticar(vendaId) {
  const est = await api('/api/venda/estornar', {
    method: 'POST',
    body: { venda_id: vendaId, unidade_id: unidadeId, motivo: 'teste', senha_usuario: SENHA }
  });
  assert.equal(est.json.sucesso, true, 'estornar: ' + JSON.stringify(est.json));
  const auth = await api('/api/caixa/autenticar-pedido', {
    method: 'POST',
    body: { pedido_id: est.json.pedido_id, matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(auth.json.sucesso, true, 'autenticar estorno: ' + JSON.stringify(auth.json));
}

async function estoqueGeral(produtoId) {
  const r = await api('/api/wms/estoque');
  return (r.json.estoque || [])
    .filter(e => String(e.produto_id) === String(produtoId))
    .reduce((s, e) => s + Number(e.qty || 0), 0);
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('autopeças: aplicação, busca, venda com garantia e OS; outros segmentos recusam', async () => {
  await subir();
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Auto Pecas Teste', nome_adm: 'Adm Teste', email: 'adm@exemplo.com', matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro: ' + JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: MATRICULA, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  token = login.json.token;
  assert.ok(token);
  unidadeId = Number((login.json.unidade && login.json.unidade.id) || (login.json.usuario && login.json.usuario.unidade_id));
  assert.ok(unidadeId > 1);

  const tes = await api('/api/tesouraria/abrir', { method: 'POST', body: { unidade_id: unidadeId } });
  assert.equal(tes.json.sucesso, true, JSON.stringify(tes.json));
  const cx = await api('/api/caixa/abrir', { method: 'POST', body: { unidade_id: unidadeId, fundo_inicial: 100 } });
  assert.equal(cx.json.sucesso, true, JSON.stringify(cx.json));

  // Sem segmento autopeças publicado: aplicação e busca recusam (400).
  const prod = await api('/api/produtos/salvar', {
    method: 'POST',
    body: { nome: 'Filtro de Oleo Teste', sku: 'TST-AUTO-1', categoria: 'Filtros', preco_venda: 45, custo: 20 }
  });
  assert.equal(prod.json.sucesso, true, JSON.stringify(prod.json));
  const produtoId = prod.json.id;
  const semSeg = await api(`/api/produtos/${produtoId}/aplicacao`, { method: 'POST', body: { aplicacoes: [{ modelo: 'Gol' }] } });
  assert.equal(semSeg.status, 400, JSON.stringify(semSeg.json));
  const buscaSemSeg = await api('/api/autopecas/busca?q=gol');
  assert.equal(buscaSemSeg.status, 400, JSON.stringify(buscaSemSeg.json));
  const garantiaSemSeg = await api('/api/garantias');
  assert.equal(garantiaSemSeg.status, 400, 'garantia continua recusando fora de eletrônicos/autopeças');

  const seg = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'autopecas' } });
  assert.equal(seg.json.empresa_segmento, 'autopecas', JSON.stringify(seg.json));

  // Validações da aplicação.
  const anoRuim = await api(`/api/produtos/${produtoId}/aplicacao`, {
    method: 'POST', body: { aplicacoes: [{ modelo: 'Gol', ano_inicio: 2022, ano_fim: 2016 }] }
  });
  assert.equal(anoRuim.status, 400, JSON.stringify(anoRuim.json));
  const semModelo = await api(`/api/produtos/${produtoId}/aplicacao`, {
    method: 'POST', body: { aplicacoes: [{ montadora: 'Volkswagen' }] }
  });
  assert.equal(semModelo.status, 400, JSON.stringify(semModelo.json));

  const aplicacao = await api(`/api/produtos/${produtoId}/aplicacao`, {
    method: 'POST',
    body: {
      fabricante: 'Bosch', codigo_fabricante: 'F000TE1450',
      codigos_alternativos: 'OC90, W712/52, oc90',
      aplicacoes: [
        { montadora: 'Volkswagen', modelo: 'Gol', ano_inicio: 2016, ano_fim: 2022, motor: '1.0 MPI' },
        { montadora: 'Volkswagen', modelo: 'Fox', ano_inicio: 2015, ano_fim: 2021, motor: '1.6' }
      ]
    }
  });
  assert.equal(aplicacao.json.sucesso, true, JSON.stringify(aplicacao.json));
  assert.deepEqual(aplicacao.json.aplicacao.codigos_alternativos, ['OC90', 'W712/52'], 'equivalente duplicado (caixa) removido');
  assert.match(aplicacao.json.resumo, /Volkswagen Gol 2016-2022 1\.0 MPI/);

  // Código do fabricante duplicado (mesmo fabricante) em outra peça: 409.
  const prod2 = await api('/api/produtos/salvar', {
    method: 'POST', body: { nome: 'Filtro Clone Teste', sku: 'TST-AUTO-2', categoria: 'Filtros', preco_venda: 40, custo: 18 }
  });
  const dup = await api(`/api/produtos/${prod2.json.id}/aplicacao`, {
    method: 'POST', body: { fabricante: 'bosch', codigo_fabricante: 'f000-te1450', aplicacoes: [] }
  });
  assert.equal(dup.status, 409, JSON.stringify(dup.json));

  // Estoque para vender: aprova na unidade (cria a linha) + ajuste entrada.
  const aprov = await api(`/api/produtos/${produtoId}/aprovar`, { method: 'POST', body: { decisao: 'APROVAR', matricula: MATRICULA, unidade_id: unidadeId, senha_usuario: SENHA } });
  assert.equal(aprov.json.sucesso, true, JSON.stringify(aprov.json));
  // Entrada pela rota viva (NF + senha); /estoque/ajuste saiu como morta.
  const entrada = await api('/api/producao/estoque/entrada', { method: 'POST', body: { produto_id: produtoId, qtd: 5, estoque_tipo: 'geral', nf_entrada: 'NF-AUTO-1', data_compra: dia(-1), senha_usuario: SENHA } });
  assert.equal(entrada.json.sucesso, true, JSON.stringify(entrada.json));

  // Busca: código equivalente sem pontuação/caixa, aplicação texto livre,
  // filtro modelo+ano+motor e ano fora da faixa.
  for (const caminho of [
    '/api/autopecas/busca?q=oc90',
    '/api/autopecas/busca?q=F000-TE1450',
    '/api/autopecas/busca?q=' + encodeURIComponent('filtro gol 2018'),
    '/api/autopecas/busca?modelo=Gol&ano=2018&motor=1.0',
    '/api/autopecas/busca?q=TST-AUTO-1'
  ]) {
    const r = await api(caminho);
    assert.equal(r.json.sucesso, true, caminho + ': ' + JSON.stringify(r.json));
    assert.ok((r.json.produtos || []).some(p => String(p.id) === String(produtoId)), caminho + ' achou a peça');
    const achada = r.json.produtos.find(p => String(p.id) === String(produtoId));
    assert.equal(achada.estoque, 5, caminho + ' traz estoque');
    assert.match(achada.resumo_aplicacao, /Gol/);
  }
  const foraAno = await api('/api/autopecas/busca?modelo=Gol&ano=2010');
  assert.ok(!(foraAno.json.produtos || []).some(p => String(p.id) === String(produtoId)), 'ano fora da faixa não casa');
  const anoInvalido = await api('/api/autopecas/busca?ano=abc');
  assert.equal(anoInvalido.status, 400);

  // Listagem de produtos traz aplicação no segmento.
  const lista = await api('/api/produtos');
  const naLista = (lista.json.produtos || []).find(p => String(p.id) === String(produtoId));
  assert.ok(naLista && naLista.autopecas && naLista.autopecas.codigo_fabricante === 'F000TE1450', 'listagem com aplicação');

  // Venda + garantia liberada para autopeças.
  const vendaId = await venderEAutenticar([
    { product_id: produtoId, produto_nome: 'Filtro de Oleo Teste', qty: 1, unit_price: 45, total: 45 }
  ]);
  const garantia = await api('/api/garantias', {
    method: 'POST', body: { venda_id: vendaId, produto_id: produtoId, serial: 'LOTE-AUTO-001', meses: 6 }
  });
  assert.equal(garantia.json.sucesso, true, JSON.stringify(garantia.json));
  assert.equal(garantia.json.garantia.status, 'ATIVA');
  const consulta = await api('/api/garantias?busca=LOTE-AUTO-001');
  assert.equal((consulta.json.garantias || []).length, 1, 'consulta de garantia por série/lote');
  const mesesRuim = await api('/api/garantias', {
    method: 'POST', body: { venda_id: vendaId, produto_id: produtoId, serial: 'OUTRA', meses: 61 }
  });
  assert.equal(mesesRuim.status, 400, 'prazo continua 1-60 meses');

  // OS de mecânica com veículo/placa/cliente.
  const os = await api('/api/ordens-servico/criar', {
    method: 'POST',
    body: { tipo: 'mecanica', quantidade: 1, pedido_especial: { observacao: 'Trocar filtro de oleo', veiculo: 'Gol 2018 1.0', placa: 'ABC1D23', cliente: 'Cliente Teste' } }
  });
  assert.equal(os.json.sucesso, true, JSON.stringify(os.json));
  const ordens = await api('/api/ordens-servico');
  const minha = (ordens.json.ordens || []).find(o => o.codigo === os.json.codigo);
  assert.ok(minha && minha.pedido_especial && minha.pedido_especial.veiculo === 'Gol 2018 1.0', 'OS guarda o veículo');

  // Isolamento: empresa 1 não vê a peça nem busca autopeças dela.
  const loginSeed = await api('/api/login', { method: 'POST', body: { nome_empresa: '1', matricula: 'SV-2026-0001', senha: '123' } });
  if (loginSeed.json && loginSeed.json.token) {
    const tokenNovo = token;
    token = loginSeed.json.token;
    const lista1 = await api('/api/produtos');
    assert.ok(!(lista1.json.produtos || []).some(p => String(p.id) === String(produtoId)), 'empresa 1 não vê a peça');
    const busca1 = await api('/api/autopecas/busca?q=oc90');
    assert.ok(busca1.status === 400 || !(busca1.json.produtos || []).some(p => String(p.id) === String(produtoId)), 'busca isolada por empresa');
    token = tokenNovo;
  }

  await parar();
});
