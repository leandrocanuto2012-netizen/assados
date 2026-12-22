// Lote 2: apuracao 2027+, NFC-e/NFS-e XML, Simples gTribSN, transmissao A1
// desligada, 18 segmentos. Rode: node testes/fiscal-reforma-lote2.js
const F = require('../fiscal-reforma');
let ok=0; const falhas=[];
const t=(n,c)=>{ if(c) ok++; else falhas.push(n); };
const item={ncm:'22021000',cfop:'5102',csosn:'102',origem:0,categoria_fiscal:'padrao',codigo_servico:'010101'};
for(const seg of F.SEGMENTOS){
  const emp={segmento:seg,regime:'lucro_real',cnae_principal:(F.SEGMENTO_FISCAL[seg].cnaes[0]||'4712-1/00'),normativa_fiscal:'automatica'};
  const ap=F.apurarIbsCbs({competencia:'2027-06',empresa:emp,saidas:[{valor:10000,item}],entradas:[{valor:4000,item}],saldo_anterior_credor:0});
  t(seg+' apuracao 2027 recolhe liquido', ap.recolhe===true && ap.a_recolher>0 && ap.a_recolher===Math.round((ap.debitos.destaque-ap.creditos.destaque)*100)/100);
  t(seg+' apuracao DRE', ap.dre.length===4 && ap.dre[0].valor===ap.a_recolher);
  const calc=F.calcularFiscal({valor:1000,empresa:emp,item,competencia:'2027-06'});
  const nfce=F.xmlNfce({numero:1,serie:1,chave:'1'.repeat(44),emitente:{cnpj:'12345678000199',razao_social:'Teste',ie:'1',cuf:'41',cMun:'4125506'},valor:1000,calculo:calc,empresa:emp,ambiente:2,dataEmissao:'2027-06-01T10:00:00-03:00'});
  t(seg+' NFC-e XML 65 IBSCBS aguardando', nfce.includes('<mod>65</mod>') && nfce.includes('<IBSCBS>') && nfce.includes('AGUARDANDO TRANSMISSAO'));
  const nfse=F.xmlNfseDps({numero:1,emitente:{cnpj:'12345678000199',razao_social:'Teste'},tomador:{nome:'Cliente'},valor:1000,calculo:calc,empresa:emp,ambiente:2,competencia:'2027-06',codigoServico:'010101'});
  t(seg+' NFS-e DPS XML aguardando', nfse.includes('<DPS') && nfse.includes('<infDPS') && nfse.includes('AGUARDANDO TRANSMISSAO'));
}
// saldo credor carrega
const emp={segmento:'geral',regime:'lucro_real',cnae_principal:'4712-1/00'};
const credor=F.apurarIbsCbs({competencia:'2027-06',empresa:emp,saidas:[{valor:1000,item}],entradas:[{valor:5000,item}]});
t('saldo credor final', credor.a_recolher===0 && credor.saldo_credor_final>0);
const teste=F.apurarIbsCbs({competencia:'2026-12',empresa:emp,saidas:[{valor:1000,item}],entradas:[]});
t('2026 teste nao recolhe', teste.teste===true && teste.a_recolher===0 && teste.debitos.destaque===10);
// Simples gTribSN 2027
const empSN={segmento:'geral',regime:'simples_nacional',cnae_principal:'4712-1/00',tp_regime_ibscbs:'1',cativsn:'1234567890'};
const calcSN=F.calcularFiscal({valor:1000,empresa:empSN,item,competencia:'2027-06'});
const g=F.grupoFiscalItemXml(calcSN,empSN);
t('Simples gTribSN', g.includes('<gTribSN>') && g.includes('<gIBSSN>') && g.includes('<gCBSSN>') && g.includes('<cAtivSN>1234567890</cAtivSN>'));
const calcSN26=F.calcularFiscal({valor:1000,empresa:empSN,item,competencia:'2026-12'});
t('Simples 2026 grupo padrao', F.grupoFiscalItemXml(calcSN26,empSN).includes('<IBSCBS>'));
// transmissao desligada sem A1, erro claro, nunca autoriza
const sem=F.estadoTransmissao({ambiente:2,transmissao_ativa:false},{});
t('sem A1 desligada', sem.ativa===false && sem.faltando.some(x=>x.includes('A1')) && sem.mensagem.includes('nada foi autorizado'));
const comEnv=F.estadoTransmissao({ambiente:2,transmissao_ativa:true},{FISCAL_A1_BASE64:'x',FISCAL_A1_SENHA:'y'});
t('A1 via ambiente/cofre', comEnv.certificado_presente===true && comEnv.certificado_origem==='ambiente/cofre');
let lancou=false; try{ F.assinarETransmitir(); }catch(e){ lancou=e.codigo==='transmissao_desligada'; }
t('assinar/transmitir erro claro', lancou);
console.log('Lote2 OK:',ok,'| Falhas:',falhas.length);
if(falhas.length){ console.log(falhas.join('\n')); process.exit(1); }
console.log('LOTE 2 FISCAL: TODOS OS CASOS PASSARAM');
