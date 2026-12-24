'use strict';
/** Relatorio diario da Tesouraria (Leandro 23/12, print empresa 4):
 * entradas R$ 400 x saldo final R$ 200, Caixa 200 + Bancos 200 x
 * receita 200. Causas: ENTRADA manual em dinheiro + RECEBIMENTO
 * formal do mesmo fato, e forma_pagamento placeholder A_RECEBER
 * virando meio OUTRO (banco) sem creditar caixa/tesouraria.
 * Correcao em codigo compartilhado: vale para TODOS os segmentos.
 * Impressao do relatorio no padrao ABNT do faturamento (helper comum).
 * Executar: node --test testes/tesouraria-relatorio-abnt-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-tes-rel-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-tes-rel-123';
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
    l=await api('/api/login',{method:'POST',body:{nome_empresa:String(num),matricula,senha:SENHA,codigo_liberacao:d.json.codigo}});
  }
  assert.equal(l.status,200,matricula+' '+JSON.stringify(l.json));
  return l.json.token;
}
async function criarEmpresa(nome,matricula,segmento){
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:nome,nome_adm:'Adm '+matricula,email:matricula.toLowerCase()+'@exemplo.com',matricula,senha:SENHA,segmento,plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const num=cad.json.empresa.id;
  const adm=await login(num,matricula,null);
  const concl=await api('/api/primeiro-acesso/concluir',{method:'POST',token:adm,body:{segmento,usar_padrao:true}});
  assert.equal(concl.json.sucesso,true,JSON.stringify(concl.json));
  return {num,adm,modulos:concl.json.modulos||[]};
}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('layout ABNT compartilhado e tesouraria universal em todos os segmentos',()=>{
  const dash=fs.readFileSync(path.join(RAIZ,'public/dashboard.html'),'utf8');
  const srv=fs.readFileSync(path.join(RAIZ,'server-supabase.js'),'utf8');
  assert.ok((dash.match(/documentoAbntHtml/g)||[]).length>=3,'helper ABNT usado por faturamento e tesouraria');
  assert.match(dash,/@page\{size:A4;margin:3cm 2cm 2cm 3cm/);
  assert.match(dash,/font-size:12pt;line-height:1\.5/);
  assert.match(dash,/table\{[^}]*font-size:10pt/);
  assert.match(dash,/class="marca-dagua"/);
  assert.match(dash,/class="selo"/);
  assert.match(dash,/ABNT NBR 14724/);
  assert.match(dash,/Compacto.*Normal.*Grande/s);
  assert.match(dash,/counter\(page\)/);
  assert.match(dash,/function imprimirRelatorioTesouraria/);
  assert.match(dash,/Relatório diário da Tesouraria/);
  assert.match(dash,/Responsável pela tesouraria/);
  assert.match(dash,/lca-impressao-tesouraria/);
  assert.match(dash,/Livro Diário — automático por fato/);
  assert.match(dash,/function imprimirLivroDiario/);
  assert.match(dash,/lca-impressao-livro-diario/);
  assert.match(dash,/\/api\/livro-diario\/manual/);
  assert.match(dash,/lca-impressao-faturamento/);
  assert.match(dash,/tes-relatorio-grade/);
  assert.match(dash,/Imprimir relatório \(ABNT\)/);
  // tesouraria/financeiro universais: nenhum segmento fica sem
  assert.match(srv,/MODULOS_UNIVERSAIS_SRV = \[[^\]]*'tesouraria'[^\]]*'contas'[^\]]*'financeiro'/);
  assert.match(dash,/MODULOS_UNIVERSAIS = \[[^\]]*'tesouraria'[^\]]*'contas'[^\]]*'financeiro'/);
  // renderTesouraria nao e gated por segmento
  assert.ok(!/renderTesouraria[\s\S]{0,400}segmento/.test(dash.slice(dash.indexOf('async function renderTesouraria'),dash.indexOf('async function renderTesouraria')+400)));
});

test('padaria (outro segmento): manual + baixa do mesmo fato conta uma vez e relatorio fecha',async()=>{
  const emp=await criarEmpresa('Tesouraria Relatorio Padaria Ltda','ADM-TESREL','padaria');
  assert.ok(emp.modulos.includes('tesouraria'),'tesouraria no padrao da padaria: '+emp.modulos);
  assert.ok(emp.modulos.includes('contas')&&emp.modulos.includes('financeiro'));
  const adm=emp.adm;
  // operacional barrado na tesouraria
  const c=await api('/api/funcionarios/salvar',{method:'POST',token:adm,body:{nome:'Operador TesRel',matricula:'OPE-TESREL',senha:SENHA,role:'operador',cargo:'operador',nivel_permissao:3,salario_base:2500}});
  assert.equal(c.json.sucesso,true,JSON.stringify(c.json));
  const ope=await login(emp.num,'OPE-TESREL',adm);
  assert.equal((await api('/api/tesouraria/status',{token:ope})).status,403,'operacional sem tesouraria');

  let r=await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/caixa/abrir',{method:'POST',token:adm,body:{fundo_inicial:0,senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));

  // conta a receber como o faturamento grava: forma placeholder
  const conta=await api('/api/contabilidade/conta/criar',{method:'POST',token:adm,body:{tipo:'RECEBER',descricao:'Faturamento teste cargos Cliente Teste Cargos 2026-12',pessoa:'Cliente Teste Cargos',valor:200,vencimento:'2027-01-20',forma_pagamento:'A_RECEBER',senha_usuario:SENHA}});
  assert.equal(conta.json.sucesso,true,JSON.stringify(conta.json));

  // ENTRADA manual em dinheiro do mesmo fato (print da empresa 4)
  r=await api('/api/caixa/movimento',{method:'POST',token:adm,body:{tipo:'ENTRADA',valor:200,descricao:'Recebimento faturamento teste cargos Cliente Teste Cargos',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.equal(r.json.saldo_atual,200);

  // baixa formal: vincula o manual, nao cria segundo movimento
  const pagar=await api('/api/contabilidade/conta/pagar',{method:'POST',token:adm,body:{conta_id:conta.json.id,senha_usuario:SENHA}});
  assert.equal(pagar.json.sucesso,true,JSON.stringify(pagar.json));
  // segundo envio da mesma conta: recusado, sem segundo pedido
  const pagar2=await api('/api/contabilidade/conta/pagar',{method:'POST',token:adm,body:{conta_id:conta.json.id,senha_usuario:SENHA}});
  assert.equal(pagar2.status,409,JSON.stringify(pagar2.json));
  const aut=await api('/api/caixa/autenticar-pedido',{method:'POST',token:adm,body:{pedido_id:pagar.json.pedido_id,matricula:'ADM-TESREL',senha:SENHA}});
  assert.equal(aut.json.sucesso,true,JSON.stringify(aut.json));

  const movs=await api('/api/caixa/movimentos',{token:adm});
  const creditos=(movs.json.movimentos||[]).filter(m=>m.natureza==='CREDITO'&&Number(m.valor)===200);
  assert.equal(creditos.length,1,'um unico credito de 200: '+JSON.stringify(creditos));
  assert.equal(creditos[0].tipo,'RECEBIMENTO');
  assert.equal(creditos[0].meio_pagamento,'DINHEIRO','placeholder A_RECEBER nao vira OUTRO/banco');

  // entrada manual duplicada depois da baixa: recusada
  r=await api('/api/caixa/movimento',{method:'POST',token:adm,body:{tipo:'ENTRADA',valor:200,descricao:'Recebimento faturamento teste cargos Cliente Teste Cargos',senha_usuario:SENHA}});
  assert.equal(r.status,409,JSON.stringify(r.json));

  // suprimento legitimo diferente continua entrando
  r=await api('/api/caixa/movimento',{method:'POST',token:adm,body:{tipo:'SUPRIMENTO',valor:50,descricao:'Suprimento troco cofre',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.equal(r.json.saldo_atual,250);

  const fecharCx=await api('/api/caixa/fechar',{method:'POST',token:adm,body:{senha_usuario:SENHA}});
  assert.equal(fecharCx.json.sucesso,true,JSON.stringify(fecharCx.json));
  assert.equal(fecharCx.json.valor_fechamento,250);

  const fechar=await api('/api/tesouraria/fechar',{method:'POST',token:adm,headers:{'X-Confirm-Password':SENHA},body:{matricula:'ADM-TESREL'}});
  assert.equal(fechar.json.sucesso,true,JSON.stringify(fechar.json));
  const rel=fechar.json.relatorio;
  assert.equal(rel.totais.entradas,250,'entradas sem duplicar: '+JSON.stringify(rel.totais));
  assert.equal(rel.totais.saidas,0);
  assert.equal(rel.totais.saldo,250);
  assert.equal(rel.saldo_inicial_total+rel.totais.entradas-rel.totais.saidas,rel.saldo_final_total,'conta fecha');
  assert.equal(rel.saldo_final_total,250);
  assert.equal(rel.saldo_final,250,'dinheiro na tesouraria');
  assert.equal(rel.posicao_contabil.caixa_1_1_01,250);
  assert.equal(rel.posicao_contabil.bancos_1_1_02,0,'nada em bancos');
  assert.equal(rel.posicao_contabil.receitas_4_1,200);
  assert.equal(rel.posicao_contabil.resultado,200);
  assert.ok(Array.isArray(rel.movimentos)&&rel.movimentos.length===2,'movimentos no relatorio p/ imprimir');

  // refechar nao duplica lancamentos nem relatorio
  r=await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const fechar2=await api('/api/tesouraria/fechar',{method:'POST',token:adm,headers:{'X-Confirm-Password':SENHA},body:{matricula:'ADM-TESREL'}});
  assert.equal(fechar2.json.sucesso,true,JSON.stringify(fechar2.json));
  assert.equal(fechar2.json.relatorio.totais.entradas,250);
  const rels=await api('/api/tesouraria/relatorios',{token:adm});
  assert.equal(rels.json.relatorios.length,1,'um relatorio do dia');
  assert.equal(rels.json.relatorios[0].totais.entradas,250);

  // livro diario automatico: 1 lancamento por fato, debito=credito,
  // refechar nao duplicou; relatorio tesouraria fecha com o livro
  let livro=await api('/api/livro-diario',{token:adm});
  assert.equal(livro.status,200,JSON.stringify(livro.json));
  const autos=livro.json.lancamentos.filter(l=>l.origem==='livro_automatico'&&l.status!=='cancelado');
  assert.equal(autos.length,2,'recebimento + suprimento, uma vez cada: '+JSON.stringify(autos));
  assert.equal(livro.json.totais.debito,250); assert.equal(livro.json.totais.credito,250);
  assert.ok(autos.some(l=>l.conta_debito==='1.1.01'&&l.conta_credito==='4.1.03'&&l.valor===200));
  assert.ok(autos.some(l=>l.conta_debito==='1.1.01'&&l.conta_credito==='2.1.08'&&l.valor===50));
  assert.equal((await api('/api/livro-diario',{token:ope})).status,403,'operacional sem livro');

  // manual valido entra marcado manual com autor; invalido/duplicado recusa
  let man=await api('/api/livro-diario/manual',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA,conta_debito:'5.1.04',conta_credito:'1.1.02',valor:80,historico:'Aluguel manual teste',referencia:'manual-aluguel-1'}});
  assert.equal(man.json.sucesso,true,JSON.stringify(man.json));
  assert.equal(man.json.lancamento.origem,'manual'); assert.equal(man.json.lancamento.usuario_id,'ADM-TESREL');
  man=await api('/api/livro-diario/manual',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA,conta_debito:'5.1.04',conta_credito:'1.1.02',valor:80,historico:'Aluguel manual teste',referencia:'manual-aluguel-1'}});
  assert.equal(man.status,409,'manual duplicado mesma referencia');
  for(const invalido of [
    {conta_debito:'9.9.99',conta_credito:'1.1.02',valor:10,historico:'Conta inexistente'},
    {conta_debito:'1.1.01',conta_credito:'1.1.01',valor:10,historico:'Mesma conta'},
    {conta_debito:'5.1.04',conta_credito:'1.1.02',valor:-5,historico:'Valor negativo'},
    {conta_debito:'5.1.04',conta_credito:'1.1.02',valor:1e15,historico:'Valor absurdo'},
    {conta_debito:'5.1.04',conta_credito:'1.1.02',valor:10,historico:''},
  ]){
    const ri=await api('/api/livro-diario/manual',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA,...invalido}});
    assert.equal(ri.status,400,JSON.stringify(invalido)+' '+JSON.stringify(ri.json));
  }
  assert.equal((await api('/api/livro-diario/manual',{method:'POST',token:ope,body:{matricula:'OPE-TESREL',senha_usuario:SENHA,conta_debito:'5.1.04',conta_credito:'1.1.02',valor:10,historico:'Operacional tentando'}})).status,403);
  assert.equal((await api('/api/livro-diario/manual',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:'errada',conta_debito:'5.1.04',conta_credito:'1.1.02',valor:10,historico:'Senha errada'}})).status,403);

  // estorno ligado ao original, sem apagar, sem duplicar
  livro=await api('/api/livro-diario?origem=manual',{token:adm});
  const manualId=livro.json.lancamentos[0].id;
  let est=await api('/api/livro-diario/'+manualId+'/estorno',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA,motivo:'Lancado em duplicidade no teste'}});
  assert.equal(est.json.sucesso,true,JSON.stringify(est.json));
  assert.equal(est.json.lancamento.conta_debito,'1.1.02'); assert.equal(est.json.lancamento.conta_credito,'5.1.04');
  est=await api('/api/livro-diario/'+manualId+'/estorno',{method:'POST',token:adm,body:{matricula:'ADM-TESREL',senha_usuario:SENHA,motivo:'De novo'}});
  assert.equal(est.status,409,'estorno duplicado');
  livro=await api('/api/livro-diario',{token:adm});
  assert.equal(livro.json.totais.debito,livro.json.totais.credito,'debito=credito sempre');
  assert.equal(livro.json.totais.debito,410,'250 automatico + 80 manual + 80 estorno');
});

test('par duplicado ja gravado (legado empresa 4) e ignorado na apuracao',async()=>{
  const emp=await criarEmpresa('Tesouraria Legado Vestuario Ltda','ADM-TESLEG','vestuario');
  assert.ok(emp.modulos.includes('tesouraria'),'tesouraria no vestuario');
  const adm=emp.adm;
  let r=await api('/api/tesouraria/abrir',{method:'POST',token:adm,body:{matricula:'ADM-TESLEG',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/caixa/abrir',{method:'POST',token:adm,body:{fundo_inicial:0,senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const conta=await api('/api/contabilidade/conta/criar',{method:'POST',token:adm,body:{tipo:'RECEBER',descricao:'Faturamento teste cargos Cliente Teste Cargos 2026-12',pessoa:'Cliente Teste Cargos',valor:200,vencimento:'2027-01-20',forma_pagamento:'A_RECEBER',senha_usuario:SENHA}});
  assert.equal(conta.json.sucesso,true,JSON.stringify(conta.json));
  // manual dinheiro + baixa Pix: par duplicado gravado como no legado
  r=await api('/api/caixa/movimento',{method:'POST',token:adm,body:{tipo:'ENTRADA',valor:200,descricao:'Recebimento faturamento teste cargos Cliente Teste Cargos',senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const pagar=await api('/api/contabilidade/conta/pagar',{method:'POST',token:adm,body:{conta_id:conta.json.id,forma_pagamento:'PIX',confirmacao_visual:'ok',senha_usuario:SENHA}});
  assert.equal(pagar.json.sucesso,true,JSON.stringify(pagar.json));
  const aut=await api('/api/caixa/autenticar-pedido',{method:'POST',token:adm,body:{pedido_id:pagar.json.pedido_id,matricula:'ADM-TESLEG',senha:SENHA,confirmacao_visual:'ok'}});
  assert.equal(aut.json.sucesso,true,JSON.stringify(aut.json));
  const fecharCx=await api('/api/caixa/fechar',{method:'POST',token:adm,body:{senha_usuario:SENHA}});
  assert.equal(fecharCx.json.valor_fechamento,200);
  const fechar=await api('/api/tesouraria/fechar',{method:'POST',token:adm,headers:{'X-Confirm-Password':SENHA},body:{matricula:'ADM-TESLEG'}});
  assert.equal(fechar.json.sucesso,true,JSON.stringify(fechar.json));
  const rel=fechar.json.relatorio;
  assert.equal(rel.totais.entradas,200,'nao 400: '+JSON.stringify(rel.totais));
  assert.equal(rel.totais.duplicados_ignorados.length,1);
  assert.equal(rel.saldo_final_total,200);
  assert.equal(rel.saldo_final,200);
  assert.equal(rel.posicao_contabil.caixa_1_1_01,200);
  assert.equal(rel.posicao_contabil.bancos_1_1_02,0);
  assert.equal(rel.posicao_contabil.receitas_4_1,200);
});
