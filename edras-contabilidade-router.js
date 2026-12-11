'use strict';

/**
 * Rotas adicionais EDRAS.
 * Montar em /api/gestao/edras-contabilidade.
 * Requer o mesmo Supabase server-side, authenticate e authorize reais do ERP.
 * DRE/comparativos leem lançamentos confirmados existentes.
 * Balanço lê partidas dobradas confirmadas; sem saldo de abertura, não inventa saldo.
 */
const express = require('express');

module.exports = function createEdrasContabilidadeRouter({ supabase, authenticate, authorize }) {
  if (!supabase || typeof authenticate !== 'function' || typeof authorize !== 'function') {
    throw new Error('Supabase, authenticate e authorize são obrigatórios.');
  }
  const router = express.Router();
  router.use(authenticate);

  const unitId = req => Number(req.user && req.user.unidade_id);
  // Multinegócio (fase 1): a empresa vem do funcionário da sessão.
  const empresaId = req => Number(req.user && req.user.empresa_id) || 1;
  const userId = req => String((req.user && (req.user.id ?? req.user.matricula)) ?? '');
  const fail = (res, msg, status=400) => res.status(status).json({ sucesso:false, erro:msg });
  const can = (moduleName, action='consultar') => authorize(moduleName, action);
  const validUnit = req => Number.isSafeInteger(unitId(req)) && unitId(req) > 0;
  const validMonth = s => /^\d{4}-\d{2}$/.test(String(s || ''));
  const monthStart = m => `${m}-01`;
  const shiftMonth = (m, delta) => {
    const [y, mm] = m.split('-').map(Number);
    const d = new Date(Date.UTC(y, mm - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;
  };
  const money = n => Math.round((Number(n) || 0) * 100) / 100;
  const sum = (rows, predicate, field='valor') =>
    money(rows.filter(predicate).reduce((t, r) => t + Number(r[field] || 0), 0));

  async function getLancamentos(uid, inicio, fim, empresa) {
    const { data, error } = await supabase.from('gestao_lancamentos_contabeis')
      .select('id,unidade_id,competencia,tipo,categoria,descricao,valor,status,origem')
      .eq('unidade_id', uid).eq('empresa_id', empresa).eq('status', 'confirmado')
      .gte('competencia', inicio).lt('competencia', fim)
      .order('competencia', { ascending:true });
    if (error) throw new Error('Falha ao consultar lançamentos contábeis: ' + error.message);
    return data || [];
  }

  function totalMes(rows, mes) {
    const r = rows.filter(x => String(x.competencia).slice(0,7) === mes);
    const receitas = sum(r, x => x.tipo === 'receita');
    const despesas = sum(r, x => x.tipo === 'despesa');
    return { mes, receitas, despesas, resultado:money(receitas-despesas), margem_percentual:receitas ? money((receitas-despesas)/receitas*100) : null };
  }

  // GET /dre?mes=AAAA-MM
  router.get('/dre', can('edras'), async (req,res) => {
    try {
      if (!validUnit(req)) return fail(res,'Usuário sem unidade válida.',403);
      const mes = validMonth(req.query.mes) ? req.query.mes : new Date().toISOString().slice(0,7);
      const rows = await getLancamentos(unitId(req), monthStart(mes), monthStart(shiftMonth(mes,1)), empresaId(req));
      const receitas = sum(rows, x => x.tipo === 'receita');
      const despesas = sum(rows, x => x.tipo === 'despesa');
      const porCategoria = {};
      for (const x of rows) {
        if (!['receita','despesa'].includes(x.tipo)) continue;
        const k = `${x.tipo}:${x.categoria || 'Sem categoria'}`;
        porCategoria[k] = money((porCategoria[k] || 0) + Number(x.valor || 0));
      }
      res.json({ sucesso:true, unidade_id:unitId(req), competencia:mes,
        dre:{ receita_bruta:receitas, deducoes:0, receita_liquida:receitas,
          custos_despesas:despesas, resultado_gerencial:money(receitas-despesas),
          margem_percentual:receitas ? money((receitas-despesas)/receitas*100) : null,
          classificacao:'GERENCIAL — não substitui DRE fiscal/contábil; deduções e custos dependem de classificação contábil.' },
        por_categoria:Object.entries(porCategoria).map(([chave,valor])=>({chave,valor})),
        quantidade_lancamentos:rows.length });
    } catch(e) { return fail(res,e.message,500); }
  });

  // GET /comparativos?mes=AAAA-MM — mês anterior, mês selecionado e projeção do seguinte.
  router.get('/comparativos', can('edras'), async (req,res) => {
    try {
      if (!validUnit(req)) return fail(res,'Usuário sem unidade válida.',403);
      const mes = validMonth(req.query.mes) ? req.query.mes : new Date().toISOString().slice(0,7);
      const anterior = shiftMonth(mes,-1), seguinte = shiftMonth(mes,1);
      const rows = await getLancamentos(unitId(req), monthStart(anterior), monthStart(shiftMonth(seguinte,1)), empresaId(req));
      const atual = totalMes(rows,mes), prev = totalMes(rows,anterior);
      // Projeção simples e explicitamente identificada: replica o valor do mês atual.
      // Não é previsão estatística nem orçamento aprovado.
      const proj = { mes:seguinte, receitas:atual.receitas, despesas:atual.despesas,
        resultado:atual.resultado, margem_percentual:atual.margem_percentual,
        metodo:'projeção linear simples: repete o mês atual; não é previsão estatística' };
      const variacao = (a,b) => b === 0 ? null : money((a-b)/Math.abs(b)*100);
      res.json({ sucesso:true, unidade_id:unitId(req),
        comparativo:[prev,atual,proj],
        variacoes:{ receitas_percentual:variacao(atual.receitas,prev.receitas),
          despesas_percentual:variacao(atual.despesas,prev.despesas),
          resultado_percentual:variacao(atual.resultado,prev.resultado) } });
    } catch(e) { return fail(res,e.message,500); }
  });

  // GET /balanco?ate=AAAA-MM — partidas dobradas; exige saldo inicial contabilizado.
  // Multinegócio: gestao_partidas_contabeis/gestao_plano_contas não entraram
  // na sql/22; o isolamento aqui continua só por unidade até a coluna existir.
  router.get('/balanco', can('edras'), async (req,res) => {
    try {
      if (!validUnit(req)) return fail(res,'Usuário sem unidade válida.',403);
      const ate = validMonth(req.query.ate) ? req.query.ate : new Date().toISOString().slice(0,7);
      const fim = monthStart(shiftMonth(ate,1));
      const {data,error} = await supabase.from('gestao_partidas_contabeis')
        .select('conta_id,debito,credito,gestao_plano_contas(codigo,nome,grupo,natureza)')
        .eq('unidade_id',unitId(req)).eq('status','confirmado').lt('competencia',fim);
      if (error) return fail(res,'Falha ao consultar partidas: '+error.message,500);
      const rows=data||[];
      const grupos={ativo:0,passivo:0,patrimonio_liquido:0};
      const contas={};
      for (const p of rows) {
        const c=p.gestao_plano_contas;
        if(!c) continue;
        const saldo=money(Number(p.debito||0)-Number(p.credito||0));
        const normal=c.natureza==='devedora'?saldo:-saldo;
        contas[c.codigo]={codigo:c.codigo,nome:c.nome,grupo:c.grupo,saldo:money((contas[c.codigo]?.saldo||0)+normal)};
      }
      for (const c of Object.values(contas)) if (Object.prototype.hasOwnProperty.call(grupos,c.grupo)) grupos[c.grupo]=money(grupos[c.grupo]+c.saldo);
      const diferenca=money(grupos.ativo-grupos.passivo-grupos.patrimonio_liquido);
      res.json({sucesso:true,unidade_id:unitId(req),data_base:ate,
        balanco:{...grupos,diferenca,esta_equilibrado:Math.abs(diferenca)<0.01,
          contas:Object.values(contas),
          aviso:rows.length?'Conferir saldos de abertura, classificação e conciliação.':'Sem partidas contábeis confirmadas; balanço não disponível.'},
        disponivel:rows.length>0});
    } catch(e) { return fail(res,e.message,500); }
  });

  return router;
};
