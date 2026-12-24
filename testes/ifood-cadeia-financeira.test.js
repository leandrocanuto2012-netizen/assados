'use strict';
/* Cadeia financeira/estoque do iFood (Leandro 23/12 21:43): pedido
   confirmado vira venda + conta a receber do repasse (sem taxa
   inventada) + movimento meio IFOOD (nao dinheiro) + livro 1.1.03 +
   baixa de estoque por SKU/receita, uma unica vez. Sem estoque o
   confirmar e bloqueado antes de chamar o iFood. Cancelado nao
   entra; cancelado depois estorna. Fechar caixa/tesouraria inclui
   iFood uma vez e abrir o dia nao carrega duplicado.
   Mock iFood local via NODE_ENV=test. Executar:
   node --test testes/ifood-cadeia-financeira.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-ifood-cadeia-'));
const DATA_FILE = path.join(DIR, 'data.json');
const ESTADO = path.join(DIR, 'ifood-estado.json');
const MOCK = path.join(DIR, 'mock-ifood.js');
const SENHA = 'teste-cadeia-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}

function pedidoMock(id, display, status, itens, total){
  return { id, displayId: display, status, orderType: 'DELIVERY', createdAt: new Date().toISOString(),
    merchant: { id: 'merchant-teste' }, customer: { name: 'Cliente Teste iFood', phone: { number: '41999990000' } },
    delivery: { deliveryAddress: { streetName: 'Rua Teste', streetNumber: '1', neighborhood: 'Centro', city: 'Curitiba', state: 'PR' } },
    items: itens, total: { subTotal: total, deliveryFee: 0, benefits: 0, additionalFees: 0, orderAmount: total },
    payments: { methods: [{ method: 'ONLINE', type: 'CREDIT', value: total, prepaid: true }] } };
}
function gravarEstado(estado){ fs.writeFileSync(ESTADO, JSON.stringify(estado)); }
function lerEstado(){ return JSON.parse(fs.readFileSync(ESTADO, 'utf8')); }

async function subir(){
  fs.writeFileSync(MOCK, `'use strict';
const fs=require('fs'); const ARQ=${JSON.stringify(ESTADO)};
function ler(){return JSON.parse(fs.readFileSync(ARQ,'utf8'));}
function gravar(e){fs.writeFileSync(ARQ,JSON.stringify(e));}
module.exports=async({metodo,caminho,body})=>{
  const e=ler(); e.chamadas=e.chamadas||[]; e.chamadas.push(metodo+' '+caminho); gravar(e);
  if(caminho.includes('/oauth/token')) return {status:200,dados:{accessToken:'tok',expiresIn:3600}};
  if(caminho.startsWith('/merchant/v1.0/merchants?')) return {status:200,dados:[{id:'merchant-teste',name:'Loja Teste'}]};
  if(caminho.includes('/status')) return {status:200,dados:{state:'OK'}};
  if(caminho.includes('events:polling')) return {status:200,dados:e.eventos||[]};
  if(caminho.includes('acknowledgment')) return {status:202,dados:{}};
  const m=caminho.match(/\\/order\\/v1\\.0\\/orders\\/([^/]+)(\\/.*)?$/);
  if(m){
    const id=decodeURIComponent(m[1]); const resto=m[2]||'';
    const pedido=(e.pedidos||{})[id];
    if(!pedido) return {status:404,dados:{message:'nao encontrado'}};
    if(metodo==='GET'&&resto.endsWith('cancellationReasons')) return {status:200,dados:[{code:'501',description:'Falta de item'}]};
    if(metodo==='GET') return {status:200,dados:pedido};
    const mapa={'/confirm':'CONFIRMED','/startPreparation':'PREPARATION_STARTED','/readyToPickup':'READY_TO_PICKUP','/dispatch':'DISPATCHED','/requestCancellation':'CANCELLED'};
    if(mapa[resto]){ pedido.status=mapa[resto]; e.acoes=(e.acoes||[]); e.acoes.push(resto+' '+id); gravar(e); return {status:202,dados:{}}; }
  }
  return {status:404,dados:{message:'rota mock desconhecida '+caminho}};
};`);
  logs=''; child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,NODE_ENV:'test',PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:'',FISCAL_A1_CHAVE:'chave-teste-cifra',IFOOD_POLLING:'off',IFOOD_TRANSPORTE_TESTE_ARQUIVO:MOCK},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',d=>logs+=d); child.stderr.on('data',d=>logs+=d); base='http://127.0.0.1:'+porta;
  const limite=Date.now()+20000;
  while(Date.now()<limite){ if(child.exitCode!==null) throw new Error(logs); try{const r=await fetch(base+'/api/status'); if(r.ok) return;}catch{} await dormir(150); }
  throw new Error('nao subiu: '+logs);
}
async function parar(){ if(!child) return; const c=child; child=null; c.kill('SIGTERM'); await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{} r()},4000); c.once('exit',()=>{clearTimeout(t);r()});}); }
async function api(caminho,{method='GET',body,token}={}){
  const h={}; if(token) h.Authorization='Bearer '+token; if(body!==undefined) h['Content-Type']='application/json';
  const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});
  let j=null; try{j=await r.json()}catch{}
  assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));
  return {status:r.status,json:j};
}
before(async()=>{ porta=await portaFree(); gravarEstado({pedidos:{},eventos:[],acoes:[],chamadas:[]}); await subir(); });
after(async()=>{ await parar(); fs.rmSync(DIR,{recursive:true,force:true}); });

test('cadeia iFood: confirmar gera venda/conta/movimento/livro/baixa uma vez; fechar e abrir dia sem duplicar', async () => {
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Restaurante Cadeia iFood',nome_adm:'Adm Cadeia',email:'cadeia@exemplo.com',matricula:'ADM-CADEIA',senha:SENHA,segmento:'restaurante',plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num = cad.json.empresa.id;
  const login = await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-CADEIA',senha:SENHA}});
  const adm = login.json.token; assert.ok(adm,JSON.stringify(login.json));
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento:'restaurante',usar_padrao:true}});

  // Produto ligado por SKU + estoque 10; insumo da receita de outro produto.
  const prod = await api('/api/produtos/salvar',{method:'POST',token:adm,body:{nome:'Pizza Teste Cadeia',sku:'PIZZA-CADEIA',categoria:'Pizzas',preco_venda:50,custo:20}});
  assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
  const unidades = await api('/api/unidades',{token:adm});
  const unidadeId = ((unidades.json.unidades||[])[0]||{}).id;
  const aprov = await api('/api/produtos/'+prod.json.id+'/aprovar',{method:'POST',token:adm,body:{decisao:'APROVAR',matricula:'ADM-CADEIA',unidade_id:unidadeId,senha_usuario:SENHA}});
  assert.equal(aprov.json.sucesso,true,JSON.stringify(aprov.json));
  const ontem = new Date(Date.now()-864e5).toISOString().slice(0,10);
  const entrada = await api('/api/producao/estoque/entrada',{method:'POST',token:adm,body:{produto_id:prod.json.id,qtd:10,estoque_tipo:'geral',nf_entrada:'NF-CADEIA-1',data_compra:ontem,senha_usuario:SENHA}});
  assert.equal(entrada.json.sucesso,true,JSON.stringify(entrada.json));

  // Tesouraria + caixa abertos (fundo 0: dinheiro nao pode nascer do iFood)
  assert.equal((await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-CADEIA',senha_usuario:SENHA}})).json.sucesso,true);
  assert.equal((await api('/api/caixa/abrir',{method:'POST',token:adm,body:{fundo_inicial:0,senha_usuario:SENHA}})).json.sucesso,true);

  // Conecta iFood mock
  await api('/api/ifood/configurar',{method:'POST',token:adm,body:{client_id:'client-teste',client_secret:'secret-teste',merchant_id:'merchant-teste',ambiente:'sandbox'}});
  const testar = await api('/api/ifood/testar',{method:'POST',token:adm,body:{}});
  assert.equal(testar.json.status,'conectado',JSON.stringify(testar.json));

  // Pedido PLACED 2 pizzas = 100, evento polling
  const itens = [{id:'item-1',externalCode:'PIZZA-CADEIA',name:'Pizza Teste Cadeia',quantity:2,unitPrice:50,totalPrice:100}];
  gravarEstado({pedidos:{'ped-1':pedidoMock('ped-1','9001','PLACED',itens,100)},
    eventos:[{id:'evt-1',code:'PLC',fullCode:'PLACED',orderId:'ped-1',merchantId:'merchant-teste',createdAt:new Date().toISOString()}],acoes:[],chamadas:[]});
  let sinc = await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  assert.equal(sinc.json.sucesso,true,JSON.stringify(sinc.json));
  let lista = await api('/api/site/pedido/lista',{token:adm});
  let pedido = (lista.json.pedidos||[]).find(p=>p.origem==='ifood');
  assert.ok(pedido,'pedido chegou');
  assert.equal(pedido.status,'SOLICITADO');
  assert.ok(!pedido.venda_id,'PLACED ainda nao e venda');

  // Confirmar pelo ERP: chama iFood e a cadeia registra ao voltar o status real no proximo evento/sincronizar
  const conf = await api('/api/ifood/pedido/acao',{method:'POST',token:adm,body:{pedido_id:pedido.id,acao:'confirmar'}});
  assert.equal(conf.json.sucesso,true,JSON.stringify(conf.json));
  let estado = lerEstado();
  estado.eventos=[{id:'evt-2',code:'CFM',fullCode:'CONFIRMED',orderId:'ped-1',merchantId:'merchant-teste',createdAt:new Date().toISOString()}];
  gravarEstado(estado);
  sinc = await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  assert.equal(sinc.json.sucesso,true,JSON.stringify(sinc.json));
  // Reprocesso do mesmo evento + sincronizar de novo: nada duplica
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});

  lista = await api('/api/site/pedido/lista',{token:adm});
  pedido = (lista.json.pedidos||[]).find(p=>p.origem==='ifood');
  assert.ok(pedido.venda_id,'venda registrada: '+JSON.stringify(pedido));
  assert.ok(pedido.conta_receber_id,'conta a receber registrada');
  assert.equal(pedido.estoque_baixado,true,'estoque baixado');

  const vendas = await api('/api/vendas',{token:adm});
  const vendasIfood = (vendas.json.vendas||[]).filter(v=>v.origem==='ifood');
  assert.equal(vendasIfood.length,1,'uma venda iFood');
  assert.equal(Number(vendasIfood[0].total),100);
  assert.equal(vendasIfood[0].forma_pagamento,'IFOOD');

  const contas = await api('/api/contas',{token:adm});
  const contasIfood = (contas.json.contas||[]).filter(c=>c.origem==='ifood');
  assert.equal(contasIfood.length,1,'uma conta a receber iFood');
  assert.equal(Number(contasIfood[0].valor),100);
  assert.equal(contasIfood[0].status,'ABERTO');
  assert.match(contasIfood[0].descricao,/taxa\/comissao nao informada/);

  const movs = await api('/api/caixa/movimentos',{token:adm});
  const movIfood = (movs.json.movimentos||[]).filter(m=>m.origem==='ifood');
  assert.equal(movIfood.length,1,'um movimento iFood');
  assert.equal(movIfood[0].meio_pagamento,'IFOOD');
  assert.equal(Number(movIfood[0].valor),100);

  const livro = await api('/api/livro-diario',{token:adm});
  const lancs = (livro.json.lancamentos||livro.json.livro||[]).filter(l=>String(l.descricao||'').includes('iFood'));
  assert.equal(lancs.length,1,'um lancamento livro iFood: '+JSON.stringify(livro.json).slice(0,600));
  assert.equal(lancs[0].conta_debito,'1.1.03','debita clientes a receber, nao caixa/banco');
  assert.equal(lancs[0].conta_credito,'4.1.01');

  const st = await api('/api/ifood/status',{token:adm});
  assert.equal(st.json.pedidos_hoje,1);
  assert.equal(st.json.valor_hoje,100);

  // Fechar caixa: dinheiro 0 (iFood nao vira numerario); tesouraria inclui iFood uma vez
  const fecharCx = await api('/api/caixa/fechar',{method:'POST',token:adm,body:{senha_usuario:SENHA}});
  assert.equal(fecharCx.json.sucesso,true,JSON.stringify(fecharCx.json));
  assert.equal(fecharCx.json.valor_fechamento,0,'fechamento em dinheiro zero');
  const fechar = await api('/api/tesouraria/fechar',{method:'POST',token:adm,body:{matricula:'ADM-CADEIA',senha_usuario:SENHA}});
  assert.equal(fechar.json.sucesso,true,JSON.stringify(fechar.json));
  const rel = fechar.json.relatorio;
  assert.equal(rel.totais.entradas,100,'entradas incluem iFood uma vez');
  assert.equal(rel.saldo_final,0,'saldo em dinheiro zero');
  assert.equal(rel.saldo_final_total,100);
  assert.equal(rel.posicao_contabil.caixa_1_1_01,0);
  assert.equal(rel.posicao_contabil.bancos_1_1_02,0,'nao fingiu banco');
  assert.equal(rel.posicao_contabil.ifood_a_receber_1_1_03,100);
  assert.equal(rel.posicao_contabil.receitas_4_1,100);

  // Abrir de novo (mesmo dia) e sincronizar: nada carrega duplicado
  assert.equal((await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-CADEIA',senha_usuario:SENHA}})).json.sucesso,true);
  assert.equal((await api('/api/caixa/abrir',{method:'POST',token:adm,body:{fundo_inicial:0,senha_usuario:SENHA}})).json.sucesso,true);
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  const vendas2 = await api('/api/vendas',{token:adm});
  assert.equal((vendas2.json.vendas||[]).filter(v=>v.origem==='ifood').length,1,'sem duplicar ao reabrir');

  // Sem estoque: pedido de 99 pizzas bloqueia confirmar antes de chamar o iFood
  estado = lerEstado();
  estado.pedidos['ped-2'] = pedidoMock('ped-2','9002','PLACED',[{id:'item-2',externalCode:'PIZZA-CADEIA',name:'Pizza Teste Cadeia',quantity:99,unitPrice:50,totalPrice:4950}],4950);
  estado.eventos=[{id:'evt-3',code:'PLC',fullCode:'PLACED',orderId:'ped-2',merchantId:'merchant-teste',createdAt:new Date().toISOString()}];
  gravarEstado(estado);
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  lista = await api('/api/site/pedido/lista',{token:adm});
  const semEstoque = (lista.json.pedidos||[]).find(p=>String(p.numero||'').includes('9002'));
  assert.ok(semEstoque,'pedido sem estoque chegou');
  const acoesAntes = (lerEstado().acoes||[]).length;
  const conf2 = await api('/api/ifood/pedido/acao',{method:'POST',token:adm,body:{pedido_id:semEstoque.id,acao:'confirmar'}});
  assert.equal(conf2.status,409,JSON.stringify(conf2.json));
  assert.equal(conf2.json.codigo,'ifood_sem_estoque');
  assert.equal(conf2.json.sugestao_cancelamento,true);
  assert.equal((lerEstado().acoes||[]).length,acoesAntes,'nao chamou confirmar no iFood');

  // Cancelado (como o 1843): nao entra em venda/caixa/valor do dia
  estado = lerEstado();
  estado.pedidos['ped-3'] = pedidoMock('ped-3','9003','CANCELLED',itens,100);
  estado.eventos=[{id:'evt-4',code:'CAN',fullCode:'CANCELLED',orderId:'ped-3',merchantId:'merchant-teste',createdAt:new Date().toISOString()}];
  gravarEstado(estado);
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  const st2 = await api('/api/ifood/status',{token:adm});
  assert.equal(st2.json.valor_hoje,100,'cancelado fora do valor do dia (so o ped-1; ped-2 nao confirmado conta como pedido, nao venda)');
  const vendas3 = await api('/api/vendas',{token:adm});
  assert.equal((vendas3.json.vendas||[]).filter(v=>v.origem==='ifood').length,1,'cancelado sem venda nova');
  const movs2 = await api('/api/caixa/movimentos',{token:adm});
  assert.equal((movs2.json.movimentos||[]).filter(m=>m.origem==='ifood').length,1,'cancelado sem movimento novo');
});

test('receita em gramas baixa insumo e cancelamento depois de confirmado estorna tudo', async () => {
  const cad = await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Cadeia iFood',nome_adm:'Adm Padaria',email:'padaria-cadeia@exemplo.com',matricula:'ADM-PADCADEIA',senha:SENHA,segmento:'padaria',plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num = cad.json.empresa.id;
  const adm = (await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula:'ADM-PADCADEIA',senha:SENHA}})).json.token;
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento:'padaria',usar_padrao:true}});
  const unidades = await api('/api/unidades',{token:adm});
  const unidadeId = ((unidades.json.unidades||[])[0]||{}).id;
  const ontem = new Date(Date.now()-864e5).toISOString().slice(0,10);
  async function produtoComEstoque(nome,sku,qtd){
    const p = await api('/api/produtos/salvar',{method:'POST',token:adm,body:{nome,sku,categoria:'Teste',preco_venda:30,custo:10}});
    assert.equal(p.json.sucesso,true,JSON.stringify(p.json));
    await api('/api/produtos/'+p.json.id+'/aprovar',{method:'POST',token:adm,body:{decisao:'APROVAR',matricula:'ADM-PADCADEIA',unidade_id:unidadeId,senha_usuario:SENHA}});
    const e = await api('/api/producao/estoque/entrada',{method:'POST',token:adm,body:{produto_id:p.json.id,qtd,estoque_tipo:'geral',nf_entrada:'NF-'+sku,data_compra:ontem,senha_usuario:SENHA}});
    assert.equal(e.json.sucesso,true,JSON.stringify(e.json));
    return p.json.id;
  }
  const queijo = await produtoComEstoque('Queijo Cadeia','QUEIJO-CADEIA',1000); // gramas
  const lanche = await produtoComEstoque('Lanche Cadeia','LANCHE-CADEIA',0.001);
  const rec = await api('/api/producao/receita/salvar',{method:'POST',token:adm,body:{produto_id:lanche,insumo_id:queijo,insumo_nome:'Queijo Cadeia',quantidade_por_unidade:20,unidade:'g'}});
  assert.ok(rec.status<400,JSON.stringify(rec.json));
  await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-PADCADEIA',senha_usuario:SENHA}});
  await api('/api/caixa/abrir',{method:'POST',token:adm,body:{fundo_inicial:0,senha_usuario:SENHA}});
  await api('/api/ifood/configurar',{method:'POST',token:adm,body:{client_id:'client-teste',client_secret:'secret-teste',merchant_id:'merchant-teste',ambiente:'sandbox'}});
  assert.equal((await api('/api/ifood/testar',{method:'POST',token:adm,body:{}})).json.status,'conectado');
  const itens=[{id:'i1',externalCode:'LANCHE-CADEIA',name:'Lanche Cadeia',quantity:3,unitPrice:30,totalPrice:90}];
  gravarEstado({pedidos:{'ped-r':pedidoMock('ped-r','9100','CONFIRMED',itens,90)},
    eventos:[{id:'evt-r1',code:'CFM',fullCode:'CONFIRMED',orderId:'ped-r',merchantId:'merchant-teste',createdAt:new Date().toISOString()}],acoes:[],chamadas:[]});
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  const wms = await api('/api/wms/estoque',{token:adm});
  const linhas = wms.json.estoque||wms.json.itens||wms.json.linhas||[];
  const saldoQueijo = linhas.filter(l=>String(l.produto_id)===String(queijo)).reduce((s,l)=>s+Number(l.qty||l.quantidade||0),0);
  assert.equal(saldoQueijo,940,'baixou 3 x 20g de queijo: '+JSON.stringify(linhas).slice(0,500));
  // Cancela depois de confirmado: estorna venda/conta/movimento e devolve gramas
  const estado = lerEstado(); estado.pedidos['ped-r'].status='CANCELLED';
  estado.eventos=[{id:'evt-r2',code:'CAN',fullCode:'CANCELLED',orderId:'ped-r',merchantId:'merchant-teste',createdAt:new Date().toISOString()}];
  gravarEstado(estado);
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  await api('/api/ifood/sincronizar',{method:'POST',token:adm,body:{}});
  const vendas = await api('/api/vendas',{token:adm});
  const v = (vendas.json.vendas||[]).filter(x=>x.origem==='ifood');
  assert.equal(v.length,1); assert.equal(v[0].status,'ESTORNADA');
  const contas = await api('/api/contas',{token:adm});
  assert.equal((contas.json.contas||[]).filter(c=>c.origem==='ifood')[0].status,'CANCELADO');
  const movs = await api('/api/caixa/movimentos',{token:adm});
  const mi = (movs.json.movimentos||[]).filter(m=>m.origem==='ifood');
  assert.equal(mi.length,2,'venda + estorno, sem duplicar');
  assert.equal(mi.reduce((s,m)=>s+(m.natureza==='CREDITO'?Number(m.valor):-Number(m.valor)),0),0,'liquido zero');
  const wms2 = await api('/api/wms/estoque',{token:adm});
  const linhas2 = wms2.json.estoque||wms2.json.itens||wms2.json.linhas||[];
  assert.equal(linhas2.filter(l=>String(l.produto_id)===String(queijo)).reduce((s,l)=>s+Number(l.qty||l.quantidade||0),0),1000,'gramas devolvidas');
  const st = await api('/api/ifood/status',{token:adm});
  assert.equal(st.json.valor_hoje,0,'cancelado fora das vendas do dia');
});
