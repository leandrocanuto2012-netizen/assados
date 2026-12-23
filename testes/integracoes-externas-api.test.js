'use strict';
/* Integracoes externas API: matriz segmento, pendente honesto,
   segredo cifrado/mascarado, operacional barrado (Leandro 23/12). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ext-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-externas-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:'',CONECTOR_WEBHOOK_CHAVE:'chave-sintetica-teste-local-123456'},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

async function empresa(segmento, rotulo){
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:rotulo+' Ltda',nome_adm:'Adm '+rotulo,email:rotulo.toLowerCase()+'@exemplo.com',matricula:'ADM-'+rotulo.toUpperCase(),senha:SENHA,segmento}});
  assert.ok(cad.json.empresa && cad.json.empresa.id, JSON.stringify(cad.json));
  const num=cad.json.empresa.id;
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-'+rotulo.toUpperCase(),senha:SENHA}});
  assert.ok(login.json.token, JSON.stringify(login.json));
  const concluir=await api('/api/primeiro-acesso/concluir',{method:'POST',token:login.json.token,body:{segmento,usar_padrao:true}});
  assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
  return { num, token: login.json.token, modulos: concluir.json.modulos };
}

test('matriz: iFood so alimentacao, Uber todos, PDV logistica', async () => {
  const vest = await empresa('vestuario', 'VestExt');
  assert.ok(!vest.modulos.includes('ifood'), 'vestuario sem ifood: '+vest.modulos);
  assert.ok(vest.modulos.includes('uber'), 'vestuario com uber');
  const log = await empresa('logistica_armazens', 'LogExt');
  assert.ok(!log.modulos.includes('ifood'), 'logistica sem ifood');
  assert.ok(log.modulos.includes('uber') && log.modulos.includes('pdv'), 'logistica uber+pdv: '+log.modulos);
  const pad = await empresa('padaria', 'PadExt');
  assert.ok(pad.modulos.includes('ifood') && pad.modulos.includes('uber'), 'padaria ifood+uber');
  // iFood nao configura fora de alimentacao
  const barrado = await api('/api/integracoes/externas/configurar',{method:'POST',token:vest.token,body:{integracao:'ifood',client_id:'x',client_secret:'y',merchant_id:'z'}});
  assert.equal(barrado.status,403,JSON.stringify(barrado.json));
});

test('uber pendente honesto, segredo nao volta, cotar 409 sem teste', async () => {
  const pad = await empresa('restaurante', 'RestExt');
  const antes = await api('/api/integracoes/externas',{token:pad.token});
  assert.equal(antes.json.integracoes.uber.estado,'aguardando_preenchimento');
  assert.equal(antes.json.integracoes.uber.efetiva,false);
  const salvar = await api('/api/integracoes/externas/configurar',{method:'POST',token:pad.token,body:{integracao:'uber',customer_id:'cust-teste',client_id:'cid-teste',client_secret:'segredo-teste-123',ambiente:'teste'}});
  assert.equal(salvar.json.sucesso,true,JSON.stringify(salvar.json));
  assert.equal(salvar.json.integracao.estado,'aguardando_teste');
  assert.ok(!JSON.stringify(salvar.json).includes('segredo-teste-123'),'segredo nao volta');
  assert.equal(salvar.json.integracao.client_secret_preenchido,true);
  const cotar = await api('/api/uber/cotar',{method:'POST',token:pad.token,body:{pickup_address:'A',dropoff_address:'B'}});
  assert.equal(cotar.status,409,'sem teste ok nao cota: '+JSON.stringify(cotar.json));
  const ifood = await api('/api/ifood/status',{token:pad.token});
  assert.equal(ifood.json.conectado,false);
  assert.equal(ifood.json.taxa_media,null,'sem taxa inventada');
  // operacional barrado
  const func=await api('/api/funcionarios',{method:'POST',token:pad.token,body:{nome:'Func Ext',matricula:'FUNC-EXT',senha:SENHA,cargo:'atendente',nivel_permissao:3}});
  if(func.json && func.json.sucesso!==false){
    const loginF=await api('/api/login',{method:'POST',body:{nome_empresa:String(pad.num),matricula:'FUNC-EXT',senha:SENHA}});
    if(loginF.json.token){
      const negado=await api('/api/integracoes/externas',{token:loginF.json.token});
      assert.equal(negado.status,403,'operacional barrado: '+JSON.stringify(negado.json));
    }
  }
});
