'use strict';
/** Trava de segmento + cartão de identidade + login por número (19/12/2026).
 * Executar: node --test testes/segmento-travado-cartao-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-menu-seg-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-segmento-123'; // sintética local
let child = null, base = '', porta = 0, logs = '';
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});


test('menu dinamico pelo segmento vigente: papelaria nao vaza para padaria', async () => {
  await subir();
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Menu Ltda',nome_adm:'Adm Menu',email:'menu@exemplo.com',matricula:'ADM-MENU',senha:SENHA,segmento:'padaria'}});
  const num=cad.json.empresa.id;
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-MENU',senha:SENHA}});
  const token=login.json.token;
  const concluir=await api('/api/primeiro-acesso/concluir',{method:'POST',token,body:{segmento:'padaria',usar_padrao:true}});
  assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
  assert.ok(concluir.json.modulos.includes('pad-encomendas-bolos'), JSON.stringify(concluir.json.modulos));
  // injeta master + seleção antiga com papelaria (cache/permissão velha)
  await parar();
  const dados=JSON.parse(fs.readFileSync(DATA_FILE,'utf8'));
  const adm=dados.funcionarios.find(f=>f.matricula==='ADM-MENU');
  dados.funcionarios.push({...adm,id:900002,matricula:'ADM',nome:'Master Teste',empresa_id:1});
  const cfg=(dados.configuracoes_sistema||[]).find(c=>c.chave==='primeiro_acesso_estado'&&Number(c.empresa_id)===Number(num));
  if(cfg){ const est=JSON.parse(cfg.valor); est.modulos=[...(est.modulos||[]),'pap-copias','papelaria']; cfg.valor=JSON.stringify(est); }
  fs.writeFileSync(DATA_FILE,JSON.stringify(dados));
  await subir();
  const loginMaster=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM',senha:SENHA}});
  assert.equal(loginMaster.json.master,true);
  // master não troca segmento definido (regra 21/12/2026)
  const troca=await api('/api/admin/configuracoes',{method:'POST',token:loginMaster.json.token,body:{empresa_segmento:'papelaria'}});
  assert.equal(troca.status,403,JSON.stringify(troca.json));
  // ADM comum loga: identidade/menu recalculados do servidor
  const login2=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-MENU',senha:SENHA}});
  const idt=await api('/api/empresa-publica',{token:login2.json.token});
  assert.equal(idt.json.segmento,'padaria'); assert.equal(idt.json.menu_segmento,'padaria');
  assert.ok(idt.json.modulos_ativos.includes('pad-encomendas-bolos'),JSON.stringify(idt.json.modulos_ativos));
  assert.ok(!idt.json.modulos_ativos.some(m=>String(m).startsWith('pap-')||m==='papelaria'),'sem papelaria: '+idt.json.modulos_ativos);
  const pa=await api('/api/primeiro-acesso',{token:login2.json.token});
  assert.ok(!pa.json.modulos.some(m=>String(m).startsWith('pap-')));
  // funcionario comum: mesma identidade da empresa, sem papelaria
  const func=await api('/api/funcionarios',{method:'POST',token:login2.json.token,body:{nome:'Func Menu',matricula:'FUNC-MENU',senha:SENHA,cargo:'atendente',nivel_permissao:3}});
  if(func.json && func.json.sucesso!==false){
    const lf=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'FUNC-MENU',senha:SENHA}});
    if(lf.json.token){ const idf=await api('/api/empresa-publica',{token:lf.json.token}); assert.equal(idf.json.segmento,'padaria'); assert.ok(!idf.json.modulos_ativos.some(m=>String(m).startsWith('pap-'))); }
  }
  // sem segmento: como hoje
  const cad2=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Loja Sem Seg Menu',nome_adm:'Adm Sem',email:'sem@exemplo.com',matricula:'ADM-SEM-MENU',senha:SENHA}});
  const id2=await api('/api/empresa-publica?loja='+cad2.json.empresa.id);
  assert.equal(id2.json.segmento,''); assert.equal(id2.json.menu_segmento,null);
  // Assados intacta
  const id1=await api('/api/empresa-publica?loja=1');
  assert.equal(id1.json.empresa_id,1);
  // cliente: trava estrita antes do bypass master
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(dash.includes('empresaMenuSegmentoTravado'));
  assert.ok(dash.indexOf('segView !== empresaSegmento') < dash.indexOf('currentUser.master && view'));
});

test('padrao seguranca e condominios fecha dependencias sem cair modulo', async () => {
  const casos = [
    ['seguranca_corporativa', 'ADM-SEG-PADRAO', ['seg-corporativa','seg-acesso-clientes','seg-reclamacoes','notas-fiscais','vendas','estoque','checklists']],
    ['condominios', 'ADM-COND-PADRAO', ['cond-unidades','cond-manutencao','cond-contratos','compras','estoque','checklists']]
  ];
  for (const [segmento, matricula, esperados] of casos) {
    const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padrao '+segmento,nome_adm:'Adm Padrao',email:matricula.toLowerCase()+'@exemplo.com',matricula,senha:SENHA,segmento,plano:'completo'}});
    assert.equal(cad.status,201,JSON.stringify(cad.json));
    const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula,senha:SENHA}});
    const concluir=await api('/api/primeiro-acesso/concluir',{method:'POST',token:login.json.token,body:{segmento,usar_padrao:true}});
    assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
    for (const m of esperados) assert.ok(concluir.json.modulos.includes(m), segmento+' sem '+m+': '+concluir.json.modulos);
    assert.deepEqual(concluir.json.modulos_ignorados_liberacao || [], [], segmento+' ignorou dependencia');
  }
});
