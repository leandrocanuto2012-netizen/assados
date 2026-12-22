'use strict';
/** Ponto -> folha proporcional + hora extra por cargo + trava 2h/dia (Leandro 21/12). Executar: node --test testes/ponto-folha-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ponto-folha-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-ponto-folha-123';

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
    env: {
      ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '',
      ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '',
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: ''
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

async function api(caminho, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

async function criarEmpresa(nome, matricula) {
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: nome, nome_adm: 'Adm ' + nome, email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, 'cadastro ' + nome + ': ' + JSON.stringify(cadastro.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cadastro.json.empresa.id), matricula, senha: SENHA } });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const token = login.json.token || login.json.sessao_token;
  assert.ok(token, 'token de ' + nome);
  return token;
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });



test('ponto folha proporcional: extra, desconto, abono, feriado, trava 2h e holerite detalhado', async () => {
  await subir();
  const token = await criarEmpresa('Empresa Ponto Folha', 'TST-PONTO-FOLHA');
  // Cargo com valor da hora extra confirmado + percentuais
  const antes = await api('/api/cargos', { token });
  const caixaAntes = (antes.json.cargos || []).find(c => c.nome === 'Caixa');
  let r = await api('/api/cargos', { method:'POST', token, body:{ id: caixaAntes ? caixaAntes.id : null, nome:'Caixa', salario_base:2200, valor_hora_extra:20, percentual_adicional_extra:50, percentual_feriado:100, role:'caixa', nivel_permissao:3 } });
  assert.equal(r.json.sucesso, true, JSON.stringify({r:r.json, antes:antes.json}));
  const cargos = await api('/api/cargos', { token });
  const caixa = cargos.json.cargos.find(c => c.nome === 'Caixa');
  assert.deepEqual([caixa.detalhe_horas.hora_convencional, caixa.detalhe_horas.hora_extra, caixa.detalhe_horas.hora_feriado], [13.33, 20, 26.67]);
  // Percentual absurdo e valor negativo nao gravam lixo
  r = await api('/api/cargos', { method:'POST', token, body:{ nome:'Limpeza Teste Folha', salario_base:1500, valor_hora_extra:-5, percentual_adicional_extra:9999, role:'operador', nivel_permissao:1 } });
  assert.equal(r.json.cargo.valor_hora_extra, 0);
  assert.equal(r.json.cargo.percentual_adicional_extra, 500);

  const ids = {};
  for (const [nome, matricula] of [['Ana Folha','ANA-FOLHA'], ['Beto Folha','BETO-FOLHA']]) {
    const f = await api('/api/funcionarios/salvar', { method:'POST', token, body:{ nome, matricula, senha:SENHA, role:'caixa', cargo:'Caixa', nivel_permissao:3, salario_base:2200, jornada_diaria:8 } });
    assert.equal(f.json.sucesso, true, JSON.stringify(f.json));
    ids[matricula] = f.json.funcionario ? f.json.funcionario.id : f.json.id;
  }
  if (!ids['ANA-FOLHA']) {
    const lista = await api('/api/funcionarios', { token });
    for (const f of (lista.json.funcionarios || lista.json.dados || [])) ids[f.matricula] = f.id;
  }
  assert.ok(ids['ANA-FOLHA'] && ids['BETO-FOLHA'], JSON.stringify(ids));

  const ponto = (matricula, data, entrada, saida_almoco, retorno_almoco, saida) =>
    api('/api/rh/ponto/registrar', { method:'POST', token, body:{ funcionario_matricula:matricula, data, entrada, saida_almoco, retorno_almoco, saida } });
  assert.equal((await ponto('ANA-FOLHA','2026-12-01','08:00','12:00','13:00','18:00')).json.sucesso, true); // +1h extra
  const excedeu = await ponto('ANA-FOLHA','2026-12-02','08:00','12:00','13:00','20:00'); // +3h: trava 2h
  assert.equal(excedeu.json.sucesso, true, JSON.stringify(excedeu.json));
  assert.equal(excedeu.json.registro.horas_extras_excedentes, 1);
  assert.match(excedeu.json.aviso || '', /ADM foi avisado/);
  assert.equal((await ponto('ANA-FOLHA','2026-12-25','08:00','12:00','13:00','17:00')).json.sucesso, true); // feriado 8h
  assert.equal((await ponto('ANA-FOLHA','2026-12-03','08:00')).json.sucesso, true); // incompleto
  assert.equal((await ponto('BETO-FOLHA','2026-12-01','08:00','12:00','13:00','16:00')).json.sucesso, true); // -1h
  const ab = await api('/api/rh/abono-gancho', { method:'POST', token, body:{ funcionario_matricula:'BETO-FOLHA', tipo:'abono_horas', data:'2026-12-01', quantidade_horas:0.5, justificativa:'consulta', senha_adm:SENHA } });
  assert.equal(ab.json.sucesso, true, JSON.stringify(ab.json));

  const alertas = await api('/api/gerente/alertas', { token });
  assert.ok(JSON.stringify(alertas.json).includes('acima do máximo de 2h/dia'), JSON.stringify(alertas.json));

  const resumo = await api('/api/folha/ponto-resumo?competencia=2026-12', { token });
  assert.equal(resumo.status, 200, JSON.stringify(resumo.json));
  const ana = resumo.json.dados.find(d => d.nome === 'Ana Folha');
  const beto = resumo.json.dados.find(d => d.nome === 'Beto Folha');
  assert.deepEqual([ana.horas_extras, ana.valor_extras, ana.excedente_horas, ana.horas_feriado, ana.valor_feriado, ana.desconto_horas, ana.incompletos], [3, 60, 1, 8, 106.64, 0, 1]);
  assert.deepEqual([beto.desconto_horas, beto.valor_desconto, beto.abonos_horas], [0.5, 6.67, 0.5]);
  assert.equal((await api('/api/folha/ponto-resumo?competencia=2026-13x', { token })).status, 400);
  assert.equal((await api('/api/folha/ponto-resumo?competencia=2026-12')).status, 401);

  const folha = await api('/api/folha/gerar', { method:'POST', token, body:{ competencia:'2026-12', funcionarios:[{ id:ids['ANA-FOLHA'], faltas:0, extras:0 }, { id:ids['BETO-FOLHA'], faltas:0, extras:0 }] } });
  assert.equal(folha.json.sucesso, true, JSON.stringify(folha.json));
  const fa = folha.json.geradas.find(g => String(g.funcionario_id) === String(ids['ANA-FOLHA']));
  const fb = folha.json.geradas.find(g => String(g.funcionario_id) === String(ids['BETO-FOLHA']));
  assert.equal(fa.total_proventos, 2366.64);
  assert.deepEqual([fa.valor_hora_convencional, fa.valor_hora_extra, fa.valor_hora_feriado, fa.ponto_horas_extras, fa.ponto_extras_valor, fa.ponto_feriado_valor, fa.ponto_excedente_horas], [13.33, 20, 26.67, 3, 60, 106.64, 1]);
  assert.equal(fb.total_proventos, 2193.33);
  assert.equal(fb.ponto_desconto_valor, 6.67);

  // Mes sem ponto: folha identica a antes (so salario)
  const semPonto = await api('/api/folha/gerar', { method:'POST', token, body:{ competencia:'2026-11', funcionarios:[{ id:ids['ANA-FOLHA'], faltas:0, extras:0 }] } });
  assert.equal(semPonto.json.geradas[0].total_proventos, 2200);

  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  assert.ok(!dash.includes('data-view="ponto-usuario"'), 'sem Meu Ponto no menu do PDV');
  assert.ok(dash.includes('app-tile-name">Comandas</span>'), 'tile Comandas no PDV');
  for (const trecho of ['Valor da hora extra confirmado', 'Hora integral de feriado', 'Detalhe da hora deste cargo', 'Ponto do mês → folha', 'Excedente acima de 2h extras/dia', 'Horas extras do ponto', 'Desconto de horas do ponto', 'Feriado trabalhado','Editar marcação (ADM)','ehAdminAtual()']) assert.ok(dash.includes(trecho), trecho);
});
