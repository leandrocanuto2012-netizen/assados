/* Financeiro: Banco/BACEN/IRPF/Recebíveis/Livro/LGPD (print EDRAS
   22/12/2026). Reaproveita Carteira, Contas, Notas/Contabilidade e
   Conector IA. Arquivo sensível não sobe: só nome + resumo informado,
   com consentimento LGPD por finalidade. Sem dado = sem dados. */
function renderFinanceiroIntegracoes() {
  setTimeout(async () => {
    const el = document.getElementById('fin-int-corpo'); if (!el) return;
    try {
      const d = await apiGET('/api/financeiro/integracoes'); const x = d.integracoes;
      const esc = escaparHtmlIntegracao;
      const moeda = v => v === null || v === undefined ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
      const inp = (id, rot, tipo, val, extra) => `<label style="display:block;font-size:13px;color:#5a6b8c;margin-bottom:8px">${rot}<input id="${id}" type="${tipo}" value="${esc(val == null ? '' : val)}" ${extra || ''} style="width:100%;box-sizing:border-box;border:1px solid #c9d4ee;border-radius:10px;padding:10px 12px;margin-top:4px;font-size:14px"></label>`;
      const sel = (id, rot, ops, val) => `<label style="display:block;font-size:13px;color:#5a6b8c;margin-bottom:8px">${rot}<select id="${id}" style="width:100%;box-sizing:border-box;border:1px solid #c9d4ee;border-radius:10px;padding:10px 12px;margin-top:4px;font-size:14px">${ops.map(o => `<option value="${o[0]}" ${o[0] === val ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></label>`;
      const card = (titulo, corpo) => `<div style="background:#fff;border:1px solid #e3e8f5;border-radius:16px;padding:18px;margin-bottom:14px"><div style="font-weight:800;color:#071b4d;font-size:17px;margin-bottom:8px">${titulo}</div>${corpo}</div>`;
      const btn = (rot, fn) => `<button class="btn btn-sm" style="background:#071b4d;color:#f5d98b;font-weight:800;border:none;border-radius:999px;padding:10px 18px" onclick="${fn}">${rot}</button>`;
      const btn2 = (rot, view) => `<button class="btn btn-secondary btn-sm" onclick="showView('${view}')">${rot}</button>`;
      const sem = '<div style="color:#5a6b8c;font-size:13px;margin-bottom:10px">Sem dados registrados — nada inventado.</div>';
      const grade = corpo => `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px">${corpo}</div>`;
      const c = x.consentimentos || {};
      const tiposLivro = { livro_caixa: 'Livro Caixa Eletrônico (LCDPR/Gerencial)', sped_ecd: 'SPED Contábil (ECD)', sped_efd: 'SPED Fiscal (EFD ICMS/IPI)', livro_iss: 'Livro Eletrônico de Serviços (NFS-e/ISS)' };
      const situacoes = { nao_iniciado: 'Não iniciado', escriturado: 'Escriturado', transmitido: 'Transmitido', sincronizado: 'Sincronizado' };
      const livros = (x.livros || []).map(l => `<tr><td style="padding:8px">${esc(tiposLivro[l.tipo] || l.tipo)}</td><td style="padding:8px">${esc(l.competencia)}</td><td style="padding:8px">${esc(situacoes[l.situacao] || l.situacao)}</td><td style="padding:8px">${esc(l.arquivo_nome || '—')}</td></tr>`).join('');
      el.innerHTML = `
      <div style="background:linear-gradient(135deg,#071b4d,#0b3b8f);border-radius:24px;padding:24px;color:#fff;margin-bottom:16px">
        <div style="font-size:12px;letter-spacing:2px;color:#e8c987">CENTRAL DE INTEGRAÇÕES, BACEN &amp; GOVERNANÇA LGPD</div>
        <div style="font-size:24px;font-weight:900;margin-top:6px">Banco, BACEN/SCR, IRPF Carteira, Recebíveis, Livro &amp; LGPD</div>
        <div style="opacity:.88;font-size:13px;margin-top:6px">${esc(x.empresa.nome)} · ${esc(x.aviso)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">${['1. Conector Banco', '2. BACEN / SCR & Registrato', '3. IRPF & Carteira', '4. Recebíveis', '5. Livro Eletrônico', '6. Termo & Auditoria LGPD', '7. Conector IA & Ferramentas'].map(t => `<span style="background:rgba(255,255,255,.14);border-radius:999px;padding:7px 12px;font-size:12px;font-weight:700">${t}</span>`).join('')}</div>
      </div>
      ${card('1. Conector Banco', `<div style="font-size:13px;color:#5a6b8c;margin-bottom:10px">Cora: <b>${esc(x.banco.cora)}</b> · Asaas: <b>${esc(x.banco.asaas)}</b> · InfinitePay: <b>${esc(x.banco.infinitepay)}</b>. Chaves, saldo e extrato continuam na Carteira LcA — sem duplicar.</div><div style="display:flex;gap:8px;flex-wrap:wrap">${btn2('Abrir Carteira LcA', 'carteira')}${btn2('Tesouraria — Bancos', 'tesouraria-bancos')}${btn2('Conciliação Bancária', 'conciliacao')}</div>`)}
      ${card('2. BACEN / SCR & Registrato', `${x.bacen ? `<div style="font-size:13px;margin-bottom:10px">Competência <b>${esc(x.bacen.competencia)}</b> · Carteira <b>${moeda(x.bacen.carteira_total)}</b> · Vencido <b>${moeda(x.bacen.vencido)}</b> · Prejuízo/restritivo: <b>${x.bacen.prejuizo_restritivo ? 'Sim' : 'Não'}</b>${x.bacen.arquivo_nome ? ' · Arquivo: ' + esc(x.bacen.arquivo_nome) : ''}</div>` : sem}
        ${grade(inp('fi-bacen-comp', 'Competência (AAAA-MM)', 'month', x.bacen && x.bacen.competencia)
          + inp('fi-bacen-carteira', 'Carteira total no SCR (R$)', 'number', x.bacen && x.bacen.carteira_total, 'min="0" step="0.01"')
          + inp('fi-bacen-vencido', 'Valor vencido (R$)', 'number', x.bacen && x.bacen.vencido, 'min="0" step="0.01"')
          + sel('fi-bacen-fonte', 'Fonte', [['registrato', 'Registrato'], ['scr', 'SCR BACEN'], ['manual', 'Manual']], x.bacen && x.bacen.fonte)
          + sel('fi-bacen-prejuizo', 'Prejuízo / restritivo', [['nao', 'Não'], ['sim', 'Sim']], x.bacen && x.bacen.prejuizo_restritivo ? 'sim' : 'nao')
          + inp('fi-bacen-arquivo', 'Nome do arquivo Registrato/SCR (não sobe)', 'text', x.bacen && x.bacen.arquivo_nome))}
        ${btn('Registrar resumo BACEN/SCR', 'finIntSalvarBacen()')}`)}
      ${card('3. IRPF & Carteira', `${x.irpf ? `<div style="font-size:13px;margin-bottom:10px">Ano <b>${esc(x.irpf.ano)}</b> · Patrimônio declarado <b>${moeda(x.irpf.patrimonio_declarado)}</b> · Renda anual <b>${moeda(x.irpf.renda_anual)}</b>${x.irpf.arquivo_nome ? ' · Arquivo: ' + esc(x.irpf.arquivo_nome) : ''}</div>` : sem}
        ${grade(inp('fi-irpf-ano', 'Ano da declaração', 'number', x.irpf && x.irpf.ano, 'min="2000" step="1"')
          + inp('fi-irpf-patrimonio', 'Patrimônio líquido declarado (R$)', 'number', x.irpf && x.irpf.patrimonio_declarado, 'min="0" step="0.01"')
          + inp('fi-irpf-renda', 'Renda anual (R$)', 'number', x.irpf && x.irpf.renda_anual, 'min="0" step="0.01"')
          + inp('fi-irpf-arquivo', 'Nome do arquivo IRPF .DEC/.REC/PDF (não sobe)', 'text', x.irpf && x.irpf.arquivo_nome))}
        ${btn('Registrar resumo IRPF', 'finIntSalvarIrpf()')}`)}
      ${card('4. Recebíveis', `<div style="font-size:13px;margin-bottom:10px">No ERP agora: <b>${x.recebiveis_erp.quantidade}</b> conta(s) a receber em aberto · <b>${moeda(x.recebiveis_erp.total_aberto)}</b> · vencidas: <b>${x.recebiveis_erp.vencidas_quantidade}</b> (${moeda(x.recebiveis_erp.vencidas_total)}). ${x.recebiveis_config ? 'Agenda ' + esc(x.recebiveis_config.registradora.toUpperCase()) + ' ' + esc(x.recebiveis_config.competencia) + ': <b>' + moeda(x.recebiveis_config.agenda_total) + '</b>.' : 'Agenda de registradora sem dados.'}</div>
        ${grade(sel('fi-rec-reg', 'Registradora', [['cerc', 'CERC Recebíveis'], ['cip', 'CIP Recebíveis'], ['outra', 'Outra']], x.recebiveis_config && x.recebiveis_config.registradora)
          + inp('fi-rec-comp', 'Competência (AAAA-MM)', 'month', x.recebiveis_config && x.recebiveis_config.competencia)
          + inp('fi-rec-agenda', 'Agenda total (R$)', 'number', x.recebiveis_config && x.recebiveis_config.agenda_total, 'min="0" step="0.01"')
          + inp('fi-rec-arquivo', 'Nome do arquivo da agenda (não sobe)', 'text', x.recebiveis_config && x.recebiveis_config.arquivo_nome))}
        <div style="display:flex;gap:8px;flex-wrap:wrap">${btn('Registrar agenda de recebíveis', 'finIntSalvarRecebiveis()')}${btn2('Contas a Pagar/Receber', 'contas')}</div>`)}
      ${card('5. Livro Eletrônico', `<div style="font-size:13px;color:#5a6b8c;margin-bottom:10px">Base real do ERP: <b>${x.livro_erp.notas_fiscais}</b> nota(s) fiscal(is) e <b>${x.livro_erp.lancamentos_contabeis}</b> lançamento(s) contábil(is). Situação abaixo é a que você registrar — sem status inventado.</div>
        ${livros ? `<div style="overflow-x:auto;margin-bottom:12px"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th style="text-align:left;padding:8px">Livro / Escrituração</th><th style="text-align:left;padding:8px">Competência</th><th style="text-align:left;padding:8px">Situação</th><th style="text-align:left;padding:8px">Arquivo</th></tr></thead><tbody>${livros}</tbody></table></div>` : sem}
        ${grade(sel('fi-livro-tipo', 'Tipo de livro / obrigação', [['livro_caixa', 'Livro Caixa Eletrônico (LCDPR / Gerencial)'], ['sped_ecd', 'SPED Contábil (ECD - Diário e Razão)'], ['sped_efd', 'SPED Fiscal (EFD ICMS/IPI)'], ['livro_iss', 'Livro Eletrônico de Serviços (NFS-e / ISS)']], 'livro_caixa')
          + inp('fi-livro-comp', 'Competência (AAAA ou AAAA-MM)', 'text', '')
          + sel('fi-livro-situacao', 'Situação', [['nao_iniciado', 'Não iniciado'], ['escriturado', 'Escriturado'], ['transmitido', 'Transmitido'], ['sincronizado', 'Sincronizado']], 'nao_iniciado')
          + inp('fi-livro-arquivo', 'Nome do arquivo .TXT/.XML/.CSV (não sobe)', 'text', ''))}
        <div style="display:flex;gap:8px;flex-wrap:wrap">${btn('Registrar livro eletrônico', 'finIntSalvarLivro()')}${btn2('Notas Fiscais', 'notas-fiscais')}${btn2('Contabilidade SAP', 'gestao-sap')}</div>`)}
      ${card('6. Termo & Auditoria LGPD', `<div style="font-size:13px;color:#5a6b8c;margin-bottom:10px">Consentimento por finalidade, revogável a qualquer momento. Revogar apaga na hora o resumo daquela finalidade. ${c.em ? 'Última decisão: ' + esc(c.por || '') + ' em ' + esc(String(c.em).slice(0, 16).replace('T', ' ')) + '.' : 'Nenhuma decisão registrada ainda.'}</div>
        ${[['fi-lgpd-bacen', 'Autorizo consulta e leitura de SCR BACEN & Open Finance', c.bacen_open_finance], ['fi-lgpd-ecac', 'Autorizo processamento de e-CAC, Livro Eletrônico & IRPF', c.ecac_livro_irpf], ['fi-lgpd-rec', 'Autorizo agenda de recebíveis (CERC/CIP)', c.recebiveis]].map(([id, rot, on]) => `<label style="display:flex;gap:10px;align-items:center;font-size:14px;margin-bottom:10px"><input id="${id}" type="checkbox" ${on ? 'checked' : ''} style="width:20px;height:20px"> ${rot}</label>`).join('')}
        ${btn('Salvar consentimento LGPD', 'finIntSalvarConsentimento()')}
        ${(x.auditoria || []).length ? `<div style="margin-top:14px;font-size:12px;color:#5a6b8c">${x.auditoria.map(a => `<div>${esc(String(a.em || '').slice(0, 16).replace('T', ' '))} · ${esc(a.acao)} · ${esc(a.por || '')}</div>`).join('')}</div>` : ''}`)}
      ${card('7. Conector IA & Ferramentas', `<div style="font-size:13px;color:#5a6b8c;margin-bottom:10px">Chaves, escopos e webhooks continuam no Conector IA existente — sem duplicar.</div>${btn2('Abrir Conector IA', 'conector-ia')}`)}`;
    } catch (e) {
      el.innerHTML = '<div style="background:#fff;border:1px solid #e3e8f5;border-radius:16px;padding:18px">' + escaparHtmlIntegracao(e.message || 'Financeiro indisponível para o seu usuário.') + '</div>';
    }
  }, 0);
  return '<div id="fin-int-corpo" style="max-width:980px;margin:0 auto"><div style="padding:28px;color:#5a6b8c">Abrindo Banco / BACEN / IRPF / Livro / LGPD…</div></div>';
}
async function finIntPost(corpo) {
  const d = await apiPOST('/api/financeiro/integracoes', corpo);
  toast(d.mensagem || d.erro || 'Pronto.');
  if (d.sucesso) showView('financeiro-integracoes');
}
const finIntVal = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
const finIntNum = id => { const v = finIntVal(id); return v === '' ? NaN : Number(v); };
function finIntSalvarConsentimento() { finIntPost({ secao: 'consentimento', bacen_open_finance: document.getElementById('fi-lgpd-bacen').checked, ecac_livro_irpf: document.getElementById('fi-lgpd-ecac').checked, recebiveis: document.getElementById('fi-lgpd-rec').checked }); }
function finIntSalvarBacen() { finIntPost({ secao: 'bacen', competencia: finIntVal('fi-bacen-comp'), carteira_total: finIntNum('fi-bacen-carteira'), vencido: finIntNum('fi-bacen-vencido'), fonte: finIntVal('fi-bacen-fonte'), prejuizo_restritivo: finIntVal('fi-bacen-prejuizo') === 'sim', arquivo_nome: finIntVal('fi-bacen-arquivo') }); }
function finIntSalvarIrpf() { finIntPost({ secao: 'irpf', ano: finIntNum('fi-irpf-ano'), patrimonio_declarado: finIntNum('fi-irpf-patrimonio'), renda_anual: finIntNum('fi-irpf-renda'), arquivo_nome: finIntVal('fi-irpf-arquivo') }); }
function finIntSalvarRecebiveis() { finIntPost({ secao: 'recebiveis', registradora: finIntVal('fi-rec-reg'), competencia: finIntVal('fi-rec-comp'), agenda_total: finIntNum('fi-rec-agenda'), arquivo_nome: finIntVal('fi-rec-arquivo') }); }
function finIntSalvarLivro() { finIntPost({ secao: 'livro', tipo: finIntVal('fi-livro-tipo'), competencia: finIntVal('fi-livro-comp'), situacao: finIntVal('fi-livro-situacao'), arquivo_nome: finIntVal('fi-livro-arquivo') }); }
