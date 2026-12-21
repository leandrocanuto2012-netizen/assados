'use strict';
/** Produção online de balcão panificadora (21/12/2026). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-balcao-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-balcao-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error(logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('basicos padaria idempotente zero', async () => {
  assert.equal((await api('/api/produtos/basicos-padaria',{method:'POST',body:{}})).status,401);
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Basicos',nome_adm:'Adm',email:'bas@exemplo.com',matricula:'ADM-BAS',senha:SENHA}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-BAS',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  const r1=await api('/api/produtos/basicos-padaria',{method:'POST',token,body:{}});
  assert.equal(r1.json.sucesso,true,JSON.stringify(r1.json)); assert.equal(r1.json.inseridos.length,41);
  assert.equal(r1.json.receita_lanche_criada,true);
  const r2=await api('/api/produtos/basicos-padaria',{method:'POST',token,body:{}});
  assert.equal(r2.json.inseridos.length,0); assert.equal(r2.json.ja_existiam.length,41);
  const lista=await api('/api/produtos',{token});
  const bas=lista.json.produtos.filter(p=>String(p.sku||'').startsWith('PAD-'));
  assert.equal(bas.length,41); assert.ok(bas.every(p=>Number(p.estoque||0)===0&&Number(p.preco_venda||0)===0));
  assert.ok(bas.find(p=>p.sku==='PAD-MAIONESE').unidade==='vidro');
  const loc=await api('/api/producao/estoque/localizacao',{token});
  for(const sku of ['PAD-QUEIJO','PAD-PRESUNTO','PAD-MAIONESE']){const it=loc.json.itens.find(i=>i.sku===sku);assert.ok(it&&it.balcao===0&&it.total===0,sku);}
});
