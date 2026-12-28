'use strict';

// =====================================================
// PORTE DA EMPRESA (Leandro, 2026-12-28) — funcao nova no
// server-supabase2, rotas /api/v2/porte*.
//
// GET  /api/v2/porte          porte atual da empresa da
//                             sessao (null = nao informado,
//                             empresa antiga nao ganha porte
//                             inventado) + opcoes + camadas
//                             de modulos do segmento dela.
// POST /api/v2/porte/simular  { segmento, porte } -> quais
//                             modulos entram automaticamente
//                             naquele segmento+porte (so
//                             leitura; nao grava nada).
//
// Alterar o porte e pelo ADM em Configuracoes
// (POST /api/admin/configuracoes, empresa_porte) ou no
// primeiro acesso — trocar de porte nunca remove modulo
// ja ativo (grandfather no servidor atual).
// Sessao/permissao/isolamento: os do servidor atual
// (leitura exige sessao; escrita sem regra propria cai em
// "so administrador" — simular nao grava, mas segue a
// mesma trava de escrita do permissoes.js).
// =====================================================

const porteEmpresa = require('../../porte-empresa');

function registrarPorteEmpresa(app, contexto) {
  const { empresaIdDe, erroCliente } = contexto;

  function porteAtualDaEmpresa(empresaId) {
    let porte = '';
    let faixa = null;
    try {
      porte = String(contexto.lerConfigEmpresa('empresa_porte', empresaId) || '').trim();
      const estado = JSON.parse(contexto.lerConfigEmpresa('primeiro_acesso_estado', empresaId) || 'null');
      if (estado && typeof estado === 'object') {
        if (!porte && estado.porte) porte = String(estado.porte).trim();
        faixa = estado.faixa_funcionarios || null;
      }
    } catch (e) { /* sem config: nao informado */ }
    if (!porteEmpresa.porteValido(porte)) porte = '';
    return { porte: porte || null, faixa_funcionarios: faixa || porteEmpresa.faixaDoPorte(porte) };
  }

  function camadasDoSegmento(segmento) {
    const seg = String(segmento || '').trim();
    if (!seg || typeof contexto.modulosPadraoSegmento !== 'function') return null;
    const completo = contexto.modulosPadraoSegmento(seg);
    if (!Array.isArray(completo) || !completo.length) return null;
    return porteEmpresa.camadasPorPorte(completo, seg);
  }

  app.get('/api/v2/porte', (req, res) => {
    try {
      const empresaId = empresaIdDe(req);
      const atual = porteAtualDaEmpresa(empresaId);
      const segmento = typeof contexto.segmentoEmpresa === 'function'
        ? String(contexto.segmentoEmpresa(empresaId) || '').trim() : '';
      const info = porteEmpresa.infoPorte(atual.porte);
      return res.json({
        sucesso: true,
        empresa_id: empresaId,
        segmento: segmento || null,
        porte: atual.porte,
        porte_rotulo: info ? info.rotulo : 'Não informado',
        faixa_funcionarios: atual.faixa_funcionarios,
        portes: porteEmpresa.PORTES_EMPRESA,
        camadas: segmento ? camadasDoSegmento(segmento) : null
      });
    } catch (e) {
      return res.status(500).json({ sucesso: false, erro: erroCliente(e, 'Não foi possível consultar o porte da empresa agora.') });
    }
  });

  app.post('/api/v2/porte/simular', (req, res) => {
    const b = req.body || {};
    const segmento = String(b.segmento || '').trim();
    const porte = String(b.porte || '').trim();
    if (!porteEmpresa.porteValido(porte)) {
      return res.status(400).json({ sucesso: false, erro: 'Porte inválido. Escolha MEI, Micro, Pequena, Grande ou Acima de 500 funcionários.' });
    }
    const camadas = camadasDoSegmento(segmento);
    if (!camadas) {
      return res.status(400).json({ sucesso: false, erro: 'Segmento inválido para simular os módulos do porte.' });
    }
    const camada = camadas.find(c => c.porte === porte);
    return res.json({
      sucesso: true,
      segmento,
      porte,
      porte_rotulo: camada.rotulo,
      faixa_funcionarios: camada.faixa_funcionarios,
      faixa_rotulo: camada.faixa_rotulo,
      total_modulos: camada.total_modulos,
      modulos: camada.modulos,
      adiciona: camada.adiciona,
      camadas: camadas.map(c => ({ porte: c.porte, rotulo: c.rotulo, faixa_rotulo: c.faixa_rotulo, total_modulos: c.total_modulos, adiciona: c.adiciona }))
    });
  });
}

module.exports = { registrarPorteEmpresa };
