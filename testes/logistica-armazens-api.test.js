'use strict';
/* Segmento Logistica e Armazens (22/12/2026): seco + frio sensivel,
   Anvisa/vigilancia e Detran/ANTT sem selo de conformidade inventado.
   Executar: node --test testes/logistica-armazens-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-logarm-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-logarm-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:''},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base='http://127.0.0.1:'+porta;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('nao subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j};}
async function empresa(nome,matricula,segmento){
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:nome,nome_adm:'Adm '+nome,email:matricula.toLowerCase()+'@exemplo.com',matricula,senha:SENHA,segmento,plano:'completo'}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula,senha:SENHA}});
  assert.ok(login.json.token,JSON.stringify(login.json));
  return {id:cad.json.empresa.id,token:login.json.token};
}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('logistica e armazens: seco, frio, Anvisa e Detran com validacao honesta', async () => {
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  for(const trecho of ['Armazém seco','Frio sensível / Câmara fria','Anvisa / Vigilância Sanitária','Detran / ANTT / Transporte','RDC 430/2020','RNTRC','Cadastro não atesta conformidade']) assert.ok(dash.includes(trecho),trecho);
  // Integrado ao menu existente (pedido Leandro 22/12): sem grupo solto do segmento.
  assert.ok(!dash.includes('data-group="logistica_armazens"'),'sem grupo separado Logistica e Armazens');
  assert.ok(!dash.includes('Logística e Armazéns — tudo em uma aba'),'sem aba solta do segmento');
  const grupoMenu = nome => { const i=dash.indexOf('data-group="'+nome+'"'); assert.ok(i>=0,'grupo '+nome); const j=dash.indexOf('data-group="',i+10); return dash.slice(i,j<0?undefined:j); };
  const ordem = (html,views) => { let ultimo=-1; for(const v of views){ const i=html.indexOf('data-view="'+v+'"'); assert.ok(i>ultimo,v+' fora de ordem/grupo'); ultimo=i; } };
  ordem(grupoMenu('est'),['estoque','movimentos','remessas','estoque-wms','logarm-estoque-cliente','logarm-estoque-armazem','logarm-estoque-almoxarifado','logarm-estoque-manutencao','logarm-estoque-epis','logarm-estoque-limpeza','logarm-seco','logarm-frio','logarm-inventario','logarm-etiquetas','logarm-notas-movimentacao','logarm-conferencia-saida']);
  ordem(grupoMenu('fin'),['contas','tesouraria','logarm-cobrancas','logarm-simuladores','logarm-faturamento-cliente','financeiro','notas-fiscais']);
  assert.ok(dash.includes('Tesouraria — abrir/fechar o dia'),'tesouraria visivel no Financeiro');
  assert.ok(dash.includes('Quem pode abrir/fechar: administrador, financeiro e gerente'),'tela diz quem fecha');
  ordem(grupoMenu('log'),['logistica','frota','transporte','protocolo-entregas','logarm-detran']);
  ordem(grupoMenu('gestao'),['configuracoes','logarm-anvisa']);
  assert.ok(!grupoMenu('chk').includes('data-view="protocolo-entregas"'),'protocolo nao duplica em Checklists');
  for(const v of ['logarm-seco','logarm-frio','logarm-anvisa','logarm-detran','logarm-simuladores','logarm-cobrancas','estoque-wms','protocolo-entregas'])
    assert.equal((dash.match(new RegExp('data-view="'+v+'"','g'))||[]).length,1,v+' uma vez no menu');
  assert.ok(dash.includes("paresLogArm")&&dash.includes("'logarm-frete'")&&dash.includes("'logarm-cobranca-mov'"),'frete/cobranca da movimentacao acessiveis no Financeiro');
  const srv=fs.readFileSync(path.join(RAIZ,'server-supabase.js'),'utf8');
  assert.ok(srv.includes("String(registro.periodo)+'-01'"),'competencia date AAAA-MM-01 sem falso 503');
  assert.ok(srv.includes("salvarJSONConfig('segmento_' + segmento, dados, empresaIdDe(req), ['audit_log', 'contas', 'notas_fiscais', 'gestao_lancamentos_contabeis', 'estoque', 'produtos'])"),'faturamento confirma so tabelas tocadas, sem falso 503 das 95');
  const criar=fs.readFileSync(path.join(RAIZ,'public','criar-conta.html'),'utf8');
  assert.ok(criar.includes('value="logistica_armazens"'));
  // Site publico do ERP anuncia o segmento sem promessa de conformidade.
  const site=fs.readFileSync(path.join(RAIZ,'public','erp.html'),'utf8');
  for(const trecho of ['Logística e Armazéns','onde está a carga do cliente','frio sensível','sem atestar conformidade','faturamento do cliente separa movimentação, transporte e armazenamento'])
    assert.ok(site.includes(trecho),'site ERP sem: '+trecho);
  // Cliente insere certificado/credenciais com seguranca: campo do
  // certificado mascarado, senha gov.br cifrada no servidor e
  // autorizacao da ponte fora da fila geral (sem 503 falso).
  assert.ok(dash.includes('id="fCertBase64" type="password"'),'certificado mascarado Transporte');
  assert.ok(dash.includes('id="fiCertBase64" type="password"'),'certificado mascarado Configuracoes');
  assert.ok(srv.includes('novo.ecac_senha = ecacCif'),'senha gov.br cifrada');
  assert.ok(srv.includes('/^\\/api\\/ponte-edras\\/autorizacao$/'),'ponte autorizacao confirma direto');
  // Nucleo integracao em TODO segmento (regra geral Leandro 23/12):
  // banco/fintech/fisco nao dependem de modulo liberado.
  for(const m of ['contas','financeiro','fluxo-caixa','conciliacao','boletos','notas-fiscais','tesouraria-bancos','carteira','financeiro-integracoes','integracoes','ifood']){
    assert.ok(srv.includes("'"+m+"'")&&dash.includes("'"+m+"'"),'nucleo '+m);
  }
  assert.ok(srv.includes("MODULOS_UNIVERSAIS_SRV = ['pedidos-site'")&&srv.includes("'carteira', 'financeiro-integracoes', 'integracoes', 'uber', 'relatorios']"),'universais servidor com integracao (Uber todos, iFood so alimentacao)');
  assert.ok(dash.includes("MODULOS_UNIVERSAIS = ['pedidos-site'")&&dash.includes("'carteira', 'financeiro-integracoes', 'integracoes', 'uber', 'relatorios']"),'universais tela com integracao');
  const perm=fs.readFileSync(path.join(RAIZ,'permissoes.js'),'utf8');
  assert.ok(perm.includes("'carteira', 'financeiro-integracoes', 'integracoes'"),'financeiro/gerente com nucleo no servidor');

  const emp=await empresa('Logistica Teste Ltda','ADM-LOGARM','logistica_armazens');
  const concluir=await api('/api/primeiro-acesso/concluir',{method:'POST',token:emp.token,body:{segmento:'logistica_armazens',usar_padrao:true}});
  assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
  for(const m of ['transporte','logistica','frota','protocolo-entregas','estoque','estoque-wms','compras','fornecedores','clientes','contas','tesouraria','financeiro','funcionarios','ponto','logarm-seco','logarm-frio','logarm-estoque-cliente','logarm-estoque-armazem','logarm-estoque-almoxarifado','logarm-estoque-manutencao','logarm-estoque-epis','logarm-estoque-limpeza','logarm-anvisa','logarm-detran','logarm-simuladores','logarm-cobrancas','logarm-inventario','logarm-etiquetas','logarm-notas-movimentacao','logarm-conferencia-saida','logarm-faturamento-cliente'])
    assert.ok(concluir.json.modulos.includes(m),'sem '+m+': '+concluir.json.modulos);
  assert.ok(!concluir.json.modulos.some(m=>String(m).startsWith('aco-')||String(m).startsWith('pap-')),'sem modulo de outro segmento');
  assert.deepEqual(concluir.json.modulos_ignorados_liberacao||[],[]);

  // Backfill cargos empresa existente: apagar Encarregado/Auxiliar e
  // listar de novo recria uma vez, sem duplicar na listagem seguinte.
  let cargosResp=await api('/api/cargos',{token:emp.token});
  for(const nome of ['Gerente de logística','Operador(a) logístico(a)','Conferente de armazém','Encarregado(a) de logística','Auxiliar de logística','Motorista'])
    assert.ok(cargosResp.json.cargos.some(c=>c.nome===nome),'cargo '+nome);
  for(const nome of ['Encarregado(a) de logística','Auxiliar de logística']){
    const alvo=cargosResp.json.cargos.find(c=>c.nome===nome);
    const del=await api('/api/cargos/'+alvo.id,{method:'DELETE',token:emp.token,body:{senha_usuario:SENHA}});
    assert.equal(del.json.sucesso,true,JSON.stringify(del.json));
  }
  cargosResp=await api('/api/cargos',{token:emp.token});
  for(const nome of ['Encarregado(a) de logística','Auxiliar de logística'])
    assert.equal(cargosResp.json.cargos.filter(c=>c.nome===nome).length,1,'backfill '+nome);
  const totalCargos=cargosResp.json.cargos.length;
  cargosResp=await api('/api/cargos',{token:emp.token});
  assert.equal(cargosResp.json.cargos.length,totalCargos,'backfill idempotente sem duplicar');

  // seis tipos de estoque padrao do segmento, sem vazar padaria
  let tipos=await api('/api/producao/estoque/tipos',{token:emp.token});
  assert.equal(tipos.status,200,JSON.stringify(tipos.json));
  for(const [codigo,nome] of [['cliente','Estoque Cliente'],['armazem','Estoque Armazém'],['almoxarifado','Estoque Almoxarifado'],['manutencao','Estoque Manutenção'],['epis','Estoque EPIs'],['limpeza','Estoque Limpeza']])
    assert.ok(tipos.json.tipos.some(t=>t.codigo===codigo&&t.nome===nome),codigo+' em '+JSON.stringify(tipos.json.tipos));
  assert.ok(!tipos.json.tipos.some(t=>['balcao','padaria','venda','consumo'].includes(t.codigo)),'sem estoque de padaria na logistica');
  for(const trecho of ['Estoque Cliente','Estoque Armazém','Estoque Manutenção','Estoque EPIs','Estoque Limpeza','Não mistura com estoque próprio']) assert.ok(dash.includes(trecho),trecho);

  let r=await api('/api/segmentos-novos/logistica_armazens',{token:emp.token});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.deepEqual(r.json.dados,{armazem_seco:[],frio_sensivel:[],regulatorio_sanitario:[],transporte_regulatorio:[],simulacoes_armazenamento:[],simulacoes_frete:[],tipos_cobranca_movimentacao:[],cobrancas_movimentacao:[],conferencias_estoque:[],inventarios_estoque:[],etiquetas_entrada:[],notas_movimentacao:[],conferencias_saida:[],faturamentos_cliente:[]});
  assert.deepEqual(r.json.avisos,[]);

  // vazio e data invalida recusam sem gravar
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'armazem_seco',registro:{},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'frio_sensivel',registro:{nome:'Vacina teste',cliente:'Cliente A',lote:'L1',validade:'31/12/2026'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json)); assert.match(r.json.erro,/Data inválida/);

  const ontem=new Date(Date.now()-86400000).toISOString().slice(0,10);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'armazem_seco',registro:{nome:'Caixa seca',cliente:'Cliente A',lote:'SECO-1',endereco_wms:'Rua 1 Prédio 2 Nível 3 Posição 4',rua:'1',predio:'2',nivel:'3',posicao:'4',pallet:'PALLET-001',quantidade:'10',status:'Armazenado'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'armazem_seco',registro:{nome:'Caixa seca',cliente:'Cliente A',lote:'SECO-1'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json)); assert.match(r.json.erro,/já cadastrado/);

  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'frio_sensivel',registro:{nome:'Termolabil teste',cliente:'Cliente A',lote:'FRIO-1',termolabil:'Sim',validade:ontem,temperatura:'5',faixa_temperatura:'2 a 8 °C',status:'Vencido'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.ok(r.json.avisos.some(a=>a.campo==='validade'&&a.situacao==='vencido'),JSON.stringify(r.json.avisos));

  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'regulatorio_sanitario',registro:{nome:'CD Teste',licenca_sanitaria_numero:'LS-1',licenca_sanitaria_validade:ontem,afe_numero:'AFE-1',responsavel_tecnico:'RT Teste',status:'Com pendência'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.ok(r.json.avisos.some(a=>a.campo==='licenca_sanitaria_validade'&&a.situacao==='vencido'));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'regulatorio_sanitario',registro:{nome:'Outro CD',licenca_sanitaria_numero:'LS-1'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));

  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'transporte_regulatorio',registro:{nome:'Transportadora Teste',rntrc_numero:'RNTRC-1',rntrc_categoria:'ETC',placa:'ABC1D23',renavam:'123456789',motorista:'Motorista Teste',cnh_numero:'CNH-1',cnh_categoria:'D',cnh_ear:'Sim',cnh_validade:ontem,status:'Com pendência'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.ok(r.json.avisos.some(a=>a.campo==='cnh_validade'&&a.situacao==='vencido'));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'transporte_regulatorio',registro:{nome:'Outra',placa:'ABC-1D23'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json)); assert.match(r.json.erro,/Placa já cadastrado/);

  // simuladores: zero/vazio honesto, negativo recusa, duplicado recusa
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'simulacoes_armazenamento',registro:{nome:'Sim frio',tipo_armazenagem:'Frio sensível',pallets:'10',dias:'30',custo_area_posicao:'100',energia_camara_fria:'500',mao_de_obra:'300',margem_percentual:'20'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  let sim=r.json.dados.simulacoes_armazenamento[0];
  assert.equal(sim.custo_total,1800); assert.equal(sim.preco_sugerido,2160); assert.match(sim.resultado,/por pallet\/posição R\$ 180\.00/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'simulacoes_armazenamento',registro:{nome:'Sim frio',dias:'1'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'simulacoes_frete',registro:{nome:'Frete teste',origem:'Curitiba',destino:'Sao Paulo',distancia_km:'400',peso_kg:'100',volume_m3:'2',fator_cubagem:'300',combustivel:'800',pedagio:'200',entregas:'2',margem_percentual:'10'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  sim=r.json.dados.simulacoes_frete[0];
  assert.equal(sim.peso_cubado_kg,600); assert.equal(sim.peso_taxavel_kg,600); assert.equal(sim.custo_total,1000); assert.match(sim.resultado,/por km R\$ 2\.50/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'simulacoes_frete',registro:{nome:'Frete negativo',distancia_km:'10',combustivel:'-1'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));

  // cobranca por movimentacao: tipo, prevista sem conta, confirmada com conta unica, estorno cancela
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'tipos_cobranca_movimentacao',registro:{nome:'Picking por pallet',movimentacao_tipo:'Picking',base_calculo:'Por pallet',valor:'15',valor_minimo:'50',aplicacao:'Todos',vigencia_inicio:'2026-12-01',imposto_taxa_percentual:'10',status:'Ativo'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'tipos_cobranca_movimentacao',registro:{nome:'Picking por pallet',base_calculo:'Por pallet',valor:'20',vigencia_inicio:'2026-12-01'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:{id:'cobr-mov-1',nome:'Picking NF 123',tipo_cobranca:'Picking por pallet',movimentacao_tipo:'Picking',movimentacao_ref:'NF123',cliente:'Cliente A',quantidade_base:'2',status:'Prevista'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  let cob=r.json.dados.cobrancas_movimentacao[0];
  assert.equal(cob.valor_calculado,55); assert.equal(cob.conta_receber_id,undefined);
  let contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).filter(c=>c.origem==='logarm_cobranca_movimentacao').length,0);
  cob={...cob,status:'Confirmada',vencimento:'2027-01-10'};
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:cob,senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  cob=r.json.dados.cobrancas_movimentacao[0]; assert.ok(cob.conta_receber_id);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:cob,senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  contas=await api('/api/contas',{token:emp.token});
  const geradas=(contas.json.contas||[]).filter(c=>c.origem==='logarm_cobranca_movimentacao');
  assert.equal(geradas.length,1); assert.equal(geradas[0].valor,55); assert.equal(geradas[0].status,'ABERTO');
  cob={...r.json.dados.cobrancas_movimentacao[0],status:'Estornada'};
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:cob,senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).find(c=>c.origem==='logarm_cobranca_movimentacao').status,'CANCELADO');

  // fluxo ligado: estoque geral, NF, protocolo, caixa geral
  let produtos=await api('/api/produtos',{token:emp.token});
  assert.ok(JSON.stringify(produtos.json).includes('Caixa seca'),'estoque geral tem mercadoria seca');
  const prodSeco=(produtos.json.produtos||produtos.json.itens||[]).find(p=>p.nome==='Caixa seca');
  const transfCliente=await api('/api/producao/estoque/transferir',{method:'POST',token:emp.token,body:{produto_id:prodSeco.id,qtd:1,de:'geral',para:'cliente',senha_usuario:SENHA}});
  assert.equal(transfCliente.status,400,JSON.stringify(transfCliente.json)); assert.match(transfCliente.json.erro,/carga de terceiros/);
  let notas=await api('/api/nf/lista',{token:emp.token});
  assert.equal((notas.json.notas||[]).filter(n=>n.origem_tipo==='logarm_cobranca').length,1);
  assert.equal((notas.json.notas||[]).find(n=>n.origem_tipo==='logarm_cobranca').status,'cancelada');
  r=await api('/api/segmentos-novos/logistica_armazens',{token:emp.token});
  const seco=r.json.dados.armazem_seco[0];
  assert.equal(seco.estoque_geral_qtd,10);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'armazem_seco',registro:{...seco,status:'Expedido'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  assert.equal(r.json.dados.armazem_seco[0].estoque_geral_qtd,0);
  const prot=await api('/api/protocolo-entregas/criar',{method:'POST',token:emp.token,body:{destinatario:'Cliente A',entregador_nome:'Motorista Teste',itens:'Caixa seca SECO-1',valor:55}});
  assert.ok(prot.json.protocolo,JSON.stringify(prot.json));
  const protConf=await api('/api/protocolo-entregas/confirmar',{method:'POST',token:emp.token,body:{protocolo:prot.json.protocolo,assinatura_recebedor:'Cliente A'}});
  assert.equal(protConf.json.sucesso,true,JSON.stringify(protConf.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:{id:'cobr-frete-1',nome:'Frete protocolo',tipo_cobranca:'Picking por pallet',movimentacao_tipo:'Frete',movimentacao_ref:prot.json.protocolo,cliente:'Cliente A',quantidade_base:'4',status:'Confirmada',vencimento:'2027-01-10'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const cobFrete=r.json.dados.cobrancas_movimentacao.find(c=>c.id==='cobr-frete-1');
  assert.ok(cobFrete.conta_receber_id&&cobFrete.nf_numero,JSON.stringify(cobFrete));
  await api('/api/tesouraria/abrir',{method:'POST',token:emp.token,body:{unidade_id:1,saldo_inicial:0,senha_usuario:SENHA}});
  const cx=await api('/api/caixa/abrir',{method:'POST',token:emp.token,body:{unidade_id:1,fundo_inicial:0,senha_usuario:SENHA}});
  assert.equal(cx.json.sucesso,true,JSON.stringify(cx.json));
  const pagar=await api('/api/contabilidade/conta/pagar',{method:'POST',token:emp.token,body:{conta_id:cobFrete.conta_receber_id,unidade_id:1,forma_pagamento:'DINHEIRO',senha_usuario:SENHA}});
  assert.equal(pagar.json.sucesso,true,JSON.stringify(pagar.json));
  const aut=await api('/api/caixa/autenticar-pedido',{method:'POST',token:emp.token,body:{pedido_id:pagar.json.pedido_id,matricula:'ADM-LOGARM',senha:SENHA}});
  assert.equal(aut.json.sucesso,true,JSON.stringify(aut.json));
  contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).find(c=>String(c.id)===String(cobFrete.conta_receber_id)).status,'RECEBIDO');
  const tesAntes=await api('/api/tesouraria/status',{token:emp.token});
  const saldoAntes=Number((tesAntes.json.tesouraria&&tesAntes.json.tesouraria.saldo_atual)||tesAntes.json.saldo_atual||0);
  const fecharCx=await api('/api/caixa/fechar',{method:'POST',token:emp.token,body:{unidade_id:1,senha_usuario:SENHA}});
  assert.equal(fecharCx.json.sucesso,true,JSON.stringify(fecharCx.json));
  assert.equal(fecharCx.json.valor_fechamento,66);
  assert.equal(fecharCx.json.tesouraria_creditada,true);
  const tesDepois=await api('/api/tesouraria/status',{token:emp.token});
  const saldoDepois=Number((tesDepois.json.tesouraria&&tesDepois.json.tesouraria.saldo_atual)||tesDepois.json.saldo_atual||0);
  assert.equal(Math.round((saldoDepois-saldoAntes)*100)/100,66,JSON.stringify({tesAntes:tesAntes.json,tesDepois:tesDepois.json}));


  // WMS: onde esta a carga do cliente + conferencia com divergencia
  let wms=await api('/api/logistica-armazens/wms?q='+encodeURIComponent('Cliente A PALLET-001'),{token:emp.token});
  assert.equal(wms.status,200,JSON.stringify(wms.json));
  assert.equal(wms.json.cargas.length,1,JSON.stringify(wms.json));
  assert.match(wms.json.cargas[0].endereco_wms,/Rua 1/); assert.equal(wms.json.cargas[0].pallet,'PALLET-001');
  wms=await api('/api/logistica-armazens/wms?q='+encodeURIComponent('Cliente Inexistente'),{token:emp.token});
  assert.deepEqual(wms.json.cargas,[],'busca sem carga nao inventa');
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'conferencias_estoque',registro:{cliente:'Cliente A',nome:'Caixa seca',lote:'SECO-1',pallet:'PALLET-001',endereco_wms:'Rua 1 Prédio 2 Nível 3 Posição 4',tipo_armazenagem:'Armazém seco',modo_conferencia:'Cega',quantidade_sistema:'10',quantidade_contada:'9',data_conferencia:'2026-12-22',conferente:'Conferente Teste'},senha_usuario:SENHA}});
  assert.equal(r.status,200,JSON.stringify(r.json));
  const conf=r.json.dados.conferencias_estoque.at(-1); assert.equal(conf.divergencia,-1); assert.match(conf.resultado_conferencia,/Divergência/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'conferencias_estoque',registro:{cliente:'Cliente A',nome:'Caixa seca',lote:'SECO-1',endereco_wms:'Rua 1 Prédio 2 Nível 3 Posição 4',quantidade_contada:'-1',conferente:'Conferente Teste'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));

  // inventario, etiqueta, nota, conferencia 2 etapas e faturamento detalhado
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'etiquetas_entrada',registro:{id:'etq-1',nome:'Caixa faturamento',cliente:'Cliente Fat',lote:'FAT-1',pallet:'PALLET-FAT',endereco_wms:'Rua 9 Prédio 1 Nível 2 Posição 3',tipo_armazenagem:'Seco',quantidade:'12',data_hora_entrada:'2026-12-22T08:15:00'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.match(r.json.dados.etiquetas_entrada[0].codigo_etiqueta,/LOGARM-ETQ/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'armazem_seco',registro:{id:'carga-fat-1',nome:'Caixa faturamento',cliente:'Cliente Fat',lote:'FAT-1',pallet:'PALLET-FAT',endereco_wms:'Rua 9 Prédio 1 Nível 2 Posição 3',quantidade:'12',entrada:'2026-12-22',status:'Armazenado'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'inventarios_estoque',registro:{nome:'Caixa faturamento',cliente:'Cliente Fat',estoque_tipo:'Cliente',lote:'FAT-1',pallet:'PALLET-FAT',endereco_wms:'Rua 9 Prédio 1 Nível 2 Posição 3',quantidade_sistema:'12',quantidade_contada:'12',data_inventario:'2026-12-22',responsavel:'Conferente Teste',ajuste_autorizado:'Não'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.equal(r.json.dados.inventarios_estoque[0].divergencia,0);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'notas_movimentacao',registro:{nome:'Caixa faturamento',cliente:'Cliente Fat',tipo_movimentacao:'Entrada',referencia:'ENT-FAT-1',lote:'FAT-1',pallet:'PALLET-FAT',endereco_wms:'Rua 9 Prédio 1 Nível 2 Posição 3',quantidade:'12',data_hora_movimentacao:'2026-12-22T08:20:00',responsavel:'Auxiliar Teste'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.match(r.json.dados.notas_movimentacao[0].numero_nota,/NOTA-MOV/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'conferencias_saida',registro:{nome:'Caixa faturamento',cliente:'Cliente Fat',referencia_saida:'SAI-FAT-1',lote:'FAT-1',pallet:'PALLET-FAT',quantidade_esperada:'12',etapa1_responsavel:'Conferente Teste',etapa1_quantidade:'12',etapa1_data_hora:'2026-12-22T09:00:00',etapa2_responsavel:'Conferente Teste',etapa2_quantidade:'12',etapa2_data_hora:'2026-12-22T09:10:00'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json)); assert.match(r.json.erro,/responsáveis diferentes/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'conferencias_saida',registro:{id:'conf-saida-fat',nome:'Caixa faturamento',cliente:'Cliente Fat',referencia_saida:'SAI-FAT-1',lote:'FAT-1',pallet:'PALLET-FAT',quantidade_esperada:'12',etapa1_responsavel:'Conferente Teste',etapa1_quantidade:'12',etapa1_data_hora:'2026-12-22T09:00:00',etapa2_responsavel:'Encarregado Teste',etapa2_quantidade:'11',etapa2_data_hora:'2026-12-22T09:10:00'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.equal(r.json.dados.conferencias_saida[0].status,'Bloqueada por divergência');
  const confSaida=r.json.dados.conferencias_saida[0];
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'conferencias_saida',registro:{...confSaida,etapa2_quantidade:'12'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.equal(r.json.dados.conferencias_saida[0].status,'Liberada após 2 conferências');
  // cobrancas previstas para faturar juntas, valores definidos na hora e separados
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:{id:'cobr-fat-mov',nome:'Mov faturamento',tipo_cobranca:'Picking por pallet',movimentacao_tipo:'Picking',movimentacao_ref:'MOV-FAT-1',cliente:'Cliente Fat',quantidade_base:'1',status:'Prevista'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'cobrancas_movimentacao',registro:{id:'cobr-fat-trans',nome:'Entrega faturamento',tipo_cobranca:'Picking por pallet',movimentacao_tipo:'Entrega',movimentacao_ref:'ENTREGA-FAT-1',cliente:'Cliente Fat',quantidade_base:'1',status:'Prevista'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'faturamentos_cliente',registro:{id:'fat-cliente-1',nome:'Faturamento dezembro',cliente:'Cliente Fat',periodo:'2026-12',movimentacao_refs:'MOV-FAT-1,ENT-FAT-1,SAI-FAT-1',movimentacao_valor:'100',transporte_refs:'ENTREGA-FAT-1',transporte_valor:'250',armazenamento_refs:'PALLET-FAT',armazenamento_valor:'300',desconto_valor:'50',impostos_taxas_valor:'60',vencimento:'2027-01-15',data_hora_faturamento:'2026-12-22T20:30:00',status:'Confirmada'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const fat=r.json.dados.faturamentos_cliente[0];
  assert.equal(fat.valor_total,660); assert.equal(fat.subtotal_movimentacao,100); assert.equal(fat.subtotal_transporte,250); assert.equal(fat.subtotal_armazenamento,300);
  assert.match(fat.extrato_cliente,/2026-12-22T08:20:00/); assert.match(fat.extrato_cliente,/PALLET-FAT/); assert.match(fat.extrato_cliente,/TOTAL R\$ 660\.00/); assert.ok(!fat.extrato_cliente.includes('Cliente A'),'sem dado de outro cliente');
  assert.ok(fat.conta_receber_id&&fat.nf_numero,JSON.stringify(fat));
  assert.ok(fat.livro_caixa_provisao_id&&fat.livro_caixa_status==='provisionado',JSON.stringify(fat));
  assert.match(fat.extrato_cliente,/provisão no livro caixa eletrônico/);
  contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).filter(c=>c.origem==='logarm_faturamento_cliente').length,1);
  let lanc=await api('/api/contabilidade/lancamentos',{token:emp.token});
  assert.equal((lanc.json.lancamentos||[]).filter(l=>l.origem==='logarm_faturamento_cliente'&&l.status==='rascunho'&&Number(l.valor)===660).length,1,JSON.stringify(lanc.json.lancamentos));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'faturamentos_cliente',registro:{...fat},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).filter(c=>c.origem==='logarm_faturamento_cliente').length,1,'reenvio nao duplica conta');
  lanc=await api('/api/contabilidade/lancamentos',{token:emp.token});
  assert.equal((lanc.json.lancamentos||[]).filter(l=>l.origem==='logarm_faturamento_cliente').length,1,'reenvio nao duplica provisao');
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'faturamentos_cliente',registro:{id:'fat-cliente-2',nome:'Duplicado',cliente:'Cliente Fat',periodo:'2026-12',movimentacao_refs:'MOV-FAT-1',movimentacao_valor:'10',status:'Confirmada'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json)); assert.match(r.json.erro,/já faturada|já entrou/);
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:emp.token,body:{colecao:'faturamentos_cliente',registro:{...fat,status:'Estornada'},senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json)); assert.match(r.json.dados.faturamentos_cliente[0].extrato_cliente,/Estornada/);
  contas=await api('/api/contas',{token:emp.token});
  assert.equal((contas.json.contas||[]).find(c=>c.origem==='logarm_faturamento_cliente').status,'CANCELADO');
  lanc=await api('/api/contabilidade/lancamentos',{token:emp.token});
  assert.equal((lanc.json.lancamentos||[]).find(l=>l.origem==='logarm_faturamento_cliente').status,'cancelado');

  // cargos do segmento criados uma vez
  const cargos=await api('/api/cargos',{token:emp.token});
  const nomes=JSON.stringify(cargos.json);
  for(const nome of ['Gerente de logística','Operador(a) logístico(a)','Conferente de armazém','Encarregado(a) de logística','Auxiliar de logística','Motorista']) assert.ok(nomes.includes(nome),nome+' em '+nomes.slice(0,500));

  // segmento travado e outra empresa nao acessa
  r=await api('/api/admin/configuracoes',{method:'POST',token:emp.token,body:{empresa_segmento:'padaria'}});
  assert.equal(r.status,403,JSON.stringify(r.json));
  const outra=await empresa('Padaria Sem Logarm','ADM-SEM-LOGARM','padaria');
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:outra.token,body:{segmento:'padaria',usar_padrao:true}});
  r=await api('/api/segmentos-novos/logistica_armazens',{token:outra.token});
  assert.equal(r.status,400,JSON.stringify(r.json));
  r=await api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:outra.token,body:{colecao:'armazem_seco',registro:{nome:'Invasao'},senha_usuario:SENHA}});
  assert.equal(r.status,400,JSON.stringify(r.json));

  r=await api('/api/logistica-armazens/wms?q=Cliente',{token:outra.token}); assert.equal(r.status,400,JSON.stringify(r.json));
  tipos=await api('/api/producao/estoque/tipos',{token:outra.token});
  assert.ok(!tipos.json.tipos.some(t=>['cliente','armazem','manutencao','epis','limpeza'].includes(t.codigo)),'tipos logistica nao vazam para padaria');
  const fiscal=require(path.join(RAIZ,'fiscal-reforma.js'));
  assert.equal(fiscal.SEGMENTOS.length,18);
  assert.ok(fiscal.SEGMENTOS.includes('logistica_armazens'));
});

test('logistica por cargo: operador/conferente/encarregado/auxiliar/motorista/gerente', async () => {
  const emp=await empresa('Logistica Cargos Ltda','ADM-LOG-CARGOS','logistica_armazens');
  await api('/api/primeiro-acesso/concluir',{method:'POST',token:emp.token,body:{segmento:'logistica_armazens',usar_padrao:true}});
  const defs=[['GER-C','gerente',5],['OPE-C','operador-logistico',3],['CONF-C','conferente',2],['ENC-C','encarregado-logistica',4],['AUX-C','auxiliar-logistica',2],['MOT-C','motorista',2]];
  const tok={};
  for(const [mat,role,nivel] of defs){
    const c=await api('/api/funcionarios/salvar',{method:'POST',token:emp.token,body:{nome:'Teste '+mat,matricula:mat,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:2500}});
    assert.equal(c.json.sucesso,true,mat+' '+JSON.stringify(c.json));
    const excecao=await api('/api/ti/horario-acesso/excecao',{method:'POST',token:emp.token,body:{escopo:'matricula',alvo:mat,tipo:'sempre'}});
    assert.equal(excecao.json.sucesso,true,mat+' excecao horario '+JSON.stringify(excecao.json));
    const l=await api('/api/login',{method:'POST',body:{nome_empresa:String(emp.id),matricula:mat,senha:SENHA}});
    assert.ok(l.json.token,mat+' login '+JSON.stringify(l.json)); tok[mat]=l.json.token;
  }
  const salvar=(mat,colecao,registro)=>api('/api/segmentos-novos/logistica_armazens/salvar',{method:'POST',token:tok[mat],body:{colecao,registro,senha_usuario:SENHA}});
  // operacional ok para operador/conferente/encarregado/auxiliar
  for(const mat of ['OPE-C','CONF-C','ENC-C','AUX-C']){
    const r=await salvar(mat,'etiquetas_entrada',{id:'etq-'+mat,nome:'Caixa '+mat,cliente:'Cliente Cargos',lote:'L-'+mat,pallet:'PAL-'+mat,endereco_wms:'Rua 1 Posição 1',quantidade:'1'});
    assert.equal(r.json.sucesso,true,mat+' etiqueta '+JSON.stringify(r.json));
    const w=await api('/api/logistica-armazens/wms?q=Cliente',{token:tok[mat]}); assert.equal(w.status,200,mat+' wms');
    const tp=await api('/api/producao/estoque/tipos',{token:tok[mat]}); assert.equal(tp.status,200,mat+' tipos estoque '+JSON.stringify(tp.json));
  }
  // financeiro barrado no servidor p/ operacional e motorista
  for(const mat of ['OPE-C','CONF-C','ENC-C','AUX-C','MOT-C']){
    const r=await salvar(mat,'faturamentos_cliente',{id:'fat-'+mat,nome:'Hostil',cliente:'Cliente Cargos',periodo:'2026-12',movimentacao_refs:'MOV-'+mat,movimentacao_valor:'10',status:'Confirmada',vencimento:'2027-01-20'});
    assert.equal(r.status,403,mat+' nao fatura '+JSON.stringify(r.json));
    const cx=await api('/api/caixa/status-online',{token:tok[mat]}); assert.equal(cx.status,403,mat+' sem caixa');
    const ct=await api('/api/contas',{token:tok[mat]}); assert.equal(ct.status,403,mat+' sem contas');
    const g=await api('/api/segmentos-novos/logistica_armazens',{token:tok[mat]});
    if(g.status===200) assert.deepEqual(g.json.dados.faturamentos_cliente,[],mat+' nao le faturamento');
  }
  // motorista: detran/transporte ok, etiqueta/WMS barrados
  let r=await salvar('MOT-C','transporte_regulatorio',{id:'detran-mot',nome:'Transportadora Cargos',placa:'XYZ9A87',motorista:'Teste MOT-C'});
  assert.equal(r.json.sucesso,true,'motorista detran '+JSON.stringify(r.json));
  r=await salvar('MOT-C','etiquetas_entrada',{id:'etq-mot',nome:'X',cliente:'Cliente Cargos',lote:'L-MOT',pallet:'PAL-MOT',endereco_wms:'Rua 1',quantidade:'1'});
  assert.equal(r.status,403,'motorista sem etiqueta');
  r=await api('/api/logistica-armazens/wms?q=Cliente',{token:tok['MOT-C']}); assert.equal(r.status,403,'motorista sem WMS geral');
  for(const mat of ['GER-C','OPE-C','ENC-C','MOT-C']){
    const a=await api('/api/logistica/movimentos',{token:tok[mat]}); assert.equal(a.status,200,mat+' entregas');
    const b=await api('/api/protocolo-entregas/lista',{token:tok[mat]}); assert.equal(b.status,200,mat+' protocolo');
  }
  // gerente: caixa/contas/faturamento ok
  r=await api('/api/caixa/status-online',{token:tok['GER-C']}); assert.equal(r.status,200,'gerente caixa');
  r=await api('/api/contas',{token:tok['GER-C']}); assert.equal(r.status,200,'gerente contas');
  r=await salvar('GER-C','faturamentos_cliente',{id:'fat-ger',nome:'Fat gerente',cliente:'Cliente Cargos',periodo:'2026-12',movimentacao_refs:'MOV-GER',movimentacao_valor:'10',status:'Confirmada',vencimento:'2027-01-20'});
  assert.equal(r.json.sucesso,true,'gerente fatura '+JSON.stringify(r.json));
  // tesouraria: gerente ve/abre/fecha; operacional e motorista nao
  for(const mat of ['OPE-C','CONF-C','ENC-C','AUX-C','MOT-C']){
    const st=await api('/api/tesouraria/status',{token:tok[mat]}); assert.equal(st.status,403,mat+' sem tesouraria');
    const fc=await api('/api/tesouraria/fechar',{method:'POST',token:tok[mat],body:{senha_usuario:SENHA}}); assert.equal(fc.status,403,mat+' nao fecha tesouraria '+JSON.stringify(fc.json));
  }
  r=await api('/api/tesouraria/abrir',{method:'POST',token:tok['GER-C'],body:{senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,'gerente abre tesouraria '+JSON.stringify(r.json));
  r=await api('/api/tesouraria/status',{token:tok['GER-C']});
  assert.equal(r.json.tesouraria_aberta,true,'gerente ve tesouraria aberta');
  assert.equal(r.json.pode_fechar,true,'gerente pode fechar sem caixa aberto');
  assert.deepEqual(r.json.quem_pode_fechar,['administrador','financeiro','gerente']);
  r=await api('/api/tesouraria/fechar',{method:'POST',token:tok['GER-C'],body:{senha_usuario:SENHA}});
  assert.equal(r.json.sucesso,true,'gerente fecha tesouraria '+JSON.stringify(r.json));
  r=await api('/api/tesouraria/status',{token:tok['GER-C']});
  assert.equal(r.json.status_tesouraria,'fechada'); assert.equal(r.json.pode_fechar,false,'fechada nao oferece fechar de novo');
  r=await api('/api/tesouraria/fechar',{method:'POST',token:tok['GER-C'],body:{senha_usuario:SENHA}});
  assert.equal(r.status,409,'fechar duas vezes recusa');
  // conferencia saida: mesma pessoa barrada, divergencia bloqueia
  r=await salvar('CONF-C','conferencias_saida',{id:'cs-mesma',nome:'Caixa',cliente:'Cliente Cargos',referencia_saida:'SAI-C1',lote:'L1',pallet:'P1',quantidade_esperada:'5',etapa1_responsavel:'Teste CONF-C',etapa1_quantidade:'5',etapa2_responsavel:'Teste CONF-C',etapa2_quantidade:'5'});
  assert.equal(r.status,400,'mesma pessoa nas duas etapas');
  r=await salvar('CONF-C','conferencias_saida',{id:'cs-div',nome:'Caixa',cliente:'Cliente Cargos',referencia_saida:'SAI-C2',lote:'L1',pallet:'P1',quantidade_esperada:'5',etapa1_responsavel:'Teste CONF-C',etapa1_quantidade:'5',etapa2_responsavel:'Teste ENC-C',etapa2_quantidade:'4'});
  assert.equal(r.json.sucesso,true); assert.match(JSON.stringify(r.json),/Bloqueada por diverg/);
});

test('logistica: impressao do faturamento A4 ABNT com marca dagua e selo', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  assert.match(html, /@page\{size:A4;margin:3cm 2cm 2cm 3cm/);
  assert.match(html, /font-size:12pt;line-height:1\.5/);
  assert.match(html, /table\{[^}]*font-size:10pt/);
  assert.match(html, /class="marca-dagua"/);
  assert.match(html, /class="selo"/);
  assert.match(html, /ABNT NBR 14724/);
  assert.match(html, /Compacto.*Normal.*Grande/s);
  assert.match(html, /Responsável pelo faturamento/);
  assert.match(html, /counter\(page\)/);
});

test('logistica: WMS bonito com margens, tabela legivel e cartao no estreito', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  assert.match(html, /\.wms-pagina\{max-width:1280px;margin:0 auto\}/);
  assert.match(html, /\.wms-busca\{display:grid;grid-template-columns:minmax\(260px,1fr\) auto auto auto;gap:12px/);
  assert.match(html, /table\.wms-tabela\{[^}]*min-width:1020px/);
  assert.match(html, /\.wms-tabela td\{padding:15px 16px/);
  assert.match(html, /@media\(max-width:900px\)\{[\s\S]*?\.wms-tabela tr\{display:grid/);
  assert.match(html, /data-rotulo="Onde está"/);
  assert.match(html, /function wmsEnderecoResumo/);
  assert.match(html, /function wmsDataBR/);
  assert.match(html, /wms-conf-grade/);
});

test('logistica: cobrancas por movimentacao padronizada e responsiva', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'public/dashboard.html'), 'utf8');
  assert.match(html, /\.cobranca-pagina\{max-width:1280px;margin:0 auto\}/);
  assert.match(html, /\.cobranca-form-grid\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);gap:16px 18px/);
  assert.match(html, /\.cobranca-detalhes\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(html, /@media\(max-width:600px\)\{[\s\S]*?\.cobranca-form-grid,\.cobranca-detalhes\{grid-template-columns:1fr\}/);
  assert.match(html, /class="\$\{cobranca \? 'cobranca-pagina' : ''\}"/);
  assert.match(html, /cobranca-abas/);
  assert.match(html, /cobranca-registro-topo/);
  assert.match(html, /Nenhum tipo de cobrança cadastrado ainda/);
  assert.match(html, /Nenhuma cobrança de movimentação registrada ainda/);
  assert.match(html, /base_calculo\|aplicacao/);
  assert.match(html, /data_\|vigencia_/);
  assert.match(html, /function segCobrancaValor/);
});
