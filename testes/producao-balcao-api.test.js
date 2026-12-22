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

test('balcao: falta insumo recusa, produz baixa e entra, perda com motivo', async () => {
  assert.equal((await api('/api/producao/balcao')).status,401);
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Balcao Teste',nome_adm:'Adm',email:'b@exemplo.com',matricula:'ADM-BAL',senha:SENHA}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-BAL',senha:SENHA}});
  const token=login.json.token; assert.ok(token,JSON.stringify(login.json));
  const insumo=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Farinha',sku:'INS-FAR',categoria:'Insumos',custo:5,estoque:100}});
  const pao=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Pao frances',sku:'PAO-1',categoria:'Paes',preco_venda:1,custo:0.4,producao_propria:true,qtd_padrao_producao:20}});
  assert.ok(insumo.json.id&&pao.json.id,JSON.stringify([insumo.json,pao.json]));
  // sem receita: recusa clara
  assert.equal((await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:pao.json.id,qtd:20}})).status,409);
  await api('/api/producao/receita/salvar',{method:'POST',token,body:{produto_id:pao.json.id,insumo_id:insumo.json.id,insumo_nome:'Farinha',quantidade_por_unidade:0.05,unidade:'KG'}});
  const lista=await api('/api/producao/balcao',{token});
  const item=(lista.json.itens||[]).find(i=>String(i.produto_id)===String(pao.json.id));
  assert.ok(item&&item.tem_receita&&item.qtd_padrao===20,JSON.stringify(lista.json));
  const prod=await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:pao.json.id}});
  if(prod.status===409){ // estoque do insumo nao nasceu do cadastro: falta avisa sem zerar
    assert.equal(prod.json.falta_insumo,true,JSON.stringify(prod.json));
  } else {
    assert.equal(prod.json.sucesso,true,JSON.stringify(prod.json));
    assert.equal(prod.json.qtd,20);
    assert.ok(prod.json.validade);
    const perdaSemMotivo=await api('/api/producao/balcao/perda',{method:'POST',token,body:{produto_id:pao.json.id,qtd:2}});
    assert.equal(perdaSemMotivo.status,400);
    const perda=await api('/api/producao/balcao/perda',{method:'POST',token,body:{produto_id:pao.json.id,qtd:2,motivo:'sobra do dia'}});
    assert.equal(perda.json.sucesso,true,JSON.stringify(perda.json));
  }
  assert.equal((await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:999999,qtd:1}})).status,404);
  assert.equal((await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:pao.json.id,qtd:0}})).status,400);

  // Dois estoques: lanche (balcao) receita em gramas/unidade
  const alface=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Alface',sku:'INS-ALF',categoria:'Insumos',custo:0.01,estoque:1000}});
  const lanche=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Lanche da casa',sku:'LAN-1',categoria:'Lanches',preco_venda:20,custo:8,producao_propria:true,tipo_producao:'balcao',qtd_padrao_producao:5}});
  await api('/api/producao/receita/salvar',{method:'POST',token,body:{produto_id:lanche.json.id,insumo_id:alface.json.id,insumo_nome:'Alface',quantidade_por_unidade:30,unidade:'G'}});
  const prodLanche=await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:lanche.json.id}});
  assert.ok([200,409].includes(prodLanche.status),JSON.stringify(prodLanche.json));
  if(prodLanche.status===200) assert.equal(prodLanche.json.estoque_tipo,'balcao');
  const transf=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pao.json.id,qtd:1,de:'padaria',para:'balcao'}});
  assert.ok([200,409].includes(transf.status),JSON.stringify(transf.json));
  assert.equal((await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pao.json.id,qtd:1,de:'balcao',para:'balcao'}})).status,400);

  // Conversão: vidro de pepino no geral vira gramas no balcão
  const pepino=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Pepino em conserva vidro',sku:'INS-PEP',categoria:'Insumos',custo:9,estoque:2,conteudo_embalagem:300,estoque_minimo:250}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:pepino.json.id,qtd:2,estoque_tipo:'geral',nf_entrada:'NF-TESTE-1',data_compra:'2026-12-20'}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:alface.json.id,qtd:1000,estoque_tipo:'balcao',nf_entrada:'NF-TESTE-2',data_compra:'2026-12-20'}});
  await api('/api/producao/receita/salvar',{method:'POST',token,body:{produto_id:lanche.json.id,insumo_id:pepino.json.id,insumo_nome:'Pepino',quantidade_por_unidade:20,unidade:'G'}});
  const prodConv=await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:lanche.json.id,qtd:5}});
  assert.equal(prodConv.json.sucesso,true,JSON.stringify(prodConv.json));
  assert.ok((prodConv.json.conversoes||[]).some(c=>c.embalagens===1&&c.creditado===300),JSON.stringify(prodConv.json.conversoes));
  assert.ok(Array.isArray(prodConv.json.alertas),JSON.stringify(prodConv.json));

  // Fatiar 1kg presunto: geral -> 1000g temporário balcão
  const presunto=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Presunto peca',sku:'INS-PRE',categoria:'Insumos',custo:30,estoque:2,conteudo_embalagem:1000}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:presunto.json.id,qtd:2,estoque_tipo:'geral',nf_entrada:'NF-TESTE-3',data_compra:'2026-12-20'}});
  const fatia=await api('/api/producao/estoque/fatiar',{method:'POST',token,body:{produto_id:presunto.json.id,kg:1,estoque_tipo:'balcao'}});
  assert.equal(fatia.json.creditado_g,1000,JSON.stringify(fatia.json));
  assert.equal(fatia.json.temporario,true);
  // Pão por quilo: 5kg / 50g = 100 pães (se houver farinha; senão falta clara)
  const paoKg=await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:pao.json.id,qtd_kg:5,peso_unidade_g:50}});
  assert.ok([200,409].includes(paoKg.status),JSON.stringify(paoKg.json));
  if(paoKg.status===200) assert.equal(paoKg.json.qtd,100);

  // Terceiro: panetone 15 no geral, transfere 3 para balcão/vitrine
  const panetone=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Panetone terceiro',sku:'PAN-1',categoria:'Sazonal',preco_venda:30,custo:18}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:panetone.json.id,qtd:15,estoque_tipo:'geral',nf_entrada:'NF-TESTE-4',data_compra:'2026-12-20'}});
  const transfPan=await api('/api/producao/estoque/transferir',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:panetone.json.id,qtd:3,de:'geral',para:'balcao'}});
  assert.equal(transfPan.json.sucesso,true,JSON.stringify(transfPan.json));
  // Destino so credita apos o responsavel confirmar o recebimento.
  assert.deepEqual(transfPan.json.estoques,{geral:12,balcao:0,padaria:0});
  assert.equal(transfPan.json.recebimento.status,'aguardando_recebimento');
  const confPan=await api('/api/producao/estoque/recebimentos/confirmar',{method:'POST',token,body:{codigo:transfPan.json.recebimento.codigo,senha_usuario:SENHA}});
  assert.equal(confPan.json.sucesso,true,JSON.stringify(confPan.json));
  const loc=await api('/api/producao/estoque/localizacao',{token});
  const itemPan=(loc.json.itens||[]).find(i=>String(i.produto_id)===String(panetone.json.id));
  assert.deepEqual({geral:itemPan.geral,balcao:itemPan.balcao,total:itemPan.total},{geral:12,balcao:3,total:15});

  // Painel ADM: iniciar, pausar, finalizar; falta paralisa sem debitar
  const painelIni=await api('/api/producao/painel/iniciar',{method:'POST',token,body:{produto_id:lanche.json.id,qtd:2,responsavel:'Adm Teste'}});
  assert.equal(painelIni.json.sucesso,true,JSON.stringify(painelIni.json));
  assert.ok(painelIni.json.sessao.custo>=0 && painelIni.json.sessao.venda_estimada===40,JSON.stringify(painelIni.json.sessao));
  const sid=painelIni.json.sessao.id;
  assert.equal((await api('/api/producao/painel/'+sid+'/pausar',{method:'POST',token,body:{motivo:'teste'}})).json.sessao.status,'paralisada');
  assert.equal((await api('/api/producao/painel/'+sid+'/finalizar',{method:'POST',token,body:{}})).json.sessao.status,'terminada');
  const painel=await api('/api/producao/painel',{token});
  assert.ok(painel.json.terminadas.length>=1 && Array.isArray(painel.json.em_producao));
  assert.equal((await api('/api/producao/painel')).status,401);

  // Fluxo pedido bolo: janela 24h antes, pagamento ADM, padeiro senha
  await api('/api/producao/painel/config-janelas',{method:'POST',token,body:{janelas:['06:00','14:00']}});
  const bolo=await api('/api/producao/painel/agendar',{method:'POST',token,body:{produto_id:pao.json.id,qtd:10,entrega_em:new Date(Date.now()+3*86400000).toISOString(),pedido_ref:'site-1'}});
  assert.equal(bolo.json.sucesso,true,JSON.stringify(bolo.json));
  assert.equal(bolo.json.sessao.estoque_tipo,'padaria');
  assert.equal(bolo.json.sessao.status,'pendente_pagamento');
  const bid=bolo.json.sessao.id;
  assert.equal((await api('/api/producao/painel/'+bid+'/padeiro-iniciar',{method:'POST',token,body:{senha:SENHA}})).status,409);
  await api('/api/producao/painel/'+bid+'/confirmar-pagamento',{method:'POST',token,body:{}});
  const pend=await api('/api/producao/painel/pendentes',{token});
  assert.ok(pend.json.pendentes.some(x=>String(x.id)===String(bid)&&Array.isArray(x.insumos)));
  assert.equal((await api('/api/producao/painel/'+bid+'/padeiro-iniciar',{method:'POST',token,body:{senha:'errada'}})).status,403);
  const ini=await api('/api/producao/painel/'+bid+'/padeiro-iniciar',{method:'POST',token,body:{senha:SENHA,qtd_ajustada:10,duracao_min:60}});
  assert.ok(['em_producao','paralisada'].includes(ini.json.sessao.status),JSON.stringify(ini.json));
  const pausa=await api('/api/producao/painel/'+bid+'/pausar',{method:'POST',token,body:{andamento_pct:50,minutos_adicionais:10,motivo:'intervalo'}});
  assert.equal(pausa.json.sessao.andamento_pct,50);

  // Fechamento pedido: pronto comunica, retirar credita, entrega ADM
  const ped=await api('/api/producao/pedido/registrar',{method:'POST',token,body:{pedido_ref:'site-9',cliente:'Maria',valor:80,forma_pagamento:'PIX',previsto_em:new Date(Date.now()+90*60000).toISOString()}});
  assert.equal(ped.json.pedido.credito_status,'pendente_creditar');
  const pid=ped.json.pedido.id;
  assert.equal((await api('/api/producao/pedido/'+pid+'/retirar',{method:'POST',token,body:{}})).status,409);
  const pronto=await api('/api/producao/pedido/'+pid+'/pronto',{method:'POST',token,body:{}});
  assert.equal(pronto.json.pedido.comunicados.length,2);
  assert.ok(pronto.json.pedido.pronto_antes_min>=60&&pronto.json.pedido.pronto_antes_min<=120);
  const ret=await api('/api/producao/pedido/'+pid+'/retirar',{method:'POST',token,body:{}});
  assert.equal(ret.json.pedido.credito_status,'creditado');
  assert.equal((await api('/api/producao/pedido/'+pid+'/retirar',{method:'POST',token,body:{}})).status,409);
  // entrega solicitada depois, pagar na entrega, liberação ADM, assinatura
  const ped2=await api('/api/producao/pedido/registrar',{method:'POST',token,body:{pedido_ref:'balcao-2',cliente:'Joao',valor:50,forma_pagamento:'DINHEIRO'}});
  const p2=ped2.json.pedido.id;
  await api('/api/producao/pedido/'+p2+'/pronto',{method:'POST',token,body:{}});
  const sol=await api('/api/producao/pedido/'+p2+'/entrega/solicitar',{method:'POST',token,body:{pagar_na_entrega:true}});
  assert.equal(sol.json.pedido.entrega.debito_caixa,50);
  assert.equal((await api('/api/producao/pedido/'+p2+'/entrega/finalizar',{method:'POST',token,body:{assinatura:'Joao',canhoto_retornado:true}})).status,409);
  await api('/api/producao/pedido/'+p2+'/entrega/liberar',{method:'POST',token,body:{}});
  assert.equal((await api('/api/producao/pedido/'+p2+'/entrega/finalizar',{method:'POST',token,body:{canhoto_retornado:true}})).status,400);
  const fim=await api('/api/producao/pedido/'+p2+'/entrega/finalizar',{method:'POST',token,body:{assinatura:'Joao Silva',canhoto_retornado:true}});
  assert.equal(fim.json.pedido.status,'entregue'); assert.equal(fim.json.pedido.credito_status,'creditado');
  // entrega site já paga sai automática ao ficar pronto
  const ped3=await api('/api/producao/pedido/registrar',{method:'POST',token,body:{pedido_ref:'site-3',valor:30,forma_pagamento:'PIX',entrega_site:true,prazo_entrega_min:45}});
  const pr3=await api('/api/producao/pedido/'+ped3.json.pedido.id+'/pronto',{method:'POST',token,body:{}});
  assert.equal(pr3.json.pedido.entrega.status,'liberada'); assert.ok(pr3.json.pedido.entrega.entregar_ate);
  // fechamento do dia: Pix caixa geral + sangria dinheiro, sem duplicar
  assert.equal((await api('/api/producao/caixa-balcao/fechar-dia',{method:'POST',token,body:{}})).status,409);
  const fecha=await api('/api/producao/caixa-balcao/fechar-dia',{method:'POST',token,body:{confirmar_pix_maquininha:true}});
  assert.equal(fecha.json.pix_caixa_geral,80,JSON.stringify(fecha.json));
  assert.equal(fecha.json.sangria_dinheiro,50); assert.equal(fecha.json.fechamento_fisico_dinheiro,50); assert.equal(fecha.json.diferenca_caixa,0); assert.equal(ret.json.pedido.comanda_status,'baixada');
  const fecha2=await api('/api/producao/caixa-balcao/fechar-dia',{method:'POST',token,body:{}});
  assert.equal(fecha2.json.pix_caixa_geral,0); assert.equal(fecha2.json.sangria_dinheiro,0);
  assert.equal((await api('/api/producao/pedido/registrar',{method:'POST',body:{valor:10}})).status,401);

  // Comanda de balcão: senha, gramas, taxas, encomenda+lanche, histórico
  assert.equal((await api('/api/producao/comanda-balcao')).status,401);
  assert.equal((await api('/api/producao/comanda-balcao/taxas',{method:'POST',body:{pix_pct:1}})).status,401);
  const taxas=await api('/api/producao/comanda-balcao/taxas',{method:'POST',token,body:{pix_pct:2,maquininha_pct:3}});
  assert.equal(taxas.json.taxas.pix_pct,2,JSON.stringify(taxas.json));
  const paoKgProd=await api('/api/producao/balcao/produzir',{method:'POST',token,body:{produto_id:pao.json.id,qtd:100}});
  const com1=await api('/api/producao/comanda-balcao/abrir',{method:'POST',token,body:{senha:7,cliente:'Cliente Senha 7'}});
  assert.equal(com1.json.comanda.numero,7,JSON.stringify(com1.json));
  assert.equal((await api('/api/producao/comanda-balcao/abrir',{method:'POST',token,body:{senha:7}})).status,409);
  // 10 pães de 50g a preço por kg: produto novo com preco_por_kg
  const paoVenda=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Pao frances venda kg',sku:'PAO-KG',categoria:'Paes',preco_por_kg:20,custo:8,peso_unidade_g:50,tipo_producao:'padaria'}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:paoVenda.json.id,qtd:5000,estoque_tipo:'padaria',nf_entrada:'NF-TESTE-5',data_compra:'2026-12-20'}});
  const itemPao=await api('/api/producao/comanda-balcao/7/item',{method:'POST',token,body:{produto_id:paoVenda.json.id,qtd:10}});
  assert.equal(itemPao.json.item.gramas,500,JSON.stringify(itemPao.json));
  assert.equal(itemPao.json.item.valor,10); assert.equal(itemPao.json.item.baixa_estoque,500);
  assert.equal(itemPao.json.item.estoque_restante,4500);
  // queijo fatiado por gramas no balcão
  const queijo=await api('/api/produtos/salvar',{method:'POST',token,body:{nome:'Queijo fatiado',sku:'QUE-1',categoria:'Frios',preco_por_kg:60,custo:35,tipo_producao:'balcao'}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:queijo.json.id,qtd:1000,estoque_tipo:'balcao',nf_entrada:'NF-TESTE-6',data_compra:'2026-12-20'}});
  const itemQueijo=await api('/api/producao/comanda-balcao/7/item',{method:'POST',token,body:{produto_id:queijo.json.id,qtd:1,gramas:200}});
  assert.equal(itemQueijo.json.item.valor,12,JSON.stringify(itemQueijo.json));
  assert.equal(itemQueijo.json.comanda.total,22);
  assert.equal((await api('/api/producao/comanda-balcao/7/item',{method:'POST',token,body:{produto_id:queijo.json.id,qtd:1,gramas:99999}})).status,409);
  assert.equal((await api('/api/producao/comanda-balcao/7/cobrar',{method:'POST',token,body:{forma_pagamento:'DINHEIRO'}})).status,409);
  await api('/api/producao/comanda-balcao/7/fechar',{method:'POST',token,body:{}});
  assert.equal((await api('/api/producao/comanda-balcao/7/item',{method:'POST',token,body:{produto_id:queijo.json.id,qtd:1,gramas:10}})).status,409);
  assert.equal((await api('/api/producao/comanda-balcao/7/cobrar',{method:'POST',token,body:{forma_pagamento:'PIX'}})).status,400);
  const cobranca=await api('/api/producao/comanda-balcao/7/cobrar',{method:'POST',token,body:{forma_pagamento:'PIX',comprovante_ref:'pix-123'}});
  assert.equal(cobranca.json.bruto,22,JSON.stringify(cobranca.json));
  assert.equal(cobranca.json.taxa,0.44); assert.equal(cobranca.json.liquido,21.56);
  assert.equal(cobranca.json.comanda.status,'baixada'); assert.ok(cobranca.json.venda_id);
  assert.equal((await api('/api/producao/comanda-balcao/7/cobrar',{method:'POST',token,body:{forma_pagamento:'PIX',comprovante_ref:'x'}})).status,404);
  const hist=await api('/api/producao/comanda-balcao',{token});
  assert.ok(hist.json.historico.some(c=>c.numero===7&&c.pagamento.liquido===21.56));
  // Encomenda + lanche na mesma comanda, soma e baixa insumos ao ficar pronto
  const enc=await api('/api/producao/pedido/registrar',{method:'POST',token,body:{pedido_ref:'enc-1',cliente:'Ana',valor:60,forma_pagamento:'PIX'}});
  const com2=await api('/api/producao/comanda-balcao/abrir',{method:'POST',token,body:{senha:8}});
  const addEnc=await api('/api/producao/comanda-balcao/8/encomenda',{method:'POST',token,body:{pedido_ref:'enc-1'}});
  assert.equal(addEnc.json.comanda.total,60,JSON.stringify(addEnc.json));
  assert.equal((await api('/api/producao/comanda-balcao/8/encomenda',{method:'POST',token,body:{pedido_ref:'enc-1'}})).status,409);
  const addLanche=await api('/api/producao/comanda-balcao/8/item',{method:'POST',token,body:{produto_id:lanche.json.id,qtd:1,lanche:true}});
  assert.equal(addLanche.json.comanda.total,80,JSON.stringify(addLanche.json));
  assert.equal((await api('/api/producao/comanda-balcao/8/fechar',{method:'POST',token,body:{}})).status,409);
  const idxLanche=addLanche.json.comanda.itens.findIndex(i=>i.tipo==='lanche');
  const lanchePronto=await api('/api/producao/comanda-balcao/8/item/'+idxLanche+'/pronto',{method:'POST',token,body:{}});
  assert.equal(lanchePronto.json.sucesso,true,JSON.stringify(lanchePronto.json));
  await api('/api/producao/comanda-balcao/8/fechar',{method:'POST',token,body:{}});
  const cob2=await api('/api/producao/comanda-balcao/8/cobrar',{method:'POST',token,body:{forma_pagamento:'DINHEIRO'}});
  assert.equal(cob2.json.liquido,80,JSON.stringify(cob2.json));
  const pedidosHist=await api('/api/producao/pedido/fechamento',{token});
  const encFinal=pedidosHist.json.pedidos.find(x=>x.pedido_ref==='enc-1');
  assert.equal(encFinal.credito_status,'creditado'); assert.equal(encFinal.comanda_status,'baixada');
  // Fechamento do dia computa Pix líquido da comanda + dinheiro, sem duplicar
  const fecha3=await api('/api/producao/caixa-balcao/fechar-dia',{method:'POST',token,body:{confirmar_pix_maquininha:true}});
  assert.equal(fecha3.json.pix_caixa_geral,21.56,JSON.stringify(fecha3.json));
  assert.equal(fecha3.json.sangria_dinheiro,80);

  // Cargos panificadora: balcão atende, caixa finaliza, demais recusados
  for(const [mat,nome,cargo,role,nivel] of [['BAL-1','Bia Balcao','Atendente de balcão','atendente_balcao',2],['CX-1','Caio Caixa','Atendente de caixa','atendente_caixa',3],['PAD-1','Paulo Padeiro','Padeiro(a)','padeiro',2]]){
    const f=await api('/api/funcionarios/salvar',{method:'POST',token,body:{matricula:mat,nome,cargo,role,nivel_permissao:nivel,senha:'senha-teste-123',unidade_id:1}});
    assert.equal(f.json.sucesso,true,JSON.stringify(f.json));
  }
  // Horário de acesso (07:00-19:00): fora dele funcionário só entra com
  // o código que o ADM disparar (matriz aberta) — vale a qualquer hora,
  // sem desligar a regra.
  const loginCargo=async mat=>{let l=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:mat,senha:'senha-teste-123'}});
    if(l.status===403&&l.json.requer_codigo_liberacao){assert.equal(l.json.fora_horario,true,JSON.stringify(l.json));assert.equal(l.json.matriz_aberta,true,JSON.stringify(l.json));
      const disparo=await api('/api/ti/codigo-liberacao',{method:'POST',token,body:{matricula:mat}});assert.equal(disparo.json.sucesso,true,JSON.stringify(disparo.json));
      l=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:mat,senha:'senha-teste-123',codigo_liberacao:disparo.json.codigo}});}
    assert.ok(l.json.token,JSON.stringify(l.json));return l.json.token;};
  const tokBal=await loginCargo('BAL-1'), tokCx=await loginCargo('CX-1'), tokPad=await loginCargo('PAD-1');
  assert.equal((await api('/api/producao/comanda-balcao/abrir',{method:'POST',token:tokPad,body:{senha:20}})).status,403);
  const comBal=await api('/api/producao/comanda-balcao/abrir',{method:'POST',token:tokBal,body:{senha:20}});
  assert.equal(comBal.json.sucesso,true,JSON.stringify(comBal.json));
  await api('/api/producao/comanda-balcao/20/item',{method:'POST',token:tokBal,body:{produto_id:queijo.json.id,qtd:1,gramas:100}});
  await api('/api/producao/comanda-balcao/20/fechar',{method:'POST',token:tokBal,body:{}});
  assert.equal((await api('/api/producao/comanda-balcao/20/cobrar',{method:'POST',token:tokBal,body:{forma_pagamento:'DINHEIRO'}})).status,403);
  assert.equal((await api('/api/caixa/abrir',{method:'POST',token:tokBal,body:{unidade_id:1,fundo_inicial:0}})).status,403);
  assert.equal((await api('/api/producao/comanda-balcao/comprovantes',{token:tokBal})).status,403);
  // caixa atende balcão em emergência e finaliza a venda
  const comCx=await api('/api/producao/comanda-balcao/abrir',{method:'POST',token:tokCx,body:{senha:21}});
  assert.equal(comCx.json.sucesso,true,JSON.stringify(comCx.json));
  const cobCx=await api('/api/producao/comanda-balcao/20/cobrar',{method:'POST',token:tokCx,body:{forma_pagamento:'PIX',comprovante_ref:'pix-canhoto-20'}});
  assert.equal(cobCx.json.sucesso,true,JSON.stringify(cobCx.json));
  // canhoto guardado para conferência com conta corrente
  const canhotos=await api('/api/producao/comanda-balcao/comprovantes',{token:tokCx});
  assert.ok(canhotos.json.comprovantes.some(x=>x.numero===20&&x.comprovante_ref==='pix-canhoto-20'&&x.conferido_conta_corrente===false),JSON.stringify(canhotos.json));
  const conf=await api('/api/producao/comanda-balcao/comprovantes/20/conferir',{method:'POST',token:tokCx,body:{}});
  assert.equal(conf.json.conferido_conta_corrente,true,JSON.stringify(conf.json));
});

test('produto final: nome, estoque a debitar, simula, salva, edita e consulta balcao/padaria', async () => {
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Produto Final',nome_adm:'Adm',email:'pf@exemplo.com',matricula:'ADM-PF',senha:SENHA}});
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-PF',senha:SENHA}});
  const token=login.json.token; assert.ok(token,JSON.stringify(login.json));
  const mk=async(nome,sku)=> (await api('/api/produtos/salvar',{method:'POST',token,body:{nome,sku,categoria:'Insumos',custo:1}})).json;
  const farinha=await mk('Farinha PF','PF-FAR'), leite=await mk('Leite PF','PF-LEI');
  const queijo=await mk('Queijo PF','PF-QUE'), presunto=await mk('Presunto PF','PF-PRE');
  const maionese=await mk('Maionese PF','PF-MAI'), pao=await mk('Pao PF','PF-PAO'), hamb=await mk('Hamburguer PF','PF-HAM');
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:farinha.id,qtd:5000,estoque_tipo:'padaria',nf_entrada:'NF-TESTE-7',data_compra:'2026-12-20'}});
  await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:leite.id,qtd:2000,estoque_tipo:'padaria',nf_entrada:'NF-TESTE-8',data_compra:'2026-12-20'}});
  for(const [id,q] of [[queijo.id,10],[presunto.id,10],[maionese.id,500],[pao.id,5000],[hamb.id,20]])
    await api('/api/producao/estoque/entrada',{method:'POST',token,body:{senha_usuario:SENHA,produto_id:id,qtd:q,estoque_tipo:'balcao',nf_entrada:'NF-TESTE-9',data_compra:'2026-12-20'}});
  // Bolo na padaria: simulação não tira nada
  const bolo={nome:'Bolo de cenoura PF',tipo_produto:'Bolo',estoque_tipo:'padaria',qtd:2,preco_venda:25,data_hora:'2026-12-22T06:00',
    ingredientes:[{insumo_id:farinha.id,quantidade_por_unidade:300,unidade:'G'},{insumo_id:leite.id,quantidade_por_unidade:200,unidade:'ML'}]};
  const sim=await api('/api/producao/produto-final/simular',{method:'POST',token,body:bolo});
  assert.equal(sim.json.falta_insumo,false,JSON.stringify(sim.json));
  assert.equal(sim.json.ingredientes[0].necessario,600);
  assert.equal(sim.json.ingredientes[0].restante,4400);
  const fin=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:bolo});
  assert.equal(fin.json.sucesso,true,JSON.stringify(fin.json));
  assert.equal(fin.json.estoque_atual,2);
  // Sanduíche no balcão: fatia queijo/presunto, 10g maionese, 100g pão, 1 hambúrguer
  const sand={nome:'Sanduiche PF',tipo_produto:'Sanduíche',estoque_tipo:'balcao',qtd:3,preco_venda:20,
    ingredientes:[{insumo_id:queijo.id,quantidade_por_unidade:1,unidade:'FATIA'},{insumo_id:presunto.id,quantidade_por_unidade:1,unidade:'FATIA'},
      {insumo_id:maionese.id,quantidade_por_unidade:10,unidade:'G'},{insumo_id:pao.id,quantidade_por_unidade:100,unidade:'G'},
      {insumo_id:hamb.id,quantidade_por_unidade:1,unidade:'UN'}]};
  const fin2=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:sand});
  assert.equal(fin2.json.sucesso,true,JSON.stringify(fin2.json));
  assert.equal(fin2.json.ingredientes.find(i=>i.insumo_nome==='Maionese PF').restante,470);
  // Falta recusa sem produzir
  const falta=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:999}});
  assert.equal(falta.status,409);
  // Consultar produzidos dos dois + editar (nova produção com qtd ajustada, mesma receita)
  const lista=await api('/api/producao/produto-final',{token});
  assert.ok(lista.json.padaria.some(x=>x.produto_nome==='Bolo de cenoura PF'),JSON.stringify(lista.json));
  assert.ok(lista.json.balcao.some(x=>x.produto_nome==='Sanduiche PF'&&x.ingredientes.length===5),JSON.stringify(lista.json));
  const edit=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:1}});
  assert.equal(edit.json.sucesso,true,JSON.stringify(edit.json));
  assert.equal(edit.json.estoque_atual,4);
  assert.equal(edit.json.valor_venda_total,20);
  assert.ok(edit.json.custo_insumos_estimado>0,JSON.stringify(edit.json));
  // preço obrigatório e vendido credita caixa
  assert.equal((await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:1,preco_venda:0}})).status,400);
  const vendido=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:2,vendido:true,forma_pagamento:'PIX'}});
  assert.equal(vendido.json.sucesso,true,JSON.stringify(vendido.json));
  assert.equal(vendido.json.credito_caixa,40);
  assert.equal(vendido.json.estoque_atual,4);
  // Não pago: contas a receber em data futura, sem crédito no caixa hoje
  const amanha=new Date(Date.now()+86400000).toISOString().slice(0,10);
  assert.equal((await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:1,a_receber:true,vencimento_receber:'2020-01-01'}})).status,400);
  const naoPago=await api('/api/producao/produto-final/finalizar',{method:'POST',token,body:{...sand,qtd:1,a_receber:true,cliente:'Cliente Fiado',vencimento_receber:amanha}});
  assert.equal(naoPago.json.sucesso,true,JSON.stringify(naoPago.json));
  assert.equal(naoPago.json.credito_caixa,null);
  assert.equal(naoPago.json.conta_receber.valor,20);
  assert.equal(naoPago.json.conta_receber.vencimento,amanha);
  assert.equal(naoPago.json.conta_receber.status,'ABERTO');
  assert.equal(naoPago.json.estoque_atual,4);
  // Encomenda não paga: retirar não credita; fechamento fecha normal sem diferença
  const encNP=await api('/api/producao/pedido/registrar',{method:'POST',token,body:{pedido_ref:'enc-fiado',cliente:'Ana Fiado',valor:60,a_receber:true,vencimento_receber:amanha}});
  assert.equal(encNP.json.pedido.credito_status,'a_receber',JSON.stringify(encNP.json));
  assert.equal(encNP.json.conta_receber.valor,60);
  await api('/api/producao/pedido/'+encNP.json.pedido.id+'/pronto',{method:'POST',token,body:{}});
  const retNP=await api('/api/producao/pedido/'+encNP.json.pedido.id+'/retirar',{method:'POST',token,body:{}});
  assert.equal(retNP.json.pedido.credito_status,'a_receber',JSON.stringify(retNP.json));
  const contas=await api('/api/contas',{token});
  const abertas=contas.json.contas.filter(c=>c.tipo==='RECEBER'&&c.status==='ABERTO'&&['produto_final','encomenda_panificadora'].includes(c.origem));
  assert.equal(abertas.length,2,JSON.stringify(abertas));
  assert.equal(abertas.reduce((s2,c)=>s2+c.valor,0),80);
  assert.ok(abertas.every(c=>c.vencimento===amanha));
  const fechaNP=await api('/api/producao/caixa-balcao/fechar-dia',{method:'POST',token,body:{confirmar_pix_maquininha:true}});
  assert.equal(fechaNP.json.diferenca_caixa,0,JSON.stringify(fechaNP.json));
  assert.equal(fechaNP.json.total_a_receber,80);
  assert.equal(fechaNP.json.pix_caixa_geral,40); // só o vendido pago no Pix; fiado não entra hoje
  assert.equal((await api('/api/producao/produto-final')).status,401);
});
