'use strict';
/* Domínio próprio da loja do cliente (regra do dono 2026-12-17):
   o link automático /loja/<nome>-<id> continua sempre; além dele, a
   empresa pode cadastrar o domínio dela (ex.: loja.minhaempresa.com.br).
   Este módulo é puro: normaliza/valida o domínio, lê o host da
   requisição e resolve qual empresa é dona daquele host. Ativação de
   verdade exige custom domain no Render + apontamento DNS do cliente —
   aqui o status nunca finge "ativo": sem domínio = sem_dominio; com
   domínio salvo = aguardando_apontamento. */
const { domainToASCII } = require('node:url');

const HOST_PLATAFORMA = 'assados.onrender.com';
// Hosts que nenhuma empresa pode reivindicar como domínio próprio:
// a própria plataforma e infraestrutura compartilhada.
function dominioReservado(dominio) {
  return dominio === HOST_PLATAFORMA
    || dominio.endsWith('.onrender.com')
    || dominio === 'localhost'
    || dominio.endsWith('.localhost')
    || dominio.endsWith('.local')
    || dominio.endsWith('.internal');
}

/* Aceita "loja.empresa.com.br", com https://, caminho, porta ou ponto
   final — guarda só o host em minúsculas (punycode quando acentuado).
   Vazio = sem domínio (ok). Inválido devolve ok:false com o motivo. */
function normalizarDominioProprio(valor) {
  let bruto = String(valor == null ? '' : valor).trim().toLowerCase();
  if (!bruto) return { ok: true, dominio: '' };
  bruto = bruto.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  bruto = bruto.split(/[/?#]/)[0];
  bruto = bruto.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!bruto) return { ok: false, dominio: '', erro: 'Informe o domínio da loja, ex.: loja.suaempresa.com.br.' };
  if (bruto.includes('@') || bruto.includes(' ') || bruto.includes('_')) {
    return { ok: false, dominio: '', erro: 'Domínio inválido: use só letras, números, hífen e pontos, ex.: loja.suaempresa.com.br.' };
  }
  let dominio = '';
  try { dominio = domainToASCII(bruto); } catch (e) { dominio = ''; }
  if (!dominio) return { ok: false, dominio: '', erro: 'Domínio inválido: confira a escrita, ex.: loja.suaempresa.com.br.' };
  if (dominio.length > 253) return { ok: false, dominio: '', erro: 'Domínio longo demais (máximo 253 caracteres).' };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(dominio)) return { ok: false, dominio: '', erro: 'Informe um domínio, não um endereço IP.' };
  const rotulos = dominio.split('.');
  if (rotulos.length < 2) return { ok: false, dominio: '', erro: 'Domínio incompleto: falta a terminação, ex.: loja.suaempresa.com.br.' };
  for (const rotulo of rotulos) {
    if (!rotulo || rotulo.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(rotulo)) {
      return { ok: false, dominio: '', erro: 'Domínio inválido: cada parte entre pontos usa letras, números e hífen, sem começar ou terminar com hífen.' };
    }
  }
  const tld = rotulos[rotulos.length - 1];
  if (!/^[a-z]{2,}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) {
    return { ok: false, dominio: '', erro: 'Domínio inválido: a terminação deve ser como .com.br, .com ou .loja.' };
  }
  if (dominioReservado(dominio)) {
    return { ok: false, dominio: '', erro: 'Esse endereço é da plataforma e não pode ser o domínio da loja. Informe o domínio da sua empresa.' };
  }
  return { ok: true, dominio };
}

/* Host da requisição atrás do proxy do Render: x-forwarded-host manda;
   sem ele, o Host. Porta fora, minúsculas. */
function hostDaRequisicao(req) {
  const headers = (req && req.headers) || {};
  const bruto = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim().toLowerCase();
  return bruto.replace(/:\d+$/, '').replace(/\.$/, '');
}

/* configs: [{ empresa_id, dominio }] já normalizados. Devolve o
   empresa_id dono do host ou null (host desconhecido/plataforma). */
function resolverEmpresaPorDominio(host, configs) {
  const alvo = String(host || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!alvo || dominioReservado(alvo)) return null;
  for (const c of configs || []) {
    if (c && String(c.dominio || '').trim().toLowerCase() === alvo) {
      const id = Number(c.empresa_id);
      if (Number.isFinite(id) && id > 0) return id;
    }
  }
  return null;
}

/* Status honesto para a tela: o sistema não confirma DNS/Render, então
   nunca diz "ativo". */
function statusDominioProprio(dominio) {
  const d = String(dominio || '').trim();
  if (!d) return { dominio_proprio: '', dominio_status: 'sem_dominio', dominio_status_rotulo: 'Sem domínio próprio — vale o link automático da loja.' };
  return {
    dominio_proprio: d,
    dominio_status: 'aguardando_apontamento',
    dominio_status_rotulo: 'Aguardando apontamento: crie o registro CNAME de ' + d + ' para ' + HOST_PLATAFORMA + ' no provedor do seu domínio. O link automático continua funcionando.'
  };
}

module.exports = { HOST_PLATAFORMA, normalizarDominioProprio, hostDaRequisicao, resolverEmpresaPorDominio, statusDominioProprio };
