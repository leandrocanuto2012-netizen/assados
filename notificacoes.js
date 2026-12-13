'use strict';
/**
 * Notificações ao ADM da empresa (e-mail e celular/WhatsApp) — núcleo puro.
 *
 * Regras que este módulo garante (o servidor só orquestra transporte):
 * - Nada nasce ligado: sem opt-in explícito do ADM, nenhum canal e nenhum
 *   evento disparam (a empresa que nunca abriu a tela fica idêntica).
 * - Canal ligado exige destino válido: e-mail com formato real e celular
 *   brasileiro (DDD + 9 dígitos começando com 9, com ou sem o 55).
 * - Só evento escolhido dispara; desligado suprime na hora.
 * - Anti-spam por chave de dedupe: o mesmo aviso não sai de novo enquanto
 *   houver registro enviado/pendente, e tentativa falha não repete em
 *   menos de 1 hora.
 * - Status honesto: 'enviado' só depois da confirmação do transporte;
 *   sem canal configurado vira 'nao_enviado' com motivo — nunca finge.
 */

const CANAIS = ['email', 'whatsapp'];
const EVENTOS = [
  { id: 'assinatura_vencendo', rotulo: 'Assinatura vencendo (até 7 dias)' },
  { id: 'assinatura_vencida', rotulo: 'Assinatura vencida' },
  { id: 'conta_vencida', rotulo: 'Conta vencida em aberto' },
  { id: 'estoque_minimo', rotulo: 'Estoque abaixo do mínimo' },
  { id: 'novo_pedido_loja', rotulo: 'Novo pedido da loja' },
  { id: 'nova_candidatura', rotulo: 'Nova candidatura (vagas)' }
];
const EVENTO_IDS = EVENTOS.map(e => e.id);
// Destinos fictícios internos do botão "enviar teste": a tentativa passa
// pelo mesmo caminho de decisão, mas nada sai para terceiro.
const DESTINO_TESTE = { email: 'teste@interno.invalid', whatsapp: '5500000000000' };
const STATUS = ['enviado', 'pendente', 'nao_enviado', 'falha', 'suprimido'];

function configPadrao() {
  const eventos = {};
  EVENTO_IDS.forEach(id => { eventos[id] = false; });
  return {
    canais: {
      email: { ativo: false, destino: '' },
      whatsapp: { ativo: false, destino: '' }
    },
    eventos,
    opt_in: { ativo: false, por: null, em: null, canais: [] },
    atualizado_por: null,
    atualizado_em: null
  };
}

function normalizarConfig(bruta) {
  const cfg = configPadrao();
  const b = (bruta && typeof bruta === 'object' && !Array.isArray(bruta)) ? bruta : {};
  const canais = (b.canais && typeof b.canais === 'object') ? b.canais : {};
  for (const canal of CANAIS) {
    const c = (canais[canal] && typeof canais[canal] === 'object') ? canais[canal] : {};
    cfg.canais[canal] = {
      ativo: c.ativo === true,
      destino: typeof c.destino === 'string' ? c.destino.trim().slice(0, 254) : ''
    };
  }
  const eventos = (b.eventos && typeof b.eventos === 'object') ? b.eventos : {};
  for (const id of EVENTO_IDS) cfg.eventos[id] = eventos[id] === true;
  const opt = (b.opt_in && typeof b.opt_in === 'object') ? b.opt_in : {};
  cfg.opt_in = {
    ativo: opt.ativo === true,
    por: (opt.por && typeof opt.por === 'object')
      ? { nome: String(opt.por.nome || '').slice(0, 120), matricula: String(opt.por.matricula || '').slice(0, 60) }
      : null,
    em: typeof opt.em === 'string' ? opt.em : null,
    canais: Array.isArray(opt.canais) ? opt.canais.filter(c => CANAIS.includes(c)) : []
  };
  cfg.atualizado_por = (b.atualizado_por && typeof b.atualizado_por === 'object')
    ? { nome: String(b.atualizado_por.nome || '').slice(0, 120), matricula: String(b.atualizado_por.matricula || '').slice(0, 60) }
    : null;
  cfg.atualizado_em = typeof b.atualizado_em === 'string' ? b.atualizado_em : null;
  return cfg;
}

function emailValido(valor) {
  const v = String(valor == null ? '' : valor).trim();
  if (!v || v.length > 254 || /\s/.test(v)) return false;
  const m = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.exec(v);
  if (!m) return false;
  const [local, dominio] = v.split('@');
  if (!local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const rotulos = dominio.split('.');
  if (rotulos.length < 2) return false;
  if (rotulos.some(r => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(r))) return false;
  return /^[a-z]{2,}$/i.test(rotulos[rotulos.length - 1]);
}

/** Celular brasileiro: devolve '55DDD9XXXXXXXX' ou null. */
function celularBR(valor) {
  let d = String(valor == null ? '' : valor).replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 11) return null;
  const ddd = Number(d.slice(0, 2));
  if (!(ddd >= 11 && ddd <= 99)) return null;
  if (d[2] !== '9') return null; // celular: nono dígito
  if (/^(\d)\1{10}$/.test(d)) return null; // 11111111111 etc.
  return '55' + d;
}

/**
 * Valida o corpo de salvamento contra a config atual (campos ausentes
 * mantêm o valor atual). Devolve { config } ou { erro }.
 */
function validarSalvar(corpo, atualBruta) {
  const corpoObj = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!corpoObj) return { erro: 'Informe a configuração de notificações.' };
  const atual = normalizarConfig(atualBruta);
  const nova = normalizarConfig(atual);

  if (corpoObj.canais !== undefined) {
    if (!corpoObj.canais || typeof corpoObj.canais !== 'object' || Array.isArray(corpoObj.canais)) {
      return { erro: 'Canais inválidos.' };
    }
    for (const chave of Object.keys(corpoObj.canais)) {
      if (!CANAIS.includes(chave)) return { erro: 'Canal desconhecido: ' + chave + '.' };
      const c = corpoObj.canais[chave];
      if (!c || typeof c !== 'object' || Array.isArray(c)) return { erro: 'Canal ' + chave + ' inválido.' };
      if (c.ativo !== undefined && typeof c.ativo !== 'boolean') {
        return { erro: 'O campo ativo do canal ' + chave + ' deve ser verdadeiro ou falso.' };
      }
      if (c.destino !== undefined && typeof c.destino !== 'string') {
        return { erro: 'Destino do canal ' + chave + ' inválido.' };
      }
      if (c.ativo !== undefined) nova.canais[chave].ativo = c.ativo;
      if (c.destino !== undefined) nova.canais[chave].destino = c.destino.trim().slice(0, 254);
    }
  }
  if (corpoObj.eventos !== undefined) {
    if (!corpoObj.eventos || typeof corpoObj.eventos !== 'object' || Array.isArray(corpoObj.eventos)) {
      return { erro: 'Eventos inválidos.' };
    }
    for (const [id, valor] of Object.entries(corpoObj.eventos)) {
      if (!EVENTO_IDS.includes(id)) return { erro: 'Evento desconhecido: ' + id + '.' };
      if (typeof valor !== 'boolean') return { erro: 'O evento ' + id + ' deve ser verdadeiro ou falso.' };
      nova.eventos[id] = valor;
    }
  }

  // Destino informado tem que ter formato válido mesmo com o canal
  // desligado (não guarda lixo); canal ligado exige destino válido.
  const email = nova.canais.email;
  if (email.destino && !emailValido(email.destino)) {
    return { erro: 'E-mail inválido — informe um endereço como nome@empresa.com.br.' };
  }
  if (email.ativo && !email.destino) {
    return { erro: 'Para ligar o e-mail, cadastre o endereço que vai receber os avisos.' };
  }
  email.destino = email.destino.toLowerCase();

  const whats = nova.canais.whatsapp;
  if (whats.destino) {
    const normalizado = celularBR(whats.destino);
    if (!normalizado) {
      return { erro: 'Celular inválido — informe DDD + número de celular, ex.: (41) 99999-8888.' };
    }
    whats.destino = normalizado;
  }
  if (whats.ativo && !whats.destino) {
    return { erro: 'Para ligar o WhatsApp, cadastre o celular que vai receber os avisos.' };
  }
  return { config: nova };
}

function canaisAtivos(config) {
  const cfg = normalizarConfig(config);
  return CANAIS.filter(c => cfg.canais[c].ativo);
}

/**
 * Aplica opt-in/opt-out: ligar qualquer canal registra quem/quando;
 * desligar todos registra a saída. Mudança sem troca de estado mantém
 * o registro original do opt-in.
 */
function aplicarOptIn(config, ator, agoraISO) {
  const cfg = normalizarConfig(config);
  const ativos = canaisAtivos(cfg);
  const quem = ator
    ? { nome: String(ator.nome || '').slice(0, 120), matricula: String(ator.matricula || '').slice(0, 60) }
    : null;
  if (ativos.length) {
    const jaEra = cfg.opt_in.ativo
      && cfg.opt_in.canais.length === ativos.length
      && ativos.every(c => cfg.opt_in.canais.includes(c));
    if (!jaEra) cfg.opt_in = { ativo: true, por: quem, em: agoraISO, canais: ativos };
  } else if (cfg.opt_in.ativo) {
    cfg.opt_in = { ativo: false, por: quem, em: agoraISO, canais: [] };
  }
  cfg.atualizado_por = quem;
  cfg.atualizado_em = agoraISO;
  return cfg;
}

/**
 * Decisão de disparo para um evento: quais canais tentam e quais são
 * suprimidos (evento não escolhido ou canal desligado = nem tenta).
 */
function decisaoDisparo(config, evento) {
  const cfg = normalizarConfig(config);
  if (!EVENTO_IDS.includes(evento)) return { tentar: [], suprimidos: [], motivo: 'evento_desconhecido' };
  if (cfg.eventos[evento] !== true) return { tentar: [], suprimidos: canaisAtivos(cfg), motivo: 'evento_desligado' };
  const tentar = canaisAtivos(cfg);
  return {
    tentar,
    suprimidos: CANAIS.filter(c => !tentar.includes(c)),
    motivo: tentar.length ? null : 'nenhum_canal_ligado'
  };
}

/**
 * Dedupe anti-spam: bloqueia se já existe registro (não-teste) do mesmo
 * evento+canal+chave enviado/pendente, ou tentativa falha/não-enviada
 * há menos de 1 hora. Depois disso, verificar de novo pode retentar
 * (ex.: o ADM configurou o SMTP e clicou em verificar).
 */
function dedupeBloqueia(registros, evento, canal, chave, agoraMs) {
  if (!chave) return false;
  const agora = Number.isFinite(agoraMs) ? agoraMs : Date.now();
  return (registros || []).some(r => {
    if (!r || r.teste === true) return false;
    if (r.evento !== evento || r.canal !== canal || r.dedupe !== chave) return false;
    if (r.status === 'enviado' || r.status === 'pendente') return true;
    if (r.status === 'nao_enviado' || r.status === 'falha') {
      const quando = Date.parse(r.criado_em || '');
      return Number.isFinite(quando) && (agora - quando) < 3600000;
    }
    return false;
  });
}

/** Faixa do aviso de vencimento: 7, 3 ou 1 dia (null fora da janela). */
function faixaVencimento(diasRestantes) {
  const d = Number(diasRestantes);
  if (!Number.isFinite(d) || d < 0 || d > 7) return null;
  if (d <= 1) return 1;
  if (d <= 3) return 3;
  return 7;
}

module.exports = {
  CANAIS,
  EVENTOS,
  EVENTO_IDS,
  DESTINO_TESTE,
  STATUS,
  configPadrao,
  normalizarConfig,
  emailValido,
  celularBR,
  validarSalvar,
  canaisAtivos,
  aplicarOptIn,
  decisaoDisparo,
  dedupeBloqueia,
  faixaVencimento
};
