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
// Campo de texto de verdade: objeto/array/booleano/número não vira
// "[object Object]" nem "123" em silêncio (2026-12-13, matriz de
// duplicidade/vazios). Ausente/null = não informado.
function campoTexto(c, campo, rotulo, max, base) {
  const v = c[campo] !== undefined ? c[campo] : base;
  if (v === undefined || v === null) return { valor: '' };
  if (typeof v !== 'string') return { erro: rotulo + ' inválido — informe um texto.' };
  return { valor: v.trim().slice(0, max) };
}
function emailValido(v) { return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) && v.trim().length <= 254; }
function digitosTelefone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}
function telefoneValido(v) {
  if (typeof v !== 'string') return false;
  const d = digitosTelefone(v);
  // DDD + 8/9 dígitos, DDD não pode ser 00 e número todo repetido é lixo.
  return (d.length === 10 || d.length === 11) && !d.startsWith('0') && !/^(\d)\1+$/.test(d);
}
function dataValida(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
// Chave de comparação sem acento/caixa/espaço duplo (duplicidade).
function chaveTexto(v) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function validarVaga(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados da vaga.' };
  const base = atual || {};
  const campos = {};
  for (const [campo, rotulo, max] of [['cargo', 'Cargo da vaga', 120], ['area', 'Área da vaga', 80], ['unidade', 'Unidade da vaga', 120], ['tipo', 'Tipo de vaga', 30], ['descricao', 'Descrição da vaga', 8000], ['requisitos', 'Requisitos da vaga', 8000]]) {
    const r = campoTexto(c, campo, rotulo, max, campo === 'tipo' ? (base.tipo || 'CLT') : base[campo]);
    if (r.erro) return r;
    campos[campo] = r.valor;
  }
  let unidadeId = base.unidade_id || null;
  if (c.unidade_id !== undefined) {
    if (c.unidade_id === null || c.unidade_id === '') unidadeId = null;
    else if (typeof c.unidade_id === 'number' && Number.isInteger(c.unidade_id) && c.unidade_id > 0) unidadeId = c.unidade_id;
    else if (typeof c.unidade_id === 'string' && /^\d+$/.test(c.unidade_id.trim())) unidadeId = Number(c.unidade_id);
    else return { erro: 'Unidade da vaga inválida — escolha uma unidade da empresa.' };
  }
  let salario = base.salario ?? null;
  if (c.salario !== undefined) {
    if (c.salario === null || (typeof c.salario === 'string' && c.salario.trim() === '')) salario = null;
    else if (typeof c.salario === 'number' && Number.isFinite(c.salario)) salario = c.salario;
    else if (typeof c.salario === 'string' && /^-?\d+([.,]\d+)?$/.test(c.salario.trim())) salario = Number(c.salario.trim().replace(',', '.'));
    else return { erro: 'Salário inválido — informe um número (ex.: 2500 ou 2500,00) ou deixe em branco.' };
  }
  if (c.mostrar_salario !== undefined && typeof c.mostrar_salario !== 'boolean') return { erro: 'Mostrar salário inválido — marque sim ou não.' };
  let prazo = base.prazo || null;
  if (c.prazo !== undefined) {
    if (c.prazo === null || (typeof c.prazo === 'string' && c.prazo.trim() === '')) prazo = null;
    else if (typeof c.prazo === 'string') prazo = c.prazo.trim();
    else return { erro: 'Prazo inválido — informe uma data (AAAA-MM-DD) ou deixe em branco.' };
  }
  const vaga = {
    ...campos,
    unidade_id: unidadeId,
    salario,
    mostrar_salario: c.mostrar_salario !== undefined ? c.mostrar_salario : base.mostrar_salario === true,
    prazo
  };
  if (vaga.cargo.length < 2) return { erro: 'Informe o cargo da vaga (pelo menos 2 letras).' };
  if (!TIPOS_VAGA.includes(vaga.tipo)) return { erro: 'Tipo de vaga inválido. Use: ' + TIPOS_VAGA.join(', ') + '.' };
  if (vaga.salario !== null && (vaga.salario < 0 || vaga.salario > 10000000)) return { erro: 'Salário inválido — informe um valor entre zero e 10.000.000 ou deixe em branco.' };
  if (vaga.prazo && !dataValida(vaga.prazo)) return { erro: 'Prazo inválido — essa data não existe; use AAAA-MM-DD.' };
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
// Duplicidade de vaga: conteúdo idêntico (cargo/área/unidade/tipo/
// salário/descrição/requisitos/prazo) na mesma empresa é a mesma vaga
// submetida de novo. Mesmo cargo com descrição/turno diferente continua
// permitido (duas vagas reais do mesmo cargo).
function mesmaVaga(a, b) {
  if (!a || !b) return false;
  return chaveTexto(a.cargo) === chaveTexto(b.cargo)
    && chaveTexto(a.area) === chaveTexto(b.area)
    && chaveTexto(a.unidade) === chaveTexto(b.unidade)
    && Number(a.unidade_id || 0) === Number(b.unidade_id || 0)
    && chaveTexto(a.tipo) === chaveTexto(b.tipo)
    && Number(a.salario || 0) === Number(b.salario || 0)
    && chaveTexto(a.descricao) === chaveTexto(b.descricao)
    && chaveTexto(a.requisitos) === chaveTexto(b.requisitos)
    && String(a.prazo || '') === String(b.prazo || '');
}
function vagaDuplicada(vagas, candidata, ignorarId) {
  return (vagas || []).find(v => String(v.id) !== String(ignorarId || '') && mesmaVaga(v, candidata)) || null;
}
// Duplicidade de teste: mesmo título e mesmas perguntas/gabarito.
function mesmoTeste(a, b) {
  if (!a || !b || chaveTexto(a.titulo) !== chaveTexto(b.titulo)) return false;
  const perguntas = t => (t.perguntas || []).map(p => [p.tipo, chaveTexto(p.enunciado), (p.alternativas || []).map(chaveTexto).join('|'), p.gabarito].join('::')).join(';;');
  return perguntas(a) === perguntas(b);
}
function testeDuplicado(testes, candidato, ignorarId) {
  return (testes || []).find(t => String(t.id) !== String(ignorarId || '') && mesmoTeste(t, candidato)) || null;
}
// Arquivo do candidato: extensão permitida E conteúdo compatível
// (executável renomeado para .pdf é recusado), nunca vazio.
function validarArquivoCandidato(a, rotulo, extensoes) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return { erro: rotulo + ' inválido — envie o arquivo de novo.' };
  if (typeof a.nome !== 'string' || !a.nome.trim()) return { erro: rotulo + ' sem nome — envie o arquivo de novo.' };
  const nomeArq = a.nome.trim().slice(0, 160);
  const ext = (nomeArq.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!ext || !extensoes.includes(ext.toLowerCase())) return { erro: rotulo + ' "' + nomeArq + '": tipo não permitido. Envie ' + extensoes.map(e => e.toUpperCase()).join(', ') + '.' };
  if (typeof a.dados_base64 !== 'string' || !a.dados_base64.trim()) return { erro: rotulo + ' "' + nomeArq + '" está vazio — envie o arquivo com conteúdo.' };
  const dados = a.dados_base64.replace(/\s/g, '');
  if (dados.length > 700000) return { erro: rotulo + ' "' + nomeArq + '" muito grande (máximo ~500 KB). Reduza o arquivo e envie de novo.' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dados) || dados.length % 4 !== 0) return { erro: rotulo + ' "' + nomeArq + '" inválido ou corrompido — envie o arquivo de novo.' };
  const buf = Buffer.from(dados, 'base64');
  if (!buf.length) return { erro: rotulo + ' "' + nomeArq + '" está vazio — envie o arquivo com conteúdo.' };
  const comeca = (bytes) => bytes.every((b, i) => buf[i] === b);
  const tipo = ext.toLowerCase();
  const compativel = tipo === 'pdf' ? buf.subarray(0, 5).toString('latin1') === '%PDF-'
    : tipo === 'png' ? comeca([0x89, 0x50, 0x4e, 0x47])
    : (tipo === 'jpg' || tipo === 'jpeg') ? comeca([0xff, 0xd8, 0xff])
    : tipo === 'docx' ? comeca([0x50, 0x4b, 0x03, 0x04])
    : tipo === 'doc' ? comeca([0xd0, 0xcf, 0x11, 0xe0])
    : tipo === 'txt' ? !buf.includes(0)
    : false;
  if (!compativel) return { erro: rotulo + ' "' + nomeArq + '": o conteúdo não é um ' + tipo.toUpperCase() + ' de verdade. Envie o arquivo original.' };
  return { arquivo: { nome: nomeArq, dados_base64: dados, tamanho: buf.length } };
}
function validarCandidatura(corpo) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe seus dados para se candidatar.' };
  if (c.consentimento_lgpd !== true) return { erro: 'É preciso aceitar o uso dos seus dados para este processo seletivo (LGPD).' };
  if (c.banco_talentos_opt_in !== undefined && typeof c.banco_talentos_opt_in !== 'boolean') return { erro: 'Banco de talentos inválido — marque sim ou não.' };
  const nomeR = campoTexto(c, 'nome', 'Nome completo', 160);
  if (nomeR.erro) return nomeR;
  const emailR = campoTexto(c, 'email', 'E-mail', 254);
  if (emailR.erro) return emailR;
  const telR = campoTexto(c, 'telefone', 'Telefone', 30);
  if (telR.erro) return telR;
  const currR = campoTexto(c, 'curriculo_texto', 'Currículo em texto', 20000);
  if (currR.erro) return currR;
  const nome = nomeR.valor;
  const email = emailR.valor.toLowerCase();
  const telefone = telR.valor;
  if (nome.length < 3) return { erro: 'Informe seu nome completo.' };
  if (!emailValido(email)) return { erro: 'Informe um e-mail válido (ex.: nome@empresa.com).' };
  if (telefone && !telefoneValido(telefone)) return { erro: 'Telefone inválido — informe DDD + número (ex.: (41) 99999-9999) ou deixe em branco.' };
  let arquivo = null;
  if (c.curriculo_arquivo !== undefined && c.curriculo_arquivo !== null) {
    const r = validarArquivoCandidato(c.curriculo_arquivo, 'Currículo', ['pdf', 'txt', 'doc', 'docx']);
    if (r.erro) return r;
    arquivo = r.arquivo;
  }
  const documentos = [];
  if (c.documentos !== undefined) {
    if (!Array.isArray(c.documentos)) return { erro: 'Documentos inválidos — envie a lista de arquivos.' };
    if (c.documentos.length > 5) return { erro: 'Documentos: envie no máximo 5 arquivos por vez.' };
    for (const d of c.documentos) {
      const r = validarArquivoCandidato(d, 'Documento', ['pdf', 'txt', 'doc', 'docx', 'jpg', 'jpeg', 'png']);
      if (r.erro) return r;
      if (d.tipo !== undefined && typeof d.tipo !== 'string') return { erro: 'Tipo do documento inválido — informe um texto.' };
      documentos.push({ id: novoId('doc'), tipo: texto(d.tipo, 60) || 'documento', ...r.arquivo });
    }
  }
  return { candidato: { nome, email, telefone, banco_talentos_opt_in: c.banco_talentos_opt_in === true, curriculo_texto: currR.valor, curriculo_arquivo: arquivo, documentos, consentimento_lgpd: true } };
}
function validarTeste(corpo, atual) {
  const c = (corpo && typeof corpo === 'object' && !Array.isArray(corpo)) ? corpo : null;
  if (!c) return { erro: 'Informe os dados do teste.' };
  const base = atual || {};
  const tituloR = campoTexto(c, 'titulo', 'Título do teste', 160, base.titulo);
  if (tituloR.erro) return tituloR;
  const descricaoR = campoTexto(c, 'descricao', 'Descrição do teste', 4000, base.descricao);
  if (descricaoR.erro) return descricaoR;
  const titulo = tituloR.valor;
  if (titulo.length < 2) return { erro: 'Informe o título do teste (pelo menos 2 letras).' };
  const perguntasBrutas = c.perguntas !== undefined ? c.perguntas : base.perguntas;
  if (!Array.isArray(perguntasBrutas) || !perguntasBrutas.length) return { erro: 'O teste precisa de pelo menos uma pergunta.' };
  if (perguntasBrutas.length > LIMITES.perguntas) return { erro: 'Máximo de ' + LIMITES.perguntas + ' perguntas por teste.' };
  const perguntas = [];
  const enunciados = new Set();
  for (let i = 0; i < perguntasBrutas.length; i++) {
    const p = perguntasBrutas[i];
    if (!p || typeof p !== 'object' || Array.isArray(p)) return { erro: 'Pergunta ' + (i + 1) + ' inválida — confira os dados da pergunta.' };
    if (p.tipo !== undefined && p.tipo !== 'multipla' && p.tipo !== 'dissertativa') return { erro: 'Pergunta ' + (i + 1) + ': tipo inválido. Use múltipla escolha ou dissertativa.' };
    const enunciadoR = campoTexto(p, 'enunciado', 'Pergunta ' + (i + 1) + ': enunciado', 2000);
    if (enunciadoR.erro) return enunciadoR;
    const enunciado = enunciadoR.valor;
    if (enunciado.length < 2) return { erro: 'Pergunta ' + (i + 1) + ': informe o enunciado.' };
    if (enunciados.has(chaveTexto(enunciado))) return { erro: 'Pergunta ' + (i + 1) + ' repetida neste teste — apague a duplicada ou mude o enunciado.' };
    enunciados.add(chaveTexto(enunciado));
    const idPergunta = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 80) : novoId('perg');
    if (p.tipo === 'dissertativa') { perguntas.push({ id: idPergunta, tipo: 'dissertativa', enunciado, alternativas: [], gabarito: null }); continue; }
    if (!Array.isArray(p.alternativas)) return { erro: 'Pergunta ' + (i + 1) + ': informe as alternativas da múltipla escolha.' };
    const alternativas = [];
    for (const a of p.alternativas) {
      if (typeof a !== 'string') return { erro: 'Pergunta ' + (i + 1) + ': alternativa inválida — informe um texto.' };
      if (a.trim()) alternativas.push(a.trim().slice(0, 500));
    }
    if (alternativas.length < 2 || alternativas.length > 8) return { erro: 'Pergunta ' + (i + 1) + ': múltipla escolha precisa de 2 a 8 alternativas preenchidas.' };
    if (new Set(alternativas.map(chaveTexto)).size !== alternativas.length) return { erro: 'Pergunta ' + (i + 1) + ': há alternativas repetidas — deixe cada alternativa diferente.' };
    if (typeof p.gabarito !== 'number' || !Number.isInteger(p.gabarito) || p.gabarito < 0 || p.gabarito >= alternativas.length) return { erro: 'Pergunta ' + (i + 1) + ': marque a alternativa correta (gabarito).' };
    perguntas.push({ id: idPergunta, tipo: 'multipla', enunciado, alternativas, gabarito: p.gabarito });
  }
  let tempo = base.tempo_minutos || 30;
  if (c.tempo_minutos !== undefined) {
    if (typeof c.tempo_minutos === 'number' && Number.isFinite(c.tempo_minutos)) tempo = c.tempo_minutos;
    else if (typeof c.tempo_minutos === 'string' && /^\d+$/.test(c.tempo_minutos.trim())) tempo = Number(c.tempo_minutos);
    else return { erro: 'Tempo do teste inválido — informe os minutos (1 a 480).' };
  }
  if (tempo < 1 || tempo > 480) return { erro: 'Tempo do teste: entre 1 e 480 minutos.' };
  if (c.embaralhar !== undefined && typeof c.embaralhar !== 'boolean') return { erro: 'Embaralhar perguntas inválido — marque sim ou não.' };
  return { teste: { titulo, descricao: descricaoR.valor, tempo_minutos: Math.round(tempo), embaralhar: c.embaralhar !== undefined ? c.embaralhar : base.embaralhar !== false, perguntas } };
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
// Perfil (role/nivel) do funcionário criado na contratação, a partir do
// cargo da vaga. Sem isto todo contratado nascia role 'funcionario'
// nivel 1: um Atendente contratado não autenticava o caixa (exige
// nivel >= 3) nem tinha os módulos do cargo. Cargo cadastrado na
// empresa (com role/nivel próprios) manda; senão vale o mapa de cargos
// conhecidos (mesmos niveis de permissoes.js/dashboard). Recrutamento
// NUNCA cria administrador: cargo administrativo cai no padrão e o ADM
// promove depois, se for o caso.
const PERFIS_CARGO = [
  [/gerente/, 'gerente', 5],
  [/supervisor|coordenador|encarregado|chefe de/, 'supervisor', 4],
  [/financeiro|tesouraria|contabil/, 'financeiro', 4],
  [/\brh\b|recursos humanos/, 'rh', 4],
  [/atendente|atendimento/, 'atendente', 3],
  [/caixa/, 'caixa', 3],
  [/vendedor|vendas/, 'vendedor', 3],
  [/producao|produção/, 'producao', 2],
  [/operador/, 'operador', 1]
];
const ROLES_CONTRATACAO = new Set(['operador', 'producao', 'produção', 'caixa', 'vendedor', 'atendente', 'supervisor', 'financeiro', 'rh', 'gerente']);
function perfilContratacao(cargoVaga, cargoCadastrado) {
  const cadastrado = (cargoCadastrado && typeof cargoCadastrado === 'object') ? cargoCadastrado : null;
  if (cadastrado) {
    const role = chaveTexto(cadastrado.role);
    const nivel = Number(cadastrado.nivel_permissao);
    if (ROLES_CONTRATACAO.has(role) && Number.isFinite(nivel) && nivel >= 1 && nivel <= 5) {
      return { role, nivel_permissao: Math.round(nivel) };
    }
  }
  const cargo = chaveTexto(cargoVaga);
  for (const [re, role, nivel] of PERFIS_CARGO) {
    if (re.test(cargo)) return { role, nivel_permissao: nivel };
  }
  return { role: 'funcionario', nivel_permissao: 1 };
}
module.exports = { ETAPAS_PADRAO, TIPOS_VAGA, LIMITES, estadoPadrao, normalizarEstado, novoId, texto, emailValido, telefoneValido, digitosTelefone, chaveTexto, validarVaga, vagaAberta, vagaPublica, vagaDuplicada, testeDuplicado, validarCandidatura, validarTeste, perguntasParaCandidato, corrigir, tokenHash, novoToken, auditar, liberacaoRhDe, perfilContratacao };
