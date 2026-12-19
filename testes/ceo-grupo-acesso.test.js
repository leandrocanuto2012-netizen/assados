'use strict';
// CEO/administrador do grupo: menu liberado e opera dentro das
// empresas do grupo dele; diretoria comum segue consolidado somente
// leitura. Regressao 18/12: CEO relatou painel bloqueado.
const assert = require('node:assert');
const { autorizar, ehCeoGrupoEmEmpresa } = require('../permissoes');

const ceoSemEmpresa = { tipo_usuario: 'diretoria', administrador_grupo: true, grupo_id: 10, empresa_id: null, nivel_permissao: 6, role: 'diretoria_grupo' };
const ceoEmEmpresa = { ...ceoSemEmpresa, empresa_id: 54, role: 'admin' };
const diretoria = { tipo_usuario: 'diretoria', administrador_grupo: false, grupo_id: 10, empresa_id: null, nivel_permissao: 0, role: 'diretoria_grupo' };

assert.strictEqual(ehCeoGrupoEmEmpresa(ceoEmEmpresa), true);
assert.strictEqual(ehCeoGrupoEmEmpresa(ceoSemEmpresa), false);
assert.strictEqual(ehCeoGrupoEmEmpresa(diretoria), false);

// CEO dentro da empresa do grupo: APIs operacionais liberadas.
for (const rota of ['/api/produtos', '/api/clientes', '/api/funcionarios', '/api/grupo/consolidado', '/api/grupo/entrar-empresa']) {
  assert.strictEqual(autorizar(ceoEmEmpresa, 'GET', rota, []).ok, true, rota);
}
assert.strictEqual(autorizar(ceoEmEmpresa, 'POST', '/api/produtos', []).ok, true);

// CEO sem empresa escolhida: consolidado ok, operacional barrado.
assert.strictEqual(autorizar(ceoSemEmpresa, 'GET', '/api/grupo/consolidado', []).ok, true);
assert.strictEqual(autorizar(ceoSemEmpresa, 'POST', '/api/grupo/entrar-empresa', []).ok, true);
assert.strictEqual(autorizar(ceoSemEmpresa, 'GET', '/api/produtos', []).ok, false);

// Diretoria comum: somente leitura consolidada.
assert.strictEqual(autorizar(diretoria, 'GET', '/api/grupo/consolidado', []).ok, true);
assert.strictEqual(autorizar(diretoria, 'GET', '/api/produtos', []).ok, false);
assert.strictEqual(autorizar(diretoria, 'POST', '/api/grupo/entrar-empresa', []).ok, true, 'rota passa no portao, servidor recusa nao-CEO');

console.log('ceo-grupo-acesso: OK');
