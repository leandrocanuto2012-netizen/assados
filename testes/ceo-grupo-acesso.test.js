'use strict';
// CEO/administrador do grupo: no grupo administra; dentro de empresa
// do grupo e SOMENTE CONSULTA (regra Leandro 18/12 22:32) — leitura
// liberada, gravacao/alteracao/exclusao recusadas no servidor.
// Diretoria comum segue consolidado somente leitura.
const assert = require('node:assert');
const { autorizar, ehCeoGrupoEmEmpresa } = require('../permissoes');

const ceoSemEmpresa = { tipo_usuario: 'diretoria', administrador_grupo: true, grupo_id: 10, empresa_id: null, nivel_permissao: 6, role: 'diretoria_grupo' };
const ceoEmEmpresa = { ...ceoSemEmpresa, empresa_id: 54, role: 'admin' };
const diretoria = { tipo_usuario: 'diretoria', administrador_grupo: false, grupo_id: 10, empresa_id: null, nivel_permissao: 0, role: 'diretoria_grupo' };

assert.strictEqual(ehCeoGrupoEmEmpresa(ceoEmEmpresa), true);
assert.strictEqual(ehCeoGrupoEmEmpresa(ceoSemEmpresa), false);
assert.strictEqual(ehCeoGrupoEmEmpresa(diretoria), false);

// CEO dentro da empresa: leitura liberada em tudo.
for (const rota of ['/api/produtos', '/api/clientes', '/api/funcionarios', '/api/grupo/consolidado']) {
  assert.strictEqual(autorizar(ceoEmEmpresa, 'GET', rota, []).ok, true, rota);
}
// Escrita na empresa: recusada com aviso de somente consulta.
for (const [metodo, rota] of [['POST', '/api/produtos'], ['PUT', '/api/clientes/1'], ['PATCH', '/api/funcionarios/1'], ['DELETE', '/api/produtos/1'], ['POST', '/api/validar-senha'], ['POST', '/api/caixa/fechar'], ['POST', '/api/notificacoes/verificar']]) {
  const d = autorizar(ceoEmEmpresa, metodo, rota, []);
  assert.strictEqual(d.ok, false, metodo + ' ' + rota);
  assert.match(d.erro, /somente consulta/);
}
// Grupo/sessao/consulta-em-POST: continua administrando o grupo.
for (const rota of ['/api/grupo/voltar-grupo', '/api/grupo/entrar-empresa', '/api/grupo/diretores', '/api/grupo/transferencias', '/api/meetings', '/api/logout', '/api/senha/trocar', '/api/almoxarifado/listar', '/api/fiscal/reforma/simular']) {
  assert.strictEqual(autorizar(ceoEmEmpresa, 'POST', rota, []).ok, true, rota);
}

// CEO sem empresa escolhida: consolidado ok, operacional barrado.
assert.strictEqual(autorizar(ceoSemEmpresa, 'GET', '/api/grupo/consolidado', []).ok, true);
assert.strictEqual(autorizar(ceoSemEmpresa, 'POST', '/api/grupo/entrar-empresa', []).ok, true);
assert.strictEqual(autorizar(ceoSemEmpresa, 'GET', '/api/produtos', []).ok, false);

// Diretoria comum: somente leitura consolidada.
assert.strictEqual(autorizar(diretoria, 'GET', '/api/grupo/consolidado', []).ok, true);
assert.strictEqual(autorizar(diretoria, 'GET', '/api/produtos', []).ok, false);
assert.strictEqual(autorizar(diretoria, 'POST', '/api/grupo/entrar-empresa', []).ok, true, 'rota passa no portao, servidor recusa nao-CEO');

console.log('ceo-grupo-acesso: OK');
