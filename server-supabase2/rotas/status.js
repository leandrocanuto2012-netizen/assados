'use strict';

// Primeira rota do server-supabase2: prova de vida real da camada nova.
// Somente leitura, exige sessao (middleware de permissoes do servidor
// atual) e devolve apenas a empresa da propria sessao — nenhum dado de
// cliente, nenhum numero inventado.

function registrarStatus(app, contexto, modulos) {
  app.get('/api/v2/status', (req, res) => {
    let empresaId = null;
    try { empresaId = contexto.empresaIdDe(req) || null; } catch (e) { empresaId = null; }
    res.json({
      sucesso: true,
      servidor: 'server-supabase2',
      camada: 'funcoes-novas',
      versao: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || 'desconhecida',
      empresa_id: empresaId,
      modulos: modulos.slice(),
      hora: contexto.agora()
    });
  });
}

module.exports = { registrarStatus };
