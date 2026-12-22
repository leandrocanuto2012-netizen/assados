'use strict';
/* Cadastro publico nao pode ser barrado pela sessao master/LGPD (22/12/2026).
   Executar: node --test testes/cadastro-publico-master-lgpd-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-cad-publico-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-cadastro-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base='http://127.0.0.1:'+porta;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('nao subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('cadastro publico logistica com sessao master sem liberacao, duplicado e orfa', async () => {
  const cadBase = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Base Cadastro',nome_adm:'Adm Base',email:'base@exemplo.com',matricula:'ADM-BASE-CAD',senha:SENHA,segmento:'padaria'}});
  assert.equal(cadBase.json.sucesso,true,JSON.stringify(cadBase.json));
  const idBase = cadBase.json.empresa.id;
  const loginBase = await api('/api/login',{method:'POST',body:{nome_empresa:String(idBase),matricula:'ADM-BASE-CAD',senha:SENHA}});
  assert.ok(loginBase.json.token,JSON.stringify(loginBase.json));

  // Master dentro da empresa, depois liberacao revogada: dados internos
  // continuam barrados, mas cadastro publico de OUTRA empresa nao pode cair.
  await parar();
  const dados = JSON.parse(fs.readFileSync(DATA_FILE,'utf8'));
  const admBase = dados.funcionarios.find(f=>f.matricula==='ADM-BASE-CAD');
  dados.funcionarios.push({...admBase,id:900002,matricula:'ADM',nome:'Master Teste',empresa_id:1});
  dados.empresas.push({id:900003,nome:'Teste Logistica Orfa Ltda',razao_social:'Teste Logistica Orfa Ltda',cnpj:null,segmento:'logistica_armazens',plano:'trial',trial_ate:'2027-01-21',status:'ativa',criado_em:new Date().toISOString()});
  fs.writeFileSync(DATA_FILE,JSON.stringify(dados));
  await subir();
  const loginBase2 = await api('/api/login',{method:'POST',body:{nome_empresa:String(idBase),matricula:'ADM-BASE-CAD',senha:SENHA}});
  const lib = await api('/api/admin/master-acesso',{method:'POST',token:loginBase2.json.token,body:{liberado:true}});
  assert.equal(lib.json.sucesso,true,JSON.stringify(lib.json));
  const loginMaster = await api('/api/login',{method:'POST',body:{nome_empresa:String(idBase),matricula:'ADM',senha:SENHA}});
  assert.ok(loginMaster.json.token,JSON.stringify(loginMaster.json));
  assert.equal(loginMaster.json.master,true);
  const rev = await api('/api/admin/master-acesso',{method:'POST',token:loginBase2.json.token,body:{liberado:false}});
  assert.equal(rev.json.sucesso,true,JSON.stringify(rev.json));
  const interno = await api('/api/clientes',{token:loginMaster.json.token});
  assert.equal(interno.status,403,JSON.stringify(interno.json));
  assert.equal(interno.json.master_sem_liberacao,true);

  const corpo = {nome_empresa:'Teste Logistica Cadastro Ltda',nome_adm:'Adm Logistica',email:'adm-log-cad@exemplo.com',matricula:'ADM-LOG-CAD',senha:SENHA,segmento:'logistica_armazens',plano:'completo'};
  const cad = await api('/api/cadastro-empresa',{method:'POST',token:loginMaster.json.token,body:corpo});
  assert.equal(cad.status,201,JSON.stringify(cad.json));
  assert.equal(cad.json.sucesso,true);
  assert.equal(cad.json.empresa.segmento,'logistica_armazens');
  const login = await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-LOG-CAD',senha:SENHA}});
  assert.ok(login.json.token,JSON.stringify(login.json));
  const concluir = await api('/api/primeiro-acesso/concluir',{method:'POST',token:login.json.token,body:{segmento:'logistica_armazens',usar_padrao:true}});
  assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
  for(const m of ['logarm-seco','logarm-frio','logarm-anvisa','logarm-detran','logarm-simuladores','logarm-cobrancas','estoque-wms','transporte','financeiro'])
    assert.ok(concluir.json.modulos.includes(m),'sem '+m);

  // Reenvio identico: mesma empresa, sem duplicar. Senha diferente: 409.
  const reenvio = await api('/api/cadastro-empresa',{method:'POST',token:loginMaster.json.token,body:corpo});
  assert.equal(reenvio.status,200,JSON.stringify(reenvio.json));
  assert.equal(reenvio.json.empresa.id,cad.json.empresa.id);
  assert.equal(reenvio.json.ja_existia,true);
  const duplicado = await api('/api/cadastro-empresa',{method:'POST',body:{...corpo,senha:SENHA+'-outra'}});
  assert.equal(duplicado.status,409,JSON.stringify(duplicado.json));
  assert.equal(duplicado.json.sucesso,false);

  // Vazio/invalido nao cria empresa.
  for(const body of [{},{...corpo,nome_empresa:'  '},{...corpo,email:'ruim'},{...corpo,segmento:'inexistente'},{...corpo,senha:'curta'}]) {
    const r = await api('/api/cadastro-empresa',{method:'POST',token:loginMaster.json.token,body});
    assert.equal(r.status,400,JSON.stringify(r.json));
    assert.equal(r.json.sucesso,false);
  }

  // Empresa orfa (sem ADM) e reparada no mesmo numero, sem duplicar.
  const orfa = await api('/api/cadastro-empresa',{method:'POST',token:loginMaster.json.token,body:{nome_empresa:'Teste Logistica Orfa Ltda',nome_adm:'Adm Orfa',email:'adm-orfa@exemplo.com',matricula:'ADM-ORFA',senha:SENHA,segmento:'logistica_armazens'}});
  assert.equal(orfa.json.sucesso,true,JSON.stringify(orfa.json));
  assert.equal(orfa.json.empresa.id,900003);
  const loginOrfa = await api('/api/login',{method:'POST',body:{nome_empresa:'900003',matricula:'ADM-ORFA',senha:SENHA}});
  assert.ok(loginOrfa.json.token,JSON.stringify(loginOrfa.json));

  const conf1 = await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:'1'}});
  assert.equal(conf1.json.sucesso,true);
});
