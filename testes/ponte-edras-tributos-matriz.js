'use strict';
/* Matriz espelho ERP -> EDRAS (bloco tributos): ponte x 17 segmentos
   + sem segmento + slug legado mercado + desconhecido + vazio/invalido.
   O 403 sem opt-in e o 401 sem segredo sao da rota no servidor
   (testes/ponte-edras-api.test.js); aqui conferimos as regras puras
   que a rota usa (segredoConfere/estadoPadrao) e o payload.
   Rode: node testes/ponte-edras-tributos-matriz.js */
const ponte = require('../ponte-edras');
const F = require('../fiscal-reforma');
let ok = 0; const falhas = [];
function t(nome, cond) { if (cond) ok++; else falhas.push(nome); }

const CAMPOS = ['normativa', 'competencia', 'regime', 'segmento', 'segmento_publicado',
  'cnae', 'aviso_contador', 'total_antiga_recolher', 'total_nova_recolher',
  'total_nova_destaque', 'total_antiga', 'total_nova',
  'icms', 'iss', 'pis', 'cofins', 'ibs', 'cbs', 'icms_residual', 'iss_residual',
  'antiga', 'nova'];
const itemFiscal = { aliquota_icms: 18, aliquota_pis: 1.65, aliquota_cofins: 7.6 };

function diagnostico(empresa, dadosExtra) {
  return ponte.montarDiagnostico({
    empresa: { id: 99, nome: 'Empresa Fictícia Matriz', ...empresa },
    estado: { autorizado: true, autorizado_em: '2026-12-01T09:00:00.000Z' },
    hojeISO: '2026-12-17',
    agoraISO: '2026-12-17T15:00:00.000Z',
    dados: {
      vendas: [{ data: '2026-12-10', total: 10000, status: 'CONCLUIDA' }],
      contas: [], estoque: [], produtos: [], clientes: [],
      item_fiscal: itemFiscal,
      ...(dadosExtra || {})
    }
  });
}

console.log('segmento | antiga_recolher | nova_destaque | nova_recolher | categoria | aviso');
for (const seg of F.SEGMENTOS) {
  const cnae = F.SEGMENTO_FISCAL[seg].cnaes[0] || '4712-1/00';
  const d = diagnostico({ segmento: seg, regime: 'simples_nacional', cnae_principal: cnae });
  const tr = d.tributos;
  t(seg + ' bloco plano completo', !!tr && CAMPOS.every(c => c in tr));
  t(seg + ' segmento publicado', tr.segmento === seg && tr.segmento_publicado === true);
  t(seg + ' competencia/base', tr.competencia === '2026-12' && tr.base_calculo === 10000 && tr.sem_dados === false);
  t(seg + ' normativa transicao 2026', tr.normativa === 'transicao' && tr.teste === true);
  t(seg + ' antiga recolher estimador simples 6%', tr.total_antiga_recolher === 600 && tr.total_antiga === 600);
  t(seg + ' destaque = ibs+cbs', tr.total_nova_destaque === Math.round((tr.ibs + tr.cbs) * 100) / 100);
  t(seg + ' 2026 teste destaque sem recolher', tr.total_nova_recolher === 0 && tr.total_nova === 0);
  t(seg + ' componentes antiga do item', tr.icms === 1800 && tr.pis === 165 && tr.cofins === 760 && tr.iss === null);
  t(seg + ' residual so 2027+', tr.icms_residual === null && tr.iss_residual === null);
  t(seg + ' aninhado preservado', tr.antiga.valor_imposto === 600
    && tr.nova.valores.destaque_total === tr.total_nova_destaque
    && tr.nova.valor_recolher === tr.total_nova_recolher);
  t(seg + ' cnae espelhado', tr.cnae === cnae);
  // 2027: recolhe o destaque (CBS parametrizada 10,4% c/ reducao da categoria)
  const d27 = diagnostico(
    { segmento: seg, regime: 'simples_nacional', cnae_principal: cnae },
    { competencia_fiscal: '2027-06', base_tributos: 10000 });
  const tr27 = d27.tributos;
  t(seg + ' 2027 nova recolhe destaque', tr27.normativa === 'nova' && tr27.recolhe === true
    && tr27.total_nova_recolher === tr27.total_nova_destaque && tr27.total_nova === tr27.total_nova_destaque);
  t(seg + ' 2027 residual icms presente', tr27.icms_residual === 1800 && tr27.iss_residual === null);
  t(seg + ' 2027 pis/cofins extintos no breakdown', tr27.pis === null && tr27.cofins === null);
  console.log(seg + ' | ' + tr.total_antiga_recolher + ' | ' + tr.total_nova_destaque
    + ' | ' + tr.total_nova_recolher + ' | ' + tr.categoria_fiscal
    + ' | ' + (tr.aviso_contador ? 'sim' : 'nao'));
}

// Sem segmento: espelha igual, fallback padrao + aviso (nunca trava).
const semSeg = diagnostico({ regime: 'simples_nacional' }).tributos;
t('sem segmento espelha', semSeg.segmento === null && semSeg.segmento_publicado === false
  && semSeg.total_antiga_recolher === 600 && semSeg.total_nova_destaque === 100);
t('sem segmento aviso contador', /sem segmento/.test(semSeg.aviso_contador || ''));
t('sem segmento categoria padrao', semSeg.categoria_fiscal === 'padrao');

// Como a rota chama hoje (so id/nome): fallback honesto, sem inventar segmento.
const soIdNome = ponte.montarDiagnostico({
  empresa: { id: 1, nome: 'Empresa Fictícia' },
  estado: { autorizado: true, autorizado_em: null },
  hojeISO: '2026-12-17', agoraISO: '2026-12-17T15:00:00.000Z',
  dados: { vendas: [{ data: '2026-12-10', total: 10000, status: 'CONCLUIDA' }], contas: [], estoque: [], produtos: [], clientes: [] }
}).tributos;
t('rota id/nome fallback honesto', soIdNome.segmento === null && soIdNome.segmento_publicado === false
  && soIdNome.icms === null && soIdNome.total_nova_destaque === 100
  && /sem segmento/.test(soIdNome.aviso_contador || ''));

// Slug legado mercado -> mercearia.
const legado = diagnostico({ segmento: 'mercado', regime: 'simples_nacional', cnae_principal: '4712-1/00' }).tributos;
// Categoria aplicada segue 'padrao': segmento/CNAE só SUGERE (cesta_basica
// em nova.categoria_sugerida); redução só com classificação item/empresa
// (fiscal-reforma resolverCategoria; fiscal-reforma-matriz já trava isso).
t('legado mercado=mercearia', legado.segmento === 'mercearia' && legado.segmento_publicado === true
  && legado.segmento_legado === 'mercado' && legado.categoria_fiscal === 'padrao'
  && legado.nova.categoria_sugerida === 'cesta_basica'
  && legado.nova.categoria_sugestao_origem === 'segmento');

// Segmento desconhecido: espelha com fallback + aviso, sem fingir publicado.
const desc = diagnostico({ segmento: 'xyz_inexistente', regime: 'lucro_presumido' }).tributos;
t('desconhecido fallback', desc.segmento === 'xyz_inexistente' && desc.segmento_publicado === false
  && desc.total_antiga_recolher === 1200 && /não publicado/.test(desc.aviso_contador || ''));

// Vazio: sem vendas -> sem_dados, zeros reais da base zero, nada inventado.
const vazio = ponte.montarDiagnostico({
  empresa: { id: 99, nome: 'Vazia', segmento: 'padaria', regime: 'simples_nacional', cnae_principal: '1091-1/02' },
  estado: { autorizado: true, autorizado_em: null },
  hojeISO: '2026-12-17', agoraISO: '2026-12-17T15:00:00.000Z',
  dados: { vendas: [], contas: [], estoque: [], produtos: [], clientes: [] }
}).tributos;
t('vazio honesto', vazio.sem_dados === true && vazio.base_calculo === 0
  && vazio.total_antiga_recolher === 0 && vazio.total_nova_destaque === 0 && vazio.total_nova_recolher === 0);

// Invalido: base/competencia lixo nao viram NaN nem numero inventado.
const invalido = diagnostico({ segmento: 'geral', regime: 'simples_nacional' },
  { competencia_fiscal: 'lixo', base_tributos: 'abc' }).tributos;
t('invalido cai no mes/base reais', invalido.competencia === '2026-12' && invalido.base_calculo === 10000
  && Number.isFinite(invalido.total_nova_destaque));
const negativo = diagnostico({ segmento: 'geral', regime: 'simples_nacional' },
  { base_tributos: -500 }).tributos;
t('base negativa ignorada', negativo.base_calculo === 10000 && negativo.base_fonte === 'faturamento_mes_atual');

// MEI: destaque != recolher, aviso explicito.
const mei = diagnostico({ segmento: 'mercearia', regime: 'mei', cnae_principal: '4712-1/00' }).tributos;
t('mei aviso destaque x recolher', /MEI/.test(mei.aviso_contador || ''));

// Regras puras do opt-in/segredo que a rota usa (403/401 na rota: api test).
t('sem opt-in estado padrao nao autorizado', ponte.estadoPadrao().autorizado === false);
t('segredo ausente nao confere', ponte.segredoConfere('', 'segredo') === false
  && ponte.segredoConfere(null, 'segredo') === false);
t('segredo exato confere', ponte.segredoConfere('segredo', 'segredo') === true);

console.log('Segmentos:', F.SEGMENTOS.length, '| OK:', ok, '| Falhas:', falhas.length);
if (falhas.length) { console.log(falhas.join('\n')); process.exit(1); }
console.log('MATRIZ ESPELHO TRIBUTOS 17 SEGMENTOS: TODOS OS CASOS PASSARAM');
