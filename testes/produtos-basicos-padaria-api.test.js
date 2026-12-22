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
  assert.equal(r1.json.sucesso,true,JSON.stringify(r1.json)); assert.equal(r1.json.inseridos.length,66);
  assert.equal(r1.json.receita_lanche_criada,true);
  const r2=await api('/api/produtos/basicos-padaria',{method:'POST',token,body:{}});
  assert.equal(r2.json.inseridos.length,0); assert.equal(r2.json.ja_existiam.length,66);
  const lista=await api('/api/produtos',{token});
  const bas=lista.json.produtos.filter(p=>String(p.sku||'').startsWith('PAD-'));
  assert.equal(bas.length,66); assert.ok(bas.every(p=>Number(p.estoque||0)===0&&Number(p.preco_venda||0)===0));
  assert.ok(bas.find(p=>p.sku==='PAD-MAIONESE').unidade==='vidro');
  const loc=await api('/api/producao/estoque/localizacao',{token});
  for(const sku of ['PAD-QUEIJO','PAD-PRESUNTO','PAD-MAIONESE']){const it=loc.json.itens.find(i=>i.sku===sku);assert.ok(it&&it.balcao===0&&it.total===0,sku);}
});

test('consulta padaria vazia recebe 66, excluir com permissao e confirmacao de servidor', async () => {
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Consulta',nome_adm:'Adm',email:'con@exemplo.com',matricula:'ADM-CON',senha:SENHA,segmento:'padaria'}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-CON',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token,body:{segmento:'padaria',usar_padrao:true}});
  // Primeira consulta ja traz os 66 (empresa nova nao fica vazia).
  const lista=await api('/api/produtos',{token});
  const bas=lista.json.produtos.filter(p=>String(p.sku||'').startsWith('PAD-'));
  assert.equal(bas.length,66);
  // Excluir: sem login 401, id vazio 400, inexistente 404, ADM exclui e some da lista.
  const alvo=bas.find(p=>p.sku==='PAD-BALA');
  assert.equal((await api('/api/produtos/excluir',{method:'POST',body:{id:alvo.id}})).status,401);
  assert.equal((await api('/api/produtos/excluir',{method:'POST',token,body:{senha:SENHA}})).status,400);
  assert.equal((await api('/api/produtos/excluir',{method:'POST',token,body:{id:alvo.id}})).status,400); // sem senha nao exclui
  assert.equal((await api('/api/produtos/excluir',{method:'POST',token,body:{id:alvo.id,senha:'errada'}})).status,403);
  assert.equal((await api('/api/produtos/excluir',{method:'POST',token,body:{id:999999,senha:SENHA}})).status,404);
  const ex=await api('/api/produtos/excluir',{method:'POST',token,body:{id:alvo.id,senha:SENHA}});
  assert.equal(ex.json.sucesso,true,JSON.stringify(ex.json));
  const lista2=await api('/api/produtos',{token});
  assert.equal(lista2.json.produtos.filter(p=>String(p.sku||'').startsWith('PAD-')).length,65);
  // Excluir de novo nao quebra nem traz o basico de volta.
  assert.equal((await api('/api/produtos/excluir',{method:'POST',token,body:{id:alvo.id,senha:SENHA}})).json.sucesso,true);
  // Tela: consulta, botoes inserir/editar/excluir visiveis no dashboard.
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['Consultar produto','buscaProdutoQ','Inserir produtos básicos da padaria','excluirProduto(','> Excluir</button>','filtrarProdutosConsulta']) assert.ok(html.includes(trecho),trecho);
});

test('estoque dinamico: criar aparece, produto dentro dele, geral mostra todos', async () => {
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Estoques',nome_adm:'Adm',email:'est@exemplo.com',matricula:'ADM-EST',senha:SENHA,segmento:'padaria'}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-EST',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token,body:{segmento:'padaria',usar_padrao:true}});
  assert.equal((await api('/api/producao/estoque/tipos',{method:'POST',body:{nome:'Limpeza'}})).status,401);
  assert.equal((await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:''}})).status,400);
  const criado=await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:'Limpeza'}});
  assert.equal(criado.json.sucesso,true,JSON.stringify(criado.json));
  assert.equal(criado.json.estoque.codigo,'limpeza'); assert.equal(criado.json.estoque.nome,'Estoque Limpeza');
  assert.equal((await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:'Estoque Limpeza'}})).status,409);
  const tipos=await api('/api/producao/estoque/tipos',{token});
  assert.ok(tipos.json.tipos.some(t=>t.codigo==='limpeza'));
  assert.ok(tipos.json.tipos.some(t=>t.codigo==='balcao'));
  // produto dentro do estoque criado
  const prod=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Detergente',estoque_tipo:'limpeza',qtd:12,unidade:'unidade',nf_entrada:'NF-TESTE-11',data_compra:'2026-12-20'}});
  assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
  assert.equal((await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'X',estoque_tipo:'nao-existe',qtd:1,nf_entrada:'NF-TESTE-12',data_compra:'2026-12-20'}})).status,400);
  const loc=await api('/api/producao/estoque/localizacao',{token});
  const det=loc.json.itens.find(i=>i.nome==='Detergente');
  assert.equal(det.estoques.limpeza,12); assert.equal(det.total,12);
  assert.ok(loc.json.tipos.some(t=>t.codigo==='limpeza'));
  // entrada e transferencia no dinamico
  const ent=await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:prod.json.produto.id,estoque_tipo:'limpeza',qtd:3,nf_entrada:'NF-TESTE-10',data_compra:'2026-12-20'}});
  assert.equal(ent.json.saldo,15);
  const tr=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:prod.json.produto.id,de:'limpeza',para:'balcao',qtd:5}});
  assert.equal(tr.json.sucesso,true,JSON.stringify(tr.json));
  assert.equal((await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:tr.json.recebimento.codigo,senha_usuario:SENHA}})).json.sucesso,true);
  const loc2=await api('/api/producao/estoque/localizacao',{token});
  const det2=loc2.json.itens.find(i=>i.nome==='Detergente');
  assert.equal(det2.estoques.limpeza,10); assert.equal(det2.estoques.balcao,5); assert.equal(det2.total,15);
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['Criar estoque novo','atualizarMenuEstoquesDinamicos','Cadastrar produto dentro do estoque','Marque o estoque que quer ver']) assert.ok(html.includes(trecho),trecho);
});

test('excluir estoque dinamico so zerado, com itens servidor recusa', async () => {
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Exclui Estoque',nome_adm:'Adm',email:'exc@exemplo.com',matricula:'ADM-EXC',senha:SENHA,segmento:'padaria'}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-EXC',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token,body:{segmento:'padaria',usar_padrao:true}});
  await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:'Material de Limpeza'}});
  const prod=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Sabão',estoque_tipo:'material-de-limpeza',qtd:4,nf_entrada:'NF-TESTE-13',data_compra:'2026-12-20'}});
  assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
  // com itens: recusa 409 mesmo com senha; sem senha 400; geral 400
  assert.equal((await api('/api/producao/estoque/tipos/excluir',{method:'POST',token,body:{codigo:'material-de-limpeza'}})).status,400);
  const recusado=await api('/api/producao/estoque/tipos/excluir',{method:'POST',token,body:{codigo:'material-de-limpeza',senha:SENHA}});
  assert.equal(recusado.status,409,JSON.stringify(recusado.json));
  assert.equal((await api('/api/producao/estoque/tipos/excluir',{method:'POST',token,body:{codigo:'geral',senha:SENHA}})).status,400);
  // transfere tudo para o geral -> zerado -> exclui
  const trGeral=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:prod.json.produto.id,de:'material-de-limpeza',para:'geral',qtd:4}});
  await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:trGeral.json.recebimento.codigo,senha_usuario:SENHA}});
  const ok=await api('/api/producao/estoque/tipos/excluir',{method:'POST',token,body:{codigo:'material-de-limpeza',senha:SENHA}});
  assert.equal(ok.json.sucesso,true,JSON.stringify(ok.json));
  const tipos=await api('/api/producao/estoque/tipos',{token});
  assert.ok(!tipos.json.tipos.some(t=>t.codigo==='material-de-limpeza'));
  // padroes tambem excluem zerados: sobra so o geral
  for(const codigo of ['venda','padaria','balcao','consumo','almoxarifado']){
    const del=await api('/api/producao/estoque/tipos/excluir',{method:'POST',token,body:{codigo,senha:SENHA}});
    assert.equal(del.json.sucesso,true,codigo+' '+JSON.stringify(del.json));
  }
  const soGeral=await api('/api/producao/estoque/tipos',{token});
  assert.deepEqual(soGeral.json.tipos.map(t=>t.codigo),['geral']);
  // recriar balcao pelo nome restaura o padrao
  const recria=await api('/api/producao/estoque/tipos',{method:'POST',token,body:{nome:'Balcão'}});
  assert.equal(recria.json.sucesso,true,JSON.stringify(recria.json));
  assert.ok(recria.json.tipos.some(t=>t.codigo==='balcao'));
});

test('produto no estoque: existente reusa, fornecedor novo cadastra na hora', async () => {
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Fornecedor',nome_adm:'Adm',email:'for@exemplo.com',matricula:'ADM-FOR',senha:SENHA,segmento:'padaria'}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-FOR',senha:SENHA}});
  const token=login.json.token; assert.ok(token);
  await api('/api/primeiro-acesso/concluir',{method:'POST',token,body:{segmento:'padaria',usar_padrao:true}});
  const p1=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Farinha Especial',estoque_tipo:'geral',qtd:10,fornecedor_novo_nome:'Distribuidora Sul',fornecedor_novo_telefone:'(41) 99999-0000',nf_entrada:'NF-TESTE-14',data_compra:'2026-12-20'}});
  assert.equal(p1.json.sucesso,true,JSON.stringify(p1.json));
  assert.equal(p1.json.fornecedor_criado,true); assert.equal(p1.json.ja_existia,false);
  const p2=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'farinha especial',estoque_tipo:'balcao',qtd:5,fornecedor_id:p1.json.fornecedor.id,nf_entrada:'NF-TESTE-15',data_compra:'2026-12-20'}});
  assert.equal(p2.json.ja_existia,true,JSON.stringify(p2.json));
  assert.equal(p2.json.produto.id,p1.json.produto.id);
  const p3=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Açúcar Mascavo',estoque_tipo:'geral',qtd:2,fornecedor_novo_nome:'distribuidora sul',nf_entrada:'NF-TESTE-16',data_compra:'2026-12-20'}});
  assert.equal(p3.json.fornecedor_criado,false); assert.equal(p3.json.fornecedor.id,p1.json.fornecedor.id);
  const fors=await api('/api/fornecedores',{token});
  assert.equal(fors.json.fornecedores.filter(f=>/distribuidora sul/i.test(f.nome)).length,1);
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['Cadastrar fornecedor novo','padEstProdConferirExistente','já existe — será reaproveitado']) assert.ok(html.includes(trecho),trecho);
  globalThis.__vitrine={token,id:cad.json.empresa.id};
});

test('vitrine do site so produtos do estoque selecionado', async () => {
  const {token,id}=globalThis.__vitrine; assert.ok(token&&id);
  await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Panetone Vitrine',estoque_tipo:'venda',qtd:3,preco_venda:25,nf_entrada:'NF-TESTE-17',data_compra:'2026-12-20'}});
  await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Farinha Interno',estoque_tipo:'geral',qtd:10,preco_venda:9,nf_entrada:'NF-TESTE-18',data_compra:'2026-12-20'}});
  const loja=await api('/api/produtos?loja='+id);
  const nomes=(loja.json.produtos||[]).map(p=>p.nome);
  assert.ok(nomes.includes('Panetone Vitrine'),JSON.stringify(nomes));
  assert.ok(!nomes.includes('Farinha Interno'),JSON.stringify(nomes));
  // geral e producao nunca vao para o site
  assert.equal((await api('/api/producao/estoque/site',{method:'POST',token,body:{codigo:'geral'}})).status,400);
  assert.equal((await api('/api/producao/estoque/site',{method:'POST',token,body:{codigo:'padaria'}})).status,400);
  // balcao selecionado: so item marcado um a um aparece
  const lanche=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Lanche Balcao Site',estoque_tipo:'balcao',qtd:5,preco_venda:18,nf_entrada:'NF-TESTE-19',data_compra:'2026-12-20'}});
  await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Suco Balcao Oculto',estoque_tipo:'balcao',qtd:5,preco_venda:8,nf_entrada:'NF-TESTE-20',data_compra:'2026-12-20'}});
  const sel=await api('/api/producao/estoque/site',{method:'POST',token,body:{codigo:'balcao'}});
  assert.equal(sel.json.sucesso,true,JSON.stringify(sel.json));
  let nomes2=(await api('/api/produtos?loja='+id)).json.produtos.map(p=>p.nome);
  assert.ok(!nomes2.includes('Lanche Balcao Site'),JSON.stringify(nomes2));
  await api('/api/producao/estoque/site/item',{method:'POST',token,body:{produto_id:lanche.json.produto.id,mostrar:true}});
  nomes2=(await api('/api/produtos?loja='+id)).json.produtos.map(p=>p.nome);
  assert.ok(nomes2.includes('Lanche Balcao Site'),JSON.stringify(nomes2));
  assert.ok(!nomes2.includes('Suco Balcao Oculto')); assert.ok(!nomes2.includes('Panetone Vitrine'));
});

test('tipo do produto, conciliacao no financeiro e sem duplicidade entrada/saida', async () => {
  const {token}=globalThis.__vitrine; assert.ok(token);
  // Tipo invalido recusa; insumo grava e volta na consulta.
  assert.equal((await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo Tipo',estoque_tipo:'balcao',qtd:100,tipo_produto:'errado',nf_entrada:'NF-TESTE-21',data_compra:'2026-12-20'}})).status,400);
  const p=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo Tipo',estoque_tipo:'balcao',qtd:100,unidade:'g',tipo_produto:'insumo',fornecedor_novo_nome:'Laticinios Sul',nf_entrada:'NF-TESTE-22',data_compra:'2026-12-20'}});
  assert.equal(p.json.sucesso,true,JSON.stringify(p.json)); assert.equal(p.json.produto.tipo_produto,'insumo');
  assert.equal(p.json.fornecedor_criado,true);
  const lista=await api('/api/produtos',{token});
  assert.equal(lista.json.produtos.find(x=>x.nome==='Queijo Tipo').tipo_produto,'insumo');
  // Menu: conciliacao fora do Estoque e dentro do Financeiro; WMS duplicado fora.
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  const grupoEstoque=html.split('data-group="est"')[1].split('data-group="pdv-usuario"')[0];
  assert.ok(!grupoEstoque.includes('conciliacao'),'conciliacao fora do estoque');
  assert.ok(!grupoEstoque.includes('estoque-wms'),'sem entrada/saida duplicada');
  const grupoFin=html.split('data-group="fin"')[1].split('data-group="rh"')[0];
  assert.ok(grupoFin.includes('data-view="conciliacao"'),'conciliacao no financeiro');
  for(const trecho of ['padEstProdTipoProduto','Tipo do produto','padEstCadastrarFornecedorVoltar','Cadastrar fornecedor e voltar']) assert.ok(html.includes(trecho),trecho);
});

test('entrada estoque exige NF e data, credita geral e aloca, duplicada recusa', async () => {
  const {token,id}=globalThis.__vitrine; assert.ok(token&&id);
  // Produto novo direto no balcao sem geral e sem NF: recusa pedindo NF.
  const semGeral=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo NF',estoque_tipo:'balcao',qtd:0}});
  assert.equal(semGeral.status,400); assert.match(semGeral.json.erro,/NF primeiro/);
  // Com quantidade mas sem NF/data: recusa, nada cadastra.
  assert.equal((await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo NF',estoque_tipo:'balcao',qtd:100}})).status,400);
  assert.equal((await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo NF',estoque_tipo:'balcao',qtd:100,nf_entrada:'NF-100'}})).status,400);
  assert.equal((await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo NF',estoque_tipo:'balcao',qtd:100,nf_entrada:'NF-100',data_compra:'2999-01-01'}})).status,400);
  // Com NF+data: credita geral e aloca no balcao sem dobrar.
  const ok=await api('/api/producao/estoque/produto',{method:'POST',token,body:{senha_usuario:SENHA,nome:'Queijo NF',estoque_tipo:'balcao',qtd:100,unidade:'g',nf_entrada:'NF-100',data_compra:'2026-12-20'}});
  assert.equal(ok.json.sucesso,true,JSON.stringify(ok.json)); assert.equal(ok.json.saldo,100); assert.equal(ok.json.nf_entrada,'NF-100');
  let loc=await api('/api/producao/estoque/localizacao',{token});
  let it=loc.json.itens.find(i=>i.nome==='Queijo NF');
  assert.equal(it.estoques.balcao,100); assert.equal(it.estoques.geral||0,0); assert.equal(it.total,100);
  const pid=ok.json.produto.id;
  // Entrada sem login 401; sem NF 400; NF duplicada mesmo produto 409 sem creditar de novo.
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',body:{senha_usuario:SENHA,produto_id:pid,qtd:10,estoque_tipo:'geral',nf_entrada:'NF-101',data_compra:'2026-12-20'}})).status,401);
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:10,estoque_tipo:'geral'}})).status,400);
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:0,estoque_tipo:'geral',nf_entrada:'NF-101',data_compra:'2026-12-20'}})).status,400);
  const dup=await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:10,estoque_tipo:'geral',nf_entrada:'NF-100',data_compra:'2026-12-20'}});
  assert.equal(dup.status,409,JSON.stringify(dup.json));
  // Entrada nova no geral fica no geral; outra NF aloca na padaria.
  const e1=await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:50,estoque_tipo:'geral',nf_entrada:'NF-101',data_compra:'2026-12-21'}});
  assert.equal(e1.json.sucesso,true,JSON.stringify(e1.json)); assert.equal(e1.json.saldo_geral,50);
  const e2=await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:30,estoque_tipo:'padaria',nf_entrada:'NF-102',data_compra:'2026-12-21'}});
  assert.equal(e2.json.saldo,30); assert.equal(e2.json.saldo_geral,50);
  loc=await api('/api/producao/estoque/localizacao',{token});
  it=loc.json.itens.find(i=>i.nome==='Queijo NF');
  assert.equal(it.total,180);
  // Funcionario comum nao da entrada com NF.
  await api('/api/funcionarios/salvar',{method:'POST',token,body:{nome:'Atendente NF',matricula:'ATE-NF',senha:SENHA,cargo:'Atendente de Balcão',role:'atendente_balcao',nivel_permissao:2,unidade_id:1}});
  const loginA=await api('/api/login',{method:'POST',body:{nome_empresa:String(id),matricula:'ATE-NF',senha:SENHA}});
  if(loginA.json.token){
    assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token:loginA.json.token,body:{senha_usuario:SENHA,produto_id:pid,qtd:1,estoque_tipo:'geral',nf_entrada:'NF-103',data_compra:'2026-12-21'}})).status,403);
  }
  // Data da movimentacao separada da data da compra/NF (Leandro 21/12).
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:1,estoque_tipo:'geral',nf_entrada:'NF-104',data_compra:'2026-12-20',data_movimentacao:'2026-12-19'}})).status,400);
  assert.equal((await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:1,estoque_tipo:'geral',nf_entrada:'NF-104',data_compra:'2026-12-18',data_movimentacao:'2999-01-01'}})).status,400);
  const e3=await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,qtd:10,estoque_tipo:'consumo',nf_entrada:'NF-104',data_compra:'2026-12-18',data_movimentacao:'2026-12-21'}});
  assert.equal(e3.json.sucesso,true,JSON.stringify(e3.json));
  assert.equal(e3.json.data_compra,'2026-12-18'); assert.equal(e3.json.data_movimentacao,'2026-12-21');
  const movs=await api('/api/wms/movimentos',{token});
  const movNF=movs.json.movimentos.find(m=>m.nf_entrada==='NF-104'&&m.tipo==='ENTRADA');
  assert.ok(movNF,JSON.stringify(movs.json.movimentos.slice(0,3)));
  assert.equal(movNF.data_compra,'2026-12-18'); assert.equal(movNF.data_movimentacao,'2026-12-21');
  // Padroes: geral, balcao, vitrine(venda), consumo e almoxarifado.
  const tipos=await api('/api/producao/estoque/tipos',{token});
  for(const codigo of ['geral','balcao','venda','consumo','almoxarifado']) assert.ok(tipos.json.tipos.some(t=>t.codigo===codigo&&t.padrao),codigo);
  const ren=await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'consumo',nome:'Consumo Interno'}});
  assert.equal(ren.json.sucesso,true,JSON.stringify(ren.json));
  assert.ok(ren.json.tipos.some(t=>t.codigo==='consumo'&&t.nome==='Estoque Consumo Interno'));
  assert.equal((await api('/api/producao/estoque/tipos/editar',{method:'POST',token,body:{codigo:'nao-existe',nome:'X'}})).status,404);
  // Movimentacao entre estoques com data propria, sem NF.
  const tr=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,de:'consumo',para:'almoxarifado',qtd:4,data_movimentacao:'2026-12-21'}});
  assert.equal(tr.json.sucesso,true,JSON.stringify(tr.json)); assert.equal(tr.json.data_movimentacao,'2026-12-21');
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pid,de:'consumo',para:'almoxarifado',qtd:1,data_movimentacao:'2999-01-01'}})).status,400);
  // Transferencia para filial na movimentacao (remessa matriz -> filial).
  const filial=await api('/api/unidades/salvar',{method:'POST',token,body:{nome:'Filial Centro',tipo:'filial'}});
  assert.equal(filial.json.sucesso,true,JSON.stringify(filial.json));
  const unidades=await api('/api/unidades',{token});
  const filialId=(unidades.json.unidades.find(u=>u.nome==='Filial Centro')||{}).id; assert.ok(filialId,JSON.stringify(unidades.json));
  const rem=await api('/api/remessas/criar',{method:'POST',token,body:{senha_usuario:SENHA,tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:5}],data_movimentacao:'2026-12-21'}});
  assert.equal(rem.json.sucesso,true,JSON.stringify(rem.json)); assert.equal(rem.json.data_movimentacao,'2026-12-21');
  assert.equal((await api('/api/remessas/criar',{method:'POST',token,body:{senha_usuario:SENHA,tipo:'produtos',destino_unidade_id:999999,itens:[{produto_id:pid,quantidade:1}]}})).status,400);
  assert.equal((await api('/api/remessas/criar',{method:'POST',token,body:{senha_usuario:SENHA,tipo:'produtos',destino_unidade_id:filialId,itens:[{produto_id:pid,quantidade:1}],data_movimentacao:'2999-01-01'}})).status,400);
  const html=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['padEstNF','padEstDataCompra','padEstProdNF','NF de entrada (obrigatória)','Sem NF de entrada não cadastra estoque','padEstDataMov','padEstProdDataMov','Data da movimentação','padEstAbaMovimentacao','Movimentação entre estoques','padMovProduto','Estoque Consumo','Estoque Almoxarifado','Transferência para filial','padMovFilial','padEstoqueTransferirFilial','montarVitrine','Na vitrine do site','No estoque geral não tem checkbox de site','padEstSelecionarTipo','padEstoqueEditarTipo','padEstoqueMovimentarTipo','Consultar','Movimentar']) assert.ok(html.includes(trecho),trecho);
});
