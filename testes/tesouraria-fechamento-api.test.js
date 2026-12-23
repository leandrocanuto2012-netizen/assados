'use strict';
/** Fechar tesouraria (Leandro 23/12): ao digitar a senha dizia
 * "campos a preencher" e nao finalizava. Causa: corpo so com
 * matricula + senha_usuario caia na validacao generica de campos
 * obrigatorios do apiPOST. Acao so com senha valida so a senha atual.
 * Executar: node --test testes/tesouraria-fechamento-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-tes-fech-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-tesouraria-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('nao subiu: '+logs);}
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

test('gerente fecha tesouraria so com senha, relatorio sai e reabre; operacional barrado',async()=>{
  // front: acao sem dados fora da validacao generica; modal limpo,
  // senha obrigatoria visivel e erro apontando o campo atual.
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(dash.includes("const acaoSemDados=['/api/tesouraria/fechar']"),'fechar tesouraria fora dos campos obrigatorios genericos');
  assert.ok(dash.includes('if(confirmar&&!acaoSemDados&&!temDadosUtilizaveis(payload))'),'validacao generica nao barra acao so com senha');
  assert.ok(dash.includes('<label for="senhaUsuarioInput">Sua senha *</label>'),'senha obrigatoria visivel/rotulada');
  assert.ok(dash.includes("mostrarErroSenha('Preencha o campo obrigatório: Sua senha.')"),'erro aponta o campo senha');
  assert.ok(dash.includes('Modal nasce limpo a cada abertura'),'modal resetado ao abrir');
  assert.ok(dash.includes('.modal-overlay{z-index:1200'),'modal acima de imagem/toast');
  assert.ok(dash.includes('#confirmPasswordContainer .modal-overlay{z-index:1300!important}'),'confirmacao acima do modal');
  assert.ok(dash.includes('.modal .form-actions{position:sticky'),'aceite visivel no rodape do modal');
  assert.ok(dash.includes('max-height:calc(100dvh - 20px)'),'modal cabe no celular');

  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Tesouraria Fechamento Ltda',nome_adm:'Adm Tes',email:'adm-tes@exemplo.com',matricula:'ADM-TES',senha:SENHA,segmento:'logistica_armazens',plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num=cad.json.empresa.id;
  const adm=await login(num,'ADM-TES',null);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento:'logistica_armazens',usar_padrao:true}});
  for(const [mat,role,nivel] of [['GER-TES','gerente',5],['OPE-TES','operador-logistico',3]]){
    const c=await api('/api/funcionarios/salvar',{method:'POST',token:adm,body:{nome:'Teste '+mat,matricula:mat,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:3000}});
    assert.equal(c.json.sucesso,true,mat+' '+JSON.stringify(c.json));
  }
  const ger=await login(num,'GER-TES',adm);
  const ope=await login(num,'OPE-TES',adm);

  let r=await api('/api/tesouraria/abrir',{method:'POST',token:ger,body:{matricula:'GER-TES',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,'abrir '+JSON.stringify(r.json));
  r=await api('/api/tesouraria/status',{token:ger});
  assert.equal(r.json.tesouraria_aberta,true); assert.equal(r.json.pode_fechar,true,JSON.stringify(r.json));

  // senha errada nao fecha
  r=await api('/api/tesouraria/fechar',{method:'POST',token:ger,headers:{'X-Confirm-Password':'errada-123'},body:{matricula:'GER-TES'}});
  assert.equal(r.status,403,'senha errada '+JSON.stringify(r.json)); assert.match(r.json.erro,/Senha incorreta/);
  r=await api('/api/tesouraria/status',{token:ger});
  assert.equal(r.json.tesouraria_aberta,true,'continua aberta apos senha errada');

  // operacional barrado no servidor
  r=await api('/api/tesouraria/fechar',{method:'POST',token:ope,headers:{'X-Confirm-Password':SENHA},body:{matricula:'OPE-TES'}});
  assert.equal(r.status,403,'operacional '+JSON.stringify(r.json));

  // corpo identico ao da tela: so matricula + senha (cabecalho)
  r=await api('/api/tesouraria/fechar',{method:'POST',token:ger,headers:{'X-Confirm-Password':SENHA},body:{matricula:'GER-TES',funcionario_id:null}});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.ok(r.json.relatorio&&r.json.relatorio.data,'relatorio diario no fechamento');
  assert.ok(r.json.relatorio.totais,'totais no relatorio');
  r=await api('/api/tesouraria/status',{token:ger});
  assert.equal(r.json.tesouraria_aberta,false); assert.equal(r.json.status_tesouraria,'fechada');

  // fechar de novo: 409 honesto, sem duplicar relatorio
  r=await api('/api/tesouraria/fechar',{method:'POST',token:ger,headers:{'X-Confirm-Password':SENHA},body:{matricula:'GER-TES'}});
  assert.equal(r.status,409,JSON.stringify(r.json));

  // reabre no mesmo dia preservando o caminho de volta
  r=await api('/api/tesouraria/abrir',{method:'POST',token:ger,body:{matricula:'GER-TES',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,'reabrir '+JSON.stringify(r.json));
  r=await api('/api/tesouraria/status',{token:ger});
  assert.equal(r.json.tesouraria_aberta,true); assert.equal(r.json.pode_fechar,true);
});
