'use strict';
/* Integracoes fiscais/transporte: assinatura A1, cliente SEFAZ mock,
   MDF-e/DAMDFE, CIOT e transportadora mock, estado honesto.
   Sem transmitir documento real. Executar:
   node --test testes/integracoes-fiscais-unit.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const I = require('../integracoes-fiscais');

function certificadoTeste() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a1-int-'));
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${dir}/k.pem -out ${dir}/c.pem -days 365 -nodes -subj "/CN=EMPRESA TESTE:11222333000181" 2>/dev/null`);
  execSync(`openssl pkcs12 -export -out ${dir}/cert.pfx -inkey ${dir}/k.pem -in ${dir}/c.pem -passout pass:senha-teste-int 2>/dev/null`);
  return fs.readFileSync(`${dir}/cert.pfx`).toString('base64');
}
const B64 = certificadoTeste();
const SENHA = 'senha-teste-int';
const CFG = { uf: 'PR', cuf: '41', cnpj: '11222333000181', ie: '123456', ambiente: 2, serie: 1, integracoes: { sefaz_endpoints: {}, ciot: {}, transportadoras: [], testes: {} } };

test('canonicalizacao C14N nao repete namespace e ordena atributos', () => {
  const canon = I.canonicalizarXml('<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe123"><ide><cUF>41</cUF></ide></infNFe></NFe>');
  assert.equal(canon, '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe123" versao="4.00"><ide><cUF>41</cUF></ide></infNFe></NFe>');
});

test('assinatura XMLDSig A1 valida com a chave publica do certificado', () => {
  const xml = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe123"><ide><cUF>41</cUF></ide></infNFe></NFe>';
  const assinado = I.assinarXml(xml, { certificadoBase64: B64, senha: SENHA });
  assert.ok(assinado.includes('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">'));
  assert.ok(!assinado.includes(SENHA));
  const pem = I.extrairPemA1(B64, SENHA);
  const si = assinado.match(/<SignedInfo>[\s\S]*?<\/SignedInfo>/)[0]
    .replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">');
  const sig = assinado.match(/<SignatureValue>([^<]+)<\/SignatureValue>/)[1];
  const verificador = crypto.createVerify('RSA-SHA1');
  verificador.update(I.canonicalizarXml(si), 'utf8');
  assert.equal(verificador.verify(pem.certPem, sig, 'base64'), true);
  assert.throws(() => I.assinarXml(xml, { certificadoBase64: B64, senha: 'errada' }), /nao abriu/);
});

test('cliente SEFAZ mock: autorizar, consultar, cancelar, inutilizar, status', async () => {
  const chamadas = [];
  const transporte = async ({ url, corpo }) => {
    chamadas.push({ url, corpo });
    if (corpo.includes('consStatServ')) return { status: 200, corpo: '<retConsStatServ><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo></retConsStatServ>' };
    if (corpo.includes('inutNFe')) return { status: 200, corpo: '<retInutNFe><infInut><cStat>102</cStat><xMotivo>Inutilizacao homologada</xMotivo><nProt>1410001</nProt></infInut></retInutNFe>' };
    if (corpo.includes('evCancNFe')) return { status: 200, corpo: '<retEnvEvento><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>1410002</nProt></infEvento></retEvento></retEnvEvento>' };
    if (corpo.includes('consSitNFe')) return { status: 200, corpo: '<retConsSitNFe><cStat>100</cStat><xMotivo>Autorizado</xMotivo><protNFe><infProt><cStat>100</cStat><xMotivo>Autorizado</xMotivo><nProt>1410003</nProt></infProt></protNFe></retConsSitNFe>' };
    return { status: 200, corpo: '<retEnviNFe><cStat>104</cStat><protNFe><infProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><nProt>1410004</nProt></infProt></protNFe></retEnviNFe>' };
  };
  const cliente = I.criarClienteSefaz({ cfg: CFG, certificadoBase64: B64, senha: SENHA, transporte });
  const xml = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe123"><ide><cUF>41</cUF></ide></infNFe></NFe>';
  const aut = await cliente.autorizarNfe(xml);
  assert.equal(aut.retorno.situacao, 'autorizado');
  assert.equal(aut.retorno.nProt, '1410004');
  assert.ok(aut.xml_assinado.includes('<Signature'));
  assert.ok(chamadas[0].url.includes('homologacao.nfe.sefa.pr.gov.br'));
  assert.ok(chamadas[0].corpo.includes('enviNFe') && chamadas[0].corpo.includes('<indSinc>1</indSinc>'));
  const cons = await cliente.consultarNfe('4'.repeat(44));
  assert.equal(cons.retorno.situacao, 'autorizado');
  const canc = await cliente.cancelarNfe({ chave: '4'.repeat(44), cnpj: CFG.cnpj, justificativa: 'cancelamento de teste mock', protocolo: '1410004', dhEvento: '2026-12-23T17:00:00-03:00' });
  assert.equal(canc.retorno.situacao, 'cancelado_ou_evento_registrado');
  const inut = await cliente.inutilizarNfe({ ano: 2026, modelo: 55, serie: 1, numeroInicial: 10, numeroFinal: 12, justificativa: 'inutilizacao de teste mock' });
  assert.equal(inut.retorno.situacao, 'inutilizado');
  const status = await cliente.testarComunicacao();
  assert.equal(status.ok, true);
});

test('CT-e e MDF-e mock: autorizar, encerrar, DAMDFE ABNT com selo/data', async () => {
  const transporte = async ({ corpo }) => {
    if (corpo.includes('evEncMDFe')) return { status: 200, corpo: '<retEvento><infEvento><cStat>135</cStat><xMotivo>Encerramento registrado</xMotivo><nProt>999</nProt></infEvento></retEvento>' };
    return { status: 200, corpo: '<ret><protCTe><infProt><cStat>100</cStat><xMotivo>Autorizado</xMotivo><nProt>888</nProt></infProt></protCTe></ret>' };
  };
  const cliente = I.criarClienteSefaz({ cfg: CFG, certificadoBase64: B64, senha: SENHA, transporte });
  const cte = await cliente.autorizarCte('<CTe xmlns="http://www.portalfiscal.inf.br/cte"><infCte versao="4.00" Id="CTe123"><ide><cUF>41</cUF></ide></infCte></CTe>');
  assert.equal(cte.retorno.situacao, 'autorizado');
  const chave = I.montarChave({ cuf: '41', cnpj: CFG.cnpj, modelo: 58, serie: 1, numero: 7, tpEmis: 1, cNF: '12345678', aamm: '2612' });
  assert.equal(chave.length, 44);
  assert.equal(chave.slice(20, 22), '58');
  const dados = {
    numero: 7, serie: 1, chave, cMDF: '12345678', ambiente: 2, dhEmi: '2026-12-23T17:00:00-03:00',
    emitente: { razao_social: 'Empresa Teste', cnpj: CFG.cnpj, ie: '123', cuf: '41', cMun: '4106902', cidade: 'Curitiba', uf: 'PR', endereco: 'Rua Teste, 1' },
    uf_inicio: 'PR', uf_fim: 'SP', veiculo: { placa: 'ABC1D23', tara_kg: 5000, capacidade_kg: 10000, uf: 'PR' },
    condutor: { nome: 'Condutor Teste', cpf: '12345678901' },
    documentos: [{ chave_cte: '4'.repeat(44) }], valor_total_carga: 1000, peso_total_kg: 500
  };
  const xml = I.xmlMdfe(dados);
  assert.ok(xml.includes('<infMDFe versao="3.00" Id="MDFe' + chave + '">'));
  assert.ok(xml.includes('<placa>ABC1D23</placa>'));
  const mdfe = await cliente.autorizarMdfe(xml);
  assert.equal(mdfe.retorno.situacao, 'autorizado');
  const enc = await cliente.eventoMdfe({ tpEvento: '110112', chave, cnpj: CFG.cnpj, protocolo: '888', dhEvento: '2026-12-23T18:00:00-03:00', municipioEncerramento: '3550308' });
  assert.equal(enc.retorno.situacao, 'cancelado_ou_evento_registrado');
  const damdfe = I.damdfeHtml(Object.assign({}, dados, { protocolo: '888', status: 'autorizada', data: '2026-12-23' }));
  for (const trecho of ['DAMDFE', 'LcA-ERP', '2026-12-23', 'margin:3cm 2cm 2cm 3cm', chave]) assert.ok(damdfe.includes(trecho), trecho);
});

test('CIOT e transportadora: pendente sem credencial, mock com credencial', async () => {
  const semCfg = I.criarClienteCiot({});
  assert.equal(semCfg.pronto(), false);
  assert.equal((await semCfg.gerar({})).pendente, true);
  const chamadas = [];
  const transporte = async (req) => { chamadas.push(req); return { status: 200, corpo: JSON.stringify({ ciot: '123456789012', status: 'gerado', preco: 250 }) }; };
  const ciot = I.criarClienteCiot({ endpoint_base: 'https://pef.exemplo.com.br', token: 'segredo-teste' }, transporte);
  const gerado = await ciot.gerar({ valor_frete: 1000 });
  assert.equal(gerado.ok, true);
  assert.equal(gerado.dados.ciot, '123456789012');
  assert.equal(chamadas[0].cabecalhos.Authorization, 'Bearer segredo-teste');
  const transp = I.criarClienteTransportadora({ endpoint_base: 'https://api.transportadora.exemplo.com.br', token: 'tok' }, transporte);
  assert.equal((await transp.cotacao({ peso_kg: 10 })).ok, true);
  assert.equal((await transp.rastreio('ABC123')).ok, true);
  assert.equal((await transp.etiqueta({ pedido: 1 })).ok, true);
  assert.throws(() => I.validarUrlPublicaHttps('http://localhost:8080/x'), /recusada/);
  assert.throws(() => I.validarUrlPublicaHttps('https://192.168.0.1/x'), /recusada/);
});

test('estado honesto: efetivo so apos teste com resposta real', () => {
  assert.equal(I.estadoIntegracao({ preenchido: false }).status, 'aguardando_preenchimento');
  assert.equal(I.estadoIntegracao({ preenchido: true }).status, 'aguardando_teste');
  assert.equal(I.estadoIntegracao({ preenchido: true, teste: { ok: false } }).efetivo, false);
  assert.equal(I.estadoIntegracao({ preenchido: true, teste: { ok: true, em: '2026-12-23' } }).efetivo, true);
  const rejeitado = I.parseRetornoSefaz('<ret><cStat>225</cStat><xMotivo>Rejeicao: falha no schema</xMotivo></ret>');
  assert.equal(rejeitado.situacao, 'rejeitado');
});
