// Tabela CNAE x reducoes LC 214/2025 (frente MuLeC feita pela MuLeCa 17/12)
const F=require('../fiscal-reforma'); let ok=0,falhas=[];
const t=(n,c)=>c?ok++:falhas.push(n);
const calc=(cat,comp='2027-06')=>F.calcularNova(1000,{segmento:'geral',regime:'lucro_real',cnae_principal:'4712-1/00'},{categoria_fiscal:cat},comp);
// 2027 CBS cheia 10,4% => 104/1000
t('padrao integral',calc('padrao').valores.cbs===104);
t('cesta zero art125',calc('cesta_basica').valores.destaque_total===0&&calc('cesta_basica').base_legal.includes('125'));
t('saude -60 art130',calc('saude').valores.cbs===41.6&&calc('saude').base_legal.includes('130'));
t('educacao -60 art129',calc('educacao').valores.cbs===41.6);
t('medicamentos -60',calc('medicamentos').valores.cbs===41.6);
t('medicamentos_zero 0',calc('medicamentos_zero').valores.destaque_total===0);
t('transporte coletivo isento art157',calc('transporte_coletivo').valores.destaque_total===0&&calc('transporte_coletivo').isento===true);
t('agro -60',calc('agro').valores.cbs===41.6);
t('alimentos anexo VII -60',calc('alimentos').valores.cbs===41.6);
t('profissional -30 art127',calc('profissional_liberal').valores.cbs===72.8);
t('imovel operacao -50 art261',calc('imoveis_operacao').valores.cbs===52);
t('locacao -70 art261',calc('imoveis_locacao').valores.cbs===31.2);
t('imoveis generico padrao transicao+aviso',calc('imoveis').valores.cbs===104&&calc('imoveis').avisos.some(a=>a.includes('confirmar')));
t('financeiro padrao+aviso',calc('financeiro').valores.cbs===104&&calc('financeiro').avisos.some(a=>a.includes('confirmar')));
t('todas categorias tem base legal+fonte oficial',Object.values(F.CATEGORIAS_FISCAIS).every(c=>c.base_legal&&c.fonte.includes('planalto.gov.br')));
t('19 segmentos com CNAE tipico ou geral',F.SEGMENTOS.length===19);
t('CNAE transporte sugere isento',F.categoriaPorCnae('4921-3/01')==='transporte_coletivo');
console.log('CNAE reducoes OK:',ok,'| Falhas:',falhas.length,falhas);
process.exit(falhas.length?1:0);
