// Middleware: verifica a sessão pelo sistema próprio do servidor (cookie/token assados_session)
const verificarSessao = (req, res, next) => {
  try {
    // require tardio evita dependência circular na inicialização
    const { usuarioPorToken } = require('../server-supabase.js');
    const usuario = usuarioPorToken(req);
    if (!usuario) return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
    req.usuario = usuario;
    next();
  } catch (err) {
    return res.status(500).json({ erro: 'Erro na verificação de sessão' });
  }
};

const verificarUnidade = (req, res, next) => {
  const idUnidade = parseInt(req.headers['x-id-unidade'], 10);
  if (!idUnidade || Number.isNaN(idUnidade)) {
    return res.status(400).json({ erro: 'Unidade não informada' });
  }
  // Multinegócio (fase 1): com sessão, a unidade do header precisa existir
  // e pertencer à empresa do usuário. Sem sessão, comportamento atual.
  if (req.usuario) {
    try {
      const { obterDB } = require('../server-supabase.js');
      const db = typeof obterDB === 'function' ? obterDB() : null;
      const unidades = (db && db.unidades) || [];
      if (unidades.length) {
        const unidade = unidades.find(u => Number(u.id) === idUnidade);
        const empresaUsuario = Number(req.usuario.empresa_id) || 1;
        if (!unidade || Number(unidade.empresa_id || 1) !== empresaUsuario) {
          return res.status(403).json({ erro: 'Unidade não pertence à sua empresa' });
        }
      }
    } catch (err) {
      return res.status(500).json({ erro: 'Erro na verificação de unidade' });
    }
  }
  req.idUnidade = idUnidade;
  next();
};

module.exports = { verificarSessao, verificarUnidade };
