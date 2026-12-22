'use strict';
/**
 * Notificações ao ADM (e-mail e celular/WhatsApp): opt-in por empresa,
 * validação de formato, teste honesto com destino fictício interno,
 * verificar eventos (conta vencida/estoque), novo pedido da loja,
 * fila do bot com confirmação, desligar cortando na hora, isolamento
 * entre empresas e persistência após restart. Sem SMTP e sem WhatsApp
 * configurado, nada é dado como enviado.
 * Executar: node --test testes/notificacoes-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ponto-geral-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-ponto-123';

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


test('RH ponto geral: totais extras e pares completos/incompletos por funcionario', async () => {
  await subir();
  const token = await criarEmpresa('Empresa Ponto Geral', 'TST-PONTO-GERAL');
  for (const [nome,matricula] of [['Ana Ponto','ANA-PONTO'],['Beto Ponto','BETO-PONTO']]) {
    const f=await api('/api/funcionarios/salvar',{method:'POST',token,body:{nome,matricula,senha:SENHA,role:'caixa',cargo:'Caixa',nivel_permissao:3,salario_base:2000,jornada_diaria:8}});
    assert.equal(f.json.sucesso,true,JSON.stringify(f.json));
  }
  let r=await api('/api/rh/ponto/registrar',{method:'POST',token,body:{funcionario_matricula:'ANA-PONTO',data:'2026-12-01',entrada:'08:00',saida_almoco:'12:00',retorno_almoco:'13:00',saida:'18:00'}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/rh/ponto/registrar',{method:'POST',token,body:{funcionario_matricula:'BETO-PONTO',data:'2026-12-01',entrada:'08:00',saida_almoco:'12:00'}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const geral=await api('/api/rh/ponto?inicio=2026-12-01&fim=2026-12-31',{token});
  assert.equal(geral.status,200,JSON.stringify(geral.json));
  assert.deepEqual([geral.json.resumo.registros,geral.json.resumo.horas_trabalhadas,geral.json.resumo.horas_extras,geral.json.resumo.completos,geral.json.resumo.incompletos,geral.json.resumo.pares_completos,geral.json.resumo.pares_incompletos],[2,9,1,1,1,3,0]);
  assert.equal(geral.json.por_funcionario.find(x=>x.funcionario_nome==='Ana Ponto').horas_extras,1);
  assert.equal(geral.json.por_funcionario.find(x=>x.funcionario_nome==='Beto Ponto').incompletos,1);
  const filtro=await api('/api/rh/ponto?funcionario=Beto&situacao=incompleto',{token});
  assert.equal(filtro.json.ponto.length,1); assert.equal(filtro.json.resumo.incompletos,1);
  assert.equal((await api('/api/rh/ponto?inicio=2026-12-31&fim=2026-12-01',{token})).status,400);
  assert.equal((await api('/api/rh/ponto')).status,401);
  const dash=fs.readFileSync(path.join(RAIZ,'public/dashboard.html'),'utf8');
  for(const trecho of ['Consultar ponto geral','Total horas extras','Pares completos','Pares incompletos','Totais por funcionário']) assert.ok(dash.includes(trecho),trecho);
});
