#!/usr/bin/env node
/**
 * Instalação limpa do LcA-ERP para um cliente novo.
 *
 * Cria SÓ a estrutura + o usuário admin inicial (com troca de senha
 * obrigatória no primeiro login). Não carrega nenhum dado da Casa de
 * Assados: sem produtos, clientes, funcionários, vendas ou seed de teste.
 *
 * NÃO é uma migração da instalação atual — é um caminho novo, para uma
 * cópia vazia do sistema. A instalação da Casa de Assados não é tocada.
 *
 * Modos:
 *   node scripts/instalacao-limpa.js --data-file /caminho/data.json
 *       Grava o data.json local (mesmo formato que o servidor lê quando
 *       não há SUPABASE_URL/SUPABASE_KEY). Use para testar ou para um
 *       ambiente sem Supabase.
 *   node scripts/instalacao-limpa.js --supabase
 *       Limpa e semeia as tabelas do Supabase indicado por SUPABASE_URL
 *       e SUPABASE_KEY (precisa da service_role key, pois apaga linhas).
 *       As migrações sql/*.sql precisam já ter sido aplicadas no projeto.
 *
 * Opções:
 *   --empresa "Nome Fantasia"   Nome da empresa (vai para empresa_matriz;
 *                               o restante — CNPJ, endereço, segmento e
 *                               logo — é completado no onboarding, na aba
 *                               Segmento em Configurações).
 *   --matricula admin           Matrícula do admin inicial (padrão: admin).
 *   --senha XXX                 Senha inicial do admin. Se omitida, uma
 *                               senha aleatória de 12 caracteres é gerada
 *                               e impressa UMA vez — anote e entregue ao
 *                               cliente. O admin troca no primeiro login.
 *   --sim                       Pula a confirmação interativa.
 *   --forcar                    Ignora a trava de segurança (só use se
 *                               tiver certeza do alvo).
 *
 * Trava de segurança: o script RECUSA rodar num alvo com a "impressão
 * digital" da Casa de Assados (unidade "Matriz - Sede" + produto de SKU
 * PAO-FRA), para não apagar por engano a instalação que está em uso.
 * Veja docs/INSTALACAO_LIMPA.md.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

// Mesma lista de tabelas do servidor (server-supabase.js, TABELAS).
// 93 tabelas + controle_sistema = 94, o total que /api/status mostra.
const TABELAS = ['unidades', 'funcionarios', 'produtos', 'clientes', 'fidelidade', 'fornecedores', 'caixas', 'tesouraria', 'vendas', 'comandas', 'contas', 'notas_fiscais', 'autorizacoes', 'ponto', 'ferias', 'holerites', 'documentos_rh', 'remessas', 'patrimonio', 'imoveis', 'eventos', 'fichas_tecnicas', 'ordens_servico', 'estoque', 'mov_estoque', 'pdv_emergencial', 'log_bloqueio', 'log_caixa', 'mov_caixa', 'logistica', 'frota', 'checklists_exec', 'site_clientes', 'site_pedidos', 'site_acessos', 'bot_config', 'bot_regras', 'ia_pedidos', 'receitas', 'acertos', 'abonos', 'transferencias', 'bot_log', 'login_security', 'support_tickets', 'backup_settings', 'backup_runs', 'almoxarifado', 'endomarketing', 'treinamentos', 'avaliacoes_treinamento', 'agenda', 'post_its', 'integracoes_personalizadas', 'perfis_permissao', 'atendimento_conversas', 'atendimento_mensagens', 'atendimento_registros', 'atendimento_historico', 'bot_instancias', 'solicitacoes_senha', 'alertas_seguranca', 'produto_aprovacoes', 'ordens_transporte', 'ordens_producao', 'site_eventos', 'avaliacoes_produto', 'cte_emissoes', 'cargos', 'crm_contatos', 'devolucoes', 'bank_statement', 'gestao_lancamentos_contabeis', 'boletos', 'crm_atividades', 'crm_atividade_eventos', 'relatorios_diarios', 'pedidos_financeiro', 'banco_api_config', 'usuario_painel_prefs', 'sessoes', 'configuracoes_sistema', 'chamadas_suporte', 'folha_config', 'folha_pagamento', 'chamados', 'protocolos_entrega', 'auditoria_exclusoes', 'esocial_eventos', 'meetings', 'meeting_mensagens', 'meeting_dms', 'meeting_presenca'];

// Chave de conflito do upsert por tabela (mesmo mapa do servidor).
const CHAVE_CONFLITO = { login_security: 'matricula', usuario_painel_prefs: 'matricula', sessoes: 'token', configuracoes_sistema: 'chave', meeting_presenca: 'matricula' };

function agoraISO() { return new Date().toISOString(); }
function hojeISO() { return new Date().toISOString().slice(0, 10); }

// Mesmo algoritmo do servidor (server-supabase.js, hashSenha): scrypt com
// salt aleatório por senha. Nunca grava a senha em texto puro.
function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(senha), salt, 64);
  return 'scrypt$' + salt.toString('hex') + '$' + derived.toString('hex');
}
function gerarSenha() {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#';
  return Array.from(crypto.randomBytes(12)).map(b => alfabeto[b % alfabeto.length]).join('');
}
function parseArgs(argv) {
  const o = { empresa: '', matricula: 'admin', senha: '', sim: false, forcar: false, supabase: false, dataFile: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--empresa') o.empresa = String(argv[++i] || '').trim();
    else if (a === '--matricula') o.matricula = String(argv[++i] || '').trim();
    else if (a === '--senha') o.senha = String(argv[++i] || '');
    else if (a === '--data-file') o.dataFile = String(argv[++i] || '').trim();
    else if (a === '--sim') o.sim = true;
    else if (a === '--forcar') o.forcar = true;
    else if (a === '--supabase') o.supabase = true;
    else if (a === '--ajuda' || a === '-h' || a === '--help') { o.ajuda = true; }
    else { console.error('Opção desconhecida: ' + a); process.exit(2); }
  }
  return o;
}
function uso() {
  console.log('Uso:');
  console.log('  node scripts/instalacao-limpa.js --data-file /caminho/data.json [--empresa "Nome Fantasia"] [--matricula admin] [--senha XXX] [--sim] [--forcar]');
  console.log('  node scripts/instalacao-limpa.js --supabase [--empresa "Nome Fantasia"] [--matricula admin] [--senha XXX] [--sim] [--forcar]');
  console.log('Veja docs/INSTALACAO_LIMPA.md para o passo a passo completo.');
}
function perguntar(pergunta) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(pergunta, resp => { rl.close(); resolve(resp); });
  });
}
// "Impressão digital" da Casa de Assados: unidade Matriz - Sede + SKU PAO-FRA.
function ehInstalacaoAssados(unidades, produtos) {
  const temMatrizSede = (unidades || []).some(u => String(u.nome || '').trim() === 'Matriz - Sede');
  const temPaoFra = (produtos || []).some(p => String(p.sku || '').trim().toUpperCase() === 'PAO-FRA');
  return temMatrizSede && temPaoFra;
}
function construirBancoLimpo(op) {
  const DB = {};
  for (const t of TABELAS) DB[t] = [];
  DB.unidades = [{ id: 1, nome: 'Matriz', tipo: 'matriz', e_matriz: true, regime_tributario: 'simples_nacional', ativo: true }];
  DB.funcionarios = [{
    id: 1, matricula: op.matricula, nome: 'Administrador', cargo: 'Administrador',
    unidade_id: 1, unidade_tipo: 'matriz', role: 'admin', nivel: 6,
    senha_hash: hashSenha(op.senha), status: 'ATIVO',
    deve_trocar_senha: true, salario_base: 0, jornada_diaria: 8,
    data_admissao: hojeISO(), dependentes: 0, plano_saude: 0, vale_transporte: 0
  }];
  DB.controle_sistema = { id: 1, matriz_aberta: true, status_geral: 'aberta', permite_pdv_emergencial: true, mensagem_aviso: 'Sistema operando normalmente', updated_at: agoraISO() };
  DB.bot_config = [{ nome: 'nome_bot', valor: 'Assistente' }, { nome: 'saudacao', valor: 'Olá! Bem-vindo(a)!' }];
  DB.backup_settings = [{ id: 1, habilitado: false, destino: 'local', intervalo_horas: 24, retencao: 7, atualizado_em: agoraISO() }];
  DB.configuracoes_sistema = [];
  if (op.empresa) {
    DB.configuracoes_sistema.push({
      chave: 'empresa_matriz',
      valor: JSON.stringify({ nome_fantasia: op.empresa, razao_social: '', cnpj: '', ie: '', endereco: '', telefone: '', email: '' }),
      atualizado_em: agoraISO()
    });
  }
  return DB;
}
function imprimirResumo(op, destino) {
  console.log('');
  console.log('✅ Instalação limpa criada em: ' + destino);
  console.log('   Tabelas zeradas: ' + TABELAS.length + ' (+ controle_sistema). Nenhum dado de exemplo.');
  console.log('   Admin inicial: matrícula "' + op.matricula + '"' + (op.senhaGerada ? ' — SENHA GERADA (anote e entregue ao cliente, ela não fica salva em lugar nenhum): ' + op.senha : ''));
  console.log('   O admin troca a senha no primeiro login (deve_trocar_senha = true).');
  console.log('');
  console.log('Próximos passos:');
  console.log('  1. Suba o servidor (Render ou local) e abra a tela de login.');
  console.log('  2. Entre com a matrícula e a senha acima e troque a senha.');
  console.log('  3. Em Configurações, complete "Dados da matriz", escolha o segmento,');
  console.log('     envie a logo e clique em Publicar — o banner "Primeiros passos"');
  console.log('     guia a ordem. Depois, cadastre os produtos.');
}
async function modoDataFile(op) {
  const arquivo = path.resolve(op.dataFile);
  let existente = null;
  if (fs.existsSync(arquivo)) {
    try { existente = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch (e) { console.error('ERRO: não consegui ler o data.json existente: ' + e.message); process.exit(1); }
    if (!op.forcar && ehInstalacaoAssados(existente.unidades, existente.produtos)) {
      console.error('ERRO: este data.json parece ser a instalação da Casa de Assados (unidade "Matriz - Sede" + SKU PAO-FRA).');
      console.error('A instalação limpa não apaga a instalação em uso. Use outro arquivo, ou --forcar se tiver certeza absoluta do alvo.');
      process.exit(1);
    }
    if (!op.sim) {
      const r = await perguntar('O arquivo ' + arquivo + ' já existe e será SUBSTITUÍDO por uma base vazia. Continuar? (s/N) ');
      if (String(r || '').trim().toLowerCase() !== 's') { console.log('Cancelado — nada foi alterado.'); process.exit(0); }
    }
  }
  const DB = construirBancoLimpo(op);
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, JSON.stringify(DB, null, 2));
  imprimirResumo(op, arquivo);
}
async function modoSupabase(op) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_KEY;
  if (!url || !key) {
    console.error('ERRO: defina SUPABASE_URL e SUPABASE_KEY (service_role) no ambiente antes de rodar com --supabase.');
    process.exit(1);
  }
  let createClient;
  try { ({ createClient } = require('@supabase/supabase-js')); } catch (e) {
    console.error('ERRO: @supabase/supabase-js não está instalado. Rode `npm install` na raiz do projeto.');
    process.exit(1);
  }
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data: unidades } = await supabase.from('unidades').select('id,nome');
  const { data: produtos } = await supabase.from('produtos').select('id,sku');
  if (!op.forcar && ehInstalacaoAssados(unidades, produtos)) {
    console.error('ERRO: este Supabase parece ser a instalação da Casa de Assados (unidade "Matriz - Sede" + SKU PAO-FRA).');
    console.error('A instalação limpa não apaga a instalação em uso. Use outro projeto, ou --forcar se tiver certeza absoluta do alvo.');
    process.exit(1);
  }
  if (!op.sim) {
    const r = await perguntar('TODAS as linhas de TODAS as tabelas deste Supabase serão apagadas e a base recriada vazia. Continuar? (s/N) ');
    if (String(r || '').trim().toLowerCase() !== 's') { console.log('Cancelado — nada foi alterado.'); process.exit(0); }
  }
  const DB = construirBancoLimpo(op);
  const avisos = [];
  for (const tabela of TABELAS) {
    const chave = CHAVE_CONFLITO[tabela] || 'id';
    // Apaga tudo: neq na chave com um valor que nenhuma linha tem
    // (id é número, as demais chaves são texto).
    const nunca = chave === 'id' ? -1 : '__nunca__';
    const { error } = await supabase.from(tabela).delete().neq(chave, nunca);
    if (error) avisos.push('limpar ' + tabela + ': ' + error.message);
  }
  const { error: errControle } = await supabase.from('controle_sistema').delete().neq('id', -1);
  if (errControle) avisos.push('limpar controle_sistema: ' + errControle.message);
  const inserir = async (tabela, linhas) => {
    if (!linhas || !linhas.length) return;
    const { error } = await supabase.from(tabela).insert(linhas);
    if (error) { console.error('ERRO ao inserir em ' + tabela + ': ' + error.message); process.exit(1); }
  };
  await inserir('unidades', DB.unidades);
  await inserir('funcionarios', DB.funcionarios);
  await inserir('controle_sistema', [DB.controle_sistema]);
  await inserir('bot_config', DB.bot_config);
  await inserir('backup_settings', DB.backup_settings);
  await inserir('configuracoes_sistema', DB.configuracoes_sistema);
  if (avisos.length) console.log('Avisos (tabelas que podem não existir no projeto — confira as migrações sql/*.sql):\n  - ' + avisos.join('\n  - '));
  imprimirResumo(op, 'Supabase ' + url);
}
async function main() {
  const op = parseArgs(process.argv.slice(2));
  if (op.ajuda) { uso(); return; }
  if (op.supabase && op.dataFile) { console.error('ERRO: use --supabase OU --data-file, não os dois.'); uso(); process.exit(2); }
  if (!op.supabase && !op.dataFile) { console.error('ERRO: informe --data-file <arquivo> ou --supabase.'); uso(); process.exit(2); }
  if (!op.matricula) { console.error('ERRO: --matricula não pode ser vazia.'); process.exit(2); }
  if (!op.senha) { op.senha = gerarSenha(); op.senhaGerada = true; }
  if (op.supabase) await modoSupabase(op);
  else await modoDataFile(op);
}
main().catch(e => { console.error('ERRO: ' + (e && e.message ? e.message : e)); process.exit(1); });
