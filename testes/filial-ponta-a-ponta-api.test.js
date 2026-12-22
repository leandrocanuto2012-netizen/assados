'use strict';
/**
 * Filial ponta a ponta (Leandro 21/12/2026): criar filial, contratar
 * pela vaga do site PARA a filial, ponto -> holerite, eventos/agenda,
 * remessa matriz -> filial (receber e recusar com estorno), mesa/
 * comanda na filial, caixa da filial (abrir, vender, conferir saldo,
 * fechar creditando a tesouraria) e permissões do funcionário da
 * filial (só vê/opera a própria unidade). Empresa fictícia local,
 * sem tocar na Assados.
 * Executar: node --test testes/filial-ponta-a-ponta-api.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assados-filial-e2e-'));
const DATA_FILE = path.join(DIR, 'data.json');
// Credenciais sintéticas locais, não são credenciais reais.
const SENHA = 'teste-filial-e2e-123';

let child = null;
let base = '';
let porta = 0;
let logs = '';

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function portaFree() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

async function subir() {
  logs = '';
  child = spawn(process.execPath, ['server-supabase.js'], {
    cwd: RAIZ,
    env: {
      ...process.env, PORT: String(porta), DATA_FILE, BACKUP_ENABLED: 'false',
      SUPABASE_URL: '', SUPABASE_KEY: '', WHATSAPP_WEBHOOK_TOKEN: '',
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  base = `http://127.0.0.1:${porta}`;
  const limite = Date.now() + 20000;
  while (Date.now() < limite) {
    if (child.exitCode !== null) throw new Error('Servidor encerrou ao iniciar:\n' + logs);
    try { const r = await fetch(base + '/api/status'); if (r.ok) return; } catch { /* subindo */ }
    await dormir(150);
  }
  throw new Error('Servidor não subiu em 20s:\n' + logs);
}

async function parar() {
  if (!child) return;
  const atual = child; child = null;
  atual.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { atual.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 4000);
    atual.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function api(caminho, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const resposta = await fetch(base + caminho, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try { json = await resposta.json(); } catch { /* sem JSON */ }
  return { status: resposta.status, json };
}

before(async () => { porta = await portaFree(); });
after(async () => { await parar(); fs.rmSync(DIR, { recursive: true, force: true }); });

test('filial ponta a ponta: criar filial, contratar pela vaga, holerite, eventos, remessa, mesa/comanda e caixa da filial', async () => {
  await subir();

  // 1) Empresa fictícia + ADM.
  const cadastro = await api('/api/cadastro-empresa', {
    method: 'POST',
    body: { nome_empresa: 'Empresa Filial Teste', nome_adm: 'Adm Filial', email: 'adm.filial@exemplo.com', matricula: 'ADM-FILIAL', senha: SENHA }
  });
  assert.equal(cadastro.json.sucesso, true, JSON.stringify(cadastro.json));
  const empresaId = cadastro.json.empresa.id;
  const loginAdm = await api('/api/login', { method: 'POST', body: { nome_empresa: String(empresaId), matricula: 'ADM-FILIAL', senha: SENHA } });
  assert.equal(loginAdm.status, 200, JSON.stringify(loginAdm.json));
  const token = loginAdm.json.token || loginAdm.json.sessao_token;
  assert.ok(token);

  // 2) Criar filial (sem login 401; matriz já existe).
  assert.equal((await api('/api/unidades/salvar', { method: 'POST', body: { nome: 'Filial Sem Login', tipo: 'filial' } })).status, 401);
  let unidades = (await api('/api/unidades', { token })).json.unidades;
  const matriz = unidades.find(u => u.tipo === 'matriz' || u.e_matriz) || unidades[0];
  assert.ok(matriz, 'matriz existe: ' + JSON.stringify(unidades));
  const criarFilial = await api('/api/unidades/salvar', { method: 'POST', token, body: { nome: 'Filial Centro Teste', tipo: 'filial', cidade: 'Curitiba' } });
  assert.equal(criarFilial.json.sucesso, true, JSON.stringify(criarFilial.json));
  unidades = (await api('/api/unidades', { token })).json.unidades;
  const filial = unidades.find(u => u.nome === 'Filial Centro Teste');
  assert.ok(filial && Number(filial.id) !== Number(matriz.id), JSON.stringify(unidades));

  // 3) Cargo Gerente (quem opera a filial) com hora extra confirmada (base do holerite).
  const cargosAntes = await api('/api/cargos', { token });
  const caixaAntes = (cargosAntes.json.cargos || []).find(c => c.nome === 'Gerente');
  const cargo = await api('/api/cargos', { method: 'POST', token, body: { id: caixaAntes ? caixaAntes.id : null, nome: 'Gerente', salario_base: 4500, valor_hora_extra: 30, percentual_adicional_extra: 50, percentual_feriado: 100, role: 'gerente', nivel_permissao: 5 } });
  assert.equal(cargo.json.sucesso, true, JSON.stringify(cargo.json));

  // Horário de acesso 24h nesta empresa fictícia (senão o login da
  // contratada fora de 07:00-19:00 pede código de liberação e o teste
  // dependeria do relógio).
  const horario = await api('/api/ti/horario-acesso', { method: 'POST', token, body: { ativo: true, inicio: '00:00', fim: '00:00', dias: [0, 1, 2, 3, 4, 5, 6] } });
  assert.equal(horario.json.sucesso, true, JSON.stringify(horario.json));

  // 4) Vaga do site PARA a filial -> conta candidato -> candidatar.
  const hoje = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const vaga = await api('/api/recrutamento/vagas', { method: 'POST', token, body: { cargo: 'Gerente', tipo: 'CLT', unidade_id: filial.id, unidade: filial.nome, salario: 4500, inscricao_inicio: hoje, inscricao_fim: '2099-12-31' } });
  assert.equal(vaga.json.sucesso, true, JSON.stringify(vaga.json));
  assert.equal(Number(vaga.json.vaga.unidade_id), Number(filial.id));
  const vagaId = vaga.json.vaga.id;
  await api('/api/recrutamento/vagas/' + vagaId + '/processo', { method: 'POST', token, body: { triagem_descricao: 'Triagem caixa filial', tem_teste: false } });
  await api('/api/recrutamento/vagas/' + vagaId, { method: 'POST', token, body: { acao: 'publicar' } });
  const publico = await api('/api/publico/vagas/' + empresaId);
  assert.equal(publico.json.vagas.length, 1, JSON.stringify(publico.json));
  const conta = await api('/api/publico/vagas/' + empresaId + '/candidato/conta', { method: 'POST', body: { nome: 'Carla Filial', email: 'carla.filial@exemplo.com', telefone: '(41) 99999-0002', senha: 'senha-carla-123', consentimento_lgpd: true } });
  assert.equal(conta.json.sucesso, true, JSON.stringify(conta.json));
  const tokCand = conta.json.token_candidato;
  const candidatura = await api('/api/publico/vagas/' + empresaId + '/' + vagaId + '/candidatar', { method: 'POST', headers: { 'x-candidato-token': tokCand }, body: { curriculo_texto: 'Experiência de caixa', consentimento_lgpd: true } });
  assert.equal(candidatura.json.sucesso, true, JSON.stringify(candidatura.json));
  const minhas = await api('/api/publico/vagas/' + empresaId + '/candidato/minhas-candidaturas', { headers: { 'x-candidato-token': tokCand } });
  assert.equal(minhas.json.candidaturas.length, 1);
  const areaToken = String(minhas.json.candidaturas[0].area_candidato || '').split('/')[2];
  assert.ok(areaToken);
  const resumo = await api('/api/recrutamento', { token });
  const cand = resumo.json.recrutamento.candidatos.find(c => c.email === 'carla.filial@exemplo.com');
  assert.ok(cand);

  // 5) Proposta -> aceite -> documentos -> ASO -> finalizar contratado.
  const proposta = await api('/api/recrutamento/candidatos/' + cand.id + '/proposta', { method: 'POST', token, body: { termos: 'Gerente da Filial Centro Teste, jornada 44h, normas da empresa.', salario: 4500, data_inicio: '2027-01-05' } });
  assert.equal(proposta.json.sucesso, true, JSON.stringify(proposta.json));
  const aceite = await api('/api/publico/candidato/' + areaToken + '/proposta/aceitar', { method: 'POST', body: { concorda_normas: true, concorda_lgpd: true } });
  assert.equal(aceite.json.sucesso, true, JSON.stringify(aceite.json));
  const checklist = await api('/api/recrutamento/candidatos/' + cand.id + '/documentacao', { method: 'POST', token, body: { itens: [{ nome: 'RG', status: 'enviada' }, { nome: 'CPF', status: 'faltando' }] } });
  assert.equal(checklist.json.sucesso, true, JSON.stringify(checklist.json));
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/documentacao/completar', { method: 'POST', body: {} })).json.sucesso, true);
  const exame = await api('/api/recrutamento/candidatos/' + cand.id + '/exame-medico', { method: 'POST', token, body: { data_exame: new Date(Date.now() + 2 * 86400000).toISOString(), local: 'Clinica Saude Total, Rua das Flores, 123' } });
  assert.equal(exame.json.sucesso, true, JSON.stringify(exame.json));
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/confirmar', { method: 'POST', body: { confirma: true } })).json.sucesso, true);
  const docB64 = Buffer.from('laudo carla').toString('base64');
  assert.equal((await api('/api/publico/candidato/' + areaToken + '/exame-medico/laudo', { method: 'POST', body: { documento: { nome: 'laudo.txt', dados_base64: docB64 } } })).json.sucesso, true);
  const finalizado = await api('/api/recrutamento/candidatos/' + cand.id + '/finalizar-contratado', { method: 'POST', token, body: { data_integracao: '2027-01-05', horario: '08:00' } });
  assert.equal(finalizado.json.sucesso, true, JSON.stringify(finalizado.json));
  const matriculaCarla = finalizado.json.integracao.matricula;
  const senhaTemp = finalizado.json.contratacao.senha_temporaria;
  assert.ok(matriculaCarla && senhaTemp);

  // 6) Contratada nasce NA FILIAL, com cargo/salário da vaga; login dela
  //    só enxerga a própria unidade e não opera a matriz.
  const funcionarios = await api('/api/funcionarios', { token });
  const listaFunc = funcionarios.json.funcionarios || funcionarios.json.dados || [];
  const carla = listaFunc.find(f => f.matricula === matriculaCarla);
  assert.ok(carla, JSON.stringify(listaFunc.map(f => f.matricula)));
  assert.equal(Number(carla.unidade_id), Number(filial.id), 'contratada na filial: ' + JSON.stringify(carla));
  assert.equal(carla.cargo, 'Gerente');
  assert.equal(Number(carla.salario_base), 4500);
  const loginCarla = await api('/api/login', { method: 'POST', body: { nome_empresa: String(empresaId), matricula: matriculaCarla, senha: senhaTemp } });
  assert.equal(loginCarla.status, 200, JSON.stringify(loginCarla.json));
  const tokenCarla = loginCarla.json.token || loginCarla.json.sessao_token;
  assert.ok(tokenCarla);
  const visiveis = await api('/api/unidades/visiveis', { token: tokenCarla });
  assert.deepEqual(visiveis.json.unidades.map(u => Number(u.id)), [Number(filial.id)], JSON.stringify(visiveis.json));
  // Pedir a matriz nao opera a matriz: o escopo forca a unidade dela
  // (middleware reescreve unidade_id fora do escopo). Abre a tesouraria
  // DA FILIAL, nunca a da matriz.
  const tesPedindoMatriz = await api('/api/tesouraria/abrir', { method: 'POST', token: tokenCarla, body: { unidade_id: matriz.id } });
  assert.equal(tesPedindoMatriz.json.sucesso, true, JSON.stringify(tesPedindoMatriz.json));
  const tesStatusFilial = await api('/api/tesouraria/status', { token: tokenCarla });
  assert.equal(tesStatusFilial.json.tesouraria_aberta, true, JSON.stringify(tesStatusFilial.json));
  // Prova de que a matriz nao abriu: o ADM abre a dela agora (se ja
  // estivesse aberta, seria 409).
  const tesMatrizAdm = await api('/api/tesouraria/abrir', { method: 'POST', token, body: { unidade_id: matriz.id } });
  assert.equal(tesMatrizAdm.json.sucesso, true, JSON.stringify(tesMatrizAdm.json));

  // 7) Ponto da contratada (+1h extra) -> folha -> holerite detalhado.
  const ponto = await api('/api/rh/ponto/registrar', { method: 'POST', token, body: { funcionario_matricula: matriculaCarla, data: '2026-12-01', entrada: '08:00', saida_almoco: '12:00', retorno_almoco: '13:00', saida: '18:00' } });
  assert.equal(ponto.json.sucesso, true, JSON.stringify(ponto.json));
  const folha = await api('/api/folha/gerar', { method: 'POST', token, body: { competencia: '2026-12', funcionarios: [{ id: carla.id, faltas: 0, extras: 0 }] } });
  assert.equal(folha.json.sucesso, true, JSON.stringify(folha.json));
  const holerite = folha.json.geradas.find(g => String(g.funcionario_id) === String(carla.id));
  assert.ok(holerite, JSON.stringify(folha.json.geradas));
  assert.equal(holerite.ponto_horas_extras, 1);
  assert.equal(holerite.ponto_extras_valor, 30);
  assert.equal(holerite.total_proventos, 4530);
  const folhaLista = await api('/api/folha?competencia=2026-12', { token });
  assert.equal(folhaLista.status, 200, JSON.stringify(folhaLista.json).slice(0, 300));

  // 8) Eventos: evento de cliente na filial + compromisso na agenda dela.
  const evento = await api('/api/eventos/salvar', { method: 'POST', token, body: { nome_cliente: 'Aniversário Filial', data_evento: '2027-01-10', qtd_pessoas: 30, valor_contrato: 1500, unidade_id: filial.id } });
  assert.equal(evento.json.sucesso, true, JSON.stringify(evento.json));
  const eventos = await api('/api/eventos', { token });
  assert.ok(eventos.json.eventos.some(e => e.nome_cliente === 'Aniversário Filial' && Number(e.unidade_id) === Number(filial.id)));
  const agenda = await api('/api/agenda', { method: 'POST', token, body: { usuario: matriculaCarla, titulo: 'Integração na Filial Centro Teste', data_hora: '2027-01-05T08:00' } });
  assert.equal(agenda.json.sucesso, true, JSON.stringify(agenda.json));
  const agendaCarla = await api('/api/agenda?usuario=' + encodeURIComponent(matriculaCarla), { token: tokenCarla });
  assert.ok((agendaCarla.json.compromissos || []).some(c => /Integração/.test(c.titulo)));

  // 9) Produto com NF na matriz -> remessa para a filial -> ela recebe.
  const entrada = await api('/api/producao/estoque/produto', { method: 'POST', token, body: { nome: 'Refrigerante Filial', estoque_tipo: 'geral', qtd: 20, unidade: 'un', preco_venda: 10, tipo_produto: 'venda', nf_entrada: 'NF-FILIAL-1', data_compra: hoje, senha_usuario: SENHA } });
  assert.equal(entrada.json.sucesso, true, JSON.stringify(entrada.json));
  const produtoId = entrada.json.produto.id;
  const estoqueUnidade = async (unidadeId) => {
    const r = await api('/api/wms/estoque', { token });
    return (r.json.estoque || [])
      .filter(e => String(e.produto_id) === String(produtoId) && Number(e.unidade_id) === Number(unidadeId))
      .reduce((s, e) => s + Number(e.qty || 0), 0);
  };
  assert.equal(await estoqueUnidade(matriz.id), 20);
  assert.equal((await api('/api/remessas/criar', { method: 'POST', token, body: { tipo: 'produtos', destino_unidade_id: filial.id, itens: [{ produto_id: produtoId, quantidade: 10 }] } })).status, 403); // sem senha nao envia
  const remessa = await api('/api/remessas/criar', { method: 'POST', token, body: { tipo: 'produtos', destino_unidade_id: filial.id, itens: [{ produto_id: produtoId, quantidade: 10 }], senha_usuario: SENHA } });
  assert.equal(remessa.json.sucesso, true, JSON.stringify(remessa.json));
  assert.equal(await estoqueUnidade(matriz.id), 10);
  assert.equal(await estoqueUnidade(filial.id), 0); // so entra ao receber
  const recebimento = await api('/api/remessas/receber', { method: 'POST', token: tokenCarla, body: { codigo: remessa.json.codigo, assinatura_recebedor: 'Carla Filial' } });
  assert.equal(recebimento.json.sucesso, true, JSON.stringify(recebimento.json));
  assert.equal(await estoqueUnidade(filial.id), 10);
  assert.equal((await api('/api/remessas/receber', { method: 'POST', token: tokenCarla, body: { codigo: remessa.json.codigo, assinatura_recebedor: 'Carla Filial' } })).status, 409); // nao recebe 2x

  // 10) Remessa recusada estorna para a matriz.
  const remessa2 = await api('/api/remessas/criar', { method: 'POST', token, body: { tipo: 'produtos', destino_unidade_id: filial.id, itens: [{ produto_id: produtoId, quantidade: 5 }], senha_usuario: SENHA } });
  assert.equal(remessa2.json.sucesso, true, JSON.stringify(remessa2.json));
  assert.equal(await estoqueUnidade(matriz.id), 5);
  const recusa = await api('/api/remessas/recusar', { method: 'POST', token: tokenCarla, body: { codigo: remessa2.json.codigo, motivo_recusa: 'quantidade_errada', senha_usuario: senhaTemp } });
  assert.equal(recusa.json.sucesso, true, JSON.stringify(recusa.json));
  assert.equal(await estoqueUnidade(matriz.id), 10);
  assert.equal(await estoqueUnidade(filial.id), 10);

  // 11) Caixa da filial: tesouraria + caixa abertos pela contratada.
  assert.equal((await api('/api/tesouraria/abrir', { method: 'POST', token: tokenCarla, body: { unidade_id: filial.id } })).status, 409); // ja aberta no passo 6, nao reabre zerando
  const caixaAberto = await api('/api/caixa/abrir', { method: 'POST', token: tokenCarla, body: { unidade_id: filial.id, fundo_inicial: 100 } });
  assert.equal(caixaAberto.json.sucesso, true, JSON.stringify(caixaAberto.json));
  assert.equal((await api('/api/caixa/abrir', { method: 'POST', token: tokenCarla, body: { unidade_id: filial.id, fundo_inicial: 100 } })).status, 409); // nao zera reabrindo

  // 12) Mesa/comanda na filial: abre, item, fecha, caixa autentica.
  const comanda = await api('/api/comandas/criar', { method: 'POST', token: tokenCarla, body: { mesa: 'Mesa 7', unidade_id: filial.id } });
  assert.equal(comanda.json.sucesso, true, JSON.stringify(comanda.json));
  assert.equal((await api('/api/comandas/criar', { method: 'POST', token: tokenCarla, body: { mesa: 'Mesa 7', unidade_id: filial.id } })).status, 409); // mesa ocupada
  const item = await api('/api/comandas/item', { method: 'POST', token: tokenCarla, body: { comanda_id: comanda.json.id, produto_id: produtoId, qtd: 2 } });
  assert.equal(item.json.sucesso, true, JSON.stringify(item.json));
  assert.equal(item.json.total, 20);
  const fechamentoComanda = await api('/api/comandas/fechar', { method: 'POST', token: tokenCarla, body: { comanda_id: comanda.json.id, forma_pagamento: 'DINHEIRO' } });
  assert.equal(fechamentoComanda.json.sucesso, true, JSON.stringify(fechamentoComanda.json));
  assert.equal(fechamentoComanda.json.aguardando_caixa, true);
  const autenticacao = await api('/api/caixa/autenticar-pedido', { method: 'POST', token: tokenCarla, body: { pedido_id: fechamentoComanda.json.pedido_id, matricula: matriculaCarla, senha: senhaTemp } });
  assert.equal(autenticacao.json.sucesso, true, JSON.stringify(autenticacao.json));
  assert.ok(autenticacao.json.venda_id);
  assert.equal(await estoqueUnidade(filial.id), 8); // baixou na filial

  // 13) Conferir caixa da filial: saldo fundo + venda; movimentos dela.
  const statusCaixa = await api('/api/caixa/status-online', { token: tokenCarla });
  assert.equal(statusCaixa.json.caixas_abertos.length, 1, JSON.stringify(statusCaixa.json));
  assert.equal(Number(statusCaixa.json.caixas_abertos[0].unidade_id), Number(filial.id));
  assert.equal(statusCaixa.json.saldo_atual, 120);
  const movimentos = await api('/api/caixa/movimentos', { token });
  assert.ok((movimentos.json.movimentos || []).some(m => Number(m.unidade_id) === Number(filial.id) && Number(m.valor) === 20), JSON.stringify(movimentos.json.movimentos).slice(0, 500));

  // 14) Fechar caixa da filial credita a tesouraria dela; fechar de novo 409.
  const fechamentoCaixa = await api('/api/caixa/fechar', { method: 'POST', token: tokenCarla, body: { unidade_id: filial.id, senha_usuario: senhaTemp } });
  assert.equal(fechamentoCaixa.json.sucesso, true, JSON.stringify(fechamentoCaixa.json));
  assert.equal(fechamentoCaixa.json.valor_fechamento, 120);
  assert.equal(fechamentoCaixa.json.tesouraria_creditada, true);
  assert.equal((await api('/api/caixa/fechar', { method: 'POST', token: tokenCarla, body: { unidade_id: filial.id, senha_usuario: senhaTemp } })).status, 409);
  const tesouraria = await api('/api/tesouraria/status', { token: tokenCarla });
  assert.equal(tesouraria.json.saldo_atual, 120, JSON.stringify(tesouraria.json));
  const caixasAdm = await api('/api/caixas/adm', { token });
  assert.equal(caixasAdm.status, 200, JSON.stringify(caixasAdm.json).slice(0, 300));
});
