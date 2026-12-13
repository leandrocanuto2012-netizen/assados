'use strict';
/**
 * Verificação em 2 etapas (2FA) do LcA-ERP — regras puras.
 *
 * TOTP (RFC 6238, HMAC-SHA1, 6 dígitos, janela de 30s, tolerância de
 * ±1 janela para relógio do celular) como método principal, código por
 * e-mail (só com SMTP configurado no servidor) e códigos de recuperação
 * de uso único guardados só como hash.
 *
 * O segredo TOTP NUNCA fica em texto puro: é guardado cifrado com
 * AES-256-GCM e chave derivada do material do ambiente do servidor
 * (DOIS_FATORES_CHAVE dedicada ou, na falta, a chave do Supabase, que
 * já é segredo do servidor — mesmo padrão dos webhooks do conector).
 * Sem material suficiente, a ativação é recusada com motivo claro.
 *
 * Estado por empresa em configuracoes_sistema, chave
 * `dois_fatores_estado` (JSON) — sem migração SQL. Quem não ativou e
 * não está sob exigência do ADM entra exatamente como antes.
 */
const crypto = require('crypto');

const PERIODO_SEGUNDOS = 30;
const DIGITOS = 6;
const JANELA_TOLERANCIA = 1; // ±1 janela de 30s (relógio do aparelho)
const DESAFIO_TTL_MS = 5 * 60 * 1000; // desafio de login expira em 5 min
const PENDENTE_TTL_MS = 15 * 60 * 1000; // ativação pendente expira em 15 min
const EMAIL_CODIGO_TTL_MS = 10 * 60 * 1000;
const TENTATIVAS_MAX = 5; // códigos errados por desafio
const BLOQUEIO_MS = 15 * 60 * 1000; // bloqueio temporário após estourar
const RECUPERACAO_QUANTIDADE = 8;
const AUDITORIA_MAX = 300;
const PRAZO_EXIGENCIA_MAX_DIAS = 90;

// ---------------------------------------------------------------------------
// Base32 (RFC 4648, sem padding) — formato que os apps autenticadores usam.
// ---------------------------------------------------------------------------
const ALFABETO_BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Codificar(buffer) {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const byte of buffer) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO_BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO_BASE32[(valor << (5 - bits)) & 31];
  return saida;
}

function base32Decodificar(texto) {
  const limpo = String(texto || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!limpo || /[^A-Z2-7]/.test(limpo)) return null;
  let bits = 0;
  let valor = 0;
  const bytes = [];
  for (const ch of limpo) {
    valor = (valor << 5) | ALFABETO_BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// Chave manual para digitar no app: grupos de 4 separados por espaço.
function segredoManualFormatado(segredoBase32) {
  return String(segredoBase32 || '').replace(/(.{4})/g, '$1 ').trim();
}

// ---------------------------------------------------------------------------
// TOTP (RFC 6238 sobre HOTP RFC 4226).
// ---------------------------------------------------------------------------
function gerarSegredoTotp() {
  const bytes = crypto.randomBytes(20); // 160 bits, padrão dos autenticadores
  return { bytes, base32: base32Codificar(bytes) };
}

function hotpCodigo(segredoBytes, contador, digitos = DIGITOS) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(contador));
  const hash = crypto.createHmac('sha1', segredoBytes).update(msg).digest();
  const deslocamento = hash[hash.length - 1] & 0x0f;
  const binario = ((hash[deslocamento] & 0x7f) << 24)
    | ((hash[deslocamento + 1] & 0xff) << 16)
    | ((hash[deslocamento + 2] & 0xff) << 8)
    | (hash[deslocamento + 3] & 0xff);
  return String(binario % (10 ** digitos)).padStart(digitos, '0');
}

function contadorDe(agoraMs) {
  return Math.floor(Number(agoraMs) / 1000 / PERIODO_SEGUNDOS);
}

function totpCodigo(segredoBase32, agoraMs = Date.now()) {
  const bytes = base32Decodificar(segredoBase32);
  if (!bytes || !bytes.length) return null;
  return hotpCodigo(bytes, contadorDe(agoraMs));
}

// Confere o código aceitando ±1 janela. Devolve o contador que casou
// para o servidor recusar reuso do mesmo código (contador já usado).
function verificarTotp(segredoBase32, codigoBruto, agoraMs = Date.now()) {
  const codigo = String(codigoBruto || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(codigo)) return { ok: false };
  const bytes = base32Decodificar(segredoBase32);
  if (!bytes || !bytes.length) return { ok: false };
  const atual = contadorDe(agoraMs);
  for (let delta = -JANELA_TOLERANCIA; delta <= JANELA_TOLERANCIA; delta++) {
    const contador = atual + delta;
    if (contador < 0) continue;
    const esperado = hotpCodigo(bytes, contador);
    if (crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(codigo))) {
      return { ok: true, contador };
    }
  }
  return { ok: false };
}

function uriOtpauth({ emissor, conta, segredoBase32 }) {
  const rotulo = encodeURIComponent(String(emissor || 'LcA-ERP') + ':' + String(conta || 'usuario'));
  const params = new URLSearchParams({
    secret: String(segredoBase32 || ''),
    issuer: String(emissor || 'LcA-ERP'),
    algorithm: 'SHA1',
    digits: String(DIGITOS),
    period: String(PERIODO_SEGUNDOS)
  });
  return 'otpauth://totp/' + rotulo + '?' + params.toString();
}

// ---------------------------------------------------------------------------
// Cifra do segredo em repouso: AES-256-GCM com chave derivada do
// material do ambiente (nunca texto puro no banco/log/auditoria).
// ---------------------------------------------------------------------------
function chaveMestra(material) {
  const texto = String(material || '');
  if (texto.length < 16) return null;
  return crypto.createHash('sha256').update('lca-dois-fatores-v1:' + texto, 'utf8').digest();
}

function cifrarSegredo(segredoTexto, material) {
  const chave = chaveMestra(material);
  if (!chave) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const ct = Buffer.concat([cipher.update(String(segredoTexto), 'utf8'), cipher.final()]);
  return 'v1.' + iv.toString('base64url') + '.' + cipher.getAuthTag().toString('base64url')
    + '.' + ct.toString('base64url');
}

function decifrarSegredo(cifrado, material) {
  const chave = chaveMestra(material);
  const partes = String(cifrado || '').split('.');
  if (!chave || partes.length !== 4 || partes[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(partes[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(partes[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(partes[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
// Códigos de recuperação: mostrados uma vez, guardados só como hash,
// cada um vale uma única vez. Alfabeto sem caracteres ambíguos.
// ---------------------------------------------------------------------------
const ALFABETO_RECUPERACAO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function gerarCodigosRecuperacao(quantidade = RECUPERACAO_QUANTIDADE) {
  const codigos = [];
  for (let i = 0; i < quantidade; i++) {
    const grupos = [];
    for (let g = 0; g < 3; g++) {
      let grupo = '';
      for (let c = 0; c < 4; c++) grupo += ALFABETO_RECUPERACAO[crypto.randomInt(ALFABETO_RECUPERACAO.length)];
      grupos.push(grupo);
    }
    codigos.push(grupos.join('-'));
  }
  return codigos;
}

function normalizarCodigoRecuperacao(codigo) {
  return String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function pareceCodigoRecuperacao(codigo) {
  return normalizarCodigoRecuperacao(codigo).length >= 10;
}

function hashCodigoRecuperacao(codigo) {
  return crypto.createHash('sha256')
    .update('lca-2fa-recuperacao:' + normalizarCodigoRecuperacao(codigo), 'utf8')
    .digest('hex');
}

// Devolve o índice do hash que casou (para remover = uso único) ou -1.
function conferirRecuperacao(hashes, codigo) {
  if (!pareceCodigoRecuperacao(codigo)) return -1;
  const alvo = Buffer.from(hashCodigoRecuperacao(codigo), 'hex');
  const lista = Array.isArray(hashes) ? hashes : [];
  for (let i = 0; i < lista.length; i++) {
    const guardado = Buffer.from(String(lista[i] || ''), 'hex');
    if (guardado.length === alvo.length && crypto.timingSafeEqual(guardado, alvo)) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Código por e-mail: 6 dígitos, hash guardado no desafio, expira em 10 min.
// ---------------------------------------------------------------------------
function gerarCodigoEmail() {
  return String(crypto.randomInt(1000000)).padStart(6, '0');
}

function hashCodigoEmail(codigo) {
  return crypto.createHash('sha256')
    .update('lca-2fa-email:' + String(codigo || '').replace(/\s/g, ''), 'utf8')
    .digest('hex');
}

function conferirCodigoEmail(hashGuardado, codigo) {
  const texto = String(codigo || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(texto) || !hashGuardado) return false;
  const alvo = Buffer.from(hashCodigoEmail(texto), 'hex');
  const guardado = Buffer.from(String(hashGuardado), 'hex');
  return guardado.length === alvo.length && crypto.timingSafeEqual(guardado, alvo);
}

function mascararEmail(email) {
  const texto = String(email || '').trim();
  const arroba = texto.indexOf('@');
  if (arroba < 1) return '';
  return texto[0] + '***' + texto.slice(arroba);
}

// ---------------------------------------------------------------------------
// Estado por empresa (configuracoes_sistema: dois_fatores_estado).
// ---------------------------------------------------------------------------
function estadoPadrao() {
  return { versao: 1, usuarios: {}, exigencia: null, auditoria: [] };
}

function normalizarPor(bruto) {
  if (!bruto || typeof bruto !== 'object') return null;
  return {
    id: bruto.id === undefined || bruto.id === null ? null : String(bruto.id),
    matricula: bruto.matricula ? String(bruto.matricula).slice(0, 60) : null,
    nome: bruto.nome ? String(bruto.nome).slice(0, 120) : null
  };
}

function normalizarRegistroUsuario(bruto) {
  if (!bruto || typeof bruto !== 'object') return null;
  const pendente = (bruto.pendente && typeof bruto.pendente === 'object' && bruto.pendente.segredo_cifrado)
    ? {
      segredo_cifrado: String(bruto.pendente.segredo_cifrado),
      criado_em: bruto.pendente.criado_em ? String(bruto.pendente.criado_em) : null,
      expira_em: bruto.pendente.expira_em ? String(bruto.pendente.expira_em) : null
    }
    : null;
  return {
    ativo: bruto.ativo === true && !!bruto.segredo_cifrado,
    segredo_cifrado: bruto.segredo_cifrado ? String(bruto.segredo_cifrado) : null,
    ativado_em: bruto.ativado_em ? String(bruto.ativado_em) : null,
    desativado_em: bruto.desativado_em ? String(bruto.desativado_em) : null,
    recuperacao_hashes: (Array.isArray(bruto.recuperacao_hashes) ? bruto.recuperacao_hashes : [])
      .filter(h => /^[0-9a-f]{64}$/.test(String(h || ''))).slice(0, 20),
    ultimo_contador: Number.isFinite(Number(bruto.ultimo_contador)) ? Number(bruto.ultimo_contador) : -1,
    bloqueado_ate: bruto.bloqueado_ate ? String(bruto.bloqueado_ate) : null,
    pendente,
    matricula: bruto.matricula ? String(bruto.matricula).slice(0, 60) : null,
    nome: bruto.nome ? String(bruto.nome).slice(0, 120) : null
  };
}

function normalizarEstado(bruto) {
  const estado = estadoPadrao();
  if (!bruto || typeof bruto !== 'object') return estado;
  if (bruto.usuarios && typeof bruto.usuarios === 'object' && !Array.isArray(bruto.usuarios)) {
    for (const [id, registro] of Object.entries(bruto.usuarios)) {
      const normalizado = normalizarRegistroUsuario(registro);
      if (normalizado) estado.usuarios[String(id)] = normalizado;
    }
  }
  if (bruto.exigencia && typeof bruto.exigencia === 'object' && bruto.exigencia.exigir === true) {
    const prazo = Math.min(PRAZO_EXIGENCIA_MAX_DIAS,
      Math.max(0, Math.floor(Number(bruto.exigencia.prazo_dias) || 0)));
    estado.exigencia = {
      exigir: true,
      prazo_dias: prazo,
      definido_em: bruto.exigencia.definido_em ? String(bruto.exigencia.definido_em) : null,
      definido_por: normalizarPor(bruto.exigencia.definido_por)
    };
  }
  if (Array.isArray(bruto.auditoria)) {
    estado.auditoria = bruto.auditoria
      .filter(a => a && typeof a === 'object' && a.acao)
      .map(a => ({
        em: a.em ? String(a.em) : null,
        acao: String(a.acao).slice(0, 40),
        por: normalizarPor(a.por),
        alvo: normalizarPor(a.alvo),
        detalhe: a.detalhe ? String(a.detalhe).slice(0, 200) : null
      }))
      .slice(-AUDITORIA_MAX);
  }
  return estado;
}

function registrarAuditoria(estado, entrada) {
  estado.auditoria = Array.isArray(estado.auditoria) ? estado.auditoria : [];
  estado.auditoria.push({
    em: entrada.em || null,
    acao: String(entrada.acao || '').slice(0, 40),
    por: normalizarPor(entrada.por),
    alvo: normalizarPor(entrada.alvo),
    detalhe: entrada.detalhe ? String(entrada.detalhe).slice(0, 200) : null
  });
  if (estado.auditoria.length > AUDITORIA_MAX) {
    estado.auditoria = estado.auditoria.slice(-AUDITORIA_MAX);
  }
  return estado;
}

// Exigência do ADM: prazo contado da definição. Antes do prazo é aviso;
// depois, quem não ativou é conduzido a ativar (sessão restrita à tela
// de ativação) — nunca fica sem caminho.
function situacaoExigencia(estado, agoraMs = Date.now()) {
  const exigencia = estado && estado.exigencia;
  if (!exigencia || exigencia.exigir !== true) {
    return { exigido: false, prazo_dias: null, prazo_ate: null, prazo_vencido: false, definido_por: null };
  }
  const definidoMs = exigencia.definido_em ? new Date(exigencia.definido_em).getTime() : NaN;
  const prazoAteMs = Number.isFinite(definidoMs)
    ? definidoMs + exigencia.prazo_dias * 86400000
    : agoraMs;
  return {
    exigido: true,
    prazo_dias: exigencia.prazo_dias,
    prazo_ate: new Date(prazoAteMs).toISOString(),
    prazo_vencido: agoraMs >= prazoAteMs,
    definido_por: exigencia.definido_por || null
  };
}

function registroDe(estado, funcionarioId) {
  if (!estado || !estado.usuarios) return null;
  return estado.usuarios[String(funcionarioId)] || null;
}

function bloqueadoAteMs(registro) {
  if (!registro || !registro.bloqueado_ate) return 0;
  const ms = new Date(registro.bloqueado_ate).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

module.exports = {
  PERIODO_SEGUNDOS,
  DIGITOS,
  JANELA_TOLERANCIA,
  DESAFIO_TTL_MS,
  PENDENTE_TTL_MS,
  EMAIL_CODIGO_TTL_MS,
  TENTATIVAS_MAX,
  BLOQUEIO_MS,
  RECUPERACAO_QUANTIDADE,
  PRAZO_EXIGENCIA_MAX_DIAS,
  base32Codificar,
  base32Decodificar,
  segredoManualFormatado,
  gerarSegredoTotp,
  hotpCodigo,
  totpCodigo,
  verificarTotp,
  uriOtpauth,
  chaveMestra,
  cifrarSegredo,
  decifrarSegredo,
  gerarCodigosRecuperacao,
  normalizarCodigoRecuperacao,
  pareceCodigoRecuperacao,
  hashCodigoRecuperacao,
  conferirRecuperacao,
  gerarCodigoEmail,
  hashCodigoEmail,
  conferirCodigoEmail,
  mascararEmail,
  estadoPadrao,
  normalizarEstado,
  normalizarPor,
  registrarAuditoria,
  situacaoExigencia,
  registroDe,
  bloqueadoAteMs
};
