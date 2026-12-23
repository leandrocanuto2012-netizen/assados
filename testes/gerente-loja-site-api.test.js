'use strict';
/** Gerente ve e edita a loja/site (Leandro 23/12): menu Loja Online
 * inteiro, grava config com a propria senha; operacional barrado no
 * servidor; ADM continua. Executar:
 * node --test testes/gerente-loja-site-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ger-loja-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-loja-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token,headers}={}){const h={...(headers||{})};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
async function login(num,matricula,admToken){
  let l=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula,senha:SENHA}});
  if(l.status===403&&l.json.requer_codigo_liberacao){
    const d=await api('/api/ti/codigo-liberacao',{method:'POST',token:admToken,body:{matricula}});
    assert.equal(d.json.sucesso,true,JSON.stringify(d.json));
    l=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula,senha:SENHA,codigo_liberacao:d.json.codigo}});
  }
  assert.equal(l.status,200,matricula+' '+JSON.stringify(l.json));
  return l.json.token;
}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('gerente de logistica ve/edita loja; operador barrado; ADM continua',async()=>{
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Log Gerente Loja Ltda',nome_adm:'Adm Loja',email:'adm-loja@exemplo.com',matricula:'ADM-LOJA',senha:SENHA,segmento:'logistica_armazens',plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num=cad.json.empresa.id;
  const adm=await login(num,'ADM-LOJA',null);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento:'logistica_armazens',usar_padrao:true}});
  for(const [mat,role,nivel] of [['GER-LOJA','gerente',5],['OPE-LOJA','operador-logistico',3],['MOT-LOJA','motorista',2]]){
    const c=await api('/api/funcionarios/salvar',{method:'POST',token:adm,body:{nome:'Teste '+mat,matricula:mat,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:3000}});
    assert.equal(c.json.sucesso,true,mat+' '+JSON.stringify(c.json));
  }
  const ger=await login(num,'GER-LOJA',adm);
  const ope=await login(num,'OPE-LOJA',adm);
  const mot=await login(num,'MOT-LOJA',adm);

  // gerente enxerga a loja: pedidos, clientes e acessos do site
  for(const rota of ['/api/site/pedidos','/api/site/clientes','/api/site/stats']){
    const r=await api(rota,{token:ger});
    assert.equal(r.status,200,'gerente '+rota+' '+JSON.stringify(r.json));
  }
  // gerente edita a loja com a propria senha e a releitura confirma
  const salva=await api('/api/site/config',{method:'POST',token:ger,headers:{'X-Confirm-Password':SENHA},body:{matricula:'GER-LOJA',config:{nomeLoja:'Loja do Gerente Teste',titulo:'Loja do Gerente Teste',descricao:'Editado pelo gerente'}}});
  assert.equal(salva.status,200,JSON.stringify(salva.json));
  assert.equal(salva.json.sucesso,true,JSON.stringify(salva.json));
  const conf=await api('/api/site/config?loja='+num,{token:ger});
  assert.equal(conf.json.config.nomeLoja,'Loja do Gerente Teste',JSON.stringify(conf.json));
  // senha errada nao grava
  const errada=await api('/api/site/config',{method:'POST',token:ger,headers:{'X-Confirm-Password':'errada-123'},body:{matricula:'GER-LOJA',config:{nomeLoja:'Nao Grava'}}});
  assert.equal(errada.status,401,JSON.stringify(errada.json));

  // operacional: nao ve pedidos/clientes e nao edita a loja
  for(const [nome,token,mat] of [['operador',ope,'OPE-LOJA'],['motorista',mot,'MOT-LOJA']]){
    assert.equal((await api('/api/site/pedidos',{token})).status,403,nome+' pedidos');
    assert.equal((await api('/api/site/clientes',{token})).status,403,nome+' clientes');
    const neg=await api('/api/site/config',{method:'POST',token,headers:{'X-Confirm-Password':SENHA},body:{matricula:mat,config:{nomeLoja:'Invasao '+nome}}});
    assert.equal(neg.status,403,nome+' editar '+JSON.stringify(neg.json));
  }
  const conf2=await api('/api/site/config?loja='+num,{token:adm});
  assert.equal(conf2.json.config.nomeLoja,'Loja do Gerente Teste','operacional nao alterou');

  // ADM continua editando
  const admSalva=await api('/api/site/config',{method:'POST',token:adm,headers:{'X-Confirm-Password':SENHA},body:{matricula:'ADM-LOJA',config:{nomeLoja:'Loja do ADM Teste',titulo:'Loja do ADM Teste'}}});
  assert.equal(admSalva.json.sucesso,true,JSON.stringify(admSalva.json));

  // front: gerente/nivel 5 com a Loja Online; operacional sem site-config
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(dash.includes("'site-config','site-stats','site-clientes','site-pedidos','site-eventos'"),'front gerente com loja');
  assert.ok(!/MODULOS_SO_ADM_FRONT=\[[^\]]*site-/.test(dash),'site fora do so-ADM front');
  const perm=fs.readFileSync(path.join(RAIZ,'permissoes.js'),'utf8');
  assert.ok(!/MODULOS_SO_ADM = \[[^\]]*site-/.test(perm),'site fora do so-ADM servidor');
});
