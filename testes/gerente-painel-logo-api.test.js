'use strict';
/** Gerente entra com permissões do cargo (folha, estoques padaria,
 * Configurações limitada/atalhos) sem pedir ADM; logo/segmento da
 * própria empresa; atalhos editáveis sempre (prefs no servidor).
 * Executar: node --test testes/gerente-painel-logo-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-gerente-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-gerente-123';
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
before(async()=>{porta=await portaFree(); await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('gerente: folha, identidade/logo, atalhos sempre; ADM continua dono das config', async () => {
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Gerente Ltda',nome_adm:'Adm Gerente',email:'adm-ger@exemplo.com',matricula:'ADM-GER',senha:SENHA,segmento:'padaria'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num = cad.json.empresa.id;
  const adm = (await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-GER',senha:SENHA}})).json.token;
  assert.ok(adm);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento:'padaria',usar_padrao:true}});
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  const pub = await api('/api/admin/configuracoes',{method:'POST',token:adm,body:{empresa_segmento:'padaria',empresa_logo:logo}});
  assert.equal(pub.json.sucesso,true,JSON.stringify(pub.json));

  const cria = await api('/api/funcionarios/salvar',{method:'POST',token:adm,body:{nome:'Gerente Teste',matricula:'GER-1',senha:SENHA,cargo:'Gerente',role:'gerente',nivel_permissao:5,salario_base:4000}});
  assert.equal(cria.json.sucesso,true,JSON.stringify(cria.json));
  // Horário de acesso (07:00-19:00): fora dele gerente só entra com o
  // código que o ADM disparar (matriz aberta) — teste vale a qualquer
  // hora, sem desligar a regra.
  let gerLogin = await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'GER-1',senha:SENHA}});
  if (gerLogin.status===403 && gerLogin.json.requer_codigo_liberacao) {
    assert.equal(gerLogin.json.fora_horario,true,JSON.stringify(gerLogin.json));
    assert.equal(gerLogin.json.matriz_aberta,true,JSON.stringify(gerLogin.json));
    const disparo = await api('/api/ti/codigo-liberacao',{method:'POST',token:adm,body:{matricula:'GER-1'}});
    assert.equal(disparo.json.sucesso,true,JSON.stringify(disparo.json));
    gerLogin = await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'GER-1',senha:SENHA,codigo_liberacao:disparo.json.codigo}});
  }
  assert.equal(gerLogin.status,200,JSON.stringify(gerLogin.json));
  const ger = gerLogin.json.token;

  // identidade da própria empresa: segmento + logo certos
  const idt = await api('/api/empresa-publica',{token:ger});
  assert.equal(idt.json.empresa_id,num);
  assert.equal(idt.json.segmento,'padaria');
  assert.equal(idt.json.logo,logo);

  // folha pela API sem pedir ADM
  const folha = await api('/api/folha?competencia=2026-12',{token:ger});
  assert.equal(folha.status,200,JSON.stringify(folha.json));
  const folhaCfg = await api('/api/folha/config',{token:ger});
  assert.equal(folhaCfg.status,200,JSON.stringify(folhaCfg.json));

  // Configurações do ADM continua só do ADM
  assert.equal((await api('/api/admin/configuracoes',{token:ger})).status,403);
  assert.equal((await api('/api/admin/configuracoes',{method:'POST',token:ger,body:{empresa_logo:''}})).status,403);

  // atalhos: excluir e reler (vazio válido), tipo errado recusado sem gravar
  let prefs = await api('/api/usuario/painel-prefs',{method:'POST',token:ger,body:{atalhos_visiveis:['estoque','rh-folha'],atalhos_ordem:['estoque','rh-folha']}});
  assert.equal(prefs.json.sucesso,true,JSON.stringify(prefs.json));
  prefs = await api('/api/usuario/painel-prefs',{token:ger});
  assert.deepEqual(prefs.json.prefs.atalhos_visiveis,['estoque','rh-folha']);
  const ruim = await api('/api/usuario/painel-prefs',{method:'POST',token:ger,body:{atalhos_visiveis:'estoque'}});
  assert.equal(ruim.status,400);
  prefs = await api('/api/usuario/painel-prefs',{token:ger});
  assert.deepEqual(prefs.json.prefs.atalhos_visiveis,['estoque','rh-folha'],'erro não grava');
  prefs = await api('/api/usuario/painel-prefs',{method:'POST',token:ger,body:{atalhos_visiveis:[],atalhos_ordem:[]}});
  assert.equal(prefs.json.sucesso,true,'excluir todos é válido');

  // front: gerente com folha/estoques, configuracoes fora do só-ADM,
  // editor de atalhos em Configurações e logo sem vazar de outra empresa
  const dash = fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(dash.includes("'rh-folha','logistica'"),'gerente com folha no front');
  assert.ok(dash.includes('pad-estoque-balcao'),'gerente com estoque balcão');
  assert.ok(!dash.includes("'caixas-adm','configuracoes','acesso-remoto'"),'configuracoes fora do só-ADM');
  assert.ok(dash.includes('htmlEditorAtalhosConfiguracoes'),'editor de atalhos em Configurações');
  // regra Leandro 21/12: tela inicial só ícones; montar painel e
  // plano de fundo só em Configurações (não aparecem sempre na inicial)
  const ini = dash.slice(dash.indexOf('async function renderDashboardPerfil()'), dash.indexOf('async function salvarFundoUsuario()'));
  assert.ok(!ini.includes('htmlMontarMeuPainel('),'sem montar painel na tela inicial');
  assert.ok(!ini.includes('Plano de fundo da minha tela'),'sem plano de fundo na tela inicial');
  assert.ok(ini.includes('atalhosUsuario'),'ícones dos atalhos seguem na inicial');
  const editor = dash.slice(dash.indexOf('async function htmlEditorAtalhosConfiguracoes()'), dash.indexOf('async function renderDashboardPerfil()'));
  assert.ok(editor.includes('htmlMontarMeuPainel(') && editor.includes('htmlPlanoFundoUsuario('),'editor completo em Configurações');
  assert.ok(dash.includes('empresaLogoPublicada=null'),'logo resetada ao entrar');
  const perm = fs.readFileSync(path.join(RAIZ,'permissoes.js'),'utf8');
  assert.ok(perm.includes("'rh-folha'"),'gerente com folha no servidor');
});
