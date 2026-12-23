'use strict';
/* Integracoes fiscais/transporte na API: sem certificado/credencial
   fica pendente honesto (nada transmite), segredo nunca volta,
   operacional barrado, gerente/ADM acessa. Sem documento real.
   Executar: node --test testes/integracoes-fiscais-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-intfisc-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-intfisc-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree(){return new Promise((res,rej)=>{const s=net.createServer();s.on('error',rej);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>res(p));});});}
async function subir(){logs='';child=spawn(process.execPath,['server-supabase.js'],{cwd:RAIZ,env:{...process.env,PORT:String(porta),DATA_FILE,BACKUP_ENABLED:'false',SUPABASE_URL:'',SUPABASE_KEY:'',WHATSAPP_WEBHOOK_TOKEN:'',FISCAL_A1_CHAVE:'chave-teste-cifra'},stdio:['ignore','pipe','pipe']});
child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);base='http://127.0.0.1:'+porta;
const limite=Date.now()+20000;while(Date.now()<limite){if(child.exitCode!==null)throw new Error(logs);try{const r=await fetch(base+'/api/status');if(r.ok)return;}catch{}await dormir(150);}throw new Error('nao subiu: '+logs);}
async function parar(){if(!child)return;const c=child;child=null;c.kill('SIGTERM');await new Promise(r=>{const t=setTimeout(()=>{try{c.kill('SIGKILL')}catch{}r()},4000);c.once('exit',()=>{clearTimeout(t);r()});});}
async function api(caminho,{method='GET',body,token}={}){const h={};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';
const r=await fetch(base+caminho,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let j=null;try{j=await r.json()}catch{}
assert.ok(r.status<500,caminho+' '+r.status+' '+JSON.stringify(j));return{status:r.status,json:j,texto:JSON.stringify(j)};}
before(async()=>{porta=await portaFree();await subir();});
after(async()=>{await parar();fs.rmSync(DIR,{recursive:true,force:true});});

test('integracoes: pendente honesto, segredo mascarado, operacional barrado', async () => {
  const dash = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  for (const trecho of ['Testar comunicação SEFAZ', 'Testar comunicação CIOT', 'Transmitir SEFAZ', 'fTransmissaoAtiva', 'não distribui certificado genérico de teste'])
    assert.ok(dash.includes(trecho), trecho);
  const cad = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Teste Integracoes Fiscais', nome_adm: 'Adm Teste', email: 'intfisc@exemplo.com', matricula: 'ADM-INTFISC', senha: SENHA, segmento: 'logistica_armazens', plano: 'completo' } });
  assert.equal(cad.json.sucesso, true, JSON.stringify(cad.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula: 'ADM-INTFISC', senha: SENHA } });
  const token = login.json.token;
  assert.ok(token);

  // Sem certificado: transmitir/testar fica pendente, nada autorizado.
  const nf = await api('/api/nf/emitir', { method: 'POST', token, body: { valor_bruto: 100 } });
  assert.equal(nf.json.sucesso, true);
  const transmitir = await api('/api/fiscal/transmitir', { method: 'POST', token, body: { tipo: 'nfe', id: nf.json.id } });
  assert.equal(transmitir.status, 409);
  assert.equal(transmitir.json.pendente, true);
  assert.ok(transmitir.json.erro.includes('Nenhum documento foi transmitido'));
  const testar = await api('/api/fiscal/testar-integracao', { method: 'POST', token, body: { integracao: 'sefaz' } });
  assert.equal(testar.status, 409);
  assert.equal(testar.json.estado.status, 'aguardando_preenchimento');
  assert.ok(testar.json.erro.includes('não distribui certificado genérico de teste'));
  const ciotSem = await api('/api/ciot/gerar', { method: 'POST', token, body: { valor_frete: 100 } });
  assert.equal(ciotSem.status, 409);
  assert.equal(ciotSem.json.pendente, true);
  const transpSem = await api('/api/transportadoras/cotacao', { method: 'POST', token, body: { peso_kg: 1 } });
  assert.equal(transpSem.status, 409);

  // MDF-e gera XML/DAMDFE pendente, sem fingir autorizacao.
  const mdfe = await api('/api/mdfe/emitir', { method: 'POST', token, body: {
    placa: 'ABC1D23', condutor_nome: 'Condutor Teste', condutor_cpf: '12345678901',
    documentos: [{ chave_cte: '4'.repeat(44) }], valor_total_carga: 1000, peso_total_kg: 500
  } });
  assert.equal(mdfe.json.sucesso, true, JSON.stringify(mdfe.json));
  assert.equal(mdfe.json.mdfe.status, 'pendente_config');
  assert.equal(mdfe.json.mdfe.chave.length, 44);
  const damdfe = await fetch(base + '/api/mdfe/' + mdfe.json.mdfe.id + '/damdfe', { headers: { Authorization: 'Bearer ' + token } });
  const damdfeHtml = await damdfe.text();
  assert.ok(damdfeHtml.includes('DAMDFE') && damdfeHtml.includes('aguardando autorização SEFAZ'));
  const mdfeInvalido = await api('/api/mdfe/emitir', { method: 'POST', token, body: { placa: 'ABC1D23' } });
  assert.equal(mdfeInvalido.status, 400);

  // Config CIOT/transportadora: segredo cifrado, nunca volta na API.
  const cfg = await api('/api/fiscal/config', { method: 'POST', token, body: {
    integracoes: {
      ciot: { endpoint_base: 'https://pef.exemplo.com.br', usuario: 'cliente', token: 'segredo-ciot-teste' },
      transportadoras: [{ nome: 'Transp Teste', endpoint_base: 'https://api.transp.exemplo.com.br', token: 'segredo-transp-teste' }]
    }
  } });
  assert.equal(cfg.json.sucesso, true, JSON.stringify(cfg.json));
  assert.ok(!cfg.texto.includes('segredo-ciot-teste') && !cfg.texto.includes('segredo-transp-teste'));
  assert.equal(cfg.json.config.integracoes.ciot.token_preenchido, true);
  const cfgGet = await api('/api/fiscal/config', { token });
  assert.ok(!cfgGet.texto.includes('segredo-ciot-teste'));
  const integ = await api('/api/fiscal/integracoes', { token });
  assert.equal(integ.json.estados_integracoes.ciot.status, 'aguardando_teste');
  assert.equal(integ.json.estados_integracoes.ciot.efetivo, false);
  const endpointRuim = await api('/api/fiscal/config', { method: 'POST', token, body: { integracoes: { ciot: { endpoint_base: 'http://localhost:9000' } } } });
  assert.equal(endpointRuim.status, 400);

  // Operacional barrado no servidor; gerente acessa.
  for (const [mat, role, nivel] of [['OPE-INT', 'operador-logistico', 3], ['GER-INT', 'gerente', 5]]) {
    const c = await api('/api/funcionarios/salvar', { method: 'POST', token, body: { nome: 'Teste ' + mat, matricula: mat, senha: SENHA, role, cargo: role, nivel_permissao: nivel, salario_base: 2500 } });
    assert.ok(c.status < 400, JSON.stringify(c.json));
    // Fora do horário comercial (7h–19h) operacional/gerente só entra
    // com exceção do ADM — libera a matrícula p/ o teste rodar sempre.
    const excecao = await api('/api/ti/horario-acesso/excecao', { method: 'POST', token, body: { escopo: 'matricula', alvo: mat, tipo: 'sempre' } });
    assert.equal(excecao.json.sucesso, true, JSON.stringify(excecao.json));
  }
  const loginOpe = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula: 'OPE-INT', senha: SENHA } });
  const loginGer = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula: 'GER-INT', senha: SENHA } });
  assert.ok(loginOpe.json.token && loginGer.json.token);
  for (const [metodo, caminho, body] of [
    ['POST', '/api/fiscal/transmitir', { tipo: 'nfe', id: nf.json.id }],
    ['POST', '/api/mdfe/emitir', { placa: 'ABC1D23' }],
    ['POST', '/api/ciot/gerar', {}],
    ['POST', '/api/transportadoras/cotacao', {}],
    ['GET', '/api/mdfe', undefined]
  ]) {
    const r = await api(caminho, { method: metodo, token: loginOpe.json.token, body });
    assert.equal(r.status, 403, caminho + ' operador deveria levar 403, veio ' + r.status);
  }
  const gerMdfe = await api('/api/mdfe', { token: loginGer.json.token });
  assert.equal(gerMdfe.status, 200);
  assert.equal(gerMdfe.json.mdfes.length, 1);
});
