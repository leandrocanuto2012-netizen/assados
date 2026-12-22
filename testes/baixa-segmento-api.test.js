'use strict';
/**
 * Baixa automática na venda (item 1 do roteiro): grade do vestuário e
 * lotes FEFO da farmácia, em empresa nova (matriz != unidade 1).
 * - Vestuário: sem variação recusa; com variação baixa variação +
 *   estoque geral; estorno devolve os dois.
 * - Farmácia: lote nasce na matriz da empresa (não na unidade 1);
 *   venda consome FEFO pulando vencido; saldo válido insuficiente
 *   recusa citando o vencido; estorno devolve aos lotes.
 * Executar: node --test testes/baixa-segmento-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-baixa-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const MATRICULA = 'TST-BAIXA-ADM';
const SENHA = 'teste-baixa-123';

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

// Estornar é ação importante: pede senha_usuario de quem faz.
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

test('empresa nova: grade baixa na venda e volta no estorno; lote FEFO pula vencido', async () => {
  await subir();
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Loja Teste Baixa', nome_adm: 'Adm Teste', email: 'adm@exemplo.com', matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro: ' + JSON.stringify(cadastro.json));

  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula: MATRICULA, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  token = login.json.token;
  assert.ok(token);
  unidadeId = Number((login.json.unidade && login.json.unidade.id) || (login.json.usuario && login.json.usuario.unidade_id));
  assert.ok(unidadeId > 1, 'matriz da empresa nova não é a unidade 1 (veio ' + unidadeId + ')');

  // Tesouraria + caixa da matriz da empresa nova.
  const tes = await api('/api/tesouraria/abrir', { method: 'POST', body: { unidade_id: unidadeId } });
  assert.equal(tes.json.sucesso, true, 'tesouraria: ' + JSON.stringify(tes.json));
  const cx = await api('/api/caixa/abrir', { method: 'POST', body: { unidade_id: unidadeId, fundo_inicial: 100 } });
  assert.equal(cx.json.sucesso, true, 'caixa: ' + JSON.stringify(cx.json));

  // ===== VESTUÁRIO =====
  const seg1 = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'vestuario' } });
  assert.equal(seg1.json.empresa_segmento, 'vestuario', JSON.stringify(seg1.json));

  const prod = await api('/api/produtos/salvar', {
    method: 'POST',
    body: { nome: 'Camiseta Teste', sku: 'TST-GRADE-1', preco_venda: 50, custo: 20 }
  });
  assert.equal(prod.json.sucesso, true, JSON.stringify(prod.json));
  const produtoId = prod.json.id;

  const grade = await api(`/api/produtos/${produtoId}/grade`, {
    method: 'POST',
    body: { grade: [
      { tamanho: 'P', cor: 'Preto', estoque: 3 },
      { tamanho: 'M', cor: 'Preto', estoque: 5 },
      { tamanho: 'G', cor: 'Azul', estoque: 2 }
    ] }
  });
  assert.equal(grade.json.sucesso, true, JSON.stringify(grade.json));
  assert.equal(grade.json.total_estoque, 10);
  assert.equal(await estoqueGeral(produtoId), 10, 'estoque geral acompanha o total da grade');
  const varM = grade.json.grade.find(v => v.tamanho === 'M');

  // Sem variação: recusa clara, nada baixa.
  const semVar = await api('/api/venda/criar', {
    method: 'POST',
    body: { unidade_id: unidadeId, cliente_nome: 'Balcão', forma_pagamento: 'DINHEIRO',
      itens: [{ product_id: produtoId, produto_nome: 'Camiseta Teste', qty: 1, unit_price: 50, total: 50 }] }
  });
  assert.equal(semVar.status, 400, JSON.stringify(semVar.json));
  assert.match(semVar.json.erro, /Escolha a variação/);

  // Variação sem saldo suficiente: recusa.
  const semSaldo = await api('/api/venda/criar', {
    method: 'POST',
    body: { unidade_id: unidadeId, cliente_nome: 'Balcão', forma_pagamento: 'DINHEIRO',
      itens: [{ product_id: produtoId, produto_nome: 'Camiseta Teste', qty: 6, unit_price: 50, total: 300, variacao_id: varM.id }] }
  });
  assert.equal(semSaldo.status, 400, JSON.stringify(semSaldo.json));
  assert.match(semSaldo.json.erro, /Sem estoque na variação M \/ Preto/);

  // Venda válida de 2 un. do M: variação 5->3, geral 10->8.
  const vendaId = await venderEAutenticar([
    { product_id: produtoId, produto_nome: 'Camiseta Teste', qty: 2, unit_price: 50, total: 100, variacao_id: varM.id }
  ]);
  let g = await api(`/api/produtos/${produtoId}/grade`);
  assert.equal(g.json.grade.find(v => v.tamanho === 'M').estoque, 3, 'variação M baixou');
  assert.equal(g.json.grade.find(v => v.tamanho === 'P').estoque, 3, 'variação P intacta');
  assert.equal(g.json.total_estoque, 8);
  assert.equal(await estoqueGeral(produtoId), 8, 'estoque geral coerente com a grade');

  // Estorno devolve variação e geral.
  await estornarEAutenticar(vendaId);
  g = await api(`/api/produtos/${produtoId}/grade`);
  assert.equal(g.json.grade.find(v => v.tamanho === 'M').estoque, 5, 'estorno devolveu a variação');
  assert.equal(await estoqueGeral(produtoId), 10, 'estorno devolveu o geral');

  // ===== FARMÁCIA =====
  // Segmento definido não muda (nem master): trocar vestuário ->
  // farmácia na mesma empresa é recusado; farmácia entra em conta nova.
  const troca = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'farmacia' } });
  assert.equal(troca.json.segmento_travado, true, JSON.stringify(troca.json));
  assert.equal(troca.json.segmento_atual, 'vestuario');
  const cadastroFarm = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Farmacia Teste Baixa', nome_adm: 'Adm Teste', email: 'adm-farm@exemplo.com', matricula: MATRICULA, senha: SENHA }
  });
  assert.equal(cadastroFarm.json.sucesso, true, 'cadastro farmácia: ' + JSON.stringify(cadastroFarm.json));
  const loginFarm = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastroFarm.json.empresa.id), matricula: MATRICULA, senha: SENHA } });
  assert.equal(loginFarm.status, 200, JSON.stringify(loginFarm.json));
  token = loginFarm.json.token;
  assert.ok(token);
  unidadeId = Number((loginFarm.json.unidade && loginFarm.json.unidade.id) || (loginFarm.json.usuario && loginFarm.json.usuario.unidade_id));
  assert.ok(unidadeId > 1);
  const tesFarm = await api('/api/tesouraria/abrir', { method: 'POST', body: { unidade_id: unidadeId } });
  assert.equal(tesFarm.json.sucesso, true, 'tesouraria farmácia: ' + JSON.stringify(tesFarm.json));
  const cxFarm = await api('/api/caixa/abrir', { method: 'POST', body: { unidade_id: unidadeId, fundo_inicial: 100 } });
  assert.equal(cxFarm.json.sucesso, true, 'caixa farmácia: ' + JSON.stringify(cxFarm.json));
  const seg2 = await api('/api/admin/configuracoes', { method: 'POST', body: { empresa_segmento: 'farmacia' } });
  assert.equal(seg2.json.empresa_segmento, 'farmacia', JSON.stringify(seg2.json));

  const prod2 = await api('/api/produtos/salvar', {
    method: 'POST',
    body: { nome: 'Remédio Teste', sku: 'TST-LOTE-1', preco_venda: 30, custo: 10 }
  });
  assert.equal(prod2.json.sucesso, true, JSON.stringify(prod2.json));
  const produto2Id = prod2.json.id;

  // Lotes sem unidade_id no corpo: nascem na matriz da empresa, não na 1.
  for (const lote of [
    { numero: 'VENCIDO', validade: dia(-10), quantidade: 4 },
    { numero: 'CURTO', validade: dia(20), quantidade: 3 },
    { numero: 'LONGO', validade: dia(200), quantidade: 5 }
  ]) {
    const r = await api(`/api/produtos/${produto2Id}/lotes`, { method: 'POST', body: lote });
    assert.equal(r.json.sucesso, true, 'lote ' + lote.numero + ': ' + JSON.stringify(r.json));
    assert.equal(Number(r.json.lote.unidade_id), unidadeId, 'lote ' + lote.numero + ' na matriz da empresa');
  }
  assert.equal(await estoqueGeral(produto2Id), 12, 'estoque geral = soma dos lotes');

  // Vender 4: FEFO consome CURTO (3) + LONGO (1), pulando o VENCIDO.
  const venda2Id = await venderEAutenticar([
    { product_id: produto2Id, produto_nome: 'Remédio Teste', qty: 4, unit_price: 30, total: 120 }
  ]);
  let l = await api(`/api/produtos/${produto2Id}/lotes`);
  const porNumero = Object.fromEntries(l.json.lotes.map(x => [x.numero, x.quantidade]));
  assert.deepEqual(porNumero, { VENCIDO: 4, CURTO: 0, LONGO: 4 }, 'FEFO pulou o vencido: ' + JSON.stringify(porNumero));
  assert.equal(await estoqueGeral(produto2Id), 8, 'geral coerente após FEFO');

  // Saldo válido (4) < pedido (5): recusa citando o vencido, nada baixa.
  const insuficiente = await api('/api/venda/criar', {
    method: 'POST',
    body: { unidade_id: unidadeId, cliente_nome: 'Balcão', forma_pagamento: 'DINHEIRO',
      itens: [{ product_id: produto2Id, produto_nome: 'Remédio Teste', qty: 5, unit_price: 30, total: 150 }] }
  });
  assert.equal(insuficiente.status, 400, JSON.stringify(insuficiente.json));
  assert.match(insuficiente.json.erro, /lote válido suficiente/);
  assert.match(insuficiente.json.erro, /vencido não pode ser vendido/);

  // Estorno devolve aos lotes de origem.
  await estornarEAutenticar(venda2Id);
  l = await api(`/api/produtos/${produto2Id}/lotes`);
  const depois = Object.fromEntries(l.json.lotes.map(x => [x.numero, x.quantidade]));
  assert.deepEqual(depois, { VENCIDO: 4, CURTO: 3, LONGO: 5 }, 'estorno devolveu aos lotes: ' + JSON.stringify(depois));
  assert.equal(await estoqueGeral(produto2Id), 12);

  // Isolamento: produto da empresa nova não aparece para a empresa 1.
  const loginSeed = await api('/api/login', { method: 'POST', body: { nome_empresa: '1', matricula: 'SV-2026-0001', senha: '123' } });
  if (loginSeed.json && loginSeed.json.token) {
    const tokenNovo = token;
    token = loginSeed.json.token;
    const lista = await api('/api/produtos');
    assert.ok(!(lista.json.produtos || []).some(p => String(p.id) === String(produtoId)), 'empresa 1 não vê produto da empresa nova');
    const gradeAlheia = await api(`/api/produtos/${produtoId}/grade`);
    assert.ok(gradeAlheia.status === 400 || gradeAlheia.status === 404, 'grade de outra empresa recusada: ' + gradeAlheia.status);
    token = tokenNovo;
  }

  await parar();
});
