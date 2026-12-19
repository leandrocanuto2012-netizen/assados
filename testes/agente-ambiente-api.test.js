'use strict';
/** Porta de agente: /ambiente com escopo + catálogo público llms.txt/JSON.
 * Executar: node --test testes/agente-ambiente-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-agente-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-agente-123'; // sintética local
let child = null, base = '', porta = 0, logs = '';
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token,chave}={}){const h={};if(token)h.Authorization='Bearer '+token;if(chave!==undefined)h['X-Api-Key']=chave;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('ambiente exige escopo, isola empresa e catálogo público só vitrine', async () => {
  await subir();
  assert.equal((await api('/api/conector/v1/ambiente')).status,401,'sem chave');
  assert.equal((await api('/api/conector/v1/ambiente',{chave:'lixo'})).status,401);
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Agente Teste Ltda',nome_adm:'Adm',email:'a@exemplo.com',matricula:'ADM-AG',senha:SENHA}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const empId=cad.json.empresa.id;
  const login = await api('/api/login',{method:'POST',body:{nome_empresa:String(empId),matricula:'ADM-AG',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  const semAmb = await api('/api/conector-ia/chaves',{method:'POST',token,body:{nome:'Só vendas',escopos:['vendas']}}); assert.equal(semAmb.status,201,JSON.stringify(semAmb.json));
  const neg=await api('/api/conector/v1/ambiente',{chave:semAmb.json.chave}); assert.equal(neg.status,403,'sem escopo ambiente '+JSON.stringify(neg.json)+' chave='+(semAmb.json.chave||'').slice(0,20));
  const comAmb = await api('/api/conector-ia/chaves',{method:'POST',token,body:{nome:'Agente JIM',escopos:['ambiente','vendas','agenda','tarefas','vencimentos','pedidos','clientes','funcionarios']}});
  const desligado = await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave});
  assert.equal(desligado.status,403,'padrão desligado'); assert.equal(desligado.json.agente_desligado,true);
  assert.equal((await api('/api/carteira/agente',{method:'POST',token,body:{ligado:'sim'}})).status,400);
  const ligou = await api('/api/carteira/agente',{method:'POST',token,body:{ligado:true}});
  assert.equal(ligou.json.agente.ligado,true); assert.ok(ligou.json.agente.por);
  const r = await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.ambiente.empresa.id,empId);
  assert.equal(r.json.ambiente.carteira.saldo,null,'saldo honesto');
  assert.ok('vendas' in r.json.ambiente,'fatia vendas liberada');
  assert.ok(!('contas' in r.json.ambiente),'contas sem escopo não vaza');
  for (const f of ['agenda','tarefas','vencimentos','pedidos','clientes','funcionarios']) assert.ok(f in r.json.ambiente,'fatia '+f);
  assert.equal((await api('/api/conector/v1/agenda',{chave:comAmb.json.chave})).status,200);
  assert.equal((await api('/api/conector/v1/agenda',{chave:semAmb.json.chave})).status,403,'agenda sem escopo');
  const cart = await api('/api/carteira',{token});
  assert.equal(cart.json.carteira.agente.ligado,true); assert.ok(cart.json.carteira.agente.historico.length>=1);
  await api('/api/carteira/agente',{method:'POST',token,body:{ligado:false}});
  assert.equal((await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave})).status,403,'desligou corta');
  await api('/api/carteira/agente',{method:'POST',token,body:{ligado:true}});
  assert.equal((await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave})).status,200,'religou volta');
  const cat = await api('/api/agente/catalogo?loja='+empId);
  assert.equal(cat.status,200); assert.equal(cat.json.empresa.id,empId);
  assert.ok(Array.isArray(cat.json.produtos));
  assert.ok(!JSON.stringify(cat.json).includes('custo'),'sem custo interno');
  const llms = await fetch(base+'/llms.txt?loja='+empId);
  assert.equal(llms.status,200);
  assert.ok((await llms.text()).includes('Agente Teste'));
  assert.equal((await api('/api/agente/catalogo?loja=999999')).status,404,'loja inexistente');
  const oa = await api('/api/conector/v1/openapi.json');
  assert.ok(oa.json.paths['/api/conector/v1/ambiente'],'openapi lista ambiente');
  await api('/api/ti/horario-acesso',{method:'POST',token,body:{ativo:false,inicio:'07:00',fim:'19:00',dias:[0,1,2,3,4,5,6]}});
  // Recorte Leandro: ADM e financeiro com permissão usam o agente;
  // funcionário sem permissão não liga nem usa.
  for (const [nome,mat,role] of [['Fin','FIN-AG','financeiro'],['Op','OP-AG','operador']]) {
    const f = await api('/api/funcionarios/salvar',{method:'POST',token,body:{nome,matricula:mat,senha:SENHA,role,salario_base:2000}});
    assert.equal(f.json.sucesso,true,JSON.stringify(f.json));
  }
  const loginFin=await api('/api/login',{method:'POST',body:{nome_empresa:String(empId),matricula:'FIN-AG',senha:SENHA}}); const tokFin=loginFin.json.token||loginFin.json.sessao_token; assert.ok(tokFin,JSON.stringify(loginFin.json));
  const loginOp=await api('/api/login',{method:'POST',body:{nome_empresa:String(empId),matricula:'OP-AG',senha:SENHA}}); const tokOp=loginOp.json.token||loginOp.json.sessao_token; assert.ok(tokOp,JSON.stringify(loginOp.json));
  assert.ok(tokFin&&tokOp);
  assert.equal((await api('/api/carteira',{token:tokOp})).status,403,'operador sem permissão não usa');
  assert.equal((await api('/api/carteira/agente',{method:'POST',token:tokOp,body:{ligado:false}})).status,403,'operador não desliga');
  assert.equal((await api('/api/carteira',{token:tokFin})).status,200,'financeiro usa carteira');
  const finDesligou=await api('/api/carteira/agente',{method:'POST',token:tokFin,body:{ligado:false}});
  assert.equal(finDesligou.status,200,JSON.stringify(finDesligou.json)); assert.equal(finDesligou.json.agente.ligado,false); assert.equal(finDesligou.json.agente.por,'FIN-AG','auditoria registra quem');
  assert.equal((await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave})).status,403,'financeiro desligou corta');
  await api('/api/carteira/agente',{method:'POST',token:tokFin,body:{ligado:true}});
  assert.equal((await api('/api/conector/v1/ambiente',{chave:comAmb.json.chave})).status,200,'financeiro religou volta');
  // Painel do agente embutido: conversa na sessão, dentro do painel.
  assert.equal((await api('/api/agente/perguntar',{method:'POST',body:{pergunta:'resumo'}})).status,401,'sem sessão');
  assert.equal((await api('/api/agente/perguntar',{method:'POST',token:tokOp,body:{pergunta:'resumo'}})).status,403,'operador não conversa');
  assert.equal((await api('/api/agente/perguntar',{method:'POST',token,body:{pergunta:'  '}})).status,400,'pergunta vazia');
  const resp=await api('/api/agente/perguntar',{method:'POST',token,body:{pergunta:'resumo do ambiente'}});
  assert.equal(resp.status,200,JSON.stringify(resp.json)); assert.ok(resp.json.resposta.includes('Agente Teste'),'resposta da própria empresa');
  const respFin=await api('/api/agente/perguntar',{method:'POST',token:tokFin,body:{pergunta:'quais os vencimentos?'}});
  assert.equal(respFin.status,200); assert.ok(/Sem dados|Vencimentos/.test(respFin.json.resposta),'honesto sem inventar');
  await api('/api/carteira/agente',{method:'POST',token,body:{ligado:false}});
  const desligadoPainel=await api('/api/agente/perguntar',{method:'POST',token,body:{pergunta:'agenda'}});
  assert.equal(desligadoPainel.status,403,'desligado não conversa'); assert.equal(desligadoPainel.json.agente_desligado,true);
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(dash.includes('agente-drawer')&&dash.includes('agente-fab'),'drawer embutido no painel');
});
