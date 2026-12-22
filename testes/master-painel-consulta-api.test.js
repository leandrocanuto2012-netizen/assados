'use strict';
/* Painel de consulta do master (Leandro 22/12/2026): menu padronizado
   sem operacional, ERPs cadastrados no painel, entrar só com
   autorização da empresa (sem, 403; com, tudo liberado; sair revoga),
   fazer/desfazer grupo, excluir ERP, backup, relatório de acessos
   por unidade/filial (negados/efetivos, agregado sem nome/IP),
   bloquear/desbloquear acesso do ERP e estado do sistema. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net'); const fs = require('node:fs');
const os = require('node:os'); const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-master-painel-'));
const DATA_FILE = path.join(DIR, 'data.json');
const SENHA = 'teste-master-painel-123';
let child = null, base = '', porta = 0, logs = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));
function portaFree() { return new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }
async function subir() {
  child = spawn(process.execPath, ['server-supabase.js'], { cwd: RAIZ, env: { ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false', BACKUP_DIR: path.join(DIR, 'backups'), SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '', ATENDIMENTO_WEBHOOK_TOKEN: '', BOT_TOKEN: '', PONTE_EDRAS_SECRET: 'segredo-teste-painel' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  base = 'http://127.0.0.1:' + porta;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('servidor encerrou: ' + logs.slice(-2000));
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch {}
    await dormir(150);
  }
  throw new Error('nao subiu: ' + logs.slice(-2000));
}
async function parar() { if (!child) return; const c = child; child = null; c.kill('SIGTERM'); await new Promise(r => { const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} r(); }, 4000); c.once('exit', () => { clearTimeout(t); r(); }); }); }
async function api(caminho, { method = 'GET', body, token } = {}) {
  const h = {}; if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, json };
}
async function login(matricula, senha, empresa) {
  const r = await api('/api/login', { method: 'POST', body: { matricula, senha, empresa } });
  assert.equal(r.status, 200, 'login ' + matricula + ': ' + JSON.stringify(r.json));
  return r.json.token;
}
before(async () => { porta = await portaFree(); await subir(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('Painel master: consulta, autorizacao, grupo, bloqueio, backup e acessos', async () => {
  const cadA = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Padaria Painel Master', nome_adm: 'Adm A', email: 'a-painel@exemplo.com', matricula: 'TST-MP-A', senha: SENHA } });
  assert.equal(cadA.json.sucesso, true, JSON.stringify(cadA.json));
  const idA = cadA.json.empresa.id;
  const cadB = await api('/api/cadastro-empresa', { method: 'POST', body: { nome_empresa: 'Mercado Painel Master', nome_adm: 'Adm B', email: 'b-painel@exemplo.com', matricula: 'TST-MP-B', senha: SENHA } });
  assert.equal(cadB.json.sucesso, true, JSON.stringify(cadB.json));
  const idB = cadB.json.empresa.id;
  const admA = await login('TST-MP-A', SENHA, 'Padaria Painel Master');
  const master = await login('adm', '123', 'GERAL');

  // Menu padronizado de consulta no HTML servido (sem operacional).
  const html = await (await fetch(base + '/dashboard.html', { headers: { Cookie: 'assados_session=' + master } })).text();
  assert.ok(html.includes('data-menu-master'), 'menu de consulta do master');
  assert.ok(html.includes('body.master-geral .sidebar .menu-group:not([data-menu-master])'), 'operacional escondido no acesso geral');
  assert.ok(html.includes('renderMasterConsulta'), 'painel de consulta');
  assert.ok(html.includes('Relatório de acessos por unidade/filial'));
  assert.ok(html.includes('Backups disponíveis'));
  // Contratos de adesao e Outlook no menu master (fora dos ERPs):
  // reaproveitam o contrato do EDRAS e o Outlook ja existente, sem duplicar.
  const menuMaster = html.slice(html.indexOf('data-menu-master'), html.indexOf('data-group="dash"'));
  assert.ok(menuMaster.includes('Contratos de adesão') && menuMaster.includes('sistemaedras.onrender.com/contrato-adesao'), 'contratos de adesao no menu master');
  assert.ok(menuMaster.includes('Outlook') && menuMaster.includes('outlook.office.com/mail'), 'Outlook no menu master');
  assert.equal((html.match(/> Contratos de adesão</g) || []).length, 1, 'contratos de adesao sem duplicar');
  assert.equal((menuMaster.match(/> Outlook</g) || []).length, 1, 'Outlook uma vez no menu master');
  // Meeting do master: fora de um ERP nem aparece (sem dock/presenca/polling).
  assert.ok(html.includes('body.master-geral #meetingDock'), 'dock do Meeting escondido no acesso geral');
  assert.ok(html.includes('function meetingHabilitado()'), 'trava do Meeting do master');
  assert.ok(html.includes("if(!meetingHabilitado()){ removerDockMeeting(); return; }"), 'Meeting nao inicializa fora de empresa');

  // Relatorio de acessos: so master, agregado sem nome/IP.
  let r = await api('/api/master/relatorio-acessos');
  assert.equal(r.status, 401, JSON.stringify(r.json));
  r = await api('/api/master/relatorio-acessos', { token: admA });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  r = await api('/api/master/relatorio-acessos', { token: master });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sistema.banco_conectado, true);
  assert.ok(Array.isArray(r.json.backups.disponiveis));
  assert.ok(r.json.totais.acessos_efetivos >= 1, 'login do ADM conta como acesso efetivo');
  const empA = r.json.empresas.find(e => e.empresa_id === idA);
  assert.ok(empA && empA.unidades.length >= 1, 'unidades da empresa no relatorio');
  assert.ok(!JSON.stringify(r.json.empresas).includes('"ip"'), 'sem IP no agregado');
  assert.ok(!JSON.stringify(r.json.empresas).includes('TST-MP-A'), 'sem matricula no agregado');

  // Sem autorizacao da empresa, master nao entra nem opera.
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: idA } });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.equal(r.json.master_sem_liberacao, true);
  r = await api('/api/produtos', { token: master });
  assert.equal(r.status, 403, 'operacional barrado no acesso geral');
  r = await api('/api/meetings', { token: master });
  assert.equal(r.status, 403, 'Meeting barrado fora de um ERP');
  r = await api('/api/presenca', { token: master });
  assert.equal(r.status, 403, 'presenca do Meeting barrada fora de um ERP');

  // Empresa autoriza: master entra com tudo liberado; sair revoga.
  r = await api('/api/admin/master-acesso', { method: 'POST', token: admA, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: idA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/produtos', { token: master });
  assert.equal(r.status, 200, 'dentro da empresa autorizada tudo liberado: ' + JSON.stringify(r.json).slice(0, 200));
  r = await api('/api/meetings', { token: master });
  assert.equal(r.status, 200, 'Meeting habilitado dentro do ERP autorizado: ' + JSON.stringify(r.json).slice(0, 200));
  r = await api('/api/presenca', { token: master });
  assert.equal(r.status, 200, 'presenca do Meeting habilitada dentro do ERP: ' + JSON.stringify(r.json).slice(0, 200));
  r = await api('/api/master/voltar-geral', { method: 'POST', token: master, body: {} });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: idA } });
  assert.equal(r.status, 403, 'saiu, liberacao revogada');

  // Fazer grupo pelo master e desfazer (empresas nao sao apagadas).
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Painel Master', nome_administrador_grupo: 'Ceo Painel', matricula_administrador_grupo: 'CEO-MP-1', empresas_ids: [idA, idB] } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  const grupoId = r.json.grupo.id;
  r = await api('/api/master/empresas', { token: master });
  assert.equal(r.json.empresas.find(e => e.empresa_id === idA).grupo_id, grupoId);
  r = await api('/api/plataforma/grupos/' + grupoId + '/excluir', { method: 'POST', token: master, body: { senha_usuario: '123', confirmacao_nome: 'Grupo Painel Master', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/empresas', { token: master });
  assert.equal(r.json.empresas.find(e => e.empresa_id === idA).grupo_id, null, 'desfez o grupo, empresa continua');
  assert.ok(r.json.empresas.some(e => e.empresa_id === idB));

  // Bloquear acesso do ERP: ADM da empresa nao loga; desbloquear volta.
  r = await api('/api/master/empresas/' + idB + '/bloquear', { method: 'POST', token: admA, body: { bloqueado: true } });
  assert.equal(r.status, 403, 'so master bloqueia');
  r = await api('/api/master/empresas/' + idB + '/bloquear', { method: 'POST', token: master, body: { bloqueado: 'sim' } });
  assert.equal(r.status, 400, 'tipo errado recusado');
  r = await api('/api/master/empresas/' + idB + '/bloquear', { method: 'POST', token: master, body: { bloqueado: true } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/login', { method: 'POST', body: { matricula: 'TST-MP-B', senha: SENHA, empresa: 'Mercado Painel Master' } });
  assert.equal(r.status, 403, 'empresa bloqueada nao loga: ' + JSON.stringify(r.json));
  assert.equal(r.json.acesso_bloqueado_master, true);
  r = await api('/api/master/relatorio-acessos', { token: master });
  assert.equal(r.json.totais.erps_bloqueados, 1);
  assert.ok(r.json.totais.acessos_negados >= 1, 'bloqueio conta acesso negado');
  r = await api('/api/master/empresas/' + idB + '/bloquear', { method: 'POST', token: master, body: { bloqueado: false } });
  assert.equal(r.json.sucesso, true);
  const admB = await login('TST-MP-B', SENHA, 'Mercado Painel Master');
  assert.ok(admB, 'desbloqueou, loga de novo');

  // Backup pelo master no acesso geral + disponivel no relatorio.
  r = await api('/api/backup/criar', { method: 'POST', token: master, body: {} });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/relatorio-acessos', { token: master });
  assert.ok(r.json.backups.disponiveis.length >= 1, 'backup disponivel listado');

  // ADM solicita suporte: mensagem aparece p/ master, autorizado entra,
  // ao sair gera relatorio/log p/ ADM e revoga.
  r = await api('/api/admin/master-acesso', { method: 'POST', token: admA, body: { acao: 'solicitar_suporte', mensagem: 'Caixa nao fecha, ajuda' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/empresas', { token: master });
  const solA = r.json.empresas.find(e => e.empresa_id === idA).solicitacao_suporte;
  assert.ok(solA && solA.mensagem.includes('Caixa nao fecha'), 'mensagem do ADM no painel master');
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: idA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/voltar-geral', { method: 'POST', token: master, body: {} });
  assert.equal(r.json.log_suporte_enviado, true);
  r = await api('/api/admin/master-acesso', { token: admA });
  assert.ok(r.json.log_suporte && Array.isArray(r.json.log_suporte.acoes), 'log entregue ao ADM');
  assert.equal(r.json.liberado, false, 'revogou ao sair');
  // Master pede liberacao (rota que faltava) e ADM ve a solicitacao.
  r = await api('/api/master/empresas/' + idA + '/pedir-liberacao', { method: 'POST', token: master, body: {} });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/admin/master-acesso', { token: admA });
  assert.equal(r.json.solicitacao_suporte.tipo, 'master_pediu');

  // Grupo: ADM do grupo solicita/autoriza; log volta p/ ADM do grupo.
  r = await api('/api/grupo/criar', { method: 'POST', token: master, body: { nome: 'Grupo Suporte Master', nome_administrador_grupo: 'Ceo Suporte', matricula_administrador_grupo: 'CEO-MP-2', senha_administrador_grupo: SENHA, empresas_ids: [idA, idB] } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  const grupoSuporteId = r.json.grupo.id;
  const ceo = await login('CEO-MP-2', SENHA, 'Grupo Suporte Master');
  r = await api('/api/grupo/master-suporte', { method: 'POST', token: ceo, body: { mensagem: 'Revisar fechamento do grupo' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  assert.deepEqual(r.json.empresas_autorizadas.sort(), [idA, idB].sort());
  r = await api('/api/master/trocar-empresa', { method: 'POST', token: master, body: { empresa_id: idA } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/voltar-geral', { method: 'POST', token: master, body: {} });
  assert.equal(r.json.log_grupo_enviado, true, 'log tambem p/ ADM do grupo');
  r = await api('/api/grupo/master-suporte', { token: ceo });
  assert.ok(r.json.ultimo_log && r.json.ultimo_log.grupo_id === grupoSuporteId, 'ADM grupo le o log');
  r = await api('/api/plataforma/grupos/' + grupoSuporteId + '/excluir', { method: 'POST', token: master, body: { senha_usuario: '123', confirmacao_nome: 'Grupo Suporte Master', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));

  // Espelho EDRAS: ponte autorizada traz suporte_master com o log.
  r = await api('/api/ponte-edras/autorizacao', { method: 'POST', token: admA, body: { autorizar: true } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  const diag = await fetch(base + '/api/ponte-edras/diagnostico?empresa_id=' + idA, { headers: { 'X-Ponte-Secret': 'segredo-teste-painel' } });
  const diagJson = await diag.json();
  assert.equal(diag.status, 200, JSON.stringify(diagJson).slice(0, 300));
  assert.ok(diagJson.suporte_master, 'suporte espelhado na ponte');
  assert.ok(diagJson.suporte_master.ultimo_log, 'log espelhado p/ EDRAS');

  // Excluir ERP pelo master (empresa B, com as tres verificacoes).
  r = await api('/api/admin/master-acesso', { method: 'POST', token: admB, body: { liberado: true } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/plataforma/empresas/' + idB + '/excluir', { method: 'POST', token: master, body: { senha_usuario: '123', confirmacao_nome: 'Mercado Painel Master', confirmacao_texto: 'EXCLUIR' } });
  assert.equal(r.json.sucesso, true, JSON.stringify(r.json));
  r = await api('/api/master/empresas', { token: master });
  assert.ok(!r.json.empresas.some(e => e.empresa_id === idB), 'ERP excluido some da consulta');
  assert.ok(r.json.empresas.some(e => e.empresa_id === 1), 'Assados intacta');
});
