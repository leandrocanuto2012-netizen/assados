'use strict';
/* iFood na API: sem credencial fica aguardando preenchimento (nada
   conecta sozinho), salvar nao conecta, segredo cifrado nao volta,
   operacional barrado na configuracao, gerente/financeiro acessam,
   webhook sem assinatura recusado, padaria nasce com modulo ifood.
   Sem chamada real ao iFood. Executar:
   node --test testes/ifood-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ifood-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-ifood-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:'',FISCAL_A1_CHAVE:'chave-teste-cifra',IFOOD_POLLING:'off'},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base='http://127.0.0.1:'+porta;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('nao subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token,headers}={}){const h={...(headers||{})};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j,texto:JSON.stringify(j)};}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('ifood api: pendente honesto, salvar nao conecta, permissoes e webhook', async () => {
  const dash = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  for (const trecho of ['Testar comunicação', 'Sincronizar pedidos agora', 'Salvar credenciais', 'acaoPedidoIfood', 'Aguardando preenchimento'])
    assert.ok(dash.includes(trecho), trecho);
  // Id UUID do pedido iFood vai entre aspas no onclick (sem aspas o
  // clique Confirmar quebrava em silencio, pedido 1843).
  assert.ok(dash.includes("acaoPedidoIfood('${d.id}','confirmar')"), 'confirmar com id entre aspas');
  assert.ok(!dash.includes("acaoPedidoIfood(${d.id},"), 'nenhuma acao iFood com id sem aspas');
  assert.ok(!dash.includes('taxa_media'), 'taxa inventada fora da tela');
  const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  assert.ok(!srv.includes('taxa_media: 12'), 'taxa inventada fora do servidor');

  const cad = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Padaria Teste iFood', nome_adm: 'Adm Teste', email: 'ifood@exemplo.com', matricula: 'ADM-IFOOD', senha: SENHA, segmento: 'padaria', plano: 'completo' } });
  assert.equal(cad.json.sucesso, true, JSON.stringify(cad.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula: 'ADM-IFOOD', senha: SENHA } });
  const token = login.json.token;
  assert.ok(token);

  // Sem credencial: aguardando preenchimento, testar/sincronizar 409.
  const st0 = await api('/api/ifood/status', { token });
  assert.equal(st0.json.status, 'aguardando_preenchimento');
  assert.equal(st0.json.conectado, false);
  assert.equal(st0.json.taxa_media, undefined);
  const testar0 = await api('/api/ifood/testar', { method: 'POST', token, body: {} });
  assert.equal(testar0.status, 409);
  assert.equal(testar0.json.pendente, true);
  const sinc0 = await api('/api/ifood/sincronizar', { method: 'POST', token, body: {} });
  assert.equal(sinc0.status, 409);

  // Salvar credencial (ficticia) NAO conecta: fica aguardando teste,
  // segredo nao volta e fica cifrado no arquivo de dados.
  const salvar = await api('/api/ifood/configurar', { method: 'POST', token, body: { client_id: 'client-ficticio', client_secret: 'secret-ficticio-123', merchant_id: 'merchant-ficticio', ambiente: 'sandbox' } });
  assert.equal(salvar.json.sucesso, true, salvar.texto);
  assert.equal(salvar.json.conectado, false);
  assert.equal(salvar.json.status, 'aguardando_teste');
  assert.ok(!salvar.texto.includes('secret-ficticio-123'));
  const st1 = await api('/api/ifood/status', { token });
  assert.equal(st1.json.status, 'aguardando_teste');
  assert.equal(st1.json.client_secret_preenchido, true);
  assert.ok(!st1.texto.includes('secret-ficticio-123') && !st1.texto.includes('client-ficticio'));
  await dormir(400);
  const bruto = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8') : '';
  if (bruto) assert.ok(!bruto.includes('secret-ficticio-123'), 'segredo cifrado no banco');

  // Acao em pedido inexistente / sem conexao: nada finge sucesso.
  const acao = await api('/api/ifood/pedido/acao', { method: 'POST', token, body: { pedido_id: 999999, acao: 'confirmar' } });
  assert.equal(acao.status, 404);

  // Webhook sem assinatura valida: 401, nenhum pedido criado.
  const hook = await api('/api/ifood/webhook', { method: 'POST', body: { id: 'evt-x', code: 'PLC', orderId: 'pedido-x', merchantId: 'merchant-ficticio' }, headers: { 'X-IFood-Signature': '0'.repeat(64) } });
  assert.equal(hook.status, 401);
  const pedidos = await api('/api/site/pedido/lista', { token });
  assert.equal((pedidos.json.pedidos || []).filter(p => p.origem === 'ifood').length, 0);

  // Operacional barrado na configuracao; gerente/financeiro acessam.
  for (const [mat, role, nivel, esperado] of [
    ['OPE-IFOOD', 'operador', 1, 403],
    ['GER-IFOOD', 'gerente', 5, 200],
    ['FIN-IFOOD', 'financeiro', 4, 200]
  ]) {
    const c = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: 'Teste ' + mat, matricula: mat, senha: SENHA, role, cargo: role, nivel_permissao: nivel, salario_base: 2500 } });
    assert.ok(c.status < 400, JSON.stringify(c.json));
    const excecao = await api('/api/ti/horario-acesso/excecao', { method: 'POST', token, body: { escopo: 'matricula', alvo: mat, tipo: 'sempre' } });
    assert.equal(excecao.json.sucesso, true, JSON.stringify(excecao.json));
    const l = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula: mat, senha: SENHA } });
    assert.ok(l.json.token, mat + ' login ' + JSON.stringify(l.json).slice(0, 200));
    const st = await api('/api/ifood/status', { token: l.json.token });
    assert.equal(st.status, esperado, mat + ' status iFood');
    if (esperado === 403) {
      const cfg = await api('/api/ifood/configurar', { method: 'POST', token: l.json.token, body: { merchant_id: 'x' } });
      assert.equal(cfg.status, 403);
      const tst = await api('/api/ifood/testar', { method: 'POST', token: l.json.token, body: {} });
      assert.equal(tst.status, 403);
    }
  }

  // Apagar credenciais desconecta e volta a aguardando preenchimento.
  const apagar = await api('/api/ifood/configurar', { method: 'POST', token, body: { apagar: true } });
  assert.equal(apagar.json.sucesso, true);
  const st2 = await api('/api/ifood/status', { token });
  assert.equal(st2.json.status, 'aguardando_preenchimento');
  assert.equal(st2.json.client_secret_preenchido, false);
});
