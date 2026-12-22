'use strict';
/** Limpeza total exceto Assados (21/12/2026): só master, senha,
 * confirmação digitada + quantidade; próxima empresa nasce nº 2. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-limpeza-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-limpeza-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base=`http://127.0.0.1:${porta}`;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error(logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
before(async()=>{porta=await portaFree();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('botão limpeza visível nos dois caminhos do master', () => {
  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  assert.ok(dash.includes('onclick="limpezaTotalMaster()">Apagar tudo exceto Assados</button>'), 'botão presente');
  assert.ok(!dash.includes("painelGeral ? '<button class=\"btn btn-danger btn-sm\" type=\"button\" onclick=\"limpezaTotalMaster()\">"), 'botão não depende de painelGeral');
  assert.ok(dash.includes('onclick="abrirTrocaEmpresaMaster()"'), 'caminho Trocar de empresa existe');
  // fluxo do clique (22/12): modal próprio, sem prompt de senha em
  // texto puro, erro fixo visível e espera longa (não aborta em 20s)
  assert.ok(dash.includes('id="limpezaTotalOverlay"') || dash.includes("overlay.id = 'limpezaTotalOverlay'"), 'modal da limpeza');
  assert.ok(dash.includes('id="limpezaTotalSenha" type="password"'), 'senha mascarada');
  assert.ok(dash.includes('id="limpezaTotalErro"'), 'erro visível no modal');
  assert.ok(dash.includes('}, 300000)'), 'timeout longo da limpeza');
  assert.ok(!dash.includes("prompt('Sua senha de master"), 'sem prompt de senha');
  // excluir ERP individual (22/12): modal autossuficiente visível por
  // cima de qualquer tela do master, senha mascarada, nome exato e
  // EXCLUIR, com dica do que falta para liberar o botão
  assert.ok(dash.includes("overlay.id = 'excluirEmpresaOverlay'"), 'modal excluir empresa');
  assert.ok(dash.includes('id="excEmpresaSenha"'), 'campo senha excluir empresa');
  assert.ok(dash.includes('id="excEmpresaNome"'), 'campo nome excluir empresa');
  assert.ok(dash.includes('id="excEmpresaTexto"'), 'campo EXCLUIR excluir empresa');
  assert.ok(dash.includes('id="excEmpresaDica"'), 'dica do que falta excluir empresa');
  assert.ok(dash.includes("overlay.id = 'excluirGrupoOverlay'"), 'modal excluir grupo');
  // causa do print 22/12 ("empresas não saíram do banco"): tabelas
  // opcionais com FK empresa_id fora da cascata + FKs empresas<->grupos
  const servidor = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  for (const tabela of ['suporte_chamados', 'pagamentos_assinatura', 'compras', 'leads', 'audit_log', 'grupo_valor_marca_historico', 'grupo_prestacoes'])
    assert.ok(servidor.includes("'" + tabela + "'"), 'cascata inclui ' + tabela);
  assert.ok(servidor.includes('prepararExclusaoEmpresasSupabase(ids, true)'), 'limpeza prepara grupos antes das empresas');
  assert.ok(servidor.includes('prepararExclusaoEmpresasSupabase([empresaId], false)'), 'excluir individual prepara grupos antes da empresa');
  assert.ok(servidor.includes("update({ empresa_id: EMPRESA_PADRAO }).in('empresa_id', ids)"), 'auditoria preservada na Assados');
  assert.ok(servidor.includes("from('empresas').select('id').in('id', ids)"), 'confere empresas no banco após apagar');
  const persistencia = fs.readFileSync(path.join(RAIZ, 'persistencia.js'), 'utf8');
  assert.ok(persistencia.includes('registrarExcluidosConfirmados'), 'foto da persistência sincroniza delete direto');
});

test('limpeza total: só Assados fica, próxima empresa é a 2', async () => {
  await subir();
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Empresa Apagar Um',nome_adm:'Adm Um',email:'um@exemplo.com',matricula:'ADM-UM',senha:SENHA}});
  const cad2 = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Apagar Dois',nome_adm:'Adm Dois',email:'dois@exemplo.com',matricula:'ADM-DOIS2',senha:SENHA,segmento:'padaria'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  assert.equal(cad2.json.sucesso,true,JSON.stringify(cad2.json));
  const loginAdm = await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-UM',senha:SENHA}});
  // sem master: inventário e limpeza recusados; sem login 401
  assert.equal((await api('/api/master/limpeza-total/inventario')).status,401);
  assert.equal((await api('/api/master/limpeza-total/inventario',{token:loginAdm.json.token})).status,403);
  assert.equal((await api('/api/master/limpeza-total',{method:'POST',token:loginAdm.json.token,body:{confirmacao_texto:'APAGAR TUDO EXCETO ASSADOS',confirmacao_qtd:2,senha_usuario:SENHA}})).status,403);
  // vira master local (matrícula ADM na empresa 1)
  await parar();
  const dados = JSON.parse(fs.readFileSync(DATA_FILE,'utf8'));
  const adm = dados.funcionarios.find(f=>f.matricula==='ADM-UM');
  dados.funcionarios.push({...adm,id:900001,matricula:'ADM',nome:'Master Teste',empresa_id:1});
  dados.grupos = dados.grupos || []; dados.grupos.push({id:77,nome:'Grupo Apagar',ativo:true,dono_empresa_id:cad.json.empresa.id});
  // FKs que seguravam as empresas no banco (print 22/12): grupo com
  // dona/membro (inclusive a Assados vinculada) + tabelas opcionais
  for (const e of dados.empresas) e.grupo_id = 77;
  dados.suporte_chamados = [{id:1,empresa_id:cad.json.empresa.id}];
  dados.pagamentos_assinatura = [{id:'pag-1',empresa_id:cad2.json.empresa.id}];
  dados.compras = [{id:1,empresa_id:cad.json.empresa.id}];
  dados.grupo_valor_marca_historico = [{id:1,grupo_id:77,empresa_id:1}];
  dados.grupo_prestacoes = [{id:1,grupo_id:77,empresa_id:cad.json.empresa.id}];
  dados.auditoria_exclusoes = dados.auditoria_exclusoes || [];
  dados.auditoria_exclusoes.push({id:990001,empresa_id:cad.json.empresa.id,acao:'teste'});
  // registro de empresa-plataforma do master: nunca entra nos alvos
  dados.empresas.push({id:0,nome:'Master Plataforma',plataforma_master:true,status:'ativa'});
  fs.writeFileSync(DATA_FILE,JSON.stringify(dados));
  await subir();
  const loginMaster = await api('/api/login',{method:'POST',body:{nome_empresa:'GERAL',matricula:'ADM',senha:SENHA}});
  assert.ok(loginMaster.json.token,JSON.stringify(loginMaster.json));
  const tm = loginMaster.json.token;
  const inv = await api('/api/master/limpeza-total/inventario',{token:tm});
  assert.equal(inv.json.total_empresas,2,JSON.stringify(inv.json));
  assert.equal(inv.json.manter.id,1);
  assert.equal(inv.json.manter_master.preservado,true,'master preservado no inventário');
  assert.ok(inv.json.empresas_preservadas.some(e=>e.id===0),'empresa-plataforma do master preservada');
  assert.ok(!inv.json.apagar_empresas.some(e=>e.id===0||e.id===1),'Assados e master fora dos alvos');
  // confirmações erradas não apagam nada
  assert.equal((await api('/api/master/limpeza-total',{method:'POST',token:tm,body:{confirmacao_texto:'APAGAR',confirmacao_qtd:2,senha_usuario:SENHA}})).status,400);
  assert.equal((await api('/api/master/limpeza-total',{method:'POST',token:tm,body:{confirmacao_texto:'APAGAR TUDO EXCETO ASSADOS',confirmacao_qtd:99,senha_usuario:SENHA}})).status,400);
  assert.equal((await api('/api/master/limpeza-total',{method:'POST',token:tm,body:{confirmacao_texto:'APAGAR TUDO EXCETO ASSADOS',confirmacao_qtd:2,senha_usuario:'errada-123'}})).status,403);
  const inv2 = await api('/api/master/limpeza-total/inventario',{token:tm});
  assert.equal(inv2.json.total_empresas,2,'nada apagado nas recusas');
  const limpa = await api('/api/master/limpeza-total',{method:'POST',token:tm,body:{confirmacao_texto:'APAGAR TUDO EXCETO ASSADOS',confirmacao_qtd:2,senha_usuario:SENHA}});
  assert.equal(limpa.json.sucesso,true,JSON.stringify(limpa.json));
  assert.equal(limpa.json.empresas_apagadas,2);
  assert.equal(limpa.json.grupos_apagados,1);
  assert.deepEqual(limpa.json.restantes.map(e=>e.id).sort(),[0,1],'restam Assados e o registro do master');
  assert.equal(limpa.json.master_preservado,true);
  assert.equal(limpa.json.proxima_empresa_numero,2);
  assert.equal(limpa.json.removidos.suporte_chamados,1,'opcional FK suporte_chamados apagada');
  assert.equal(limpa.json.removidos.pagamentos_assinatura,1,'opcional FK pagamentos_assinatura apagada');
  assert.equal(limpa.json.removidos.compras,1,'opcional FK compras apagada');
  // master continua existindo e logando depois da limpeza
  const reloginMaster = await api('/api/login',{method:'POST',body:{nome_empresa:'GERAL',matricula:'ADM',senha:SENHA}});
  assert.ok(reloginMaster.json.token,'master loga após limpeza: '+JSON.stringify(reloginMaster.json));
  const lista = await api('/api/master/empresas',{token:tm});
  assert.deepEqual(lista.json.empresas.map(e=>e.empresa_id),[1],JSON.stringify(lista.json.empresas));
  assert.equal(lista.json.grupos.length,0);
  // duplicar limpeza: vazio, nada a apagar, continua só Assados
  const deNovo = await api('/api/master/limpeza-total',{method:'POST',token:tm,body:{confirmacao_texto:'apagar tudo exceto assados',confirmacao_qtd:0,senha_usuario:SENHA}});
  assert.equal(deNovo.json.sucesso,true,JSON.stringify(deNovo.json));
  assert.equal(deNovo.json.empresas_apagadas,0);
  // próxima empresa cadastrada nasce nº 2
  const cadNova = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Empresa Nova Dois',nome_adm:'Adm Novo',email:'novo@exemplo.com',matricula:'ADM-NOVO',senha:SENHA}});
  assert.equal(cadNova.json.empresa.id,2,JSON.stringify(cadNova.json));
  // excluir ERP individual pelo painel master (acesso geral), sem
  // liberação da empresa, com as três verificações (22/12/2026)
  const exclSenhaErrada = await api('/api/plataforma/empresas/2/excluir',{method:'POST',token:tm,body:{senha_usuario:'errada-123',confirmacao_nome:'Empresa Nova Dois',confirmacao_texto:'EXCLUIR'}});
  assert.equal(exclSenhaErrada.status,403,JSON.stringify(exclSenhaErrada.json));
  const exclAssados = await api('/api/plataforma/empresas/1/excluir',{method:'POST',token:tm,body:{senha_usuario:SENHA,confirmacao_nome:'Assados Nobre',confirmacao_texto:'EXCLUIR'}});
  assert.equal(exclAssados.status,403,'Assados nunca exclui: '+JSON.stringify(exclAssados.json));
  const excl = await api('/api/plataforma/empresas/2/excluir',{method:'POST',token:tm,body:{senha_usuario:SENHA,confirmacao_nome:'Empresa Nova Dois',confirmacao_texto:'excluir'}});
  assert.equal(excl.json.sucesso,true,JSON.stringify(excl.json));
  const listaFinal = await api('/api/master/empresas',{token:tm});
  assert.deepEqual(listaFinal.json.empresas.map(e=>e.empresa_id),[1],'só Assados resta');
});
