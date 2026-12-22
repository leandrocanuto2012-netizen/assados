// Matriz automatizada Reforma Tributaria: 18 segmentos x antiga/nova/
// transicao/XML/troca normativa/periodo anterior. Rode: node testes/fiscal-reforma-matriz.js
const F = require('../fiscal-reforma');
let ok=0, falhas=[];
function t(nome, cond){ if(cond) ok++; else falhas.push(nome); }
const itemBase={ncm:'22021000',cfop:'5102',csosn:'102',origem:0,aliquota_icms:18,aliquota_pis:1.65,aliquota_cofins:7.6};
for(const seg of F.SEGMENTOS){
  const emp={segmento:seg,regime:'simples_nacional',cnae_principal:(F.SEGMENTO_FISCAL[seg].cnaes[0]||'4712-1/00'),normativa_fiscal:'automatica'};
  const anterior=F.calcularFiscal({valor:1000,empresa:emp,item:itemBase,competencia:'2025-06'});
  t(seg+' anterior=antiga', anterior.normativa_efetiva==='antiga' && anterior.vigente.valor_imposto===60);
  const trans=F.calcularFiscal({valor:1000,empresa:emp,item:itemBase,competencia:'2026-12'});
  t(seg+' 2026=transicao lado a lado', trans.normativa_efetiva==='transicao' && trans.lado_a_lado && trans.antiga.valor_imposto===60 && trans.nova.valores.destaque_total!==null && trans.nova.valor_recolher===0 && trans.nova.teste===true);
  const xml=F.grupoIbsCbsXml(trans.nova);
  t(seg+' XML IBSCBS', xml.includes('<IBSCBS>') && xml.includes('<gIBSCBS>') && xml.includes('<vCBS>'));
  const tot=F.totaisIbsCbsXml([trans.nova]);
  t(seg+' XML IBSCBSTot', tot.includes('<IBSCBSTot>'));
  const nova=F.calcularFiscal({valor:1000,empresa:emp,item:itemBase,competencia:'2027-06'});
  t(seg+' 2027=nova recolhe sem pis/cofins', nova.normativa_efetiva==='nova' && nova.nova.recolhe===true && nova.antiga.pis_cofins_vigente===false);
  const forcadaAntiga=F.calcularFiscal({valor:1000,empresa:{...emp,normativa_fiscal:'antiga'},item:itemBase,competencia:'2027-06'});
  t(seg+' troca manual antiga', forcadaAntiga.normativa_efetiva==='antiga' && forcadaAntiga.vigente.valor_imposto===60);
  const forcadaNova=F.calcularFiscal({valor:1000,empresa:{...emp,normativa_fiscal:'nova'},item:itemBase,competencia:'2025-06'});
  t(seg+' troca manual nova', forcadaNova.normativa_efetiva==='nova');
  // periodo anterior intacto: recalcular 2025 depois nao muda
  const deNovo=F.calcularFiscal({valor:1000,empresa:emp,item:itemBase,competencia:'2025-06'});
  t(seg+' anterior intacto', JSON.stringify(deNovo.antiga)===JSON.stringify(anterior.antiga));
  t(seg+' categoria resolvida', !!trans.nova.categoria_fiscal && !!trans.nova.categoria_origem);
}
// reducoes e padrao 2026 integral
const integral=F.calcularNova(1000,{segmento:'geral',regime:'lucro_real',cnae_principal:'4712-1/00'},{categoria_fiscal:'padrao'},'2026-12');
t('2026 integral CBS 9 IBS 1', integral.valores.cbs===9 && integral.valores.ibs===1 && integral.aliquotas.ibs_mun===0);
const cesta=F.calcularNova(1000,{segmento:'mercearia',regime:'simples_nacional',cnae_principal:'4712-1/00'},{categoria_fiscal:'cesta_basica'},'2026-12');
t('cesta basica zero + confirmar', cesta.valores.destaque_total===0 && cesta.avisos.some(a=>a.includes('confirmar com contador')));
const saude=F.calcularNova(1000,{segmento:'hospital',regime:'lucro_presumido',cnae_principal:'8610-1/01'},itemBase,'2026-12');
t('saude sugerida via CNAE nao aplicada sem item', saude.categoria_fiscal==='padrao' && saude.categoria_sugerida==='saude' && saude.valores.cbs===9);
const saudeItem=F.calcularNova(1000,{segmento:'hospital',regime:'lucro_presumido',cnae_principal:'8610-1/01'},{...itemBase,categoria_fiscal:'saude'},'2026-12');
t('saude reducao 60 com categoria do item', saudeItem.categoria_fiscal==='saude' && saudeItem.valores.cbs===3.6);
const mercSemItem=F.calcularNova(1000,{segmento:'mercearia',regime:'lucro_presumido',cnae_principal:'4712-1/00'},itemBase,'2027-06');
t('mercearia sem item nao zera (sugestao cesta)', mercSemItem.valores.destaque_total===105 && mercSemItem.categoria_sugerida==='cesta_basica');
const anteriorNova=F.calcularNova(1000,{segmento:'geral',regime:'lucro_presumido',cnae_principal:'4712-1/00'},{categoria_fiscal:'padrao'},'2025-06');
t('2025 sem destaque IBS/CBS', anteriorNova.valores.destaque_total===0 && anteriorNova.teste===false);
for(const r of [-50,'abc',150]){const c=F.calcularNova(1000,{segmento:'geral',regime:'lucro_presumido',cnae_principal:'4712-1/00'},{categoria_fiscal:'padrao',reducao_ibscbs:r},'2027-06');t('reducao invalida '+r+' ignorada',c.valores.destaque_total===105 && c.avisos.some(a=>a.includes('inválida')));}
t('pendencias formatos invalidos', F.pendenciasClassificacao({ncm:'123',cfop:'51',cst:'x',origem:99,categoria_fiscal:'inventada',cclasstrib:'abc',cest:'1',codigo_servico:'x'}).length===8);
const semCnae=F.calcularNova(1000,{segmento:'geral',regime:'simples_nacional'},itemBase,'2026-12');
t('sem CNAE avisa contador', semCnae.avisos.some(a=>a.includes('CNAE')));
t('mascara CNAE', F.mascaraCnae('4712100')==='4712-1/00' && F.cnaeValido('4712-1/00'));
t('pendencias item vazio', F.pendenciasClassificacao({}).length===5);
t('pendencias item completo', F.pendenciasClassificacao({...itemBase,categoria_fiscal:'padrao'}).length===0);
console.log('Segmentos:',F.SEGMENTOS.length,'| OK:',ok,'| Falhas:',falhas.length);
if(falhas.length){ console.log(falhas.join('\n')); process.exit(1); }
console.log('MATRIZ FISCAL 18 SEGMENTOS: TODOS OS CASOS PASSARAM');
