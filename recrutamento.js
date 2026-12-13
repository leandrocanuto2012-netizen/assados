'use strict';
/**
 * Recrutamento e Seleção (vagas das empresas) — núcleo puro.
 * Estado por empresa em configuracoes_sistema (chave 'recrutamento').
 * Sem publicar vaga, nada muda para a empresa (Assados idêntica).
 * Dado pessoal de candidato só existe dentro do estado da empresa da
 * vaga; exclusão LGPD apaga o candidato e suas aplicações.
 */
const crypto = require('crypto');

const ETAPAS_PADRAO = [
  { id: 'triagem', rotulo: 'Triagem' },
  { id: 'teste', rotulo: 'Teste' },
  { id: 'entrevista', rotulo: 'Entrevista' },
  { id: 'proposta', rotulo: 'Proposta' },
  { id: 'contratado', rotulo: 'Contratado' },
  { id: 'reprovado', rotulo: 'Reprovado' }
];
const TIPOS_VAGA = ['CLT', 'PJ', 'Estágio', 'Temporário', 'Autônomo', 'Outro'];
const LIMITES = { vagas: 200, candidatos: 2000, testes: 100, perguntas: 50, aplicacoes: 4000, auditoria: 500 };

function estadoPadrao() {
  return { vagas: [], candidatos: [], testes: [], aplicacoes: [], liberacoes_rh: [], etapas: ETAPAS_PADRAO.map(e => ({ ...e })), auditoria: [] };
}
function arr(v) { return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; }
function normalizarEstado(bruto) {
  const b = (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) ? bruto : {};
  const e = estadoPadrao();
  e.vagas = arr(b.vagas); e.candidatos = arr(b.candidatos); e.testes = arr(b.testes);
  e.aplicacoes = arr(b.aplicacoes); e.liberacoes_rh = arr(b.liberacoes_rh); e.auditoria = arr(b.auditoria);
  if (Array.isArray(b.etapas) && b.etapas.length) {
    const etapas = b.etapas.filter(x => x && x.id && x.rotulo).map(x => ({ id: String(x.id).slice(0, 40), rotulo: String(x.rotulo).slice(0, 60) }));
    if (etapas.length >= 2) e.etapas = etapas;
  }
  return e;
}
function novoId(prefixo) { return prefixo + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(5).toString('hex'); }
function texto(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
function emailValido(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim()) && String(v).length <= 254; }
function telefoneValido(v) { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 && d.length <= 13; }
function dataValida(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v + 'T12:00:00Z')); }

function validarVaga(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados da vaga.' };
  const base = atual || {};
  const vaga = {
    cargo: texto(c.cargo !== undefined ? c.cargo : base.cargo, 120),
    area: texto(c.area !== undefined ? c.area : base.area, 80),
    unidade: texto(c.unidade !== undefined ? c.unidade : base.unidade, 120),
    unidade_id: c.unidade_id !== undefined ? (Number(c.unidade_id) || null) : (base.unidade_id || null),
    tipo: texto(c.tipo !== undefined ? c.tipo : (base.tipo || 'CLT'), 30),
    salario: c.salario !== undefined ? (c.salario === null || c.salario === '' ? null : Number(c.salario)) : (base.salario ?? null),
    mostrar_salario: c.mostrar_salario !== undefined ? c.mostrar_salario === true : base.mostrar_salario === true,
    descricao: texto(c.descricao !== undefined ? c.descricao : base.descricao, 8000),
    requisitos: texto(c.requisitos !== undefined ? c.requisitos : base.requisitos, 8000),
    prazo: c.prazo !== undefined ? (c.prazo || null) : (base.prazo || null)
  };
  if (vaga.cargo.length < 2) return { erro: 'Informe o cargo da vaga.' };
  if (!TIPOS_VAGA.includes(vaga.tipo)) return { erro: 'Tipo de vaga inválido. Use: ' + TIPOS_VAGA.join(', ') + '.' };
  if (vaga.salario !== null && (!Number.isFinite(vaga.salario) || vaga.salario < 0 || vaga.salario > 10000000)) return { erro: 'Salário inválido.' };
  if (vaga.prazo && !dataValida(vaga.prazo)) return { erro: 'Prazo inválido (use AAAA-MM-DD).' };
  return { vaga };
}
function vagaAberta(vaga, hojeISO) {
  return !!vaga && vaga.publicada === true && (!vaga.prazo || String(vaga.prazo) >= hojeISO);
}
function vagaPublica(vaga) {
  return {
    id: vaga.id, cargo: vaga.cargo, area: vaga.area || '', unidade: vaga.unidade || '',
    tipo: vaga.tipo, salario: vaga.mostrar_salario ? vaga.salario : null,
    mostrar_salario: vaga.mostrar_salario === true,
    descricao: vaga.descricao || '', requisitos: vaga.requisitos || '', prazo: vaga.prazo || null,
    publicada_em: vaga.publicada_em || null
  };
}
function validarCandidatura(corpo) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe seus dados para se candidatar.' };
  if (c.consentimento_lgpd !== true) return { erro: 'É preciso aceitar o uso dos seus dados para este processo seletivo (LGPD).' };
  const nome = texto(c.nome, 160);
  const email = texto(c.email, 254).toLowerCase();
  const telefone = texto(c.telefone, 30);
  if (nome.length < 3) return { erro: 'Informe seu nome completo.' };
  if (!emailValido(email)) return { erro: 'Informe um e-mail válido.' };
  if (telefone && !telefoneValido(telefone)) return { erro: 'Telefone inválido (DDD + número).' };
  let arquivo = null;
  if (c.curriculo_arquivo) {
    const a = c.curriculo_arquivo;
    if (!a || typeof a !== 'object') return { erro: 'Arquivo de currículo inválido.' };
    const nomeArq = texto(a.nome, 160);
    const dados = String(a.dados_base64 || '');
    if (!/\.(pdf|txt|doc|docx)$/i.test(nomeArq)) return { erro: 'Currículo: envie PDF, TXT, DOC ou DOCX.' };
    if (!/^[A-Za-z0-9+/=\s]+$/.test(dados) || dados.length > 700000) return { erro: 'Currículo muito grande (máximo ~500 KB) ou inválido.' };
    arquivo = { nome: nomeArq, dados_base64: dados.replace(/\s/g, ''), tamanho: Math.floor(dados.length * 3 / 4) };
  }
  const documentos = [];
  if (c.documentos !== undefined) {
    if (!Array.isArray(c.documentos) || c.documentos.length > 5) return { erro: 'Documentos: envie no máximo 5 arquivos.' };
    for (const d of c.documentos) {
      if (!d || typeof d !== 'object') return { erro: 'Documento inválido.' };
      const nomeDoc = texto(d.nome, 160);
      const dados = String(d.dados_base64 || '');
      if (!/\.(pdf|txt|doc|docx|jpg|jpeg|png)$/i.test(nomeDoc)) return { erro: 'Documento "' + nomeDoc + '": envie PDF, TXT, DOC, DOCX, JPG ou PNG.' };
      if (!/^[A-Za-z0-9+/=\s]+$/.test(dados) || dados.length > 700000) return { erro: 'Documento "' + nomeDoc + '" muito grande (máximo ~500 KB) ou inválido.' };
      documentos.push({ id: novoId('doc'), tipo: texto(d.tipo, 60) || 'documento', nome: nomeDoc, dados_base64: dados.replace(/\s/g, ''), tamanho: Math.floor(dados.length * 3 / 4) });
    }
  }
  return { candidato: { nome, email, telefone, banco_talentos_opt_in: c.banco_talentos_opt_in === true, curriculo_texto: texto(c.curriculo_texto, 20000), curriculo_arquivo: arquivo, documentos, consentimento_lgpd: true } };
}
function validarTeste(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados do teste.' };
  const base = atual || {};
  const titulo = texto(c.titulo !== undefined ? c.titulo : base.titulo, 160);
  if (titulo.length < 2) return { erro: 'Informe o título do teste.' };
  const perguntasBrutas = c.perguntas !== undefined ? c.perguntas : base.perguntas;
  if (!Array.isArray(perguntasBrutas) || !perguntasBrutas.length) return { erro: 'O teste precisa de pelo menos uma pergunta.' };
  if (perguntasBrutas.length > LIMITES.perguntas) return { erro: 'Máximo de ' + LIMITES.perguntas + ' perguntas por teste.' };
  const perguntas = [];
  for (let i = 0; i < perguntasBrutas.length; i++) {
    const p = perguntasBrutas[i] || {};
    const enunciado = texto(p.enunciado, 2000);
    if (enunciado.length < 2) return { erro: 'Pergunta ' + (i + 1) + ': informe o enunciado.' };
    if (p.tipo === 'dissertativa') { perguntas.push({ id: p.id || novoId('perg'), tipo: 'dissertativa', enunciado, alternativas: [], gabarito: null }); continue; }
    const alternativas = (Array.isArray(p.alternativas) ? p.alternativas : []).map(a => texto(a, 500)).filter(Boolean);
    if (alternativas.length < 2 || alternativas.length > 8) return { erro: 'Pergunta ' + (i + 1) + ': múltipla escolha precisa de 2 a 8 alternativas.' };
    const gabarito = Number(p.gabarito);
    if (!Number.isInteger(gabarito) || gabarito < 0 || gabarito >= alternativas.length) return { erro: 'Pergunta ' + (i + 1) + ': marque a alternativa correta (gabarito).' };
    perguntas.push({ id: p.id || novoId('perg'), tipo: 'multipla', enunciado, alternativas, gabarito });
  }
  const tempo = c.tempo_minutos !== undefined ? Number(c.tempo_minutos) : (base.tempo_minutos || 30);
  if (!Number.isFinite(tempo) || tempo < 1 || tempo > 480) return { erro: 'Tempo do teste: entre 1 e 480 minutos.' };
  return { teste: { titulo, descricao: texto(c.descricao !== undefined ? c.descricao : base.descricao, 4000), tempo_minutos: Math.round(tempo), embaralhar: c.embaralhar !== undefined ? c.embaralhar === true : base.embaralhar !== false, perguntas } };
}
// Perguntas para o candidato: sem gabarito, ordem embaralhada se configurado.
function perguntasParaCandidato(teste, aleatorio) {
  const lista = (teste.perguntas || []).map(p => ({ id: p.id, tipo: p.tipo, enunciado: p.enunciado, alternativas: [...(p.alternativas || [])] }));
  if (teste.embaralhar) {
    const rnd = aleatorio || Math.random;
    for (let i = lista.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lista[i], lista[j]] = [lista[j], lista[i]]; }
    lista.forEach(p => { for (let i = p.alternativas.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p.alternativas[i], p.alternativas[j]] = [p.alternativas[j], p.alternativas[i]]; } });
  }
  return lista;
}
// Correção: múltipla escolha por texto da alternativa (ordem embaralhada
// não quebra); dissertativa fica para o RH ler. Nota = % das múltiplas.
function corrigir(teste, respostas) {
  const r = (respostas && typeof respostas === 'object' && !Array.isArray(respostas)) ? respostas : {};
  let total = 0, acertos = 0;
  const detalhe = (teste.perguntas || []).map(p => {
    const resp = r[p.id];
    if (p.tipo === 'dissertativa') return { pergunta_id: p.id, tipo: p.tipo, enunciado: p.enunciado, resposta: texto(resp, 8000), correta: null };
    total += 1;
    const corretaTexto = p.alternativas[p.gabarito];
    const ok = typeof resp === 'string' && resp.trim() === String(corretaTexto).trim();
    if (ok) acertos += 1;
    return { pergunta_id: p.id, tipo: p.tipo, enunciado: p.enunciado, resposta: texto(resp, 500), correta: ok, gabarito: corretaTexto };
  });
  return { acertos, total_multipla: total, nota: total ? Math.round(acertos / total * 1000) / 10 : null, detalhe };
}
function tokenHash(token) { return crypto.createHash('sha256').update(String(token || '')).digest('hex'); }
function novoToken() { return crypto.randomBytes(24).toString('hex'); }
function auditar(estado, ator, acao, detalhe, agoraISO) {
  estado.auditoria = estado.auditoria || [];
  estado.auditoria.push({ em: agoraISO, ator: ator ? { nome: texto(ator.nome, 120), matricula: texto(ator.matricula, 60) } : null, acao, detalhe: texto(detalhe, 500) });
  estado.auditoria = estado.auditoria.slice(-LIMITES.auditoria);
}
function liberacaoRhDe(estado, funcionarioId) {
  const id = String(funcionarioId ?? '');
  return (estado.liberacoes_rh || []).find(l => String(l.funcionario_id) === id) || null;
}
module.exports = { ETAPAS_PADRAO, TIPOS_VAGA, LIMITES, estadoPadrao, normalizarEstado, novoId, texto, emailValido, validarVaga, vagaAberta, vagaPublica, validarCandidatura, validarTeste, perguntasParaCandidato, corrigir, tokenHash, novoToken, auditar, liberacaoRhDe };
