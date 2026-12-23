'use strict';
/* LcA-ERP — Integracoes fiscais e de transporte (23/12/2026).
   Cliente SEFAZ NF-e/NFC-e, CT-e e MDF-e com assinatura XMLDSig A1,
   eventos (cancelamento/encerramento), inutilizacao, consulta;
   CIOT ANTT/PEF e conector generico de transportadoras.
   Regras de honestidade (Leandro):
   - A Fazenda/SEFAZ NAO distribui certificado nem documento generico
     de teste. Homologacao usa o certificado A1 REAL da empresa
     credenciada/habilitada na UF; documento de homologacao nao tem
     validade fiscal. Sem certificado/credencial do cliente, nada e
     transmitido e o status fica pendente/aguardando.
   - Fluxo: campo pronto p/ cliente preencher -> TESTAR COMUNICACAO ->
     so apos resposta real a integracao e marcada efetiva/conectada.
   - Segredo nunca volta pela API, nunca vai para log; transporte e
     injetavel para teste mock/local sem transmitir documento real. */
const crypto = require('node:crypto');
const https = require('node:https');

const escXml = (s) => String(s === undefined || s === null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');
const digitos = (s) => String(s || '').replace(/\D/g, '');
const f2 = (n) => Number(n || 0).toFixed(2);

// ---------- Canonicalizacao XML (C14N inclusiva, subconjunto gerado) ----------
// Parser minimo: elementos, atributos, texto, CDATA, comentarios e PI.
// Suficiente para os XMLs que o proprio sistema gera (sem prefixos de
// namespace alem do padrao); recusa o que nao entende em vez de assinar
// canonicalizacao errada em silencio.
function parseXml(xml) {
  const s = String(xml || '');
  let i = 0;
  function parseNos(fimTag) {
    const nos = [];
    while (i < s.length) {
      if (s.startsWith('<!--', i)) { const f = s.indexOf('-->', i); if (f < 0) throw new Error('XML invalido: comentario aberto'); i = f + 3; continue; }
      if (s.startsWith('<?', i)) { const f = s.indexOf('?>', i); if (f < 0) throw new Error('XML invalido: instrucao aberta'); i = f + 2; continue; }
      if (s.startsWith('<![CDATA[', i)) {
        const f = s.indexOf(']]>', i); if (f < 0) throw new Error('XML invalido: CDATA aberto');
        nos.push({ texto: s.slice(i + 9, f) }); i = f + 3; continue;
      }
      if (s.startsWith('</', i)) {
        const f = s.indexOf('>', i); if (f < 0) throw new Error('XML invalido: fechamento aberto');
        const nome = s.slice(i + 2, f).trim();
        if (nome !== fimTag) throw new Error('XML invalido: fechamento ' + nome + ' inesperado');
        i = f + 1; return nos;
      }
      if (s[i] === '<') {
        const f = s.indexOf('>', i); if (f < 0) throw new Error('XML invalido: tag aberta');
        let dentro = s.slice(i + 1, f);
        const autoFecha = /\/\s*$/.test(dentro);
        if (autoFecha) dentro = dentro.replace(/\/\s*$/, '');
        const m = dentro.match(/^([A-Za-z_][\w:.-]*)([\s\S]*)$/);
        if (!m) throw new Error('XML invalido: tag malformada');
        const attrs = [];
        const resto = m[2] || '';
        const reAttr = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_][\w:.-]*)\s*=\s*'([^']*)'/g;
        let am;
        while ((am = reAttr.exec(resto))) attrs.push({ nome: am[1] || am[3], valor: desescapar(am[2] !== undefined ? am[2] : am[4]) });
        i = f + 1;
        const no = { nome: m[1], attrs, filhos: autoFecha ? [] : parseNos(m[1]) };
        nos.push(no);
        continue;
      }
      const f = s.indexOf('<', i);
      const trecho = f < 0 ? s.slice(i) : s.slice(i, f);
      if (trecho) nos.push({ texto: desescapar(trecho) });
      i = f < 0 ? s.length : f;
    }
    if (fimTag) throw new Error('XML invalido: elemento ' + fimTag + ' nao fechado');
    return nos;
  }
  const raiz = parseNos(null).filter(n => n.nome);
  if (raiz.length !== 1) throw new Error('XML invalido: esperado um elemento raiz');
  return raiz[0];
}
function desescapar(t) {
  return String(t || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function escTextoC14n(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}
function escAttrC14n(t) {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
}
// Canonicaliza um no herdando o namespace padrao dos ancestrais.
function canonNo(no, nsHerdado, forcarNs) {
  if (no.texto !== undefined) return escTextoC14n(no.texto);
  const declarado = (no.attrs.find(a => a.nome === 'xmlns') || {}).valor;
  const ns = declarado !== undefined ? declarado : nsHerdado;
  const attrs = no.attrs.filter(a => a.nome !== 'xmlns')
    .slice().sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : 0));
  let out = '<' + no.nome;
  // C14N inclusiva: namespace so e renderizado quando difere do pai
  // ja renderizado (filho no mesmo namespace nao repete xmlns).
  if (ns && (forcarNs || ns !== nsHerdado)) out += ' xmlns="' + escAttrC14n(ns) + '"';
  for (const a of attrs) out += ' ' + a.nome + '="' + escAttrC14n(a.valor) + '"';
  out += '>';
  for (const filho of no.filhos) out += canonNo(filho, ns);
  out += '</' + no.nome + '>';
  return out;
}
function canonicalizarXml(xml) {
  return canonNo(parseXml(xml), '', true);
}
function acharPorId(no, id, nsHerdado) {
  const declarado = (no.attrs.find(a => a.nome === 'xmlns') || {}).valor;
  const ns = declarado !== undefined ? declarado : nsHerdado;
  const idAttr = no.attrs.find(a => a.nome === 'Id');
  if (idAttr && idAttr.valor === id) return { no, nsHerdado };
  for (const filho of no.filhos) {
    if (!filho.nome) continue;
    const achado = acharPorId(filho, id, ns);
    if (achado) return achado;
  }
  return null;
}

// ---------- Certificado A1: PEM via openssl (senha so por env) ----------
function extrairPemA1(certificadoBase64, senha) {
  const der = Buffer.from(String(certificadoBase64 || '').replace(/\s/g, ''), 'base64');
  if (!der.length) throw new Error('Certificado A1 nao cadastrado.');
  const { spawnSync } = require('node:child_process');
  const env = Object.assign({}, process.env, { LCA_A1_SENHA_TMP: String(senha || '') });
  const base = ['pkcs12', '-passin', 'env:LCA_A1_SENHA_TMP'];
  const rCert = spawnSync('openssl', [...base, '-clcerts', '-nokeys'], { input: der, env, timeout: 15000, maxBuffer: 2 * 1024 * 1024 });
  const rKey = spawnSync('openssl', [...base, '-nocerts', '-nodes'], { input: der, env, timeout: 15000, maxBuffer: 2 * 1024 * 1024 });
  const pemCert = rCert.stdout ? rCert.stdout.toString('utf8') : '';
  const pemKey = rKey.stdout ? rKey.stdout.toString('utf8') : '';
  const mCert = pemCert.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  const mKey = pemKey.match(/-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA )?PRIVATE KEY-----/);
  if (!mCert || !mKey) throw new Error('Certificado A1 nao abriu: arquivo invalido ou senha nao confere.');
  return { certPem: mCert[0], keyPem: mKey[0] };
}

// ---------- Assinatura XMLDSig enveloped (padrao SEFAZ: RSA-SHA1) ----------
function assinarXml(xml, opcoes) {
  const o = opcoes || {};
  const raiz = parseXml(xml);
  // Id referenciado: atributo Id do primeiro elemento filho assinavel.
  let alvo = null;
  const candidatos = ['infNFe', 'infCte', 'infMDFe', 'infEvento', 'infInut'];
  (function busca(no, ns) {
    if (alvo) return;
    const declarado = (no.attrs.find(a => a.nome === 'xmlns') || {}).valor;
    const nsAtual = declarado !== undefined ? declarado : ns;
    const idAttr = no.attrs.find(a => a.nome === 'Id');
    if (idAttr && (candidatos.includes(no.nome) || o.id === idAttr.valor)) { alvo = { no, nsHerdado: ns, id: idAttr.valor }; return; }
    for (const f of no.filhos) if (f.nome) busca(f, nsAtual);
  })(raiz, '');
  if (!alvo) throw new Error('XML sem elemento assinavel (infNFe/infCte/infMDFe/infEvento/infInut com Id).');
  const canonAlvo = canonNo(alvo.no, alvo.nsHerdado, true);
  const digest = crypto.createHash('sha1').update(canonAlvo, 'utf8').digest('base64');
  const signedInfo = '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">'
    + '<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></CanonicalizationMethod>'
    + '<SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></SignatureMethod>'
    + '<Reference URI="#' + escXml(alvo.id) + '"><Transforms>'
    + '<Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform>'
    + '<Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></Transform></Transforms>'
    + '<DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"></DigestMethod>'
    + '<DigestValue>' + digest + '</DigestValue></Reference></SignedInfo>';
  const pem = o.pem || extrairPemA1(o.certificadoBase64, o.senha);
  const assinante = crypto.createSign('RSA-SHA1');
  assinante.update(canonicalizarXml(signedInfo), 'utf8');
  const assinatura = assinante.sign(pem.keyPem, 'base64');
  const certB64 = pem.certPem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  const signature = '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">'
    + signedInfo.replace(' xmlns="http://www.w3.org/2000/09/xmldsig#"', '')
    + '<SignatureValue>' + assinatura + '</SignatureValue>'
    + '<KeyInfo><X509Data><X509Certificate>' + certB64 + '</X509Certificate></X509Data></KeyInfo></Signature>';
  const limpo = String(xml).replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  const fecha = '</' + raiz.nome + '>';
  const pos = limpo.lastIndexOf(fecha);
  if (pos < 0) throw new Error('XML sem fechamento da raiz para anexar a assinatura.');
  return limpo.slice(0, pos) + signature + limpo.slice(pos);
}

// ---------- Chaves de acesso ----------
function dvMod11(chave43) {
  let soma = 0, peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) { soma += Number(chave43[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const dv = 11 - (soma % 11);
  return dv >= 10 ? 0 : dv;
}
function montarChave({ cuf, cnpj, modelo, serie, numero, tpEmis, cNF, aamm }) {
  const base = String(cuf || '').padStart(2, '0').slice(0, 2)
    + String(aamm || '').padStart(4, '0').slice(0, 4)
    + digitos(cnpj).padStart(14, '0').slice(0, 14)
    + String(modelo).padStart(2, '0')
    + String(serie || 1).padStart(3, '0')
    + String(numero || 0).padStart(9, '0')
    + String(tpEmis || 1)
    + String(cNF || '0').padStart(8, '0').slice(0, 8);
  return base + dvMod11(base);
}

// ---------- Endpoints SEFAZ ----------
// Autorizadores por UF (NF-e). Cliente pode sobrescrever qualquer
// endpoint na configuracao (integracoes.sefaz_endpoints) — a UF pode
// mudar URL sem precisar de nova versao do sistema.
const AUTORIZADOR_UF = {
  AC: 'SVRS', AL: 'SVRS', AP: 'SVRS', CE: 'SVRS', DF: 'SVRS', ES: 'SVRS',
  PA: 'SVRS', PB: 'SVRS', PI: 'SVRS', RJ: 'SVRS', RN: 'SVRS', RO: 'SVRS',
  RR: 'SVRS', SC: 'SVRS', SE: 'SVRS', TO: 'SVRS',
  MA: 'SVAN', AM: 'AM', BA: 'BA', GO: 'GO', MG: 'MG', MS: 'MS', MT: 'MT',
  PE: 'PE', PR: 'PR', RS: 'RS', SP: 'SP'
};
const BASES_NFE = {
  SVRS: { prod: 'https://nfe.svrs.rs.gov.br/ws', hom: 'https://nfe-homologacao.svrs.rs.gov.br/ws' },
  SVAN: { prod: 'https://www.sefazvirtual.fazenda.gov.br', hom: 'https://hom.sefazvirtual.fazenda.gov.br' },
  SP: { prod: 'https://nfe.fazenda.sp.gov.br/ws', hom: 'https://homologacao.nfe.fazenda.sp.gov.br/ws' },
  MG: { prod: 'https://nfe.fazenda.mg.gov.br/nfe2/services', hom: 'https://hnfe.fazenda.mg.gov.br/nfe2/services' },
  PR: { prod: 'https://nfe.sefa.pr.gov.br/nfe', hom: 'https://homologacao.nfe.sefa.pr.gov.br/nfe' },
  RS: { prod: 'https://nfe.sefazrs.rs.gov.br/ws', hom: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws' },
  BA: { prod: 'https://nfe.sefaz.ba.gov.br/webservices', hom: 'https://hnfe.sefaz.ba.gov.br/webservices' },
  GO: { prod: 'https://nfe.sefaz.go.gov.br/nfe/services/v2', hom: 'https://homolog.sefaz.go.gov.br/nfe/services/v2' },
  MS: { prod: 'https://nfe.sefaz.ms.gov.br/ws', hom: 'https://hom.nfe.sefaz.ms.gov.br/ws' },
  MT: { prod: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services', hom: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services' },
  PE: { prod: 'https://nfe.sefaz.pe.gov.br/nfe-service/services', hom: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services' },
  AM: { prod: 'https://nfe.sefaz.am.gov.br/services2/services', hom: 'https://homnfe.sefaz.am.gov.br/services2/services' }
};
const SERVICOS = {
  nfe_autorizacao: { ns: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4', metodo: 'nfeAutorizacaoLote', caminho: 'NFeAutorizacao4/NFeAutorizacao4.asmx' },
  nfe_consulta: { ns: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4', metodo: 'nfeConsultaNF', caminho: 'NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx' },
  nfe_evento: { ns: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4', metodo: 'nfeRecepcaoEvento', caminho: 'NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx' },
  nfe_inutilizacao: { ns: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4', metodo: 'nfeInutilizacaoNF', caminho: 'NFeInutilizacao4/NFeInutilizacao4.asmx' },
  nfe_status: { ns: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4', metodo: 'nfeStatusServicoNF', caminho: 'NFeStatusServico4/NFeStatusServico4.asmx' },
  cte_autorizacao: { ns: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeRecepcaoSincV4', metodo: 'cteRecepcao', caminho: 'CTeRecepcaoSincV4/CTeRecepcaoSincV4.asmx', base: 'cte' },
  cte_consulta: { ns: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeConsultaV4', metodo: 'cteConsultaCT', caminho: 'CTeConsultaV4/CTeConsultaV4.asmx', base: 'cte' },
  cte_evento: { ns: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeRecepcaoEventoV4', metodo: 'cteRecepcaoEvento', caminho: 'CTeRecepcaoEventoV4/CTeRecepcaoEventoV4.asmx', base: 'cte' },
  cte_status: { ns: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeStatusServicoV4', metodo: 'cteStatusServico', caminho: 'CTeStatusServicoV4/CTeStatusServicoV4.asmx', base: 'cte' },
  mdfe_autorizacao: { ns: 'http://www.portalfiscal.inf.br/mdfe/wsdl/MDFeRecepcaoSinc', metodo: 'mdfeRecepcaoLote', caminho: 'MDFeRecepcaoSinc/MDFeRecepcaoSinc.asmx', base: 'mdfe' },
  mdfe_consulta: { ns: 'http://www.portalfiscal.inf.br/mdfe/wsdl/MDFeConsulta', metodo: 'mdfeConsultaMDF', caminho: 'MDFeConsulta/MDFeConsulta.asmx', base: 'mdfe' },
  mdfe_evento: { ns: 'http://www.portalfiscal.inf.br/mdfe/wsdl/MDFeRecepcaoEvento', metodo: 'mdfeRecepcaoEvento', caminho: 'MDFeRecepcaoEvento/MDFeRecepcaoEvento.asmx', base: 'mdfe' },
  mdfe_status: { ns: 'http://www.portalfiscal.inf.br/mdfe/wsdl/MDFeStatusServico', metodo: 'mdfeStatusServico', caminho: 'MDFeStatusServico/MDFeStatusServico.asmx', base: 'mdfe' }
};
function resolverEndpoint(servico, cfg) {
  const c = cfg || {};
  const overrides = (c.integracoes && c.integracoes.sefaz_endpoints) || {};
  if (overrides[servico]) return String(overrides[servico]);
  const def = SERVICOS[servico];
  if (!def) throw new Error('Servico SEFAZ desconhecido: ' + servico);
  const ambiente = Number(c.ambiente || 2) === 1 ? 'prod' : 'hom';
  if (def.base === 'cte') return (ambiente === 'prod' ? 'https://cte.svrs.rs.gov.br/ws/' : 'https://cte-homologacao.svrs.rs.gov.br/ws/') + def.caminho;
  if (def.base === 'mdfe') return (ambiente === 'prod' ? 'https://mdfe.svrs.rs.gov.br/ws/' : 'https://mdfe-homologacao.svrs.rs.gov.br/ws/') + def.caminho;
  const autorizador = AUTORIZADOR_UF[String(c.uf || '').toUpperCase()] || 'SVRS';
  const base = (BASES_NFE[autorizador] || BASES_NFE.SVRS)[ambiente];
  return base.replace(/\/$/, '') + '/' + def.caminho;
}
function validarUrlPublicaHttps(urlTexto, rotulo) {
  let url;
  try { url = new URL(String(urlTexto || '')); } catch (e) { throw new Error((rotulo || 'URL') + ' invalida.'); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const ipPrivado = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host === '::1' || /^f[cd]/i.test(host);
  if (url.protocol !== 'https:' || url.username || url.password || host === 'localhost'
    || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || ipPrivado) {
    throw new Error((rotulo || 'URL') + ' recusada: use endereco https publico, sem credencial na URL.');
  }
  return url;
}

// ---------- SOAP + transporte ----------
function montarSoap(servico, dadosXml) {
  const def = SERVICOS[servico];
  if (!def) throw new Error('Servico SEFAZ desconhecido: ' + servico);
  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">'
    + '<soap12:Body><' + def.metodo + ' xmlns="' + def.ns + '"><nfeDadosMsg>' + dadosXml + '</nfeDadosMsg></' + def.metodo + '></soap12:Body></soap12:Envelope>';
}
function transporteHttpsMtls({ url, corpo, certificadoBase64, senha, cabecalhos, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const alvo = validarUrlPublicaHttps(url, 'Endpoint SEFAZ');
    const opcoes = {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/soap+xml; charset=utf-8' }, cabecalhos || {}),
      timeout: timeoutMs || 30000,
      rejectUnauthorized: true
    };
    if (certificadoBase64) {
      opcoes.pfx = Buffer.from(String(certificadoBase64).replace(/\s/g, ''), 'base64');
      opcoes.passphrase = String(senha || '');
    }
    const req = https.request(alvo, opcoes, (res) => {
      let texto = '';
      res.setEncoding('utf8');
      res.on('data', (t) => { if (texto.length < 2 * 1024 * 1024) texto += t; });
      res.on('end', () => resolve({ status: res.statusCode, corpo: texto }));
    });
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado falando com a SEFAZ.')));
    req.on('error', reject);
    req.end(corpo);
  });
}
function campoXml(xml, nome) {
  const m = String(xml || '').match(new RegExp('<(?:[A-Za-z0-9_]+:)?' + nome + '>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?' + nome + '>'));
  return m ? desescapar(m[1].trim()) : '';
}
function parseRetornoSefaz(xml) {
  const texto = String(xml || '');
  // Protocolo do documento (protNFe/protCTe/protMDFe) manda sobre o lote.
  const prot = texto.match(/<prot(?:NFe|CTe|MDFe)[\s\S]*?<\/prot(?:NFe|CTe|MDFe)>/);
  const escopo = prot ? prot[0] : texto;
  const cStat = campoXml(escopo, 'cStat') || campoXml(texto, 'cStat');
  const xMotivo = campoXml(escopo, 'xMotivo') || campoXml(texto, 'xMotivo');
  const nProt = campoXml(escopo, 'nProt');
  const chave = campoXml(escopo, 'chNFe') || campoXml(escopo, 'chCTe') || campoXml(escopo, 'chMDFe');
  const cStatNum = Number(cStat || 0);
  let situacao = 'rejeitado';
  if ([100, 150].includes(cStatNum)) situacao = 'autorizado';
  else if ([101, 135, 136, 155].includes(cStatNum)) situacao = 'cancelado_ou_evento_registrado';
  else if ([102].includes(cStatNum)) situacao = 'inutilizado';
  else if ([110, 205, 301, 302, 303].includes(cStatNum)) situacao = 'denegado';
  else if ([103, 105].includes(cStatNum)) situacao = 'em_processamento';
  else if ([107].includes(cStatNum)) situacao = 'servico_em_operacao';
  else if ([108, 109].includes(cStatNum)) situacao = 'servico_paralisado';
  return { cStat: cStat || null, xMotivo: xMotivo || null, nProt: nProt || null, chave: chave || null, situacao };
}

// ---------- XMLs de evento / inutilizacao / consulta ----------
function xmlConsulta(tipo, chave, ambiente) {
  const tpAmb = Number(ambiente) === 1 ? 1 : 2;
  if (tipo === 'cte') return '<consSitCTe xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><tpAmb>' + tpAmb + '</tpAmb><xServ>CONSULTAR</xServ><chCTe>' + digitos(chave) + '</chCTe></consSitCTe>';
  if (tipo === 'mdfe') return '<consSitMDFe xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00"><tpAmb>' + tpAmb + '</tpAmb><xServ>CONSULTAR</xServ><chMDFe>' + digitos(chave) + '</chMDFe></consSitMDFe>';
  return '<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>' + tpAmb + '</tpAmb><xServ>CONSULTAR</xServ><chNFe>' + digitos(chave) + '</chNFe></consSitNFe>';
}
function xmlEvento({ tipo, chave, cnpj, cuf, ambiente, tpEvento, nSeqEvento, dhEvento, justificativa, protocolo, municipioEncerramento, ufEncerramento }) {
  const tpAmb = Number(ambiente) === 1 ? 1 : 2;
  const ns = tipo === 'cte' ? 'http://www.portalfiscal.inf.br/cte' : tipo === 'mdfe' ? 'http://www.portalfiscal.inf.br/mdfe' : 'http://www.portalfiscal.inf.br/nfe';
  const versao = tipo === 'cte' ? '4.00' : tipo === 'mdfe' ? '3.00' : '1.00';
  const tagChave = tipo === 'cte' ? 'chCTe' : tipo === 'mdfe' ? 'chMDFe' : 'chNFe';
  const desc = String(tpEvento) === '110112' ? 'Encerramento' : 'Cancelamento';
  const id = 'ID' + tpEvento + digitos(chave) + String(nSeqEvento || 1).padStart(2, '0');
  let det = '';
  if (String(tpEvento) === '110112') {
    det = '<evEncMDFe><descEvento>Encerramento</descEvento><nProt>' + escXml(protocolo || '') + '</nProt>'
      + '<dtEnc>' + escXml(String(dhEvento || '').slice(0, 10)) + '</dtEnc>'
      + '<cUF>' + escXml(cuf || '') + '</cUF><cMun>' + escXml(municipioEncerramento || '') + '</cMun></evEncMDFe>';
  } else if (tipo === 'mdfe') {
    det = '<evCancMDFe><descEvento>Cancelamento</descEvento><nProt>' + escXml(protocolo || '') + '</nProt><xJust>' + escXml(justificativa || '') + '</xJust></evCancMDFe>';
  } else if (tipo === 'cte') {
    det = '<evCancCTe><descEvento>Cancelamento</descEvento><nProt>' + escXml(protocolo || '') + '</nProt><xJust>' + escXml(justificativa || '') + '</xJust></evCancCTe>';
  } else {
    det = '<evCancNFe><descEvento>Cancelamento</descEvento><nProt>' + escXml(protocolo || '') + '</nProt><xJust>' + escXml(justificativa || '') + '</xJust></evCancNFe>';
  }
  const evento = '<evento xmlns="' + ns + '" versao="' + versao + '"><infEvento Id="' + id + '">'
    + '<cOrgao>' + escXml(cuf || '') + '</cOrgao><tpAmb>' + tpAmb + '</tpAmb>'
    + '<CNPJ>' + digitos(cnpj) + '</CNPJ><' + tagChave + '>' + digitos(chave) + '</' + tagChave + '>'
    + '<dhEvento>' + escXml(dhEvento || '') + '</dhEvento><tpEvento>' + tpEvento + '</tpEvento>'
    + '<nSeqEvento>' + Number(nSeqEvento || 1) + '</nSeqEvento><verEvento>' + versao + '</verEvento>'
    + '<detEvento versao="' + versao + '">' + det + '</detEvento></infEvento></evento>';
  const lote = tipo === 'cte' ? 'envEventoCTe' : tipo === 'mdfe' ? 'envEventoMDFe' : 'envEvento';
  return { id, desc, lote, evento };
}
function xmlInutilizacaoNfe({ cuf, ano, cnpj, modelo, serie, numeroInicial, numeroFinal, justificativa, ambiente }) {
  const tpAmb = Number(ambiente) === 1 ? 1 : 2;
  const id = 'ID' + String(cuf || '').padStart(2, '0') + String(ano || '').slice(-2) + digitos(cnpj)
    + String(modelo || 55) + String(serie || 1).padStart(3, '0')
    + String(numeroInicial || 0).padStart(9, '0') + String(numeroFinal || numeroInicial || 0).padStart(9, '0');
  return '<inutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><infInut Id="' + id + '">'
    + '<tpAmb>' + tpAmb + '</tpAmb><xServ>INUTILIZAR</xServ><cUF>' + escXml(cuf || '') + '</cUF>'
    + '<ano>' + escXml(String(ano || '').slice(-2)) + '</ano><CNPJ>' + digitos(cnpj) + '</CNPJ>'
    + '<mod>' + Number(modelo || 55) + '</mod><serie>' + Number(serie || 1) + '</serie>'
    + '<nNFIni>' + Number(numeroInicial || 0) + '</nNFIni><nNFFin>' + Number(numeroFinal || numeroInicial || 0) + '</nNFFin>'
    + '<xJust>' + escXml(justificativa || '') + '</xJust></infInut></inutNFe>';
}

// ---------- MDF-e (modelo 58) ----------
function xmlMdfe(d) {
  const dados = d || {};
  const emit = dados.emitente || {};
  const veiculo = dados.veiculo || {};
  const condutor = dados.condutor || {};
  const docs = Array.isArray(dados.documentos) ? dados.documentos : [];
  const tpAmb = Number(dados.ambiente) === 1 ? 1 : 2;
  const infDoc = docs.map((doc) => {
    if (doc.chave_cte) return '<infCTe><chCTe>' + digitos(doc.chave_cte) + '</chCTe></infCTe>';
    if (doc.chave_nfe) return '<infNFe><chNFe>' + digitos(doc.chave_nfe) + '</chNFe></infNFe>';
    return '';
  }).join('');
  const peso = Number(dados.peso_total_kg || 0);
  const valor = Number(dados.valor_total_carga || 0);
  return '<MDFe xmlns="http://www.portalfiscal.inf.br/mdfe">'
    + '<infMDFe versao="3.00" Id="MDFe' + digitos(dados.chave) + '">'
    + '<ide><cUF>' + escXml(emit.cuf || dados.cuf || '') + '</cUF><tpAmb>' + tpAmb + '</tpAmb>'
    + '<tpEmit>' + Number(dados.tpEmit || 1) + '</tpEmit><mod>58</mod><serie>' + Number(dados.serie || 1) + '</serie>'
    + '<nMDF>' + Number(dados.numero || 0) + '</nMDF><cMDF>' + escXml(String(dados.cMDF || '').padStart(8, '0').slice(0, 8)) + '</cMDF>'
    + '<cDV>' + digitos(dados.chave).slice(-1) + '</cDV><modal>1</modal><dhEmi>' + escXml(dados.dhEmi || '') + '</dhEmi>'
    + '<tpEmis>1</tpEmis><procEmi>0</procEmi><verProc>LcA-ERP 1.0</verProc>'
    + '<UFIni>' + escXml(dados.uf_inicio || emit.uf || '') + '</UFIni><UFFim>' + escXml(dados.uf_fim || emit.uf || '') + '</UFFim>'
    + '<infMunCarrega><cMunCarrega>' + escXml(emit.cMun || dados.cMun || '') + '</cMunCarrega><xMunCarrega>' + escXml(emit.cidade || dados.cidade || '') + '</xMunCarrega></infMunCarrega></ide>'
    + '<emit><CNPJ>' + digitos(emit.cnpj) + '</CNPJ><IE>' + escXml(emit.ie || '') + '</IE><xNome>' + escXml(emit.razao_social || '') + '</xNome>'
    + '<enderEmit><xLgr>' + escXml(emit.endereco || 'NAO INFORMADO') + '</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro>'
    + '<cMun>' + escXml(emit.cMun || '') + '</cMun><xMun>' + escXml(emit.cidade || '') + '</xMun><UF>' + escXml(emit.uf || '') + '</UF><CEP>00000000</CEP></enderEmit></emit>'
    + '<infModal versaoModal="3.00"><rodo>'
    + (dados.rntrc ? '<infANTT><RNTRC>' + escXml(dados.rntrc) + '</RNTRC></infANTT>' : '')
    + '<veicTracao><placa>' + escXml(String(veiculo.placa || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()) + '</placa>'
    + '<tara>' + Number(veiculo.tara_kg || 0) + '</tara><capKG>' + Number(veiculo.capacidade_kg || 0) + '</capKG>'
    + '<condutor><xNome>' + escXml(condutor.nome || '') + '</xNome><CPF>' + digitos(condutor.cpf) + '</CPF></condutor>'
    + '<tpRod>' + escXml(veiculo.tp_rodado || '01') + '</tpRod><tpCar>' + escXml(veiculo.tp_carroceria || '00') + '</tpCar>'
    + '<UF>' + escXml(veiculo.uf || emit.uf || '') + '</UF></veicTracao></rodo></infModal>'
    + '<infDoc><infMunDescarga><cMunDescarga>' + escXml(dados.cMun_descarga || emit.cMun || '') + '</cMunDescarga>'
    + '<xMunDescarga>' + escXml(dados.cidade_descarga || emit.cidade || '') + '</xMunDescarga>' + infDoc + '</infMunDescarga></infDoc>'
    + '<tot><qCTe>' + docs.filter(x => x.chave_cte).length + '</qCTe><qNFe>' + docs.filter(x => x.chave_nfe).length + '</qNFe>'
    + '<vCarga>' + f2(valor) + '</vCarga><cUnid>01</cUnid><qCarga>' + peso.toFixed(4) + '</qCarga></tot>'
    + '</infMDFe></MDFe>';
}
function damdfeHtml(d) {
  const dados = d || {};
  const emit = dados.emitente || {};
  const linhas = (dados.documentos || []).map((doc, i) =>
    '<tr><td>' + (i + 1) + '</td><td style="font-family:monospace;font-size:10pt">' + escXml(doc.chave_cte || doc.chave_nfe || '-') + '</td><td>' + (doc.chave_cte ? 'CT-e' : 'NF-e') + '</td></tr>').join('');
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>DAMDFE ' + escXml(dados.numero || '') + '</title>'
    + '<style>@page{size:A4;margin:3cm 2cm 2cm 3cm}body{font-family:Arial,sans-serif;font-size:12pt;line-height:1.5;color:#111}'
    + '.marca{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;opacity:.08;font-size:72pt;font-weight:800;color:#092d73;transform:rotate(-24deg);pointer-events:none}'
    + 'h1{font-size:16pt;text-align:center;margin:0}.selo{border:2px solid #b8912f;border-radius:50%;width:92px;height:92px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:9pt;font-weight:800;color:#092d73;float:right}'
    + 'table{width:100%;border-collapse:collapse;font-size:10pt}th,td{border:1px solid #999;padding:6px;text-align:left}footer{font-size:10pt;margin-top:24px}</style></head><body>'
    + '<div class="marca">LcA-ERP</div><div class="selo">LcA-ERP<br>DAMDFE<br>' + escXml(dados.data || '') + '</div>'
    + '<h1>DAMDFE — Documento Auxiliar do Manifesto Eletrônico de Documentos Fiscais</h1>'
    + '<p><b>Emitente:</b> ' + escXml(emit.razao_social || '') + ' · CNPJ ' + escXml(emit.cnpj || '') + ' · IE ' + escXml(emit.ie || '') + '<br>'
    + '<b>Número/série:</b> ' + escXml(dados.numero || '') + '/' + escXml(dados.serie || 1) + ' · <b>Data:</b> ' + escXml(dados.data || '') + '<br>'
    + '<b>Chave de acesso:</b> <span style="font-family:monospace">' + escXml(dados.chave || '') + '</span><br>'
    + '<b>Protocolo:</b> ' + escXml(dados.protocolo || 'aguardando autorização SEFAZ') + ' · <b>Status:</b> ' + escXml(dados.status || 'pendente') + '<br>'
    + '<b>Trajeto:</b> ' + escXml(dados.uf_inicio || emit.uf || '') + ' → ' + escXml(dados.uf_fim || emit.uf || '')
    + ' · <b>Veículo:</b> ' + escXml((dados.veiculo || {}).placa || '-') + ' · <b>Condutor:</b> ' + escXml((dados.condutor || {}).nome || '-') + '</p>'
    + '<table><thead><tr><th>#</th><th>Documento vinculado</th><th>Tipo</th></tr></thead><tbody>' + (linhas || '<tr><td colspan="3">Sem documentos vinculados.</td></tr>') + '</tbody></table>'
    + '<p><b>Valor total da carga:</b> R$ ' + f2(dados.valor_total_carga) + ' · <b>Peso total:</b> ' + Number(dados.peso_total_kg || 0).toFixed(3) + ' kg</p>'
    + '<footer>Leiaute inspirado na ABNT NBR 14724 (margens A4). Sem protocolo de autorização, este DAMDFE não comprova MDF-e autorizado.</footer>'
    + '</body></html>';
}

// ---------- Cliente SEFAZ ----------
function criarClienteSefaz(opcoes) {
  const o = opcoes || {};
  const cfg = o.cfg || {};
  const transporte = o.transporte || transporteHttpsMtls;
  async function chamar(servico, dadosXml) {
    const url = resolverEndpoint(servico, cfg);
    const resposta = await transporte({
      url, corpo: montarSoap(servico, dadosXml),
      certificadoBase64: o.certificadoBase64, senha: o.senha,
      cabecalhos: { SOAPAction: SERVICOS[servico].ns + '/' + SERVICOS[servico].metodo }
    });
    const retorno = parseRetornoSefaz(resposta.corpo);
    return { http_status: resposta.status, endpoint: url, retorno, xml_retorno: resposta.corpo };
  }
  function assinar(xml) {
    return assinarXml(xml, { certificadoBase64: o.certificadoBase64, senha: o.senha, pem: o.pem });
  }
  return {
    testarComunicacao: async () => {
      const servico = o.servicoTeste || 'nfe_status';
      const dados = servico.startsWith('cte')
        ? '<consStatServCTe xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><tpAmb>' + (Number(cfg.ambiente) === 1 ? 1 : 2) + '</tpAmb><xServ>STATUS</xServ></consStatServCTe>'
        : servico.startsWith('mdfe')
          ? '<consStatServMDFe xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00"><tpAmb>' + (Number(cfg.ambiente) === 1 ? 1 : 2) + '</tpAmb><xServ>STATUS</xServ></consStatServMDFe>'
          : '<consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><cUF>' + escXml(cfg.cuf || '') + '</cUF><tpAmb>' + (Number(cfg.ambiente) === 1 ? 1 : 2) + '</tpAmb><xServ>STATUS</xServ></consStatServ>';
      const r = await chamar(servico, dados);
      return { ok: r.retorno.situacao === 'servico_em_operacao', ...r };
    },
    autorizarNfe: async (xml) => {
      const assinado = assinar(xml);
      const lote = '<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>1</idLote><indSinc>1</indSinc>' + assinado + '</enviNFe>';
      return { xml_assinado: assinado, ...(await chamar('nfe_autorizacao', lote)) };
    },
    consultarNfe: (chave) => chamar('nfe_consulta', xmlConsulta('nfe', chave, cfg.ambiente)),
    cancelarNfe: async (dados) => {
      const ev = xmlEvento({ tipo: 'nfe', tpEvento: '110111', cuf: cfg.cuf, ambiente: cfg.ambiente, ...dados });
      const assinado = assinar(ev.evento);
      return { xml_assinado: assinado, ...(await chamar('nfe_evento', '<envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote>' + assinado + '</envEvento>')) };
    },
    inutilizarNfe: async (dados) => {
      const assinado = assinar(xmlInutilizacaoNfe({ cuf: cfg.cuf, cnpj: cfg.cnpj, ambiente: cfg.ambiente, ...dados }));
      return { xml_assinado: assinado, ...(await chamar('nfe_inutilizacao', assinado)) };
    },
    autorizarCte: async (xml) => {
      const assinado = assinar(xml);
      const lote = '<cteDadosMsg xmlns="http://www.portalfiscal.inf.br/cte">' + assinado + '</cteDadosMsg>';
      return { xml_assinado: assinado, ...(await chamar('cte_autorizacao', lote)) };
    },
    consultarCte: (chave) => chamar('cte_consulta', xmlConsulta('cte', chave, cfg.ambiente)),
    cancelarCte: async (dados) => {
      const ev = xmlEvento({ tipo: 'cte', tpEvento: '110111', cuf: cfg.cuf, ambiente: cfg.ambiente, ...dados });
      const assinado = assinar(ev.evento);
      return { xml_assinado: assinado, ...(await chamar('cte_evento', '<envEventoCTe xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><idLote>1</idLote>' + assinado + '</envEventoCTe>')) };
    },
    autorizarMdfe: async (xml) => {
      const assinado = assinar(xml);
      const lote = '<enviMDFe xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00"><idLote>1</idLote><indSinc>1</indSinc>' + assinado + '</enviMDFe>';
      return { xml_assinado: assinado, ...(await chamar('mdfe_autorizacao', lote)) };
    },
    consultarMdfe: (chave) => chamar('mdfe_consulta', xmlConsulta('mdfe', chave, cfg.ambiente)),
    eventoMdfe: async (dados) => {
      const ev = xmlEvento({ tipo: 'mdfe', cuf: cfg.cuf, ambiente: cfg.ambiente, ...dados });
      const assinado = assinar(ev.evento);
      return { xml_assinado: assinado, ...(await chamar('mdfe_evento', '<envEventoMDFe xmlns="http://www.portalfiscal.inf.br/mdfe" versao="3.00"><idLote>1</idLote>' + assinado + '</envEventoMDFe>')) };
    }
  };
}

// ---------- CIOT ANTT/PEF + transportadoras (REST do provedor) ----------
async function chamarRest({ url, metodo, corpo, token, usuario, senha, transporte, timeoutMs }) {
  const alvo = validarUrlPublicaHttps(url, 'Endpoint da integracao');
  const cabecalhos = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) cabecalhos.Authorization = 'Bearer ' + token;
  else if (usuario) cabecalhos.Authorization = 'Basic ' + Buffer.from(String(usuario) + ':' + String(senha || '')).toString('base64');
  const enviar = transporte || (async (req) => {
    return new Promise((resolve, reject) => {
      const r = https.request(alvo, { method: req.metodo, headers: req.cabecalhos, timeout: timeoutMs || 30000, rejectUnauthorized: true }, (res) => {
        let texto = '';
        res.setEncoding('utf8');
        res.on('data', (t) => { if (texto.length < 1024 * 1024) texto += t; });
        res.on('end', () => resolve({ status: res.statusCode, corpo: texto }));
      });
      r.on('timeout', () => r.destroy(new Error('Tempo esgotado falando com o provedor.')));
      r.on('error', reject);
      r.end(req.corpo ? JSON.stringify(req.corpo) : undefined);
    });
  });
  const resposta = await enviar({ url: alvo.toString(), metodo: metodo || 'POST', corpo, cabecalhos });
  let dados = null;
  try { dados = JSON.parse(resposta.corpo); } catch (e) { dados = { texto: String(resposta.corpo || '').slice(0, 500) }; }
  return { http_status: resposta.status, ok: resposta.status >= 200 && resposta.status < 300, dados };
}
function juntarUrl(base, caminho) {
  return String(base || '').replace(/\/$/, '') + '/' + String(caminho || '').replace(/^\//, '');
}
function criarClienteCiot(cfgIntegracao, transporte) {
  const c = cfgIntegracao || {};
  const pendente = () => ({ ok: false, pendente: true, erro: 'CIOT aguardando preenchimento: informe endpoint da PEF/ANTT e credencial do cliente e teste a comunicacao antes de efetivar.' });
  const pronto = () => !!(c.endpoint_base && (c.token || c.usuario));
  async function operacao(caminhoPadrao, corpo, metodo) {
    if (!pronto()) return pendente();
    const caminho = (c.caminhos && c.caminhos[caminhoPadrao]) || caminhoPadrao;
    return chamarRest({ url: juntarUrl(c.endpoint_base, caminho), metodo: metodo || 'POST', corpo, token: c.token, usuario: c.usuario, senha: c.senha, transporte });
  }
  return {
    pronto,
    testarComunicacao: () => operacao('status', undefined, 'GET'),
    gerar: (dados) => operacao('ciot', dados),
    consultar: (codigo) => operacao('ciot/' + encodeURIComponent(String(codigo || '')), undefined, 'GET'),
    cancelar: (codigo, motivo) => operacao('ciot/' + encodeURIComponent(String(codigo || '')) + '/cancelar', { motivo: String(motivo || '') })
  };
}
function criarClienteTransportadora(cfgIntegracao, transporte) {
  const c = cfgIntegracao || {};
  const pendente = () => ({ ok: false, pendente: true, erro: 'Transportadora aguardando preenchimento: informe endpoint e credencial do provedor e teste a comunicacao antes de efetivar.' });
  const pronto = () => !!(c.endpoint_base && (c.token || c.usuario));
  async function operacao(nome, corpo, metodo) {
    if (!pronto()) return pendente();
    const caminho = (c.caminhos && c.caminhos[nome]) || nome;
    return chamarRest({ url: juntarUrl(c.endpoint_base, caminho), metodo: metodo || 'POST', corpo, token: c.token, usuario: c.usuario, senha: c.senha, transporte });
  }
  return {
    pronto,
    testarComunicacao: () => operacao('status', undefined, 'GET'),
    cotacao: (dados) => operacao('cotacao', dados),
    rastreio: (codigo) => operacao('rastreio/' + encodeURIComponent(String(codigo || '')), undefined, 'GET'),
    etiqueta: (dados) => operacao('etiqueta', dados)
  };
}

// Estado honesto por integracao: aguardando preenchimento -> aguardando
// teste -> efetivo somente apos resposta real registrada.
function estadoIntegracao({ preenchido, teste }) {
  if (!preenchido) return { status: 'aguardando_preenchimento', efetivo: false, rotulo: 'Aguardando preenchimento pelo cliente' };
  if (!teste || !teste.ok) return { status: 'aguardando_teste', efetivo: false, rotulo: 'Preenchido — aguardando teste de comunicação com resposta real' };
  return { status: 'efetivo', efetivo: true, rotulo: 'Efetivo — comunicação testada com resposta real', testado_em: teste.em || null };
}

module.exports = {
  escXml, digitos, parseXml, canonicalizarXml, extrairPemA1, assinarXml,
  dvMod11, montarChave, AUTORIZADOR_UF, SERVICOS, resolverEndpoint,
  validarUrlPublicaHttps, montarSoap, parseRetornoSefaz, xmlConsulta,
  xmlEvento, xmlInutilizacaoNfe, xmlMdfe, damdfeHtml, criarClienteSefaz,
  criarClienteCiot, criarClienteTransportadora, estadoIntegracao, chamarRest
};
