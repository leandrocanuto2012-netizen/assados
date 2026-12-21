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
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('não subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('segmento travado, cartão sem senha, login por número com confirmação', async () => {
  await subir();
  // cadastro com segmento: cartão emitido, sem senha
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Teste Cartao Ltda',nome_adm:'Adm Teste',email:'adm@exemplo.com',matricula:'ADM-CARTAO',senha:SENHA,segmento:'padaria'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num = cad.json.empresa.id;
  assert.equal(cad.json.cartao_identidade.numero_empresa,num);
  assert.equal(cad.json.cartao_identidade.matricula_adm,'ADM-CARTAO');
  assert.ok(!JSON.stringify(cad.json.cartao_identidade).includes(SENHA),'cartão sem senha');
  // confirmar empresa: certo, inexistente, inválido, vazio
  const conf = await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:String(num)}});
  assert.equal(conf.json.sucesso,true); assert.ok(conf.json.nome_empresa.includes('Padaria Teste'));
  assert.equal((await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:'999999'}})).status,404);
  assert.equal((await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:'abc'}})).status,400);
  assert.equal((await api('/api/login/confirmar-empresa',{method:'POST',body:{}})).status,400);
  assert.equal((await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:-1}})).status,400);
  // login por número e por nome; número errado não loga
  const loginNum = await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-CARTAO',senha:SENHA}});
  assert.ok(loginNum.json.token,JSON.stringify(loginNum.json));
  const token = loginNum.json.token;
  const loginNome = await api('/api/login',{method:'POST',body:{nome_empresa:'Padaria Teste Cartao',matricula:'ADM-CARTAO',senha:SENHA}});
  assert.ok(loginNome.json.token,'login por nome continua');
  const loginErrado = await api('/api/login',{method:'POST',body:{nome_empresa:'999999',matricula:'ADM-CARTAO',senha:SENHA}});
  assert.equal(loginErrado.json.sucesso,false); assert.ok(!loginErrado.json.token);
  // trava: ADM comum não troca nos 3 pontos, nem limpa
  for (const [rota,body] of [
    ['/api/admin/configuracoes',{empresa_segmento:'farmacia'}],
    ['/api/admin/configuracoes',{empresa_segmento:''}],
    ['/api/primeiro-acesso/concluir',{segmento:'farmacia',usar_padrao:true}],
    ['/api/primeiro-acesso/modulos',{segmento:'farmacia',modulos:['dashboard']}],
  ]) {
    const r = await api(rota,{method:'POST',token,body});
    assert.equal(r.status,403,rota+' '+JSON.stringify(r.json));
    assert.ok(r.json.erro.includes('administrador master'),r.json.erro);
    assert.equal(r.json.segmento_atual,'padaria');
  }
  // mesmo segmento de novo: permitido (publicar logo etc.)
  const mesmo = await api('/api/admin/configuracoes',{method:'POST',token,body:{empresa_segmento:'padaria'}});
  assert.equal(mesmo.json.sucesso,true,JSON.stringify(mesmo.json));
  // GET expõe trava + cartão; reemitir só ADM
  const cfg = await api('/api/admin/configuracoes',{token});
  assert.equal(cfg.json.segmento_travado,true); assert.equal(cfg.json.numero_empresa,num);
  const cartao = await api('/api/admin/cartao-identidade',{token});
  assert.equal(cartao.json.cartao_identidade.numero_empresa,num);
  assert.equal((await api('/api/admin/cartao-identidade')).status,401);
  // empresa sem segmento: primeira seleção livre, depois trava
  const cad2 = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Loja Sem Segmento',nome_adm:'Adm Dois',email:'dois@exemplo.com',matricula:'ADM-DOIS',senha:SENHA}});
  const login2 = await api('/api/login',{method:'POST',body:{nome_empresa:String(cad2.json.empresa.id),matricula:'ADM-DOIS',senha:SENHA}});
  const primeira = await api('/api/admin/configuracoes',{method:'POST',token:login2.json.token,body:{empresa_segmento:'mercearia'}});
  assert.equal(primeira.json.sucesso,true,JSON.stringify(primeira.json));
  const segunda = await api('/api/admin/configuracoes',{method:'POST',token:login2.json.token,body:{empresa_segmento:'padaria'}});
  assert.equal(segunda.status,403);
  // master também NÃO troca segmento definido (regra 21/12/2026)
  await parar();
  const dados = JSON.parse(fs.readFileSync(DATA_FILE,'utf8'));
  const admTeste = dados.funcionarios.find(f=>f.matricula==='ADM-CARTAO');
  dados.funcionarios.push({...admTeste,id:900001,matricula:'ADM',nome:'Master Teste',empresa_id:1});
  fs.writeFileSync(DATA_FILE,JSON.stringify(dados));
  await subir();
  const loginSemLib = await api('/api/login',{method:'POST',body:{nome_empresa:'GERAL',matricula:'ADM',senha:SENHA}});
  const entrarSemLib = await api('/api/master/trocar-empresa',{method:'POST',token:loginSemLib.json.token,body:{empresa_id:num}});
  assert.equal(entrarSemLib.status,403); assert.equal(entrarSemLib.json.master_sem_liberacao,true);
  const lib = await api('/api/admin/master-acesso',{method:'POST',token,body:{liberado:true}});
  assert.equal(lib.json.sucesso,true,JSON.stringify(lib.json));
  const loginMaster = await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM',senha:SENHA}});
  assert.ok(loginMaster.json.token,JSON.stringify(loginMaster.json));
  assert.equal(loginMaster.json.master,true);
  assert.equal(loginMaster.json.usuario.nome,'Administrador Master LcA');
  assert.equal(loginMaster.json.usuario.empresa_origem_id,null);
  const troca = await api('/api/admin/configuracoes',{method:'POST',token:loginMaster.json.token,body:{empresa_segmento:'farmacia',senha_master:SENHA}});
  assert.equal(troca.status,403,JSON.stringify(troca.json));
  assert.ok(troca.json.erro.includes('nem pelo administrador master'),troca.json.erro);
  const cfgMaster = await api('/api/admin/configuracoes',{token:loginMaster.json.token});
  assert.equal(cfgMaster.json.empresa_segmento,'padaria');
  assert.equal(cfgMaster.json.segmento_travado,true);
  // contexto: acesso geral sem empresa aberta não alcança cadastro operacional
  const loginGeral = await api('/api/login',{method:'POST',body:{nome_empresa:'GERAL',matricula:'ADM',senha:SENHA}});
  assert.ok(loginGeral.json.token,JSON.stringify(loginGeral.json));
  const tg = loginGeral.json.token;
  assert.equal((await api('/api/master/empresas',{token:tg})).json.sucesso,true,'master vê empresas');
  const op = await api('/api/clientes',{token:tg});
  assert.equal(op.status,403,JSON.stringify(op.json));
  assert.equal(op.json.contexto_master,'sem_empresa_aberta');
  assert.equal((await api('/api/funcionarios',{method:'POST',token:tg,body:{nome:'X'}})).status,403);
  // master cadastra empresa + segmento sozinho no acesso geral
  const cadMaster = await api('/api/cadastro-empresa',{method:'POST',token:tg,body:{nome_empresa:'Empresa Do Master',nome_adm:'Adm M',email:'m@exemplo.com',matricula:'ADM-M',senha:SENHA,segmento:'restaurante'}});
  assert.equal(cadMaster.json.sucesso,true,JSON.stringify(cadMaster.json));
  // abrindo a empresa, operacional libera no contexto dela
  const abrir = await api('/api/master/trocar-empresa',{method:'POST',token:tg,body:{empresa_id:num}});
  assert.equal(abrir.json.sucesso,true,JSON.stringify(abrir.json));
  assert.notEqual((await api('/api/clientes',{token:tg})).status,403);
  // gravação do master dentro da empresa pede a senha dele
  const semSenha = await api('/api/clientes',{method:'POST',token:loginMaster.json.token,body:{nome:'Cliente Master Teste'}});
  assert.equal(semSenha.status,403); assert.equal(semSenha.json.master_senha_necessaria,true);
  const comSenha = await api('/api/clientes',{method:'POST',token:loginMaster.json.token,body:{nome:'Cliente Master Teste',senha_master:SENHA}});
  assert.notEqual(comSenha.status,403,JSON.stringify(comSenha.json));
  // revogar corta na hora
  const rev = await api('/api/admin/master-acesso',{method:'POST',token,body:{liberado:false}});
  assert.equal(rev.json.sucesso,true);
  assert.equal((await api('/api/clientes',{token:loginMaster.json.token})).status,403);
  // excluir empresa sem liberação: recusado mesmo com senha/confirmações
  const exclSemLib = await api('/api/plataforma/empresas/'+num+'/excluir',{method:'POST',token:loginMaster.json.token,body:{senha_usuario:SENHA,confirmacao_nome:'Padaria Teste Cartao Ltda',confirmacao_texto:'EXCLUIR'}});
  assert.equal(exclSemLib.status,403,JSON.stringify(exclSemLib.json)); assert.equal(exclSemLib.json.master_sem_liberacao,true);
  // voltar ao dashboard master
  const voltar = await api('/api/master/voltar-geral',{method:'POST',token:loginMaster.json.token,body:{}});
  assert.equal(voltar.json.sucesso,true,JSON.stringify(voltar.json));
  assert.equal((await api('/api/master/empresas',{token:loginMaster.json.token})).json.sucesso,true);
  assert.equal((await api('/api/clientes',{token:loginMaster.json.token})).status,403);
  // Assados/empresa 1: confirmar número 1 responde nome, sem tocar dados
  const conf1 = await api('/api/login/confirmar-empresa',{method:'POST',body:{numero_empresa:'1'}});
  assert.equal(conf1.json.sucesso,true);
});
