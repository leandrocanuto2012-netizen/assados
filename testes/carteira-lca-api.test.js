'use strict';
/** Trava de segmento + cartão de identidade + login por número (19/12/2026).
 * Executar: node --test testes/segmento-travado-cartao-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-seg-cartao-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-segmento-123'; // sintética local
let child = null, base = '', porta = 0, logs = '';
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:'',INFINITEPAY_WEBHOOK_TOKEN:'tok-teste-inf',CONECTOR_WEBHOOK_CHAVE:'material-teste-cifra-carteira'},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('carteira honesta, permissoes e isolamento', async () => {
  await subir();
  assert.equal((await api('/api/carteira')).status,401);
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Carteira Teste Ltda',nome_adm:'Adm',email:'c@exemplo.com',matricula:'ADM-CART',senha:SENHA}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const login = await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-CART',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  const c = await api('/api/carteira',{token});
  assert.equal(c.status,200,JSON.stringify(c.json));
  assert.equal(c.json.carteira.saldo,null,'sem saldo inventado');
  assert.deepEqual(c.json.carteira.extrato,[]);
  assert.equal(c.json.carteira.cartoes.length,4);
  assert.equal(c.json.carteira.cartoes[3].tipo,'InfinitePay');
  assert.equal(c.json.carteira.conexoes.infinitepay.status,'desconectado');
  assert.equal(c.json.carteira.conexoes.cora.status,'desconectado');
  const sol = await api('/api/carteira/conexao',{method:'POST',token,body:{provedor:'asaas',acao:'solicitar'}});
  assert.equal(sol.json.status,'aguardando_chaves');
  assert.equal((await api('/api/carteira/conexao',{method:'POST',token,body:{provedor:'x',acao:'solicitar'}})).status,400);
  assert.equal((await api('/api/carteira/conexao',{method:'POST',token,body:{}})).status,400);
  const des = await api('/api/carteira/conexao',{method:'POST',token,body:{provedor:'asaas',acao:'desconectar'}});
  assert.equal(des.json.status,'desconectado');
  // InfinitePay: conectar, webhook sem token 401, venda entra no extrato, duplicada não repete, desligar some
  const empId=cad.json.empresa.id;
  const wh=(body,tk)=>fetch(base+'/api/carteira/infinitepay/webhook',{method:'POST',headers:{'Content-Type':'application/json',...(tk?{'x-infinitepay-token':tk}:{})},body:JSON.stringify(body)}).then(async r=>({status:r.status,json:await r.json().catch(()=>null)}));
  assert.equal((await wh({empresa_id:empId,valor:10,referencia:'v1'})).status,401);
  assert.equal((await wh({empresa_id:empId,valor:10,referencia:'v1'},'tok-teste-inf')).status,403,'desligada recusa');
  const solInf=await api('/api/carteira/conexao',{method:'POST',token,body:{provedor:'infinitepay',acao:'solicitar'}});
  assert.equal(solInf.json.status,'aguardando_chaves');
  assert.equal((await wh({empresa_id:empId,valor:-5,referencia:'v1'},'tok-teste-inf')).status,400);
  assert.equal((await wh({empresa_id:999999,valor:10,referencia:'v1'},'tok-teste-inf')).status,404);
  const venda=await wh({empresa_id:empId,valor:49.9,referencia:'v1',descricao:'Venda maquininha'},'tok-teste-inf');
  assert.equal(venda.json.registrada,true,JSON.stringify(venda.json));
  assert.equal((await wh({empresa_id:empId,valor:49.9,referencia:'v1'},'tok-teste-inf')).json.duplicada,true);
  const c2=await api('/api/carteira',{token});
  assert.equal(c2.json.carteira.extrato.length,1);
  assert.equal(c2.json.carteira.extrato[0].valor,49.9);
  assert.equal(c2.json.carteira.saldo,null,'saldo segue honesto');
  await api('/api/carteira/conexao',{method:'POST',token,body:{provedor:'infinitepay',acao:'desconectar'}});
  const c3=await api('/api/carteira',{token});
  assert.deepEqual(c3.json.carteira.extrato,[],'desligada nao mostra vendas');
  // Campos de chave por provedor: cifrada, só máscara de volta.
  assert.equal((await api('/api/carteira/chaves',{method:'POST',body:{provedor:'asaas',api_key:'$aact_hmlg_chave-teste-1234'}})).status,401,'sem sessão');
  assert.equal((await api('/api/carteira/chaves',{method:'POST',token,body:{provedor:'x',api_key:'1234567890'}})).status,400,'provedor inválido');
  assert.equal((await api('/api/carteira/chaves',{method:'POST',token,body:{provedor:'asaas',api_key:'curta'}})).status,400,'chave curta recusada');
  const salvou=await api('/api/carteira/chaves',{method:'POST',token,body:{provedor:'asaas',api_key:'$aact_hmlg_chave-teste-1234'}});
  assert.equal(salvou.json.sucesso,true,JSON.stringify(salvou.json)); assert.equal(salvou.json.mascara,'••••1234');
  assert.ok(!JSON.stringify(salvou.json).includes('chave-teste'),'chave inteira nunca volta');
  const c4=await api('/api/carteira',{token});
  assert.equal(c4.json.carteira.conexoes.asaas.chave_configurada,true);
  assert.equal(c4.json.carteira.conexoes.asaas.mascara,'••••1234');
  assert.ok(!JSON.stringify(c4.json).includes('chave-teste'),'GET não vaza chave');
  const salvouInf=await api('/api/carteira/chaves',{method:'POST',token,body:{provedor:'infinitepay',handle:'$minhaloja',api_key:'inchk_teste_9876',webhook_token:'tok-wh-123456'}});
  assert.equal(salvouInf.json.handle,'minhaloja','handle sem $');
  const testeInf=await api('/api/carteira/chaves/testar',{method:'POST',token,body:{provedor:'infinitepay'}});
  assert.equal(testeInf.json.teste.ok,true);
  const testeCora=await api('/api/carteira/chaves/testar',{method:'POST',token,body:{provedor:'cora'}});
  assert.equal(testeCora.json.teste.ok,false,'sem chave, honesto');
  const apagou=await api('/api/carteira/chaves',{method:'POST',token,body:{provedor:'asaas',acao:'apagar'}});
  assert.equal(apagou.json.chave_configurada,false);
  const c5=await api('/api/carteira',{token});
  assert.equal(c5.json.carteira.conexoes.asaas.chave_configurada,false,'apagada some');
});
