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
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-relatorios-'));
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


test('guia Relatorios no menu, fluxo tipo-periodo-formato, sem substituir existentes', () => {
  const dash = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  assert.match(dash, /data-view="relatorios"/, 'guia Relatorios no menu');
  assert.match(dash, /Relatórios — tipo, período e formato/);
  assert.match(dash, /id="relTipo"/); assert.match(dash, /id="relDe"/); assert.match(dash, /id="relFormato"/);
  assert.match(dash, /Consultar na tela/); assert.match(dash, /Imprimir ABNT \(Compacto\/Normal\/Grande/);
  assert.match(dash, /function renderRelatorios/); assert.match(dash, /function gerarRelatorio/);
  assert.match(dash, /\/api\/relatorios\/catalogo/); assert.match(dash, /\/api\/relatorios\/consultar/);
  // existentes continuam nos lugares deles
  assert.match(dash, /function renderTesouraria\(\)/); assert.match(dash, /function imprimirRelatorioTesouraria/);
  assert.match(dash, /Livro Diário — automático por fato/); assert.match(dash, /function imprimirLivroDiario/);
  assert.match(dash, /lca-impressao-faturamento/);
  assert.match(dash, /Relatórios — consultar outros dias/, 'atalho na tesouraria');
  // aba em todos os segmentos: modulo universal nos dois lados
  assert.match(srv, /MODULOS_UNIVERSAIS_SRV = \[[^\]]*'relatorios'/);
  assert.match(dash, /MODULOS_UNIVERSAIS = \[[^\]]*'relatorios'/);
});

test('matriz 19 segmentos: aba em todos, tipos pertinentes sem vazar', async () => {
  const segmentos = ['acougue','mercearia','padaria','restaurante','vestuario','autopecas','farmacia','papelaria','eletronicos','moveis','pizzaria','hospital','seguranca_corporativa','igrejas','condominios','imobiliaria','logistica_armazens','geral'];
  const alimentacao = ['acougue','mercearia','padaria','restaurante','pizzaria'];
  // Matriz completa a partir da definicao real do servidor (cadastro
  // publico tem trava anti-abuso de 5/hora por IP, entao a prova ao
  // vivo abaixo amostra logistica/padaria/vestuario).
  const srv = fs.readFileSync(path.join(RAIZ, 'server-supabase.js'), 'utf8');
  const bloco = srv.slice(srv.indexOf('const TIPOS_RELATORIO'), srv.indexOf('function tipoRelatorioPermitidoSegmento'));
  const tipos = [...bloco.matchAll(/id: '([^']+)'[^}]*?segmentos: (null|'alimentacao'|\[[^\]]*\])/g)]
    .map(m => ({ id: m[1], segmentos: m[2] === 'null' ? null : m[2] === "'alimentacao'" ? 'alimentacao' : [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1]) }));
  assert.ok(tipos.length >= 25, 'catalogo amplo: ' + tipos.length);
  for (const seg of segmentos) {
    const ids = tipos.filter(t => !t.segmentos || (t.segmentos === 'alimentacao' ? alimentacao.includes(seg) : t.segmentos.includes(seg))).map(t => t.id);
    for (const nucleo of ['tesouraria-diaria','livro-diario','dre','fluxo-caixa','contas-receber','contas-pagar','vendas','estoque-saldo','rh-ponto','clientes'])
      assert.ok(ids.includes(nucleo), seg + ' nucleo ' + nucleo);
    assert.equal(ids.includes('ifood-pedidos'), alimentacao.includes(seg), seg + ' ifood so alimentacao');
    assert.equal(ids.includes('producao'), alimentacao.includes(seg), seg + ' producao so alimentacao');
    assert.equal(ids.includes('faturamento-cliente'), seg === 'logistica_armazens', seg + ' faturamento so logistica');
    assert.equal(ids.includes('wms-inventario'), seg === 'logistica_armazens', seg + ' wms so logistica');
  }
  // Amostra ao vivo: logistica, padaria e vestuario com catalogo real.
  for (const [seg, temIfood, temFat] of [['padaria', true, false], ['vestuario', false, false]]) {
    const emp = await criarEmpresa('Relatorios ' + seg + ' Ltda', 'ADM-REL-' + seg.slice(0, 6).toUpperCase(), seg);
    assert.ok(emp.modulos.includes('relatorios'), seg + ' com aba relatorios');
    const cat = await api('/api/relatorios/catalogo', { token: emp.adm });
    const ids = cat.json.tipos.map(t => t.id);
    assert.equal(ids.includes('ifood-pedidos'), temIfood, seg + ' ifood ao vivo');
    assert.equal(ids.includes('faturamento-cliente'), temFat, seg + ' faturamento ao vivo');
    assert.ok(ids.includes('tesouraria-diaria') && ids.includes('livro-diario'), seg + ' nucleo ao vivo');
  }
});

test('logistica: consultar tesouraria/livro/dre/estoque, periodo vazio honesto, operacional 403', async () => {
  const emp = await criarEmpresa('Relatorios Logistica Ltda', 'ADM-RELLOG', 'logistica_armazens');
  const adm = emp.adm;
  // operacional: sem financeiro/RH no catalogo e 403 na consulta restrita
  const c = await api('/api/funcionarios/salvar', { method: 'POST', token: adm, body: { nome: 'Operador Rel', matricula: 'OPE-RELLOG', senha: SENHA, role: 'operador', cargo: 'operador', nivel_permissao: 3, salario_base: 2500 } });
  assert.equal(c.json.sucesso, true, JSON.stringify(c.json));
  const ope = await login(emp.num, 'OPE-RELLOG', adm);
  const catOpe = await api('/api/relatorios/catalogo', { token: ope });
  assert.ok(!catOpe.json.tipos.some(t => ['tesouraria-diaria','livro-diario','rh-folha','contas-pagar'].includes(t.id)), 'operacional sem restritos: ' + JSON.stringify(catOpe.json.tipos.map(t => t.id)));
  assert.equal((await api('/api/relatorios/consultar?tipo=tesouraria-diaria', { token: ope })).status, 403);
  assert.equal((await api('/api/relatorios/consultar?tipo=livro-diario', { token: ope })).status, 403);
  assert.equal((await api('/api/tesouraria/relatorios', { token: ope })).status, 403, 'rota antiga tambem com permissao');

  // fato real: tesouraria + caixa + recebimento 200, fecha o dia
  let r = await api('/api/tesouraria/abrir', { method: 'POST', token: adm, body: { matricula: 'ADM-RELLOG', senha_usuario: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/caixa/abrir', { method: 'POST', token: adm, body: { fundo_inicial: 0, senha_usuario: SENHA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  const conta = await api('/api/contabilidade/conta/criar', { method: 'POST', token: adm, body: { tipo: 'RECEBER', descricao: 'Faturamento cliente relatorios', pessoa: 'Cliente Rel', valor: 200, vencimento: '2027-01-20', forma_pagamento: 'A_RECEBER', senha_usuario: SENHA } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  const pagar = await api('/api/contabilidade/conta/pagar', { method: 'POST', token: adm, body: { conta_id: conta.json.id, senha_usuario: SENHA } });
  const aut = await api('/api/caixa/autenticar-pedido', { method: 'POST', token: adm, body: { pedido_id: pagar.json.pedido_id, matricula: 'ADM-RELLOG', senha: SENHA } });
  assert.equal(aut.json.sucesso, true, JSON.stringify(aut.json));
  await api('/api/caixa/fechar', { method: 'POST', token: adm, body: { senha_usuario: SENHA } });
  const fechar = await api('/api/tesouraria/fechar', { method: 'POST', token: adm, headers: { 'X-Confirm-Password': SENHA }, body: { matricula: 'ADM-RELLOG' } });
  assert.equal(fechar.json.sucesso, true, JSON.stringify(fechar.json));

  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  // tesouraria por periodo: detalhe antigo sem reabrir
  let q = await api('/api/relatorios/consultar?tipo=tesouraria-diaria&de=' + hoje + '&ate=' + hoje, { token: adm });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.equal(q.json.linhas.length, 1);
  assert.equal(q.json.linhas[0].entradas, 200); assert.equal(q.json.linhas[0].saldo_final, 200);
  assert.equal(q.json.linhas[0].status, 'fechada');
  assert.ok(q.json.linhas[0].detalhe.movimentos.length >= 1, 'detalhe com movimentos');
  // periodo sem dado: vazio honesto
  q = await api('/api/relatorios/consultar?tipo=tesouraria-diaria&de=2020-01-01&ate=2020-01-31', { token: adm });
  assert.equal(q.json.vazio, true); assert.match(q.json.mensagem_vazio, /Sem dados/);
  // livro + DRE do mesmo fato
  q = await api('/api/relatorios/consultar?tipo=livro-diario&de=' + hoje + '&ate=' + hoje + '&origem=automatico', { token: adm });
  assert.equal(q.json.totais.debito, 200); assert.equal(q.json.totais.credito, 200);
  q = await api('/api/relatorios/consultar?tipo=livro-diario&de=' + hoje + '&ate=' + hoje + '&origem=manual', { token: adm });
  assert.equal(q.json.vazio, true, 'sem manual no periodo');
  q = await api('/api/relatorios/consultar?tipo=dre&de=' + hoje + '&ate=' + hoje, { token: adm });
  assert.equal(q.json.totais.receitas, 200, JSON.stringify(q.json)); assert.equal(q.json.totais.resultado, 200);
  // nao financeiro: estoque e RH quadro consultam (vazio ou dado, sem inventar)
  q = await api('/api/relatorios/consultar?tipo=estoque-saldo', { token: adm });
  assert.equal(q.status, 200); assert.ok(Array.isArray(q.json.linhas));
  q = await api('/api/relatorios/consultar?tipo=rh-quadro', { token: adm });
  assert.ok(q.json.linhas.some(l => l.matricula === 'ADM-RELLOG'), 'quadro com ADM');
  // tipo de outro segmento barrado no servidor
  assert.equal((await api('/api/relatorios/consultar?tipo=ifood-pedidos', { token: adm })).status, 403, 'logistica sem ifood');
  assert.equal((await api('/api/relatorios/consultar?tipo=inexistente', { token: adm })).status, 404);
});
