'use strict';
/** Financeiro Banco/BACEN/IRPF/Recebíveis/Livro/LGPD (print EDRAS 22/12/2026).
 * Executar: node --test testes/financeiro-integracoes-api.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-fin-int-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-fin-int-123'; // sintética local
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree() { return new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
async function subir() {
  logs = ''; child = spawn(process.execPath, ['server-supabase.js'], { cwd: RAIZ, env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) { if (child.exitCode !== null) throw new Error(logs); try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch {} await dormir(150); }
  throw new Error('não subiu: ' + logs);
}
async function parar() { if (!child) return; const c = child; child = null; c.kill('SIGTERM'); await new Promise(r => { const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} r(); }, 4000); c.once('exit', () => { clearTimeout(t); r(); }); }); }
async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {}; if (token) h.Authorization = 'Bearer ' + token; if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch {}
  assert.ok(r.status < 500, caminho + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, json: j };
}
async function empresa(nome, matricula) {
  const cad = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: nome, nome_adm: 'Adm', email: matricula.toLowerCase() + '@exemplo.com', matricula, senha: SENHA } });
  assert.equal(cad.json.sucesso, true, JSON.stringify(cad.json));
  const login = await api('/api/login', { method: 'POST', body: { nome_empresa: String(cad.json.empresa.id), matricula, senha: SENHA } });
  const token = login.json.token || login.json.sessao_token; assert.ok(token, JSON.stringify(login.json));
  return { id: cad.json.empresa.id, token };
}
before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('itens do EDRAS no Financeiro: consentimento, validação, permissão, isolamento e revogação', async () => {
  await subir();
  assert.equal((await api('/api/financeiro/integracoes')).status, 401, 'sem sessão');
  const a = await empresa('Financeiro Integracoes A Ltda', 'ADM-FIA');
  const vazio = await api('/api/financeiro/integracoes', { token: a.token });
  assert.equal(vazio.status, 200, JSON.stringify(vazio.json));
  assert.equal(vazio.json.integracoes.bacen, null, 'sem BACEN inventado');
  assert.equal(vazio.json.integracoes.irpf, null, 'sem IRPF inventado');
  assert.deepEqual(vazio.json.integracoes.livros, [], 'sem livro inventado');
  assert.equal(vazio.json.integracoes.recebiveis_erp.total_aberto, 0);
  // Sem consentimento nada grava.
  assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'bacen', competencia: '2026-11', carteira_total: 1000, vencido: 10, fonte: 'registrato', prejuizo_restritivo: false } })).status, 403);
  assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'consentimento', bacen_open_finance: 'sim', ecac_livro_irpf: true, recebiveis: true } })).status, 400, 'consentimento exige boolean');
  const consentiu = await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'consentimento', bacen_open_finance: true, ecac_livro_irpf: true, recebiveis: true } });
  assert.equal(consentiu.json.sucesso, true, JSON.stringify(consentiu.json));
  // Inválidos recusados sem gravar.
  for (const corpo of [
    { secao: 'bacen', competencia: '2026-13', carteira_total: 1000, vencido: 10, fonte: 'registrato', prejuizo_restritivo: false },
    { secao: 'bacen', competencia: '2026-11', carteira_total: -1, vencido: 0, fonte: 'registrato', prejuizo_restritivo: false },
    { secao: 'bacen', competencia: '2026-11', carteira_total: 100, vencido: 200, fonte: 'registrato', prejuizo_restritivo: false },
    { secao: 'irpf', ano: 1990, patrimonio_declarado: 10, renda_anual: 10 },
    { secao: 'recebiveis', registradora: 'x', competencia: '2026-11', agenda_total: 10 },
    { secao: 'livro', tipo: 'x', competencia: '2026-11', situacao: 'escriturado' },
    { secao: 'nada' },
  ]) assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: corpo })).status, 400, JSON.stringify(corpo));
  // Registros válidos das quatro seções.
  assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'bacen', competencia: '2026-11', carteira_total: 50000, vencido: 1200.5, fonte: 'registrato', prejuizo_restritivo: false, arquivo_nome: 'C:\\Users\\x\\registrato.pdf' } })).json.bacen.arquivo_nome, 'registrato.pdf', 'só nome do arquivo, sem caminho');
  assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'irpf', ano: 2025, patrimonio_declarado: 300000, renda_anual: 180000, arquivo_nome: 'irpf.dec' } })).status, 200);
  assert.equal((await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'recebiveis', registradora: 'cerc', competencia: '2026-11', agenda_total: 42000 } })).status, 200);
  await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'livro', tipo: 'livro_caixa', competencia: '2026-11', situacao: 'escriturado', arquivo_nome: 'livro.txt' } });
  const livroDup = await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'livro', tipo: 'livro_caixa', competencia: '2026-11', situacao: 'transmitido' } });
  assert.equal(livroDup.json.livros.length, 1, 'mesmo livro/competência atualiza, não duplica');
  assert.equal(livroDup.json.livros[0].situacao, 'transmitido');
  // Recebíveis derivados das contas reais da empresa.
  const conta = await api('/api/contabilidade/conta/criar', { method: 'POST', token: a.token, body: { tipo: 'RECEBER', descricao: 'Venda a prazo teste', valor: 777.77, vencimento: '2020-01-01' } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  const cheio = await api('/api/financeiro/integracoes', { token: a.token });
  assert.equal(cheio.json.integracoes.recebiveis_erp.quantidade, 1);
  assert.equal(cheio.json.integracoes.recebiveis_erp.total_aberto, 777.77);
  assert.equal(cheio.json.integracoes.recebiveis_erp.vencidas_quantidade, 1);
  assert.ok(cheio.json.integracoes.auditoria.length >= 5, 'auditoria registrada');
  // Permissão: financeiro usa, operador não.
  await api('/api/ti/horario-acesso', { method: 'POST', token: a.token, body: { ativo: false, inicio: '07:00', fim: '19:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  for (const [nome, mat, role] of [['Fin', 'FIN-FI', 'financeiro'], ['Op', 'OP-FI', 'operador']]) {
    const f = await api('/api/funcionarios/salvar', { method: 'POST', token: a.token, body: { nome, matricula: mat, senha: SENHA, role, salario_base: 2000 } });
    assert.equal(f.json.sucesso, true, JSON.stringify(f.json));
  }
  const tokFin = (await api('/api/login', { method: 'POST', body: { nome_empresa: String(a.id), matricula: 'FIN-FI', senha: SENHA } })).json.token;
  const tokOp = (await api('/api/login', { method: 'POST', body: { nome_empresa: String(a.id), matricula: 'OP-FI', senha: SENHA } })).json.token;
  assert.equal((await api('/api/financeiro/integracoes', { token: tokFin })).status, 200, 'financeiro acessa');
  assert.equal((await api('/api/financeiro/integracoes', { token: tokOp })).status, 403, 'operador barrado no servidor');
  // Isolamento: outra empresa não vê nada da primeira.
  const b = await empresa('Financeiro Integracoes B Ltda', 'ADM-FIB');
  const outra = await api('/api/financeiro/integracoes', { token: b.token });
  assert.equal(outra.json.integracoes.bacen, null, 'BACEN não vaza entre empresas');
  assert.equal(outra.json.integracoes.recebiveis_erp.quantidade, 0, 'recebível não vaza');
  // Revogação apaga na hora o resumo da finalidade.
  await api('/api/financeiro/integracoes', { method: 'POST', token: a.token, body: { secao: 'consentimento', bacen_open_finance: false, ecac_livro_irpf: false, recebiveis: false } });
  const revogado = await api('/api/financeiro/integracoes', { token: a.token });
  assert.equal(revogado.json.integracoes.bacen, null, 'revogou BACEN apaga');
  assert.equal(revogado.json.integracoes.irpf, null, 'revogou IRPF apaga');
  assert.deepEqual(revogado.json.integracoes.livros, [], 'revogou livro apaga');
  assert.equal(revogado.json.integracoes.recebiveis_config, null, 'revogou agenda apaga');
  assert.equal(revogado.json.integracoes.recebiveis_erp.quantidade, 1, 'conta do ERP não some com revogação');
  // Menu/perfis no front.
  const dash = fs.readFileSync(path.join(RAIZ, 'public', 'dashboard.html'), 'utf8');
  assert.ok(dash.includes('data-view="financeiro-integracoes"'), 'item no menu Financeiro');
  assert.ok(dash.includes("'financeiro-integracoes': 'financeiro'"), 'tela acompanha módulo financeiro (segmento)');
  assert.ok(dash.includes('/financeiro-integracoes.js'), 'script da tela carregado');
  const tela = fs.readFileSync(path.join(RAIZ, 'public', 'financeiro-integracoes.js'), 'utf8');
  for (const item of ['1. Conector Banco', '2. BACEN / SCR & Registrato', '3. IRPF & Carteira', '4. Recebíveis', '5. Livro Eletrônico', '6. Termo & Auditoria LGPD', '7. Conector IA & Ferramentas']) assert.ok(tela.includes(item), 'aba ' + item);
});
