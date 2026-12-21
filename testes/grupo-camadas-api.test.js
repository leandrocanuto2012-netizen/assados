'use strict';
/**
 * Grupo de empresas, camadas seguintes (item 4 do roteiro):
 * projeção com/sem dados, estratégias por regra aberta, análise
 * matinal registrada, compra/venda de marcas com opt-in dos dois
 * lados, eleição de CEO com apuração e posse confirmada, e
 * permissões por nível (regional só a região, 403 cruzado).
 * Executar: node --test testes/grupo-camadas-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-grupo-camadas-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-grupo-123';
const SENHA_DIR = 'diretoria123';

let child = null;
let base = '';
let porta = 0;
let logs = '';

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '', ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '' },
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

async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {};
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function login(matricula, senha, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha: senha || SENHA, empresa } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  const token = r.json.token || r.json.sessao_token;
  assert.ok(token, 'token de ' + matricula);
  return token;
}

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  return login(matricula, null, nome);
}

function mesRelativo(deslocamento, dia) {
  const agora = new Date();
  const d = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() + deslocamento, dia || 10));
  return d.toISOString().slice(0, 10);
}
function diaRelativo(deslocamento) {
  const d = new Date(Date.now() + deslocamento * 86400000);
  return d.toISOString().slice(0, 10);
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('grupo camadas: projeção, estratégias, análise, marcas, eleição e permissões', async () => {
  await subir();
  let tokenA = await criarEmpresa('Empresa Camadas A', 'TST-GC-ADM-A');
  let tokenB = await criarEmpresa('Empresa Camadas B', 'TST-GC-ADM-B');
  let tokenC = await criarEmpresa('Empresa Camadas C', 'TST-GC-ADM-C');
  let tokenD = await criarEmpresa('Empresa Camadas D', 'TST-GC-ADM-D');

  // Regra 21/12: so o ADM master forma grupo e vincula empresas.
  const idDe = async (token) => (await api('/api/grupo/minha-empresa', { token })).json.empresa.id;
  const [idA0, idB0, idC0] = [await idDe(tokenA), await idDe(tokenB), await idDe(tokenC)];
  const recusado = await api('/api/grupo/criar', { method: 'POST', token: tokenA, body: { nome: 'Grupo Camadas Teste', regiao: 'Sul', matricula_diretoria: 'DIR-TST-GC', nome_diretor: 'Diretor Teste', senha_diretoria: SENHA_DIR } });
  assert.equal(recusado.status, 403, 'ADM comum nao forma grupo');
  const master = await login('adm', '123', 'GERAL');
  const criar = await api('/api/grupo/criar', {
    method: 'POST', token: master,
    body: { nome: 'Grupo Camadas Teste', regiao: 'Sul', matricula_diretoria: 'DIR-TST-GC', nome_diretor: 'Diretor Teste', senha_diretoria: SENHA_DIR, empresas_ids: [idA0, idB0, idC0] }
  });
  assert.equal(criar.status, 201, JSON.stringify(criar.json));
  const codigo = criar.json.grupo.codigo;
  for (const [token, regiao] of [[tokenA, 'Sul'], [tokenB, 'Sul'], [tokenC, 'Norte']]) {
    const rr = await api('/api/grupo/minha-empresa/regiao', { method: 'POST', token, body: { regiao } });
    assert.equal(rr.json.sucesso, true, JSON.stringify(rr.json));
  }

  // Semeia histórico realista direto no arquivo local e reinicia:
  // A saudável e crescendo; B em déficit com vencidas; C sem dados.
  await parar();
  const db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const idPorNome = (nome) => db.empresas.find((e) => String(e.nome || '').includes(nome)).id;
  const idA = idPorNome('Camadas A'); const idB = idPorNome('Camadas B'); const idC = idPorNome('Camadas C');
  db.vendas = db.vendas || []; db.contas = db.contas || [];
  let seq = 900000;
  const venda = (empresaId, data, total) => db.vendas.push({ id: ++seq, empresa_id: empresaId, data, total, status: 'CONCLUIDA' });
  const despesaPaga = (empresaId, data, valor) => db.contas.push({ id: ++seq, empresa_id: empresaId, tipo: 'PAGAR', status: 'PAGO', valor, valor_pago: valor, vencimento: data, data_pagamento: data });
  venda(idA, mesRelativo(-3), 10000); despesaPaga(idA, mesRelativo(-3), 6000);
  venda(idA, mesRelativo(-2), 11000); despesaPaga(idA, mesRelativo(-2), 6000);
  venda(idA, mesRelativo(-1), 12000); despesaPaga(idA, mesRelativo(-1), 6000);
  venda(idB, mesRelativo(-1), 5000); despesaPaga(idB, mesRelativo(-1), 8000);
  db.contas.push({ id: ++seq, empresa_id: idB, tipo: 'PAGAR', status: 'ABERTO', valor: 3000, valor_aberto: 3000, vencimento: diaRelativo(-5) });
  db.contas.push({ id: ++seq, empresa_id: idB, tipo: 'RECEBER', status: 'ABERTO', valor: 1000, valor_aberto: 1000, vencimento: diaRelativo(20) });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
  await subir();
  tokenA = await login('TST-GC-ADM-A', null, 'Empresa Camadas A');
  tokenB = await login('TST-GC-ADM-B', null, 'Empresa Camadas B');
  tokenC = await login('TST-GC-ADM-C', null, 'Empresa Camadas C');
  tokenD = await login('TST-GC-ADM-D', null, 'Empresa Camadas D');
  const tokenDiretor = await login('DIR-TST-GC', SENHA_DIR, 'Grupo Camadas Teste');

  // Diretores: regional Sul, regional Norte e CFO.
  for (const diretor of [
    { nome: 'Regional Sul Teste', matricula: 'DIR-TST-SUL', papel: 'DIRETOR_REGIONAL', regiao: 'Sul', senha_temporaria: SENHA_DIR },
    { nome: 'Regional Norte Teste', matricula: 'DIR-TST-NORTE', papel: 'DIRETOR_REGIONAL', regiao: 'Norte', senha_temporaria: SENHA_DIR },
    { nome: 'CFO Teste', matricula: 'DIR-TST-CFO', papel: 'CFO', senha_temporaria: SENHA_DIR }
  ]) {
    const r = await api('/api/grupo/diretores', { method: 'POST', token: tokenDiretor, body: diretor });
    assert.equal(r.status, 201, JSON.stringify(r.json));
  }
  const tokenSul = await login('DIR-TST-SUL', SENHA_DIR, 'Grupo Camadas Teste');
  const tokenNorte = await login('DIR-TST-NORTE', SENHA_DIR, 'Grupo Camadas Teste');
  const tokenCfo = await login('DIR-TST-CFO', SENHA_DIR, 'Grupo Camadas Teste');

  // ---- 1) Projeção ----
  const projecao = await api('/api/grupo/projecao', { token: tokenDiretor });
  assert.equal(projecao.json.sucesso, true, JSON.stringify(projecao.json));
  assert.equal(projecao.json.estimativa, true);
  const projA = projecao.json.empresas.find((e) => e.empresa_id === idA);
  const projC = projecao.json.empresas.find((e) => e.empresa_id === idC);
  assert.equal(projA.disponivel, true);
  assert.equal(projA.meses.length, 3);
  assert.ok(projA.total_projetado > 0, 'A projeta positivo: ' + projA.total_projetado);
  assert.ok(projA.metodo.includes('ponderada'));
  assert.equal(projC.disponivel, false);
  assert.ok(projC.motivo.includes('Sem dados suficientes'));
  assert.equal(projC.total_projetado, null);
  assert.ok(projecao.json.grupo.total_projetado !== null);
  // Regional Sul não vê C (Norte); ADM não vê projeção da diretoria.
  const projSul = await api('/api/grupo/projecao', { token: tokenSul });
  assert.deepEqual(projSul.json.empresas.map((e) => e.empresa_id).sort(), [idA, idB].sort());
  const projNorte = await api('/api/grupo/projecao', { token: tokenNorte });
  assert.deepEqual(projNorte.json.empresas.map((e) => e.empresa_id), [idC]);
  assert.equal((await api('/api/grupo/projecao', { token: tokenA })).status, 403);

  // ---- 2) Estratégias por regra aberta ----
  const estrategias = await api('/api/grupo/estrategias', { token: tokenDiretor });
  assert.equal(estrategias.json.sucesso, true);
  assert.ok(estrategias.json.regras.length >= 10, 'biblioteca de regras listada');
  const estB = estrategias.json.empresas.find((e) => e.empresa_id === idB);
  const codigosB = estB.estrategias.map((s) => s.regra);
  assert.ok(codigosB.includes('DEF-02'), 'vencidas disparam DEF-02: ' + codigosB.join(','));
  assert.ok(estB.estrategias.every((s) => s.quando && s.sugestao && s.numeros), 'cada sugestão mostra a regra e os números');
  const estC = estrategias.json.empresas.find((e) => e.empresa_id === idC);
  assert.ok(estC.estrategias.map((s) => s.regra).includes('GOV-02'), 'sem dados dispara GOV-02');
  const estNorte = await api('/api/grupo/estrategias', { token: tokenNorte });
  assert.deepEqual(estNorte.json.empresas.map((e) => e.empresa_id), [idC]);

  // ---- 3) Análise matinal registrada ----
  const gerar = await api('/api/grupo/analise-matinal/gerar', { method: 'POST', token: tokenDiretor, body: {} });
  assert.equal(gerar.status, 201, JSON.stringify(gerar.json));
  assert.ok(gerar.json.analise.destaques.length >= 1);
  assert.equal(gerar.json.analise.resumo.empresas, 3);
  const leituraAnalise = await api('/api/grupo/analise-matinal', { token: tokenDiretor });
  assert.equal(leituraAnalise.json.ultima.data, gerar.json.analise.data);
  assert.equal(leituraAnalise.json.envio_agendado, false);
  // Regional não relê a análise do grupo todo; gera a do escopo dele.
  const analiseSulAntes = await api('/api/grupo/analise-matinal', { token: tokenSul });
  assert.equal(analiseSulAntes.json.ultima, null);
  const gerarSul = await api('/api/grupo/analise-matinal/gerar', { method: 'POST', token: tokenSul, body: {} });
  assert.equal(gerarSul.json.analise.resumo.empresas, 2);
  assert.equal(gerarSul.json.analise.escopo.tipo, 'regiao');

  // ---- 4) Compra/venda de marcas ----
  const semConfirmacao = await api('/api/grupo/marcas/propostas', {
    method: 'POST', token: tokenA,
    body: { papel: 'compradora', empresa_contraparte_id: idB, valor_acordado: 50000 }
  });
  assert.equal(semConfirmacao.status, 400);
  const foraDoGrupo = await api('/api/grupo/marcas/propostas', {
    method: 'POST', token: tokenD,
    body: { papel: 'compradora', empresa_contraparte_id: idB, valor_acordado: 50000, confirmacao: true }
  });
  assert.equal(foraDoGrupo.status, 409);
  const proposta1 = await api('/api/grupo/marcas/propostas', {
    method: 'POST', token: tokenA,
    body: { papel: 'compradora', empresa_contraparte_id: idB, valor_acordado: 50000, confirmacao: true, observacao: 'Interesse na marca B' }
  });
  assert.equal(proposta1.status, 201, JSON.stringify(proposta1.json));
  assert.equal(proposta1.json.proposta.status, 'PROPOSTA');
  assert.ok(proposta1.json.proposta.valor_referencia >= 0);
  const idProposta1 = proposta1.json.proposta.id;
  // Quem propôs não responde; a outra parte recusa.
  const autoResposta = await api(`/api/grupo/marcas/propostas/${idProposta1}/responder`, {
    method: 'POST', token: tokenA, body: { decisao: 'aceitar', confirmacao: true }
  });
  assert.equal(autoResposta.status, 403);
  const recusa = await api(`/api/grupo/marcas/propostas/${idProposta1}/responder`, {
    method: 'POST', token: tokenB, body: { decisao: 'recusar', confirmacao: true }
  });
  assert.equal(recusa.json.proposta.status, 'RECUSADA');
  // Nova proposta: aceita e concluída pelas duas confirmações.
  const proposta2 = await api('/api/grupo/marcas/propostas', {
    method: 'POST', token: tokenA,
    body: { papel: 'compradora', empresa_contraparte_id: idB, valor_acordado: 65000, confirmacao: true }
  });
  const idProposta2 = proposta2.json.proposta.id;
  const duplicada = await api('/api/grupo/marcas/propostas', {
    method: 'POST', token: tokenA,
    body: { papel: 'compradora', empresa_contraparte_id: idB, valor_acordado: 66000, confirmacao: true }
  });
  assert.equal(duplicada.status, 409);
  const aceite = await api(`/api/grupo/marcas/propostas/${idProposta2}/responder`, {
    method: 'POST', token: tokenB, body: { decisao: 'aceitar', confirmacao: true }
  });
  assert.equal(aceite.json.proposta.status, 'ACEITA');
  const concluirA = await api(`/api/grupo/marcas/propostas/${idProposta2}/concluir`, {
    method: 'POST', token: tokenA, body: { confirmacao: true }
  });
  assert.equal(concluirA.json.proposta.status, 'ACEITA', 'uma confirmação só não conclui');
  const concluirB = await api(`/api/grupo/marcas/propostas/${idProposta2}/concluir`, {
    method: 'POST', token: tokenB, body: { confirmacao: true }
  });
  assert.equal(concluirB.json.proposta.status, 'CONCLUIDA');
  assert.ok(concluirB.json.proposta.historico.length >= 4, 'auditoria da proposta');
  // Terceira empresa do grupo não é parte; regional Norte não vê proposta do Sul.
  const terceira = await api(`/api/grupo/marcas/propostas/${idProposta2}/concluir`, {
    method: 'POST', token: tokenC, body: { confirmacao: true }
  });
  assert.equal(terceira.status, 403);
  const propostasNorte = await api('/api/grupo/marcas/propostas', { token: tokenNorte });
  assert.equal(propostasNorte.json.propostas.length, 0);
  const propostasDiretor = await api('/api/grupo/marcas/propostas', { token: tokenDiretor });
  assert.equal(propostasDiretor.json.propostas.length, 2);

  // ---- 6) Permissões por nível (antes da eleição mexer em papéis) ----
  assert.equal((await api('/api/vendas', { token: tokenDiretor })).status, 403, 'diretoria não opera dentro da empresa');
  assert.equal((await api('/api/grupo/auditoria', { token: tokenSul })).status, 403, 'auditoria é do diretor do grupo');
  const auditoria = await api('/api/grupo/auditoria', { token: tokenDiretor });
  assert.ok(auditoria.json.auditoria.length >= 3);
  const removerSemPoder = await api(`/api/grupo/empresas/${idC}/desvincular`, {
    method: 'POST', token: tokenSul, body: { confirmacao: true }
  });
  assert.equal(removerSemPoder.status, 403, JSON.stringify(removerSemPoder.json));
  const removerDona = await api(`/api/grupo/empresas/${idA}/desvincular`, {
    method: 'POST', token: tokenDiretor, body: { confirmacao: true, senha: SENHA_DIR }
  });
  assert.equal(removerDona.status, 409, JSON.stringify(removerDona.json));

  // ---- 5) Eleição de CEO ----
  const agora = Date.now();
  const abrir = await api('/api/grupo/eleicoes', {
    method: 'POST', token: tokenDiretor,
    body: {
      titulo: 'Eleição CEO teste',
      votacao_inicio: new Date(agora - 3600000).toISOString(),
      votacao_fim: new Date(agora + 86400000).toISOString(),
      mandato_inicio: diaRelativo(7), mandato_fim: diaRelativo(372)
    }
  });
  assert.equal(abrir.status, 201, JSON.stringify(abrir.json));
  const idEleicao = abrir.json.eleicao.id;
  assert.ok(abrir.json.eleicao.regra.includes('1 voto por empresa'));
  const abrirOutra = await api('/api/grupo/eleicoes', {
    method: 'POST', token: tokenDiretor,
    body: {
      votacao_inicio: new Date(agora - 3600000).toISOString(),
      votacao_fim: new Date(agora + 86400000).toISOString(),
      mandato_inicio: diaRelativo(7), mandato_fim: diaRelativo(372)
    }
  });
  assert.equal(abrirOutra.status, 409, 'uma eleição aberta por vez');
  const candSul = await api(`/api/grupo/eleicoes/${idEleicao}/candidatar`, {
    method: 'POST', token: tokenSul, body: { proposta: 'Crescer o Sul' }
  });
  assert.equal(candSul.status, 201, JSON.stringify(candSul.json));
  const candCfo = await api(`/api/grupo/eleicoes/${idEleicao}/candidatar`, {
    method: 'POST', token: tokenCfo, body: { proposta: 'Caixa forte' }
  });
  assert.equal(candCfo.status, 201);
  const candidatos = candCfo.json.eleicao.candidatos;
  const idSul = candidatos.find((c) => c.nome.includes('Regional Sul')).diretor_id;
  const idCfo = candidatos.find((c) => c.nome.includes('CFO')).diretor_id;
  // Votos: empresa A e diretor do grupo no Sul; empresa B no CFO.
  for (const [token, candidato] of [[tokenA, idSul], [tokenDiretor, idSul], [tokenB, idCfo]]) {
    const voto = await api(`/api/grupo/eleicoes/${idEleicao}/votar`, {
      method: 'POST', token, body: { candidato_diretor_id: candidato }
    });
    assert.equal(voto.status, 201, JSON.stringify(voto.json));
  }
  const votoDuplicado = await api(`/api/grupo/eleicoes/${idEleicao}/votar`, {
    method: 'POST', token: tokenA, body: { candidato_diretor_id: idCfo }
  });
  assert.equal(votoDuplicado.status, 409);
  const votoFora = await api(`/api/grupo/eleicoes/${idEleicao}/votar`, {
    method: 'POST', token: tokenD, body: { candidato_diretor_id: idSul }
  });
  assert.equal(votoFora.status, 409, 'empresa fora do grupo não vota');
  // Apuração exige encerrar; posse exige confirmação e só então troca o papel.
  const apurarSemEncerrar = await api(`/api/grupo/eleicoes/${idEleicao}/apurar`, {
    method: 'POST', token: tokenDiretor, body: {}
  });
  assert.equal(apurarSemEncerrar.status, 409);
  const apurar = await api(`/api/grupo/eleicoes/${idEleicao}/apurar`, {
    method: 'POST', token: tokenDiretor, body: { encerrar_agora: true }
  });
  assert.equal(apurar.json.eleicao.status, 'APURADA');
  assert.equal(apurar.json.eleicao.vencedor_diretor_id, idSul);
  assert.equal(apurar.json.eleicao.candidatos.find((c) => c.diretor_id === idSul).votos, 2);
  const diretoresAntes = await api('/api/grupo/diretores', { token: tokenDiretor });
  assert.equal(diretoresAntes.json.diretores.find((d) => d.id === idSul).papel, 'DIRETOR_REGIONAL', 'papel não troca sozinho');
  const posseSemConfirmar = await api(`/api/grupo/eleicoes/${idEleicao}/confirmar-posse`, {
    method: 'POST', token: tokenDiretor, body: {}
  });
  assert.equal(posseSemConfirmar.status, 400);
  const posse = await api(`/api/grupo/eleicoes/${idEleicao}/confirmar-posse`, {
    method: 'POST', token: tokenDiretor, body: { confirmacao: true }
  });
  assert.equal(posse.json.eleicao.status, 'POSSE_CONFIRMADA', JSON.stringify(posse.json));
  assert.equal(posse.json.diretor.papel, 'CEO');
  assert.ok(posse.json.eleicao.mandato_inicio && posse.json.eleicao.mandato_fim);
  const votoTarde = await api(`/api/grupo/eleicoes/${idEleicao}/votar`, {
    method: 'POST', token: tokenC, body: { candidato_diretor_id: idCfo }
  });
  assert.equal(votoTarde.status, 409);

  // ---- Remoção revogável (nível grupo) por último ----
  const removerC = await api(`/api/grupo/empresas/${idC}/desvincular`, {
    method: 'POST', token: tokenDiretor, body: { confirmacao: true, senha: SENHA_DIR }
  });
  assert.equal(removerC.json.sucesso, true, JSON.stringify(removerC.json));
  const minhaC = await api('/api/grupo/minha-empresa', { token: tokenC });
  assert.equal(minhaC.json.grupo, null);
  const consolidado = await api('/api/grupo/consolidado', { token: tokenDiretor });
  assert.equal(consolidado.json.totais.empresas, 2);

  // Persistência: reinicia e as camadas continuam lá.
  await parar();
  await subir();
  const tokenDiretor2 = await login('DIR-TST-GC', SENHA_DIR, 'Grupo Camadas Teste');
  const eleicoes = await api('/api/grupo/eleicoes', { token: tokenDiretor2 });
  assert.equal(eleicoes.json.eleicoes[0].status, 'POSSE_CONFIRMADA');
  const propostas = await api('/api/grupo/marcas/propostas', { token: tokenDiretor2 });
  assert.equal(propostas.json.propostas.length, 2);
  const analise = await api('/api/grupo/analise-matinal', { token: tokenDiretor2 });
  assert.ok(analise.json.ultima, 'análise registrada sobrevive ao restart');
});
