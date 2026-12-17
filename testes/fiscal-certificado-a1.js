// Cadastro/validacao do certificado A1: invalido recusado, senha
// errada recusada, CNPJ divergente recusado, sem certificado status
// claro, senha nunca no resultado. Gera .pfx de teste com openssl.
const { execSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const fiscal = require('../fiscal-reforma');
let ok = 0, falhas = 0;
function t(nome, cond) { if (cond) ok++; else { falhas++; console.log('FALHA', nome); } }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a1-'));
execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${dir}/k.pem -out ${dir}/c.pem -days 365 -nodes -subj "/CN=EMPRESA TESTE:11222333000181" 2>/dev/null`);
execSync(`openssl pkcs12 -export -out ${dir}/cert.pfx -inkey ${dir}/k.pem -in ${dir}/c.pem -passout pass:senha-teste-a1 2>/dev/null`);
const b64 = fs.readFileSync(`${dir}/cert.pfx`).toString('base64');
const v = fiscal.validarCertificadoA1(b64, 'senha-teste-a1', '11.222.333/0001-81');
t('valido', v.ok && v.status === 'valido' && v.cnpj_conferido && !!v.validade);
t('senha errada recusada', !fiscal.validarCertificadoA1(b64, 'errada', '').ok);
t('invalido recusado', !fiscal.validarCertificadoA1(Buffer.from('lixo'.repeat(100)).toString('base64'), 'x', '').ok);
t('cnpj divergente recusado', fiscal.validarCertificadoA1(b64, 'senha-teste-a1', '99.999.999/0001-99').status === 'cnpj_divergente');
t('vencido', fiscal.validarCertificadoA1(b64, 'senha-teste-a1', '', Date.now() + 400 * 86400000).status === 'vencido');
t('sem certificado status claro', fiscal.statusCertificadoA1({}, {}, '').status === 'nao_cadastrado');
t('status valido', fiscal.statusCertificadoA1({ certificado_base64: b64, certificado_senha: 'senha-teste-a1', cnpj: '11222333000181' }, {}, '').status === 'valido');
t('senha nunca exposta', !JSON.stringify(v).includes('senha-teste-a1') && !JSON.stringify(fiscal.statusCertificadoA1({ certificado_base64: b64, certificado_senha: 'senha-teste-a1' }, {}, '')).includes('senha-teste-a1'));
console.log(`certificado A1: ${ok} casos ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
