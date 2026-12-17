'use strict';
/* E-mail fixo do funcionario (Leandro 17/12): criado na hora do cadastro,
   aparece no cadastro dele e nunca muda.
   Padrao: nome.sobrenome@<dominio da empresa>. O dominio e o dominio
   proprio ativo da loja quando existe; senao <slug-da-empresa>.lcadvisory.com.br.
   Colisao na mesma empresa ganha sufixo numerico (nome.sobrenome2@...).
   Nome inutilizavel cai para a matricula como parte local. */
function parteLocalEmail(nome, matricula) {
  const limpo = String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(Boolean);
  let local = '';
  if (limpo.length >= 2) local = limpo[0] + '.' + limpo[limpo.length - 1];
  else if (limpo.length === 1) local = limpo[0];
  local = local.slice(0, 40).replace(/\.+$/, '');
  if (!local) {
    local = String(matricula || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 40);
  }
  return local || 'funcionario';
}
function dominioEmailEmpresa(slugEmpresa, dominioProprioAtivo) {
  const proprio = String(dominioProprioAtivo || '').trim().toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(proprio)) return proprio;
  const slug = String(slugEmpresa || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'empresa';
  return slug + '.lcadvisory.com.br';
}
function gerarEmailFuncionario({ nome, matricula, dominio, existentes } = {}) {
  const dom = String(dominio || '').trim().toLowerCase() || 'empresa.lcadvisory.com.br';
  const base = parteLocalEmail(nome, matricula);
  const usados = new Set([...(existentes || [])].map(e => String(e || '').trim().toLowerCase()).filter(Boolean));
  let email = base + '@' + dom;
  let n = 2;
  while (usados.has(email)) { email = base + n + '@' + dom; n += 1; }
  return email;
}
module.exports = { parteLocalEmail, dominioEmailEmpresa, gerarEmailFuncionario };
