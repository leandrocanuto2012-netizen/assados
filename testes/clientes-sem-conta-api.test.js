'use strict';
/**
 * Clientes sem conta — crédito/oportunidades (só ADM), teste de mesa
 * de erro, retorno vazio e senha do ADM (pedido do dono 2026-12-17):
 * lista vazia/busca sem resultado 200 [], cadastro vazio/tipo errado
 * 400 com mensagem clara, sem senha e com senha errada 403 sem gravar,
 * senha certa 201 com leitura de volta e nenhum login criado,
 * duplicado 409, nível < 6 403, sem sessão 401, outra empresa não
 * enxerga (base isolada na empresa da sessão), edição com senha,
 * persistência após restart e falha de gravação 503 sem sucesso falso.
 * Correções de 2026-12-17 (varredura campo a campo): sem conta NÃO
 * vaza para nível < 6 nem para o ADM na rota comum GET /api/clientes
 * (nem fidelidade/busca de corretores/CRM), filtro cidade/segmento/
 * origem parcial sem acento/caixa, e 503 faz rollback da memória
 * (criação some, edição volta; recadastrar não dá 409 falso).
 * Só dados fictícios locais. Executar:
 *   node --test testes/clientes-sem-conta-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-sem-conta-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-sem-conta-123'; // sintética, só local
const SENHA_ADM_SEED = '123'; // ADM seed do modo local (data.json novo)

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
async function subir(dataFile) {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: {
      ...process.env, PORT: String(porta), DATA_FILE: dataFile || DATA_FILE,
      BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '',
      WHATSAPP_WEBHOOK_TOKEN: '', ATENDIMENTO_WEBHOOK_TOKEN: ''
    },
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
async function api(caminho, { method = 'GET', body, token, headers } = {}) {
  const h = { ...(headers || {}) };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}
async function login(matricula, senha) {
  let r = await api('/api/login', { method: 'POST', body: { matricula, senha } });
  // Sessão master escolhe a empresa para entrar (empresa 1 no seed).
  if (r.json && r.json.requer_escolha_empresa) {
    r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa_id: 1 } });
  }
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  assert.ok(r.json.token, 'login sem token: ' + JSON.stringify(r.json));
  return r.json.token;
}
const comSenha = (senha) => ({ headers: { 'X-Confirm-Password': senha } });

before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('clientes sem conta: vazio, senha, duplicado, permissão, isolamento e restart', async () => {
  // Sem sessão: 401 na leitura e na escrita.
  assert.equal((await api('/api/clientes-sem-conta')).status, 401);
  assert.equal((await api('/api/clientes-sem-conta/salvar', { method: 'POST', body: { nome: 'X' } })).status, 401);

  const adm = await login('adm', SENHA_ADM_SEED);
  const funcionariosAntes = (await api('/api/funcionarios', { token: adm })).json.funcionarios.length;

  // Retorno vazio: lista vazia e busca sem resultado são 200 + [].
  const vazia = await api('/api/clientes-sem-conta', { token: adm });
  assert.equal(vazia.status, 200, JSON.stringify(vazia.json));
  assert.deepEqual(vazia.json.clientes, []);
  assert.equal(vazia.json.resumo.total, 0);
  assert.equal(vazia.json.resumo.valor_estimado_total, 0);
  const buscaVazia = await api('/api/clientes-sem-conta?busca=nao-existe-xyz', { token: adm });
  assert.equal(buscaVazia.status, 200);
  assert.deepEqual(buscaVazia.json.clientes, []);

  const valido = {
    nome: 'Mercado Fictício Sem Conta', cpf_cnpj: '11.222.333/0001-81',
    telefone: '(41) 99999-0001', email: 'sem-conta@exemplo.com',
    cidade: 'São José dos Pinhais', segmento: 'Mercado',
    interesse_credito: 'Capital de giro', valor_estimado: '50000,00',
    tem_edras: 'nao', tem_erp: 'nao', status_oportunidade: 'novo',
    origem_oportunidade: 'Visita', observacoes: 'Quer crédito para expandir'
  };

  // Vazio / tipo errado com a senha certa: 400 claro, nada gravado.
  for (const [corpo, trecho] of [
    [{}, /Nome do cliente/],
    [{ nome: '   ' }, /Nome do cliente/],
    [{ nome: 'X', valor_estimado: 'abc' }, /Valor estimado/],
    [{ nome: 'X', valor_estimado: -10 }, /Valor estimado/],
    [{ nome: 'X', tem_edras: 'talvez' }, /Tem EDRAS/],
    [{ nome: 'X', status_oportunidade: 'inventado' }, /Status da oportunidade/],
    [{ nome: 'X', email: 'sem-arroba' }, /E-mail/],
    [{ nome: 'X', telefone: '123' }, /Telefone/],
    [{ nome: 'X', cpf_cnpj: '111.111.111-11' }, /CPF\/CNPJ/]
  ]) {
    const r = await api('/api/clientes-sem-conta/salvar', { method: 'POST', token: adm, body: corpo, ...comSenha(SENHA_ADM_SEED) });
    assert.equal(r.status, 400, JSON.stringify(corpo) + ' -> ' + JSON.stringify(r.json));
    assert.match(r.json.erro, trecho);
  }
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.resumo.total, 0);

  // Sem senha e com senha errada: 403, nada gravado.
  const semSenha = await api('/api/clientes-sem-conta/salvar', { method: 'POST', token: adm, body: valido });
  assert.equal(semSenha.status, 403, JSON.stringify(semSenha.json));
  assert.match(semSenha.json.erro, /senha/i);
  const senhaErrada = await api('/api/clientes-sem-conta/salvar', { method: 'POST', token: adm, body: valido, ...comSenha('senha-errada') });
  assert.equal(senhaErrada.status, 403, JSON.stringify(senhaErrada.json));
  assert.match(senhaErrada.json.erro, /Senha incorreta/);
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.resumo.total, 0);

  // Senha certa: 201 com leitura de volta, sem conta/login criado.
  const criado = await api('/api/clientes-sem-conta/salvar', { method: 'POST', token: adm, body: valido, ...comSenha(SENHA_ADM_SEED) });
  assert.equal(criado.status, 201, JSON.stringify(criado.json));
  assert.equal(criado.json.cliente.nome, valido.nome);
  assert.equal(criado.json.cliente.sem_conta, true);
  assert.equal(criado.json.cliente.origem, 'sem_conta_credito');
  assert.equal(criado.json.cliente.valor_estimado, 50000);
  assert.equal(criado.json.cliente.tem_edras, 'nao');
  assert.equal(criado.json.cliente.senha, undefined);
  assert.equal(criado.json.cliente.senha_hash, undefined);
  assert.equal(criado.json.cliente.matricula, undefined);
  const id = criado.json.id;
  const lista = await api('/api/clientes-sem-conta', { token: adm });
  assert.equal(lista.json.resumo.total, 1);
  assert.equal(lista.json.resumo.valor_estimado_total, 50000);
  assert.equal(lista.json.resumo.sem_nenhum_dos_dois, 1);
  assert.deepEqual(lista.json.resumo.por_cidade, [{ valor: 'São José dos Pinhais', total: 1 }]);
  const funcionariosDepois = (await api('/api/funcionarios', { token: adm })).json.funcionarios.length;
  assert.equal(funcionariosDepois, funcionariosAntes, 'nenhum login/funcionário criado');

  // Filtros do mapa (busca sem acento, cidade, tem_edras, status).
  assert.equal((await api('/api/clientes-sem-conta?busca=mercado%20ficticio', { token: adm })).json.clientes.length, 1);
  assert.equal((await api('/api/clientes-sem-conta?cidade=Curitiba', { token: adm })).json.clientes.length, 0);
  assert.equal((await api('/api/clientes-sem-conta?tem_edras=nao&tem_erp=nao', { token: adm })).json.clientes.length, 1);
  assert.equal((await api('/api/clientes-sem-conta?status=convertido', { token: adm })).json.clientes.length, 0);
  // Filtro parcial sem acento/caixa (tela filtra a cada tecla): trecho
  // da cidade/segmento/origem já encontra, sem digitar o nome inteiro.
  for (const q of ['cidade=sao%20jose', 'cidade=PINHAIS', 'cidade=jose%20dos', 'segmento=merc', 'segmento=MERC', 'origem=vis', 'origem=VISIT', 'cidade=sao&segmento=merc&origem=vis']) {
    assert.equal((await api('/api/clientes-sem-conta?' + q, { token: adm })).json.clientes.length, 1, 'filtro parcial ' + q);
  }
  for (const q of ['cidade=curit', 'segmento=padar', 'origem=indic']) {
    assert.equal((await api('/api/clientes-sem-conta?' + q, { token: adm })).json.clientes.length, 0, 'filtro parcial sem resultado ' + q);
  }

  // Duplicado por documento, e-mail ou telefone: 409, sem gravar outro.
  for (const corpo of [
    { nome: 'Outro', cpf_cnpj: valido.cpf_cnpj },
    { nome: 'Outro', email: valido.email },
    { nome: 'Outro', telefone: valido.telefone }
  ]) {
    const r = await api('/api/clientes-sem-conta/salvar', { method: 'POST', token: adm, body: corpo, ...comSenha(SENHA_ADM_SEED) });
    assert.equal(r.status, 409, JSON.stringify(corpo) + ' -> ' + JSON.stringify(r.json));
  }
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.resumo.total, 1);

  // Edição: sem senha 403 sem mudar; com senha 200 e status novo.
  const edicaoSemSenha = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: { ...valido, id, status_oportunidade: 'qualificado' }
  });
  assert.equal(edicaoSemSenha.status, 403);
  const edicao = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: { ...valido, id, status_oportunidade: 'qualificado' }, ...comSenha(SENHA_ADM_SEED)
  });
  assert.equal(edicao.status, 200, JSON.stringify(edicao.json));
  assert.equal(edicao.json.cliente.status_oportunidade, 'qualificado');
  // Id inexistente e cliente comum (com conta/balcão) não editam aqui.
  assert.equal((await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: { nome: 'X', id: 999999 }, ...comSenha(SENHA_ADM_SEED)
  })).status, 404);
  assert.equal((await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: { nome: 'Cliente Balcão', id: 1 }, ...comSenha(SENHA_ADM_SEED)
  })).status, 404);

  // Nível < 6 (gerente nível 5): 403 na leitura e na escrita.
  const criarGerente = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm,
    body: { matricula: 'TST-SEM-CONTA-GER', nome: 'Gerente Sem Conta', cargo: 'Gerente', role: 'gerente', nivel_permissao: 5, unidade_id: 1, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarGerente.json.sucesso, true, JSON.stringify(criarGerente.json));
  // Fora do horário comercial (7h–19h) o gerente só entra com exceção
  // do ADM — o teste roda a qualquer hora, então libera a matrícula.
  const excecao = await api('/api/ti/horario-acesso/excecao', {
    method: 'POST', token: adm,
    body: { escopo: 'matricula', alvo: 'TST-SEM-CONTA-GER', tipo: 'sempre' }
  });
  assert.equal(excecao.json.sucesso, true, JSON.stringify(excecao.json));
  const gerente = await login('TST-SEM-CONTA-GER', SENHA);
  assert.equal((await api('/api/clientes-sem-conta', { token: gerente })).status, 403);
  assert.equal((await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: gerente, body: { nome: 'Do Gerente' }, ...comSenha(SENHA)
  })).status, 403);

  // Vazamento fechado: nível 5 (gerente) e nível 2 (produção) NÃO
  // enxergam o sem conta na rota comum; o cliente do balcão continua.
  const criarProducao = await api('/api/funcionarios/salvar', {
    method: 'POST', token: adm,
    body: { matricula: 'TST-SEM-CONTA-PROD', nome: 'Producao Sem Conta', cargo: 'Produção', role: 'producao', nivel_permissao: 2, unidade_id: 1, unidade_tipo: 'matriz', senha: SENHA, status: 'ATIVO' }
  });
  assert.equal(criarProducao.json.sucesso, true, JSON.stringify(criarProducao.json));
  assert.equal((await api('/api/ti/horario-acesso/excecao', {
    method: 'POST', token: adm,
    body: { escopo: 'matricula', alvo: 'TST-SEM-CONTA-PROD', tipo: 'sempre' }
  })).json.sucesso, true);
  const producao = await login('TST-SEM-CONTA-PROD', SENHA);
  for (const [rotulo, token] of [['gerente nível 5', gerente], ['produção nível 2', producao], ['ADM na rota comum', adm]]) {
    const comuns = await api('/api/clientes', { token });
    assert.equal(comuns.status, 200, rotulo + ': ' + JSON.stringify(comuns.json));
    const texto = JSON.stringify(comuns.json.clientes);
    assert.ok(!texto.includes('Mercado Fictício Sem Conta'), rotulo + ' vazou nome em /api/clientes');
    assert.ok(!texto.includes('sem-conta@exemplo.com'), rotulo + ' vazou e-mail em /api/clientes');
    assert.ok(!texto.includes('99999-0001'), rotulo + ' vazou telefone em /api/clientes');
    assert.ok(!texto.includes('sem_conta_credito'), rotulo + ' vazou origem em /api/clientes');
    assert.ok(comuns.json.clientes.some(c => c.nome === 'Cliente Balcão'), rotulo + ' perdeu o cliente do balcão');
    // Fidelidade do sem conta não existe pela rota comum (404; nível 2
    // nem tem o módulo e toma 403 de permissão antes — sem vazar nada).
    const fid = await api('/api/fidelidade/' + id, { token });
    assert.ok([403, 404].includes(fid.status), rotulo + ' fidelidade: ' + fid.status);
    assert.ok(!JSON.stringify(fid.json).includes('Sem Conta'), rotulo + ' fidelidade vazou');
  }
  // Editar o sem conta pela rota comum: 404 (não revela nem altera).
  assert.equal((await api('/api/clientes/salvar', {
    method: 'POST', token: gerente, body: { id, nome: 'Invadido' }
  })).status, 404);
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.clientes[0].nome, valido.nome);
  // Busca de corretores (ADM) e contagem do CRM também não incluem.
  const buscaCorretor = await api('/api/corretores/consulta/clientes?q=mercado%20ficticio', { token: adm });
  assert.equal(buscaCorretor.status, 200, JSON.stringify(buscaCorretor.json));
  assert.ok(!JSON.stringify(buscaCorretor.json).includes('Sem Conta'), 'busca de corretores vazou');
  const crm = await api('/api/crm/contatos', { token: adm });
  assert.equal(crm.json.total_clientes, 1, 'CRM conta só o cliente comum (balcão): ' + JSON.stringify(crm.json));

  // Outra empresa não enxerga a base da empresa 1 (isolamento).
  const cadastroOutra = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Fictícia Sem Conta', nome_adm: 'Adm Outra', email: 'outra-sem-conta@exemplo.com', matricula: 'TST-SEM-CONTA-OUTRA', senha: SENHA, plano: 'completo' }
  });
  assert.equal(cadastroOutra.status, 201, JSON.stringify(cadastroOutra.json));
  const admOutra = await login('TST-SEM-CONTA-OUTRA', SENHA);
  const listaOutra = await api('/api/clientes-sem-conta', { token: admOutra });
  assert.equal(listaOutra.status, 200);
  assert.deepEqual(listaOutra.json.clientes, []);
  // Mesmo documento/e-mail na outra empresa é cadastro dela, não duplicado.
  const criadoOutra = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: admOutra, body: valido, ...comSenha(SENHA)
  });
  assert.equal(criadoOutra.status, 201, JSON.stringify(criadoOutra.json));
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.resumo.total, 1);

  // Tela no ar: menu Gestão, render e rota de salvar no dashboard.
  const dash = await fetch(base + '/dashboard.html', { headers: { Cookie: 'assados_session=' + adm } });
  assert.equal(dash.status, 200);
  const html = await dash.text();
  assert.ok(html.includes('Clientes sem conta — Crédito'), 'menu da tela');
  assert.ok(html.includes('renderClientesSemConta'), 'render da tela');
  assert.ok(html.includes('/api/clientes-sem-conta/salvar'), 'rota de salvar');
  assert.ok(html.includes('continua na tela'), 'erro mantém o formulário');
  assert.ok(html.includes("!== 'sem_conta_credito'"), 'tela Clientes + Fidelidade filtra sem conta');

  // Restart: cadastro e detalhe persistem (clientes + configuracoes).
  await parar();
  await subir();
  const adm2 = await login('adm', SENHA_ADM_SEED);
  const depoisRestart = await api('/api/clientes-sem-conta', { token: adm2 });
  assert.equal(depoisRestart.json.resumo.total, 1);
  assert.equal(depoisRestart.json.clientes[0].status_oportunidade, 'qualificado');
  assert.equal(depoisRestart.json.clientes[0].interesse_credito, 'Capital de giro');
});

test('clientes sem conta: 503 faz rollback (criação some, edição volta, recadastro sem 409 falso)', async () => {
  await parar();
  // Servidor com DATA_FILE gravável: cria um registro de verdade.
  const dirRollback = path.join(DIR, 'rollback');
  fs.mkdirSync(dirRollback, { recursive: true });
  await subir(path.join(dirRollback, 'data.json'));
  const adm = await login('adm', SENHA_ADM_SEED);
  const base = {
    nome: 'Base Rollback Fictícia', telefone: '(41) 99999-0002',
    email: 'base-rollback@exemplo.com', cidade: 'Curitiba', segmento: 'Padaria',
    status_oportunidade: 'novo', origem_oportunidade: 'Indicação'
  };
  const criado = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: base, ...comSenha(SENHA_ADM_SEED)
  });
  assert.equal(criado.status, 201, JSON.stringify(criado.json));
  const idBase = criado.json.id;

  // Quebra a gravação de verdade: o diretório do DATA_FILE some com o
  // servidor no ar; toda escrita local passa a falhar.
  fs.rmSync(dirRollback, { recursive: true, force: true });

  // Criação com falha: 503, NADA de fantasma na lista, e repetir o
  // mesmo cadastro (mesma chave de idempotência) dá 503 de novo —
  // nunca 409 de duplicado nem sucesso repetido do fantasma.
  const novo = {
    nome: 'Fantasma Rollback Fictício', telefone: '(41) 99999-0003',
    email: 'fantasma-rollback@exemplo.com', cidade: 'Pinhais', segmento: 'Mercado'
  };
  const comChave = { headers: { 'X-Confirm-Password': SENHA_ADM_SEED, 'Idempotency-Key': 'teste-rollback-sem-conta' } };
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    const r = await api('/api/clientes-sem-conta/salvar', {
      method: 'POST', token: adm, body: novo, ...comChave
    });
    assert.equal(r.status, 503, 'tentativa ' + tentativa + ': ' + JSON.stringify(r.json));
    assert.equal(r.json.sucesso, false);
    assert.equal(r.json.persistencia_pendente, true);
    const lista = await api('/api/clientes-sem-conta', { token: adm });
    assert.equal(lista.json.resumo.total, 1, 'fantasma apareceu na lista');
    assert.ok(!JSON.stringify(lista.json).includes('Fantasma Rollback'), 'fantasma na lista');
    const comuns = await api('/api/clientes', { token: adm });
    assert.ok(!JSON.stringify(comuns.json).includes('Fantasma Rollback'), 'fantasma na rota comum');
  }

  // Edição com falha: 503 e a lista continua com os valores antigos.
  const edicao = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm,
    body: { ...base, id: idBase, nome: 'Nome Que Não Gravou', cidade: 'Colombo', status_oportunidade: 'qualificado' },
    ...comSenha(SENHA_ADM_SEED)
  });
  assert.equal(edicao.status, 503, JSON.stringify(edicao.json));
  const depoisEdicao = await api('/api/clientes-sem-conta', { token: adm });
  assert.equal(depoisEdicao.json.clientes[0].nome, base.nome, 'edição fantasma ficou na memória');
  assert.equal(depoisEdicao.json.clientes[0].cidade, base.cidade);
  assert.equal(depoisEdicao.json.clientes[0].status_oportunidade, 'novo');

  // Gravação volta: o mesmo cadastro cria de verdade (201, sem 409) e
  // a edição aplica — prova que o rollback não deixou resíduo.
  fs.mkdirSync(dirRollback, { recursive: true });
  const recriado = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm, body: novo, ...comChave
  });
  assert.equal(recriado.status, 201, JSON.stringify(recriado.json));
  const edicaoOk = await api('/api/clientes-sem-conta/salvar', {
    method: 'POST', token: adm,
    body: { ...base, id: idBase, status_oportunidade: 'qualificado' },
    ...comSenha(SENHA_ADM_SEED)
  });
  assert.equal(edicaoOk.status, 200, JSON.stringify(edicaoOk.json));
  assert.equal(edicaoOk.json.cliente.status_oportunidade, 'qualificado');
  assert.equal((await api('/api/clientes-sem-conta', { token: adm })).json.resumo.total, 2);
});
