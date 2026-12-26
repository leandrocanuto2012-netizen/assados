'use strict';
// Gestao Inteligente (padrao de mercado, sem copiar marca — Leandro 26/12):
// curva ABC produtos/clientes, giro/cobertura, parados/ruptura, sugestao de
// compra por demanda real, regua de cobranca por faixa de atraso, exportacao
// CSV e alcada de aprovacao (desconto/compra/pagamento) com fila de decisao.
// Tudo calculado dos dados reais da propria empresa; sem venda/conta no
// periodo, devolve vazio declarado — nenhum numero inventado.
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const num = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
function dataDe(v) { const d = new Date(v || ''); return Number.isNaN(d.getTime()) ? null : d; }
function classeABC(acumuladoAntes, total) {
  if (!total) return 'C';
  const p = acumuladoAntes / total;
  return p < 0.80 ? 'A' : (p < 0.95 ? 'B' : 'C');
}
function podeVer(req) {
  const u = req.usuario || {};
  const role = String(u.role || u.perfil || '').toLowerCase();
  return u.master === true || ['admin','adm','administrador','gerente','financeiro'].includes(role)
    || role.startsWith('gerente') || Number(u.nivel || 0) >= 4;
}
function resumo(ctx, req, q) {
  const DB = ctx.obterDB();
  const dias = Math.min(365, Math.max(7, parseInt(q.dias, 10) || 90));
  const lead = Math.min(90, Math.max(1, parseInt(q.lead_dias, 10) || 7));
  const coberturaAlvo = Math.min(180, Math.max(7, parseInt(q.cobertura_dias, 10) || 30));
  const fim = new Date(); const ini = new Date(fim.getTime() - dias * 864e5);
  const vendas = ctx.daEmpresa(req, DB.vendas || []).filter(v => {
    const d = dataDe(v.data || v.criado_em || v.created_at);
    return d && d >= ini && d <= fim && !/cancel/i.test(String(v.status || ''));
  });
  const produtos = ctx.daEmpresa(req, DB.produtos || []).filter(p => !p.arquivado && String(p.status || 'ATIVO').toUpperCase() !== 'INATIVO');
  const estoquePorProduto = {};
  for (const e of ctx.daEmpresa(req, DB.estoque || [])) {
    const k = String(e.produto_id);
    estoquePorProduto[k] = r2((estoquePorProduto[k] || 0) + num(e.qty ?? e.quantidade ?? e.saldo));
  }
  // Vendas do segmento (colecoes proprias) entram como venda real, sem
  // duplicar: prefere pedidos_*; so usa vendas_* se nao houver pedidos.
  try {
    if (ctx.segmentoEmpresa && ctx.lerSegmentoNovo) {
      const seg = ctx.segmentoEmpresa(ctx.empresaIdDe(req));
      const dados = seg ? ctx.lerSegmentoNovo(seg, ctx.empresaIdDe(req)) : {};
      const colecoes = Object.keys(dados || {});
      const pedidos = colecoes.filter(c => c.startsWith('pedidos_'));
      const usar = pedidos.length ? pedidos : colecoes.filter(c => c.startsWith('vendas_'));
      for (const c of usar) for (const r of (dados[c] || [])) {
        const total = num(r.valor_total ?? r.total);
        const d = dataDe(r.data || r.entregue_em || r.recebido_em || r.criado_em || r.created_at);
        if (!(total > 0) || !d || d < ini || d > fim) continue;
        if (/cancel/i.test(String(r.etapa || r.status || ''))) continue;
        vendas.push({ data: d.toISOString(), cliente_nome: r.cliente || r.cliente_nome || 'Cliente do segmento', total,
          itens: [{ produto_id: r.item_id || r.produto_id || r.item || c, produto_nome: r.item || r.produto || r.descricao || 'Venda do segmento',
            qty: num(r.quantidade) || 1, total }] });
      }
    }
  } catch (e) { /* segmento sem leitura: resumo segue com vendas do nucleo */ }
  const porProduto = {}; const porCliente = {};
  let receitaItens = 0;
  for (const v of vendas) {
    const cli = String(v.cliente_nome || v.cliente || 'Balcão');
    porCliente[cli] = porCliente[cli] || { cliente: cli, vendas: 0, receita: 0 };
    porCliente[cli].vendas++; porCliente[cli].receita = r2(porCliente[cli].receita + num(v.total));
    for (const i of (Array.isArray(v.itens) ? v.itens : [])) {
      const id = String(i.produto_id ?? i.product_id ?? i.id ?? i.produto_nome ?? i.nome ?? 'Item');
      const qtd = num(i.qty ?? i.qtd ?? i.quantidade ?? 1) || 1;
      const rec = num(i.total) || r2(qtd * num(i.preco ?? i.preco_unitario));
      porProduto[id] = porProduto[id] || { produto_id: id, nome: String(i.produto_nome ?? i.nome ?? 'Item'), quantidade: 0, receita: 0 };
      porProduto[id].quantidade = r2(porProduto[id].quantidade + qtd);
      porProduto[id].receita = r2(porProduto[id].receita + rec);
      receitaItens = r2(receitaItens + rec);
    }
  }
  let acc = 0;
  const abcProdutos = Object.values(porProduto).sort((a, b) => b.receita - a.receita).map(p => {
    const prod = produtos.find(x => String(x.id) === p.produto_id) || {};
    const custo = num(prod.custo);
    const estoque = estoquePorProduto[p.produto_id] ?? num(prod.estoque ?? prod.quantidade);
    const demandaDia = p.quantidade / dias;
    const linha = { ...p, classe: classeABC(acc, receitaItens),
      participacao_pct: receitaItens ? r2(p.receita / receitaItens * 100) : 0,
      margem_pct: (custo > 0 && p.receita > 0) ? r2((p.receita - custo * p.quantidade) / p.receita * 100) : null,
      estoque_atual: estoque,
      giro_periodo: estoque > 0 ? r2(p.quantidade / estoque) : null,
      cobertura_dias: demandaDia > 0 ? r2(estoque / demandaDia) : null,
      demanda_diaria: r2(demandaDia * 1000) / 1000,
      ponto_ressuprimento: Math.ceil(demandaDia * lead),
      sugestao_compra: Math.max(0, Math.ceil(demandaDia * coberturaAlvo - estoque)) };
    acc = r2(acc + p.receita); return linha;
  });
  const receitaClientes = Object.values(porCliente).reduce((s, c) => s + c.receita, 0);
  acc = 0;
  const abcClientes = Object.values(porCliente).sort((a, b) => b.receita - a.receita).map(c => {
    const linha = { ...c, classe: classeABC(acc, receitaClientes),
      participacao_pct: receitaClientes ? r2(c.receita / receitaClientes * 100) : 0,
      ticket_medio: c.vendas ? r2(c.receita / c.vendas) : 0 };
    acc = r2(acc + c.receita); return linha;
  });
  const vendidos = new Set(Object.keys(porProduto));
  const parados = produtos.filter(p => !vendidos.has(String(p.id)))
    .map(p => ({ produto_id: String(p.id), nome: p.nome, estoque_atual: estoquePorProduto[String(p.id)] ?? num(p.estoque ?? p.quantidade),
      valor_parado_custo: r2((estoquePorProduto[String(p.id)] ?? num(p.estoque ?? p.quantidade)) * num(p.custo)) }))
    .filter(p => p.estoque_atual > 0).sort((a, b) => b.valor_parado_custo - a.valor_parado_custo);
  const ruptura = abcProdutos.filter(p => p.cobertura_dias !== null && p.cobertura_dias < lead)
    .map(p => ({ produto_id: p.produto_id, nome: p.nome, estoque_atual: p.estoque_atual, cobertura_dias: p.cobertura_dias, sugestao_compra: p.sugestao_compra }));
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const faixas = [['1-7',1,7],['8-15',8,15],['16-30',16,30],['31-60',31,60],['61+',61,1e9]];
  function regua(tipo) {
    const abertas = ctx.daEmpresa(req, DB.contas || []).filter(c =>
      String(c.tipo || '').toUpperCase() === tipo && String(c.status || 'ABERTO').toUpperCase() === 'ABERTO');
    const vencidas = abertas.map(c => ({ ...c, atraso: Math.floor((hoje - (dataDe(c.vencimento) || hoje)) / 864e5) }))
      .filter(c => c.atraso > 0);
    const totalAberto = r2(abertas.reduce((s, c) => s + num(c.valor), 0));
    const totalVencido = r2(vencidas.reduce((s, c) => s + num(c.valor), 0));
    return { total_aberto: totalAberto, total_vencido: totalVencido,
      vencido_pct: totalAberto ? r2(totalVencido / totalAberto * 100) : 0,
      faixas: faixas.map(([rotulo, a, b]) => { const l = vencidas.filter(c => c.atraso >= a && c.atraso <= b);
        return { faixa: rotulo, quantidade: l.length, valor: r2(l.reduce((s, c) => s + num(c.valor), 0)) }; }),
      proximos_7_dias: r2(abertas.filter(c => { const d = dataDe(c.vencimento); return d && d >= hoje && (d - hoje) / 864e5 <= 7; })
        .reduce((s, c) => s + num(c.valor), 0)),
      maiores_vencidas: vencidas.sort((a, b) => num(b.valor) - num(a.valor)).slice(0, 10)
        .map(c => ({ id: c.id, descricao: c.descricao || c.cliente_nome || c.fornecedor || '', vencimento: c.vencimento, atraso_dias: c.atraso, valor: r2(num(c.valor)) })) };
  }
  return { sucesso: true, parametros: { dias, lead_dias: lead, cobertura_alvo_dias: coberturaAlvo,
      periodo: { de: ini.toISOString().slice(0,10), ate: fim.toISOString().slice(0,10) },
      criterio_abc: 'A até 80% da receita acumulada, B até 95%, C restante' },
    vendas_periodo: vendas.length, receita_itens: receitaItens,
    abc_produtos: abcProdutos, abc_clientes: abcClientes,
    parados, ruptura, sugestao_compra: abcProdutos.filter(p => p.sugestao_compra > 0),
    regua_cobranca: regua('RECEBER'), contas_pagar: regua('PAGAR'),
    aviso: vendas.length ? null : 'Sem vendas no período: ABC/giro/sugestão vazios de verdade, nada estimado.' };
}
function csv(linhas) {
  const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return linhas.map(l => l.map(esc).join(';')).join('\r\n') + '\r\n';
}
function registrarGestaoInteligente(app, ctx) {
  const guarda = (req, res) => { if (!podeVer(req)) { res.status(403).json({ sucesso:false, erro:'Gestão Inteligente é para administrador, gerente e financeiro.' }); return false; } return true; };
  app.get('/api/v2/gestao/resumo', (req, res) => { if (guarda(req,res)) res.json(resumo(ctx, req, req.query || {})); });
  app.get('/api/v2/gestao/exportar.csv', (req, res) => {
    if (!guarda(req,res)) return;
    const r = resumo(ctx, req, req.query || {}); const tipo = String(req.query.tipo || 'abc-produtos');
    let linhas;
    if (tipo === 'sugestao-compra') linhas = [['produto_id','nome','classe','estoque_atual','demanda_diaria','ponto_ressuprimento','sugestao_compra'],
      ...r.sugestao_compra.map(p => [p.produto_id,p.nome,p.classe,p.estoque_atual,p.demanda_diaria,p.ponto_ressuprimento,p.sugestao_compra])];
    else if (tipo === 'regua-cobranca') linhas = [['faixa_atraso_dias','quantidade','valor'],
      ...r.regua_cobranca.faixas.map(f => [f.faixa,f.quantidade,f.valor])];
    else if (tipo === 'abc-clientes') linhas = [['cliente','classe','vendas','receita','participacao_pct','ticket_medio'],
      ...r.abc_clientes.map(c => [c.cliente,c.classe,c.vendas,c.receita,c.participacao_pct,c.ticket_medio])];
    else linhas = [['produto_id','nome','classe','quantidade','receita','participacao_pct','margem_pct','estoque_atual','giro_periodo','cobertura_dias'],
      ...r.abc_produtos.map(p => [p.produto_id,p.nome,p.classe,p.quantidade,p.receita,p.participacao_pct,p.margem_pct ?? '',p.estoque_atual,p.giro_periodo ?? '',p.cobertura_dias ?? ''])];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gestao-' + tipo + '.csv"');
    res.send('\ufeff' + csv(linhas));
  });
  // Alcada: limites configurados pelo ADM; pedido acima vira fila de aprovacao.
  const CHAVE = 'gestao_alcada_aprovacoes';
  const ler = req => { try { return ctx.lerConfigEmpresa(CHAVE, ctx.empresaIdDe(req)) || {}; } catch(e) { return {}; } };
  const salvar = (req, v) => ctx.salvarConfigEmpresa(CHAVE, v, ctx.empresaIdDe(req));
  app.get('/api/v2/gestao/alcada', (req, res) => { if (!guarda(req,res)) return;
    const e = ler(req); res.json({ sucesso:true, limites: e.limites || null, aprovacoes: e.aprovacoes || [] }); });
  app.post('/api/v2/gestao/alcada/configurar', (req, res) => {
    const u = req.usuario || {}; const role = String(u.role || '').toLowerCase();
    if (!(u.master || ['admin','adm','administrador'].includes(role))) return res.status(403).json({ sucesso:false, erro:'Só o administrador configura a alçada.' });
    if (ctx.exigirSenhaAdm && !ctx.exigirSenhaAdm(req, res)) return;
    const b = req.body || {};
    const limites = { desconto_percentual_max: num(b.desconto_percentual_max), compra_valor_max: num(b.compra_valor_max), pagamento_valor_max: num(b.pagamento_valor_max) };
    if (Object.values(limites).some(v => v < 0)) return res.status(400).json({ sucesso:false, erro:'Limite não pode ser negativo.' });
    const e = ler(req); e.limites = limites; salvar(req, e);
    res.json({ sucesso:true, limites });
  });
  app.post('/api/v2/gestao/alcada/solicitar', (req, res) => {
    if (!req.usuario) return res.status(401).json({ sucesso:false, erro:'Sessão obrigatória.' });
    const b = req.body || {}; const tipo = String(b.tipo || '');
    if (!['desconto','compra','pagamento'].includes(tipo)) return res.status(400).json({ sucesso:false, erro:'Tipo deve ser desconto, compra ou pagamento.' });
    const valor = num(b.valor); const pct = num(b.desconto_percentual);
    if (tipo === 'desconto' ? pct <= 0 : valor <= 0) return res.status(400).json({ sucesso:false, erro:'Informe valor/percentual maior que zero.' });
    const e = ler(req); const lim = e.limites || null;
    if (!lim) return res.json({ sucesso:true, exige_aprovacao:false, motivo:'Alçada ainda não configurada pelo administrador.' });
    const teto = tipo === 'desconto' ? lim.desconto_percentual_max : (tipo === 'compra' ? lim.compra_valor_max : lim.pagamento_valor_max);
    const pedido = tipo === 'desconto' ? pct : valor;
    if (!(teto > 0) || pedido <= teto) return res.json({ sucesso:true, exige_aprovacao:false, teto });
    e.aprovacoes = e.aprovacoes || [];
    const ap = { id: 'AP-' + Date.now().toString(36).toUpperCase(), tipo, valor: r2(valor), desconto_percentual: r2(pct),
      descricao: String(b.descricao || '').slice(0,200), solicitante: req.usuario.matricula || req.usuario.nome || '',
      status:'pendente', criado_em: ctx.agora() };
    e.aprovacoes.push(ap); salvar(req, e);
    res.status(201).json({ sucesso:true, exige_aprovacao:true, teto, aprovacao: ap });
  });
  app.post('/api/v2/gestao/alcada/decidir', (req, res) => {
    const u = req.usuario || {}; const role = String(u.role || '').toLowerCase();
    if (!(u.master || ['admin','adm','administrador','gerente'].includes(role) || role.startsWith('gerente')))
      return res.status(403).json({ sucesso:false, erro:'Só administrador/gerente decide aprovação.' });
    if (ctx.exigirSenhaAdm && !ctx.exigirSenhaAdm(req, res)) return;
    const b = req.body || {}; const e = ler(req);
    const ap = (e.aprovacoes || []).find(a => a.id === b.id);
    if (!ap) return res.status(404).json({ sucesso:false, erro:'Aprovação não encontrada.' });
    if (ap.status !== 'pendente') return res.status(400).json({ sucesso:false, erro:'Aprovação já decidida: ' + ap.status + '.' });
    if (!['aprovada','recusada'].includes(String(b.decisao))) return res.status(400).json({ sucesso:false, erro:'Decisão deve ser aprovada ou recusada.' });
    ap.status = b.decisao; ap.decidido_por = u.matricula || u.nome || ''; ap.decidido_em = ctx.agora();
    ap.motivo = String(b.motivo || '').slice(0,200); salvar(req, e);
    res.json({ sucesso:true, aprovacao: ap });
  });
}
module.exports = { registrarGestaoInteligente, resumo };
