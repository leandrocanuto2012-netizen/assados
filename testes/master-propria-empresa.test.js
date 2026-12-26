'use strict';
// Master na própria empresa (print do Leandro 26/12/2026): empresa 1
// digitada no login, sessão master já ativa, erro vermelho "A empresa
// não liberou o acesso do administrador master" + verde "já está
// logado como Administrador Master". A empresa 1 é a empresa do
// próprio ADM master: sem liberação de suporte para si mesmo, sem
// senha extra a cada gravação, sem log/revogação ao voltar ao geral.
// Nas outras empresas a trava LGPD continua igual.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const server = fs.readFileSync(path.join(__dirname, '..', 'server-supabase.js'), 'utf8');
const login = fs.readFileSync(path.join(__dirname, '..', 'public', 'login.html'), 'utf8');

// Helper e liberação automática só na própria empresa (EMPRESA_PADRAO).
assert.ok(server.includes('function ehEmpresaPropriaDoMaster(empresaId)'));
assert.ok(server.includes('return Number(empresaId) === EMPRESA_PADRAO;'));
const fnLiberacao = server.slice(server.indexOf('function liberacaoMasterEmpresa'),
  server.indexOf('function bloqueioMasterEmpresa'));
assert.ok(fnLiberacao.includes('ehEmpresaPropriaDoMaster(empresaId)'));
assert.ok(fnLiberacao.includes("propria_empresa: true"));
assert.ok(fnLiberacao.includes("configSistema('master_acesso_liberacao', empresaId)"),
  'outras empresas seguem lendo a liberação gravada pelo ADM delas');

// Middleware: própria empresa sai antes da trava e da senha de suporte.
const middleware = server.slice(server.indexOf("if (!usuario || usuario.master !== true || usuario.acesso_geral === true) return next();"),
  server.indexOf('// ===== COBRANÇA'));
const posPropria = middleware.indexOf('if (ehEmpresaPropriaDoMaster(empresaId)) return next();');
const posTrava = middleware.indexOf('master_sem_liberacao: true');
const posSenha = middleware.indexOf('master_senha_necessaria: true');
assert.ok(posPropria >= 0 && posTrava > posPropria && posSenha > posPropria,
  'própria empresa não pode cair na trava nem na senha de suporte');
assert.ok(middleware.includes('Peça ao ADM da empresa para liberar o suporte técnico (LGPD)'),
  'empresa de cliente sem liberação continua barrada');

// Trocar para a própria empresa usa a mesma liberação automática.
assert.ok(server.includes("app.post('/api/master/trocar-empresa'"));
assert.ok(server.includes('if (!liberacaoMasterEmpresa(destino))'));

// Nada de fingir liberar/revogar/pedir suporte na própria empresa.
assert.ok(server.includes('ele já é o ADM dela, não precisa liberar nem revogar suporte'));
assert.ok(server.includes('você já é o ADM dela, sem liberação de suporte'));

// Voltar ao geral saindo da própria empresa: sem log nem revogação.
const voltar = server.slice(server.indexOf("app.post('/api/master/voltar-geral'"),
  server.indexOf("app.get('/api/master/indicadores'"));
assert.ok(voltar.includes('ehEmpresaPropriaDoMaster(empresaSaida)'));
assert.ok(voltar.includes('log_suporte_enviado: false, liberacao_revogada: false'));
assert.ok(voltar.includes('revogado_automatico_ao_sair'),
  'sair de empresa de cliente continua revogando a liberação');

// Login: "já logado" só com sessão conferida no servidor e botão
// próprio; nunca mandar clicar no Entrar do formulário travado.
assert.ok(login.includes('id="btnJaLogado"'));
assert.ok(login.includes('Ir para o dashboard'));
assert.ok(login.includes("fetch('/api/session'"));
assert.ok(!login.includes('Clique em Entrar para ir ao dashboard'));
assert.ok(login.includes("localStorage.removeItem('erp_token')"),
  'sessão vencida limpa o token guardado em vez de afirmar login');

console.log('master-propria-empresa: ok');
