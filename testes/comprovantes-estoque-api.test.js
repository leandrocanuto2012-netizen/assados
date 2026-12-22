'use strict';
/** Comprovantes PDF de estoque (Leandro 21/12/2026): entrada de NF
 * finaliza com a senha de quem fez e gera PDF (data, horario, quem fez,
 * NF); movimentacao entre estoques/unidades gera PDF com quem fez, quem
 * autorizou, data e horario, para salvar ou imprimir. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-comprovantes-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-comprovante-123';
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
async function pdf(caminho,token){const h={};if(token)h.Authorization='Bearer '+token;
const r=await fetch(base+caminho,{headers:h});const buf=Buffer.from(await r.arrayBuffer());
return{status:r.status,tipo:r.headers.get('content-type')||'',disposicao:r.headers.get('content-disposition')||'',buf,texto:buf.toString('latin1')};}
async function empresaNova(nome,email,matricula){
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:nome,nome_adm:'Adm '+nome,email,matricula,senha:SENHA,segmento:'padaria'}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula,senha:SENHA}});
  assert.ok(login.json.token,JSON.stringify(login.json));
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:login.json.token,body:{segmento:'padaria',usar_padrao:true}});
  return { id: cad.json.empresa.id, token: login.json.token, matricula };
}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('entrada NF: sem senha ou senha errada nao credita; com senha gera comprovante PDF', async () => {
  const emp=await empresaNova('Padaria Comprovante','comp@exemplo.com','ADM-COMP');
  const {token}=emp;
  // Cadastro com quantidade e NF sem senha: recusa e nao cadastra.
  const semSenha=await api('/api/producao/estoque/produto',{method:'POST',token,body:{nome:'Farinha Comp',estoque_tipo:'geral',qtd:10,unidade:'kg',nf_entrada:'NF-COMP-1',data_compra:'2026-12-20'}});
  assert.equal(semSenha.status,403,JSON.stringify(semSenha.json)); assert.match(semSenha.json.erro,/senha/i);
  const senhaErrada=await api('/api/producao/estoque/produto',{method:'POST',token,body:{nome:'Farinha Comp',estoque_tipo:'geral',qtd:10,unidade:'kg',nf_entrada:'NF-COMP-1',data_compra:'2026-12-20',senha_usuario:'errada'}});
  assert.equal(senhaErrada.status,403);
  let lista=await api('/api/produtos',{token});
  assert.ok(!lista.json.produtos.some(p=>p.nome==='Farinha Comp'),'nada cadastrou sem senha');
  // Com a senha certa: credita e gera comprovante.
  const ok=await api('/api/producao/estoque/produto',{method:'POST',token,body:{nome:'Farinha Comp',estoque_tipo:'geral',qtd:10,unidade:'kg',nf_entrada:'NF-COMP-1',data_compra:'2026-12-20',senha_usuario:SENHA}});
  assert.equal(ok.json.sucesso,true,JSON.stringify(ok.json));
  assert.ok(ok.json.comprovante&&ok.json.comprovante.codigo.startsWith('COMP-ENT-'),JSON.stringify(ok.json.comprovante));
  assert.equal(ok.json.comprovante.tipo,'entrada_nf');
  assert.equal(ok.json.comprovante.detalhes.nf_entrada,'NF-COMP-1');
  assert.equal(ok.json.comprovante.usuario.matricula,'ADM-COMP');
  const pid=ok.json.produto.id;
  // Entrada nova sem senha nao credita de novo.
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token,body:{produto_id:pid,qtd:5,estoque_tipo:'geral',nf_entrada:'NF-COMP-2',data_compra:'2026-12-21'}})).status,403);
  let loc=await api('/api/producao/estoque/localizacao',{token});
  assert.equal(loc.json.itens.find(i=>i.nome==='Farinha Comp').total,10);
  // PDF: sem login 401, com login 200 PDF com NF, quem fez, data e horario.
  assert.equal((await pdf(ok.json.comprovante.pdf_url)).status,401);
  const doc=await pdf(ok.json.comprovante.pdf_url,token);
  assert.equal(doc.status,200); assert.match(doc.tipo,/application\/pdf/);
  assert.match(doc.disposicao,/attachment/);
  assert.ok(doc.texto.startsWith('%PDF-1.4'));
  for(const trecho of ['Comprovante de entrada de nota fiscal','NF-COMP-1','Farinha Comp','Entrada feita por:','ADM-COMP','Data:','Horário:','Autorizado por:'])
    assert.ok(doc.texto.includes(trecho),trecho);
  // Codigo inexistente 404; outra empresa nao baixa o comprovante.
  assert.equal((await pdf('/api/producao/estoque/comprovante/COMP-ENT-00000000-9999.pdf',token)).status,404);
  const outra=await empresaNova('Padaria Outra','outra@exemplo.com','ADM-OUTRA');
  assert.equal((await pdf(ok.json.comprovante.pdf_url,outra.token)).status,404);
  const listaComp=await api('/api/producao/estoque/comprovantes',{token});
  assert.ok(listaComp.json.comprovantes.some(c=>c.codigo===ok.json.comprovante.codigo));
  assert.equal((await api('/api/producao/estoque/comprovantes')).status,401);
  globalThis.__comp={...emp,pid};
});

test('movimentacao entre estoques: senha, quem autoriza e PDF', async () => {
  const {token,pid,matricula}=globalThis.__comp;
  // Sem senha nao movimenta.
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3}})).status,403);
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,senha_usuario:'errada'}})).status,403);
  // Quem autoriza inexistente ou com senha errada: recusa sem mover.
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,senha_usuario:SENHA,autorizador_matricula:'NAO-EXISTE',autorizador_senha:SENHA}})).status,403);
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,senha_usuario:SENHA,autorizador_matricula:matricula,autorizador_senha:'errada'}})).status,403);
  let loc=await api('/api/producao/estoque/localizacao',{token});
  let it=loc.json.itens.find(i=>i.nome==='Farinha Comp');
  assert.equal(it.estoques.geral,10); assert.equal(it.estoques.balcao||0,0);
  // Com senha e autorizador: movimenta e gera comprovante.
  const tr=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,data_movimentacao:'2026-12-21',senha_usuario:SENHA,autorizador_matricula:matricula,autorizador_senha:SENHA}});
  assert.equal(tr.json.sucesso,true,JSON.stringify(tr.json));
  assert.ok(tr.json.comprovante.codigo.startsWith('COMP-MOV-'));
  assert.equal(tr.json.comprovante.tipo,'movimentacao');
  assert.equal(tr.json.comprovante.autorizador.matricula,matricula);
  // Destino nao credita na hora: aguarda o responsavel confirmar.
  assert.equal(tr.json.recebimento.status,'aguardando_recebimento');
  loc=await api('/api/producao/estoque/localizacao',{token});
  it=loc.json.itens.find(i=>i.nome==='Farinha Comp');
  assert.equal(it.estoques.geral,7); assert.equal(it.estoques.balcao||0,0);
  const pend=await api('/api/producao/estoque/recebimentos?estoque_tipo=balcao',{token});
  assert.ok(pend.json.pendentes.some(r=>r.codigo===tr.json.recebimento.codigo&&r.pode_confirmar),JSON.stringify(pend.json));
  assert.equal((await api('/api/producao/estoque/recebimentos')).status,401);
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:tr.json.recebimento.codigo}})).status,403);
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:tr.json.recebimento.codigo,quantidade_recebida:2,senha_usuario:SENHA}})).status,409);
  const conf=await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:tr.json.recebimento.codigo,senha_usuario:SENHA}});
  assert.equal(conf.json.sucesso,true,JSON.stringify(conf.json));
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:tr.json.recebimento.codigo,senha_usuario:SENHA}})).status,409);
  loc=await api('/api/producao/estoque/localizacao',{token});
  it=loc.json.itens.find(i=>i.nome==='Farinha Comp');
  assert.equal(it.estoques.geral,7); assert.equal(it.estoques.balcao,3);
  const doc=await pdf(tr.json.comprovante.pdf_url,token);
  assert.equal(doc.status,200); assert.ok(doc.texto.startsWith('%PDF-1.4'));
  for(const trecho of ['Comprovante de movimentação de estoque','Movimentação feita por:','Autorizado por:','Estoque Geral','Estoque Balcão','2026-12-21'])
    assert.ok(doc.texto.includes(trecho),trecho);
});

test('movimentacao para filial: remessa com senha gera comprovante PDF', async () => {
  const {token,pid}=globalThis.__comp;
  const filial=await api('/api/unidades/salvar',{method:'POST',token,body:{nome:'Filial Comp',tipo:'filial'}});
  assert.equal(filial.json.sucesso,true,JSON.stringify(filial.json));
  const unidades=await api('/api/unidades',{token});
  const filialId=(unidades.json.unidades.find(u=>u.nome==='Filial Comp')||{}).id; assert.ok(filialId);
  // Sem senha nao cria remessa.
  assert.equal((await api('/api/remessas/criar',{method:'POST',token,body:{tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:2}],data_movimentacao:'2026-12-21'}})).status,403);
  const rem=await api('/api/remessas/criar',{method:'POST',token,body:{tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:2,nome:'Farinha Comp'}],data_movimentacao:'2026-12-21',senha_usuario:SENHA}});
  assert.equal(rem.json.sucesso,true,JSON.stringify(rem.json));
  assert.ok(rem.json.comprovante.codigo.startsWith('COMP-MOV-'));
  assert.equal(rem.json.comprovante.tipo,'movimentacao_filial');
  const doc=await pdf(rem.json.comprovante.pdf_url,token);
  assert.equal(doc.status,200);
  for(const trecho of ['Comprovante de movimentação para filial','Filial Comp',rem.json.codigo,'Movimentação feita por:','Autorizado por:'])
    assert.ok(doc.texto.includes(trecho),trecho);
  // Tela: download do PDF e comprovantes recentes visiveis no dashboard.
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['baixarComprovanteEstoque','Comprovantes recentes (PDF)','carregarComprovantesEstoque','Digite sua senha para confirmar a entrada da NF','Recebimentos aguardando confirmação','confirmarRecebimentoEstoque','recusarRecebimentoEstoque','Responsável do estoque (definido pelo ADM)','recusarRemessa'])
    assert.ok(html.includes(trecho),trecho);
});


test('recebimento: responsavel definido pelo ADM confirma; recusar estorna para a origem; remessa recusada volta para a matriz', async () => {
  const emp=await empresaNova('Padaria Recebimento','rec@exemplo.com','ADM-REC');
  const {token}=emp;
  await api('/api/ti/horario-acesso',{method:'POST',token,body:{ativo:false,inicio:'07:00',fim:'19:00',dias:[0,1,2,3,4,5,6]}});
  const criaFunc=async(nome,matricula,role,nivel)=>api('/api/funcionarios/salvar',{method:'POST',token,body:{nome,matricula,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:2000}});
  assert.equal((await criaFunc('Resp Balcao','RESP-BALCAO','atendente_balcao',2)).json.sucesso,true);
  assert.equal((await criaFunc('Gerente Outro','GER-OUTRO','gerente',5)).json.sucesso,true);
  const loginFunc=async(matricula)=>{const l=await api('/api/login',{method:'POST',body:{nome_empresa:String(emp.id),matricula,senha:SENHA}});assert.ok(l.json.token,matricula+' '+JSON.stringify(l.json));return l.json.token;};
  const tokenResp=await loginFunc('RESP-BALCAO');
  const tokenGer=await loginFunc('GER-OUTRO');
  // So o ADM define o responsavel: gerente tentando cadastrar estoque com responsavel e recusado.
  assert.equal((await api('/api/producao/estoque/tipos',{method:'POST',token:tokenGer,body:{nome:'Freezer',responsavel_matricula:'RESP-BALCAO'}})).status,403);
  // ADM define o responsavel do balcao ao cadastrar/editar o estoque.
  const defResp=await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'balcao',responsavel_matricula:'RESP-BALCAO'}});
  assert.equal(defResp.json.sucesso,true,JSON.stringify(defResp.json));
  assert.equal(defResp.json.estoque.responsavel.matricula,'RESP-BALCAO');
  assert.equal((await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'balcao',responsavel_matricula:'NAO-EXISTE'}})).status,404);
  const criado=await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:'Freezer',responsavel_matricula:'RESP-BALCAO'}});
  assert.equal(criado.json.estoque.responsavel.nome,'Resp Balcao');
  const prod=await api('/api/producao/estoque/produto',{method:'POST',token,body:{nome:'Queijo Rec',estoque_tipo:'geral',qtd:10,unidade:'kg',nf_entrada:'NF-REC-1',data_compra:'2026-12-20',senha_usuario:SENHA}});
  assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
  const pid=prod.json.produto.id;
  const saldo=async()=>{const loc=await api('/api/producao/estoque/localizacao',{token});const it=loc.json.itens.find(i=>i.nome==='Queijo Rec');return{geral:it.estoques.geral||0,balcao:it.estoques.balcao||0};};
  // Movimenta 4 para o balcao: origem debita, destino aguarda.
  const tr=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:4,senha_usuario:SENHA}});
  assert.equal(tr.json.sucesso,true,JSON.stringify(tr.json));
  assert.deepEqual(await saldo(),{geral:6,balcao:0});
  const cod=tr.json.recebimento.codigo;
  // Gerente que nao e o responsavel nao confirma; responsavel sem senha tambem nao.
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token:tokenGer,body:{codigo:cod,senha_usuario:SENHA}})).status,403);
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token:tokenResp,body:{codigo:cod}})).status,403);
  // Recusar sem motivo: 400 e nada estorna.
  assert.equal((await api('/api/producao/estoque/recebimentos/recusar',{method:'POST',token:tokenResp,body:{codigo:cod,senha_usuario:SENHA}})).status,400);
  assert.deepEqual(await saldo(),{geral:6,balcao:0});
  // Responsavel recusa por quantidade errada: estorna para a origem.
  const recusa=await api('/api/producao/estoque/recebimentos/recusar',{method:'POST',token:tokenResp,body:{codigo:cod,motivo_recusa:'quantidade_errada',senha_usuario:SENHA}});
  assert.equal(recusa.json.sucesso,true,JSON.stringify(recusa.json));
  assert.match(recusa.json.mensagem,/estornada/);
  assert.deepEqual(await saldo(),{geral:10,balcao:0});
  assert.equal((await api('/api/producao/estoque/recebimentos/recusar',{method:'POST',token:tokenResp,body:{codigo:cod,motivo_recusa:'nao_chegou',senha_usuario:SENHA}})).status,409);
  // Nova movimentacao: responsavel confirma e so entao entra no balcao.
  const tr2=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,senha_usuario:SENHA}});
  const conf=await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token:tokenResp,body:{codigo:tr2.json.recebimento.codigo,senha_usuario:SENHA}});
  assert.equal(conf.json.sucesso,true,JSON.stringify(conf.json));
  assert.deepEqual(await saldo(),{geral:7,balcao:3});
  // Remessa para filial recusada (nao chegou): estorna para a matriz.
  const filial=await api('/api/unidades/salvar',{method:'POST',token,body:{nome:'Filial Rec',tipo:'filial'}});
  assert.equal(filial.json.sucesso,true,JSON.stringify(filial.json));
  const unidades=await api('/api/unidades',{token});
  const filialId=(unidades.json.unidades.find(u=>u.nome==='Filial Rec')||{}).id; assert.ok(filialId);
  const rem=await api('/api/remessas/criar',{method:'POST',token,body:{tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:2,nome:'Queijo Rec'}],senha_usuario:SENHA}});
  assert.equal(rem.json.sucesso,true,JSON.stringify(rem.json));
  assert.equal((await saldo()).geral,5);
  assert.equal((await api('/api/remessas/recusar',{method:'POST',token,body:{codigo:rem.json.codigo,senha_usuario:SENHA}})).status,400);
  const remRecusa=await api('/api/remessas/recusar',{method:'POST',token,body:{codigo:rem.json.codigo,motivo_recusa:'nao_chegou',senha_usuario:SENHA}});
  assert.equal(remRecusa.json.sucesso,true,JSON.stringify(remRecusa.json));
  assert.equal(remRecusa.json.status,'recusada_estornada');
  assert.equal((await saldo()).geral,7);
  assert.equal((await api('/api/remessas/receber',{method:'POST',token,body:{codigo:rem.json.codigo,assinatura_recebedor:'Resp'}})).status,409);
  assert.equal((await api('/api/remessas/recusar',{method:'POST',token,body:{codigo:rem.json.codigo,motivo_recusa:'nao_chegou',senha_usuario:SENHA}})).status,409);
  // Outra remessa recebida normalmente entra na filial.
  const rem2=await api('/api/remessas/criar',{method:'POST',token,body:{tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:2,nome:'Queijo Rec'}],senha_usuario:SENHA}});
  assert.equal(rem2.json.sucesso,true,JSON.stringify(rem2.json));
  assert.equal((await api('/api/remessas/receber',{method:'POST',token,body:{codigo:rem2.json.codigo,assinatura_recebedor:'Resp Filial'}})).json.sucesso,true);
  assert.equal((await api('/api/remessas/recusar',{method:'POST',token,body:{codigo:rem2.json.codigo,motivo_recusa:'indisponivel',senha_usuario:SENHA}})).status,409);
});

test('suplente: so responsavel aceita/movimenta; delega suplente para ausencia', async () => {
  const emp=await empresaNova('Padaria Suplente','sup@exemplo.com','ADM-SUP');
  const {token}=emp;
  await api('/api/ti/horario-acesso',{method:'POST',token,body:{ativo:false,inicio:'07:00',fim:'19:00',dias:[0,1,2,3,4,5,6]}});
  const criaFunc=async(nome,matricula,role,nivel)=>api('/api/funcionarios/salvar',{method:'POST',token,body:{nome,matricula,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:2000}});
  assert.equal((await criaFunc('Resp Geral','RESP-GERAL','estoquista',2)).json.sucesso,true);
  assert.equal((await criaFunc('Suplente Geral','SUP-GERAL','estoquista',2)).json.sucesso,true);
  assert.equal((await criaFunc('Gerente Fora','GER-FORA','gerente',5)).json.sucesso,true);
  const loginFunc=async(matricula)=>{const l=await api('/api/login',{method:'POST',body:{nome_empresa:String(emp.id),matricula,senha:SENHA}});assert.ok(l.json.token,matricula);return l.json.token;};
  const tokenResp=await loginFunc('RESP-GERAL');
  const tokenSup=await loginFunc('SUP-GERAL');
  const tokenGer=await loginFunc('GER-FORA');
  assert.equal((await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'geral',responsavel_matricula:'RESP-GERAL'}})).json.sucesso,true);
  const prod=await api('/api/producao/estoque/produto',{method:'POST',token,body:{nome:'Presunto Sup',estoque_tipo:'geral',qtd:10,unidade:'kg',nf_entrada:'NF-SUP-1',data_compra:'2026-12-20',senha_usuario:SENHA}});
  assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
  const pid=prod.json.produto.id;
  const saldo=async()=>{const loc=await api('/api/producao/estoque/localizacao',{token});const it=loc.json.itens.find(i=>i.nome==='Presunto Sup');return{geral:it.estoques.geral||0,balcao:it.estoques.balcao||0};};
  // Gerente que nao e responsavel nao movimenta o geral (403, nada sai).
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token:tokenGer,body:{produto_id:pid,de:'geral',para:'balcao',qtd:2,senha_usuario:SENHA}})).status,403);
  assert.deepEqual(await saldo(),{geral:10,balcao:0});
  // Suplente antes de delegado tambem nao movimenta.
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token:tokenSup,body:{produto_id:pid,de:'geral',para:'balcao',qtd:2,senha_usuario:SENHA}})).status,403);
  // Delegar: gerente nao delega; responsavel sem senha nao; suplente=responsavel 400; inexistente 404.
  assert.equal((await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenGer,body:{codigo:'geral',suplente_matricula:'SUP-GERAL',senha_usuario:SENHA}})).status,403);
  assert.equal((await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenResp,body:{codigo:'geral',suplente_matricula:'SUP-GERAL'}})).status,403);
  assert.equal((await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenResp,body:{codigo:'geral',suplente_matricula:'RESP-GERAL',senha_usuario:SENHA}})).status,400);
  const supInex=await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenResp,body:{codigo:'geral',suplente_matricula:'NAO-EXISTE',senha_usuario:SENHA}});
  assert.equal(supInex.status,404,JSON.stringify(supInex.json));
  const delega=await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenResp,body:{codigo:'geral',suplente_matricula:'SUP-GERAL',senha_usuario:SENHA}});
  assert.equal(delega.json.sucesso,true,JSON.stringify(delega.json));
  assert.equal(delega.json.estoque.suplente.matricula,'SUP-GERAL');
  assert.equal(delega.json.estoque.suplente.delegado_por.matricula,'RESP-GERAL');
  // Suplente movimenta o geral; gerente continua barrado.
  const tr=await api('/api/producao/estoque/transferir',{method:'POST',token:tokenSup,body:{produto_id:pid,de:'geral',para:'balcao',qtd:3,senha_usuario:SENHA}});
  assert.equal(tr.json.sucesso,true,JSON.stringify(tr.json));
  assert.deepEqual(await saldo(),{geral:7,balcao:0});
  // Aceitar de volta no geral: responsavel do balcao e o ADM (sem responsavel
  // definido no balcao, gerente aceita); define responsavel+suplente no balcao
  // e o suplente aceita, gerente nao.
  assert.equal((await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'balcao',responsavel_matricula:'RESP-GERAL'}})).json.sucesso,true);
  assert.equal((await api('/api/producao/estoque/tipos/suplente',{method:'POST',token,body:{codigo:'balcao',suplente_matricula:'SUP-GERAL',senha_usuario:SENHA}})).json.sucesso,true);
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token:tokenGer,body:{codigo:tr.json.recebimento.codigo,senha_usuario:SENHA}})).status,403);
  const conf=await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token:tokenSup,body:{codigo:tr.json.recebimento.codigo,senha_usuario:SENHA}});
  assert.equal(conf.json.sucesso,true,JSON.stringify(conf.json));
  assert.deepEqual(await saldo(),{geral:7,balcao:3});
  // Remover suplente: volta a so o responsavel movimentar.
  const remove=await api('/api/producao/estoque/tipos/suplente',{method:'POST',token:tokenResp,body:{codigo:'geral',suplente_matricula:'',senha_usuario:SENHA}});
  assert.equal(remove.json.sucesso,true,JSON.stringify(remove.json));
  assert.equal(remove.json.estoque.suplente,null);
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token:tokenSup,body:{produto_id:pid,de:'geral',para:'balcao',qtd:1,senha_usuario:SENHA}})).status,403);
  const trResp=await api('/api/producao/estoque/transferir',{method:'POST',token:tokenResp,body:{produto_id:pid,de:'geral',para:'balcao',qtd:1,senha_usuario:SENHA}});
  assert.equal(trResp.json.sucesso,true,JSON.stringify(trResp.json));
  assert.deepEqual(await saldo(),{geral:6,balcao:3});
});
