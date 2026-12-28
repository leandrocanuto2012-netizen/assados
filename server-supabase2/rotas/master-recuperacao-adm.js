'use strict';

// =====================================================
// MASTER: USUARIOS DA EMPRESA + RECUPERAR ADM DE TESTE
// (Leandro, 2026-12-28: "Tem administrador cadastrado se
// tem funcionarios cadastrados. Se nao tiver ja abre, ja
// cadastra." — empresas teste 2-7 sem matricula/senha do
// ADM registradas)
//
// Travas (sem bypass):
//  - Somente sessao do ADM master (req.usuario.master).
//  - Recuperar exige confirmar a senha do proprio master
//    (confirmarSenhaDaSessao, header x-confirm-password).
//  - Somente empresa de TESTE (nome contem "Teste") e
//    nunca a empresa 1 (Assados Nobre, real/intocavel).
//    Empresa de cliente real NAO reseta por aqui: o ADM
//    dela usa Alterar senha / solicitacao de redefinicao.
//  - Se ja existe ADM, so redefine a senha dele (mesma
//    matricula). Se nao existe, cadastra um ADM de teste.
//  - Senha nunca volta em resposta/log; so o hash grava.
//  - Auditoria em configuracoes_sistema da empresa
//    (chave master_recuperacao_adm), sem a senha.
// Rotas sob /api/master/* de proposito: e o escopo que o
// acesso geral (GERAL) alcanca sem abrir a empresa e sem
// liberacao LGPD previa (que dependeria do ADM perdido).
// =====================================================

const permissoes = require('../../permissoes');

function ehEmpresaTeste(empresa) {
  return !!empresa && Number(empresa.id) !== 1
    && /teste/i.test(String(empresa.nome || empresa.nome_empresa || ''));
}

function funcionariosDaEmpresa(DB, empresaId) {
  return (DB.funcionarios || []).filter(f => Number(f.empresa_id || 1) === Number(empresaId));
}

function admDaEmpresa(DB, empresaId) {
  return funcionariosDaEmpresa(DB, empresaId).find(f =>
    String(f.status || '').toUpperCase() !== 'INATIVO' && permissoes.ehAdminTotal(f)) || null;
}

function registrarMasterRecuperacaoAdm(app, contexto) {
  const { obterDB, daEmpresa, saveDB, agora } = contexto;

  function soMaster(req, res) {
    if (!req.usuario || req.usuario.master !== true) {
      res.status(403).json({ sucesso: false, erro: 'Somente o ADM master acessa os usuários de outra empresa.' });
      return false;
    }
    return true;
  }

  function empresaDe(req) {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) return null;
    const DB = obterDB();
    return (DB.empresas || []).find(e => Number(e.id) === id) || null;
  }

  // Consulta: ADM existe? funcionarios existem? (sem senha)
  app.get('/api/master/empresas/:id/usuarios', (req, res) => {
    if (!soMaster(req, res)) return;
    const empresa = empresaDe(req);
    if (!empresa) return res.status(404).json({ sucesso: false, erro: 'Empresa não encontrada.' });
    const DB = obterDB();
    const funcionarios = funcionariosDaEmpresa(DB, empresa.id);
    const adm = admDaEmpresa(DB, empresa.id);
    res.json({
      sucesso: true,
      empresa: {
        id: Number(empresa.id),
        nome: empresa.nome || empresa.nome_empresa || '',
        segmento: typeof contexto.segmentoEmpresa === 'function'
          ? (contexto.segmentoEmpresa(empresa.id) || null) : null,
        eh_teste: ehEmpresaTeste(empresa)
      },
      adm_existe: !!adm,
      adm: adm ? { funcionario_id: adm.id, matricula: adm.matricula, nome: adm.nome || '', status: adm.status || '' } : null,
      total_funcionarios: funcionarios.length,
      funcionarios: funcionarios.map(f => ({
        funcionario_id: f.id, matricula: f.matricula, nome: f.nome || '',
        cargo: f.cargo || '', role: f.role || '', status: f.status || ''
      }))
    });
  });

  // Recupera/cadastra o ADM de uma empresa de teste.
  app.post('/api/master/empresas/:id/recuperar-adm', (req, res) => {
    if (!soMaster(req, res)) return;
    const empresa = empresaDe(req);
    if (!empresa) return res.status(404).json({ sucesso: false, erro: 'Empresa não encontrada.' });
    if (Number(empresa.id) === 1) {
      return res.status(403).json({ sucesso: false, erro: 'A empresa 1 (Assados Nobre) é real e intocável por esta rota.' });
    }
    if (!ehEmpresaTeste(empresa)) {
      return res.status(403).json({ sucesso: false, erro: 'Recuperação pelo master só vale para empresa de teste (nome com "Teste"). Empresa real redefine pelo próprio ADM.' });
    }
    const novaSenha = String((req.body || {}).nova_senha || '');
    if (novaSenha.length < 8 || novaSenha.length > 200) {
      return res.status(400).json({ sucesso: false, erro: 'A nova senha do ADM de teste deve ter entre 8 e 200 caracteres.' });
    }
    // Confirma a senha do proprio master (nada grava sem ela).
    if (typeof contexto.confirmarSenhaDaSessao !== 'function'
      || !contexto.confirmarSenhaDaSessao(req, res)) return;

    const DB = obterDB();
    DB.funcionarios = DB.funcionarios || [];
    let adm = admDaEmpresa(DB, empresa.id);
    let acao;
    if (adm) {
      adm.senha_hash = contexto.hashSenha(novaSenha);
      adm.deve_trocar_senha = false;
      adm.senha_atualizada_em = agora();
      if (String(adm.status || '').toUpperCase() === 'PRE_CADASTRO') adm.status = 'ATIVO';
      acao = 'senha_redefinida';
    } else {
      const matriculaPedida = String((req.body || {}).matricula || '').trim().toUpperCase();
      const matricula = matriculaPedida || ('ADM-TESTE-' + Number(empresa.id));
      const ocupada = funcionariosDaEmpresa(DB, empresa.id)
        .some(f => String(f.matricula || '').trim().toUpperCase() === matricula);
      if (ocupada) {
        return res.status(409).json({ sucesso: false, erro: 'A matrícula ' + matricula + ' já é usada por outro usuário desta empresa — nada foi alterado.' });
      }
      const matriz = daEmpresa(empresa.id, DB.unidades || []).find(u => u.e_matriz || String(u.tipo || '').toLowerCase() === 'matriz')
        || daEmpresa(empresa.id, DB.unidades || [])[0] || null;
      adm = {
        id: contexto.nextId('funcionarios'),
        matricula,
        nome: 'Administrador (teste)',
        cargo: 'Administrador',
        unidade_id: matriz ? matriz.id : null,
        unidade_tipo: 'matriz',
        role: 'admin',
        nivel_permissao: 6,
        salario_base: 6000,
        salario: 6000,
        dependentes: 0, plano_saude: 0, vale_transporte: 0,
        jornada_diaria: 8,
        email: null,
        senha_hash: contexto.hashSenha(novaSenha),
        deve_trocar_senha: false,
        status: 'ATIVO',
        data_admissao: typeof contexto.hoje === 'function' ? contexto.hoje() : null,
        empresa_id: Number(empresa.id)
      };
      DB.funcionarios.push(adm);
      acao = 'adm_cadastrado';
    }
    saveDB(['funcionarios']);
    try {
      const chave = 'master_recuperacao_adm';
      let historico = [];
      try { historico = JSON.parse(contexto.lerConfigEmpresa(chave, empresa.id) || '[]'); } catch (e) { historico = []; }
      if (!Array.isArray(historico)) historico = [];
      historico.push({ em: agora(), por: (req.usuario && req.usuario.matricula) || 'master', acao, matricula: adm.matricula });
      contexto.salvarConfigEmpresa(chave, JSON.stringify(historico.slice(-50)), empresa.id);
    } catch (e) { /* auditoria nao derruba a recuperacao ja gravada */ }
    res.json({
      sucesso: true,
      acao,
      empresa_id: Number(empresa.id),
      empresa_nome: empresa.nome || empresa.nome_empresa || '',
      adm: { funcionario_id: adm.id, matricula: adm.matricula, nome: adm.nome || '', status: adm.status || '' },
      mensagem: acao === 'adm_cadastrado'
        ? 'ADM de teste cadastrado. Entre na empresa com a matrícula e a senha definidas.'
        : 'Senha do ADM de teste redefinida (mesma matrícula). Entre na empresa com a senha definida.'
    });
  });
}

module.exports = { registrarMasterRecuperacaoAdm, ehEmpresaTeste, admDaEmpresa };
