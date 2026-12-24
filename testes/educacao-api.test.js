'use strict';
/* Segmento Educacao (24/12/2026): creche ao 9o ano, publica e particular,
   livre/gratis. Professor so turmas dele, responsavel so filhos, aluno so
   ele (login pelo numero de matricula). Executar:
   node --test testes/educacao-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-educacao-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-educacao-123';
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
async function escola(nome,matricula,tipo,series){
  const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:nome,nome_adm:'Adm '+nome,
    email:matricula.toLowerCase()+'@exemplo.com',matricula,senha:SENHA,segmento:'educacao',plano:'completo',
    educacao_tipo:tipo,educacao_series:series}});
  assert.equal(cad.json.sucesso,true,JSON.stringify(cad.json));
  const login=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula,senha:SENHA}});
  assert.ok(login.json.token,JSON.stringify(login.json));
  const emp={id:cad.json.empresa.id,token:login.json.token};
  const concluir=await api('/api/primeiro-acesso/concluir',{method:'POST',token:emp.token,body:{segmento:'educacao',usar_padrao:true}});
  assert.equal(concluir.json.sucesso,true,JSON.stringify(concluir.json));
  emp.modulos=concluir.json.modulos;
  return emp;
}
async function usuario(emp,matricula,role,nivel){
  const c=await api('/api/funcionarios/salvar',{method:'POST',token:emp.token,
    body:{nome:'Teste '+matricula,matricula,senha:SENHA,role,cargo:role,nivel_permissao:nivel,salario_base:2500}});
  assert.equal(c.json.sucesso,true,matricula+' '+JSON.stringify(c.json));
  await api('/api/ti/horario-acesso/excecao',{method:'POST',token:emp.token,body:{escopo:'matricula',alvo:matricula,tipo:'sempre'}});
  const l=await api('/api/login',{method:'POST',body:{nome_empresa:String(emp.id),matricula,senha:SENHA}});
  assert.ok(l.json.token,matricula+' login '+JSON.stringify(l.json));
  return l.json.token;
}
const salvar=(token,colecao,registro)=>api('/api/segmentos-novos/educacao/salvar',{method:'POST',token,body:{colecao,registro,senha_usuario:SENHA}});
const ler=token=>api('/api/segmentos-novos/educacao',{token});
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('educacao particular: tipo/series no cadastro, turmas base, cargos, gratis e menu', async () => {
  const dash=fs.readFileSync(path.join(RAIZ,'public','dashboard.html'),'utf8');
  assert.ok(!dash.includes('data-group="educacao"'),'sem bloco solto do segmento');
  for(const g of ['edu-secretaria','edu-pedagogico','edu-operacao']) assert.ok(dash.includes('data-group="'+g+'"'),g);
  const criar=fs.readFileSync(path.join(RAIZ,'public','criar-conta.html'),'utf8');
  assert.ok(criar.includes('value="educacao"')&&criar.includes('educacao_series'));
  const site=fs.readFileSync(path.join(RAIZ,'public','erp.html'),'utf8');
  assert.ok(site.includes('Educação grátis — creche ao 9º ano'));
  assert.ok(!/ensino médio|faculdade/i.test(site.split('Educação grátis')[1].split('Comércio em geral')[0].replace('Sem ensino médio, curso técnico ou faculdade nesta versão','')));

  const emp=await escola('Escola Particular Teste','ADM-EDU-PART','particular',['Pré-escola','1º ano','5º ano']);
  for(const m of ['edu-diretoria','edu-matriculas','edu-alunos','edu-professor','edu-frequencia','edu-notas','edu-conteudos','edu-biblioteca','edu-orientacao','edu-laboratorios','edu-aulas-diferenciadas','edu-merenda','edu-transporte','edu-mensalidades','edu-area-aluno','edu-area-pais'])
    assert.ok(emp.modulos.includes(m),'sem '+m);
  assert.ok(!emp.modulos.some(m=>/^(logarm|pap|pad|aco)-/.test(String(m))),'sem modulo de outro segmento');
  assert.ok(!emp.modulos.includes('ifood'),'sem iFood na educacao');

  const r=await ler(emp.token);
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.tipo_escola,'particular');
  assert.deepEqual(r.json.series_escola,['Pré-escola','1º ano','5º ano']);
  assert.equal(r.json.dados.turmas.length,3,'turmas base das series escolhidas');
  assert.deepEqual(r.json.dados.alunos,[]);

  const cargos=await api('/api/cargos',{token:emp.token});
  const nomes=cargos.json.cargos.map(c=>c.nome);
  for(const nome of ['Diretor(a) escolar','Coordenador(a) pedagógico(a)','Secretaria escolar','Professor(a)','Auxiliar / monitor(a) escolar','Orientador(a) educacional','Bibliotecário(a)','Merendeira(o)','Motorista escolar','Aluno(a)','Responsável (pai/mãe)'])
    assert.ok(nomes.includes(nome),'cargo '+nome);
  const cargos2=await api('/api/cargos',{token:emp.token});
  assert.equal(cargos2.json.cargos.filter(c=>c.nome==='Professor(a)').length,1,'backfill sem duplicar');

  // vazio, serie fora do escopo e nota fora da faixa recusam sem gravar
  let e=await salvar(emp.token,'alunos',{});
  assert.equal(e.status,400,JSON.stringify(e.json));
  e=await salvar(emp.token,'turmas',{nome:'1º médio A',serie:'1º ano do ensino médio',ano_letivo:'2027'});
  assert.equal(e.status,400,'sem ensino medio nesta versao');
  e=await salvar(emp.token,'notas',{aluno_id:'x',disciplina:'Matemática',periodo:'1º bimestre',nota:'11'});
  assert.equal(e.status,400,JSON.stringify(e.json));

  // assinatura livre: sem bloqueio, rotulo gratis
  const ass=await api('/api/assinatura',{token:emp.token});
  assert.equal(ass.status,200,JSON.stringify(ass.json));
  assert.ok(JSON.stringify(ass.json).includes('Educação grátis'),JSON.stringify(ass.json));
});

test('educacao por cargo: aluno numero 1, professor/responsavel/aluno sem vazamento', async () => {
  const emp=await escola('Escola Cargos Teste','ADM-EDU-CARGOS','particular',['5º ano']);
  const tok={};
  tok.dir=await usuario(emp,'DIR-E','diretor-escolar',5);
  tok.prof1=await usuario(emp,'PROF1-E','professor',3);
  tok.prof2=await usuario(emp,'PROF2-E','professor',3);
  tok.resp1=await usuario(emp,'RESP1-E','responsavel',1);
  tok.resp2=await usuario(emp,'RESP2-E','responsavel',1);
  tok.mer=await usuario(emp,'MER-E','merendeira',2);

  let r=await salvar(tok.dir,'turmas',{id:'turma-a',nome:'5º ano — A',serie:'5º ano',ano_letivo:'2027',turno:'Manhã',capacidade:2,professor_matricula:'PROF1-E'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  await salvar(tok.dir,'turmas',{id:'turma-b',nome:'5º ano — B',serie:'5º ano',ano_letivo:'2027',turno:'Tarde',capacidade:30,professor_matricula:'PROF2-E'});
  r=await salvar(tok.dir,'alunos',{id:'filho-1',nome:'Filho Um',serie:'5º ano',turma_id:'turma-a',responsavel_matriculas:'RESP1-E',alergias:'amendoim'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const aluno1=r.json.dados.alunos.find(a=>a.id==='filho-1');
  assert.equal(aluno1.numero_matricula,1,'primeiro aluno numero 1');
  assert.equal(aluno1.matricula_acesso,'1','login do aluno pelo numero');
  r=await salvar(tok.dir,'alunos',{id:'filho-2',nome:'Filho Dois',serie:'5º ano',turma_id:'turma-b',responsavel_matriculas:'RESP2-E'});
  assert.equal(r.json.dados.alunos.find(a=>a.id==='filho-2').numero_matricula,2);
  // numero nao reutiliza: exclui o 2 e o proximo nasce 3
  await api('/api/segmentos-novos/educacao/excluir',{method:'POST',token:tok.dir,body:{colecao:'alunos',id:'filho-2',senha_usuario:SENHA}});
  r=await salvar(tok.dir,'alunos',{id:'filho-2',nome:'Filho Dois',serie:'5º ano',turma_id:'turma-b',responsavel_matriculas:'RESP2-E'});
  assert.equal(r.json.dados.alunos.find(a=>a.id==='filho-2').numero_matricula,3,'numero nunca reutilizado');

  await salvar(tok.dir,'matriculas',{id:'mat-1',aluno_id:'filho-1',turma_id:'turma-a',ano_letivo:'2027',status:'Ativa'});
  await salvar(tok.dir,'matriculas',{id:'mat-2',aluno_id:'filho-2',turma_id:'turma-b',ano_letivo:'2027',status:'Ativa'});
  r=await salvar(tok.dir,'matriculas',{id:'mat-dup',aluno_id:'filho-1',turma_id:'turma-a',ano_letivo:'2027',status:'Ativa'});
  assert.equal(r.status,400,'matricula duplicada recusada');
  // grade com choque
  await salvar(tok.dir,'grade_horarios',{id:'g1',turma_id:'turma-a',disciplina:'Matemática',professor_matricula:'PROF1-E',sala:'Sala 1',dia_semana:'Segunda',horario:'08:00'});
  r=await salvar(tok.dir,'grade_horarios',{id:'g2',turma_id:'turma-b',disciplina:'Português',professor_matricula:'PROF1-E',sala:'Sala 2',dia_semana:'Segunda',horario:'08:00'});
  assert.equal(r.status,400,'choque de grade barrado');
  // reduzir serie com aluno matriculado bloqueia sem apagar
  r=await salvar(tok.dir,'configuracao_escola',{id:'cfg',nome:'Escola Cargos Teste',tipo_escola:'particular',series_lista:'1º ano'});
  assert.equal(r.status,400,'reduzir serie com aluno bloqueado '+JSON.stringify(r.json));

  // professor lanca so na turma dele; conteudo/tarefa idem
  r=await salvar(tok.prof1,'notas',{id:'nota-1',aluno_id:'filho-1',turma_id:'turma-a',disciplina:'Matemática',periodo:'1º bimestre',nota:'9'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await salvar(tok.prof1,'notas',{id:'nota-x',aluno_id:'filho-2',turma_id:'turma-b',disciplina:'Matemática',periodo:'1º bimestre',nota:'10'});
  assert.equal(r.status,403,'professor nao lanca na turma do outro');
  r=await salvar(tok.prof1,'conteudos_tarefas',{id:'tarefa-1',titulo:'Tarefa de frações',tipo_conteudo:'Tarefa',disciplina:'Matemática',turma_id:'turma-a',prazo:'2027-03-10'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await salvar(tok.prof1,'mensalidades',{id:'mens-x',aluno_id:'filho-1',competencia:'2027-03',valor:'500'});
  assert.equal(r.status,403,'professor sem mensalidade');
  r=await ler(tok.prof1);
  assert.deepEqual(r.json.dados.alunos.map(a=>a.id),['filho-1']);
  assert.ok(!JSON.stringify(r.json).includes('Filho Dois'),'professor sem vazamento');

  // mensalidade gera conta sem duplicar; documento historico liberado
  r=await salvar(tok.dir,'mensalidades',{id:'mens-1',aluno_id:'filho-1',responsavel_nome:'Responsável Um',competencia:'2027-03',valor:'500',desconto:'50',vencimento:'2027-03-10',status:'Aberta'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const mens=r.json.dados.mensalidades.find(m=>m.id==='mens-1');
  assert.equal(mens.valor_final,450); assert.ok(mens.conta_receber_id,'conta a receber gerada');
  r=await salvar(tok.dir,'mensalidades',{id:'mens-1',aluno_id:'filho-1',responsavel_nome:'Responsável Um',competencia:'2027-03',valor:'500',desconto:'50',vencimento:'2027-03-10',status:'Aberta'});
  assert.equal(r.json.dados.mensalidades.filter(m=>m.id==='mens-1').length,1,'reenvio sem duplicar');
  const contas=await api('/api/contas',{token:emp.token});
  assert.equal(contas.json.contas.filter(c=>c.origem==='edu_mensalidade').length,1,'uma conta so');
  r=await salvar(tok.dir,'documentos_secretaria',{id:'doc-1',tipo_documento:'Histórico escolar',aluno_id:'filho-1',liberado:'Sim'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  const doc=r.json.dados.documentos_secretaria.find(d=>d.id==='doc-1');
  assert.equal(doc.numero_matricula,1); assert.ok(doc.conteudo_documento.includes('Aluno nº 1'));
  assert.ok(doc.emitido_por&&doc.emitido_em,'quem emitiu e quando');
  await salvar(tok.dir,'documentos_secretaria',{id:'doc-2',tipo_documento:'Boletim',aluno_id:'filho-2',liberado:'Não'});

  // aluno loga pelo numero 1; responsavel so filho dele
  tok.alu1=await usuario(emp,'1','aluno',1);
  for(const [nome,token] of [['aluno',tok.alu1],['responsavel',tok.resp1]]){
    r=await ler(token); assert.equal(r.status,200,nome);
    assert.deepEqual(r.json.dados.alunos.map(a=>a.id),['filho-1'],nome+' so o proprio');
    assert.ok(!JSON.stringify(r.json).includes('Filho Dois'),nome+' sem vazamento');
    assert.ok(r.json.dados.conteudos_tarefas.some(t=>t.id==='tarefa-1'),nome+' ve tarefa da turma');
    assert.deepEqual(r.json.dados.documentos_secretaria.map(d=>d.id),['doc-1'],nome+' so documento liberado dele');
    r=await salvar(token,'notas',{id:'hostil-'+nome,aluno_id:'filho-1',turma_id:'turma-a',disciplina:'Matemática',periodo:'1º bimestre',nota:'10'});
    assert.equal(r.status,403,nome+' nao grava');
    r=await api('/api/contas',{token}); assert.equal(r.status,403,nome+' sem contas');
  }
  r=await ler(tok.resp2);
  assert.deepEqual(r.json.dados.alunos.map(a=>a.id),['filho-2']);
  assert.deepEqual(r.json.dados.documentos_secretaria,[],'documento nao liberado nao aparece');
  // merendeira sem saude/financeiro
  r=await ler(tok.mer);
  assert.deepEqual(r.json.dados.alunos,[]); assert.deepEqual(r.json.dados.mensalidades,[]);

  // diretoria + relatorios pertinentes
  const dir=await api('/api/educacao/diretoria',{token:tok.dir});
  assert.equal(dir.json.sucesso,true,JSON.stringify(dir.json));
  assert.equal(dir.json.matriculas_ativas,2);
  const cat=await api('/api/relatorios/catalogo',{token:tok.dir});
  const ids=(cat.json.tipos||cat.json.relatorios||[]).map(t=>t.id);
  for(const id of ['edu-boletim','edu-frequencia','edu-matriculas','edu-inadimplencia','edu-merenda','edu-transporte','edu-biblioteca'])
    assert.ok(ids.includes(id),'relatorio '+id+' em '+ids.join(','));
  const bol=await api('/api/relatorios/consultar?tipo=edu-boletim&de=2027-01-01&ate=2027-12-31',{token:tok.dir});
  assert.equal(bol.status,200,JSON.stringify(bol.json));
  assert.ok(JSON.stringify(bol.json).includes('Nº 1'),'boletim com numero de matricula');

  // segmento travado e isolamento
  r=await api('/api/admin/configuracoes',{method:'POST',token:emp.token,body:{empresa_segmento:'padaria'}});
  assert.equal(r.status,403,JSON.stringify(r.json));
  const padaria=await (async()=>{const cad=await api('/api/cadastro-empresa',{method:'POST',body:{nome_empresa:'Padaria Sem Edu',nome_adm:'Adm Padaria',email:'pad-sem-edu@exemplo.com',matricula:'ADM-SEM-EDU',senha:SENHA,segmento:'padaria'}});
    const l=await api('/api/login',{method:'POST',body:{nome_empresa:String(cad.json.empresa.id),matricula:'ADM-SEM-EDU',senha:SENHA}});return l.json.token;})();
  r=await api('/api/segmentos-novos/educacao',{token:padaria});
  assert.equal(r.status,400,'outro segmento nao entra');
});

test('educacao publica: sem mensalidade, prestacao/merenda/transporte e ponte agregada', async () => {
  const emp=await escola('Escola Publica Teste','ADM-EDU-PUB','publica',['Creche','9º ano']);
  let r=await ler(emp.token);
  assert.equal(r.json.tipo_escola,'publica');
  assert.deepEqual(r.json.series_escola,['Creche','9º ano']);
  await salvar(emp.token,'alunos',{id:'alu-pub',nome:'Aluno Publico',serie:'9º ano'});
  r=await salvar(emp.token,'mensalidades',{id:'mens-pub',aluno_id:'alu-pub',competencia:'2027-03',valor:'100'});
  assert.equal(r.status,400,'publica sem mensalidade');
  r=await salvar(emp.token,'prestacao_contas',{id:'pc-1',periodo:'2027-03',origem_verba:'Merenda',descricao:'Compra de alimentos',valor:'1200',data:'2027-03-05',status:'Registrado'});
  assert.equal(r.json.sucesso,true,JSON.stringify(r.json));
  r=await salvar(emp.token,'merenda_cardapios',{id:'mer-1',data:'2027-03-05',cardapio:'Arroz, feijão e frango',alunos_atendidos:'100',custo_total:'800'});
  assert.equal(r.json.dados.merenda_cardapios[0].custo_por_aluno,8);
  r=await salvar(emp.token,'transporte_rotas',{id:'rota-1',nome:'Rota Centro',motorista:'Motorista Teste'});
  assert.equal(r.json.sucesso,true);
  const dir=await api('/api/educacao/diretoria',{token:emp.token});
  assert.equal(dir.json.inadimplencia_valor,null,'publica sem inadimplencia de mensalidade');
  assert.equal(dir.json.prestacao_contas,1);

  // ponte EDRAS: so agregado, nunca nome/nota de aluno
  const { montarEducacao } = require('../ponte-edras.js');
  const bloco=montarEducacao({educacao_tipo:'publica',educacao:{alunos:[{nome:'Aluno Publico'}],matriculas:[{status:'Ativa'}],
    turmas:[{},{}],frequencias:[{status:'Presente'},{status:'Falta'}],mensalidades:[],merenda_cardapios:[{custo_por_aluno:8}],
    transporte_rotas:[{}],biblioteca_emprestimos:[{status:'Emprestado'}],ocorrencias:[]}});
  assert.equal(bloco.alunos_matriculados,1); assert.equal(bloco.frequencia_media_pct,50);
  assert.equal(bloco.inadimplencia_total,null);
  assert.ok(!JSON.stringify(bloco).includes('Aluno Publico'),'ponte sem nome de aluno');
});
