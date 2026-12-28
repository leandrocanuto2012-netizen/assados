'use strict';

// =====================================================
// SERVER-SUPABASE2 — camada modular SO para funcoes novas
// (decisao do Leandro, 2026-12-25)
//
// O server-supabase.js atual (32 mil linhas) fica INTACTO:
// nada e movido, reescrito ou migrado para ca. Funcao nova
// nasce aqui, em modulo proprio, e o servidor atual apenas
// monta esta camada uma vez (antes dos handlers 404).
//
// Regras da casa nesta camada:
//  - Rotas novas sempre sob /api/v2/<dominio>/...
//  - Sessao/permissao/isolamento por empresa continuam os do
//    servidor atual (permissoes.js): leitura exige sessao,
//    escrita sem regra propria cai em "so administrador".
//    Rota publica nova exige decisao explicita e entrada na
//    lista de rotas publicas — nunca por acidente.
//  - Dados reais, nada forcado: sem selo verde sem conexao
//    real, sem numero/score inventado; pendente se declara.
//  - Acesso a dados so pelo contexto injetado (obterDB,
//    empresaIdDe, daEmpresa, saveDB): modulo novo nao cria
//    cliente Supabase proprio nem le segredo do ambiente.
//  - Um dominio por arquivo em rotas/; registrar no array
//    MODULOS abaixo. Falha ao montar NAO derruba o servidor
//    atual (try/catch no ponto de montagem).
// =====================================================

const { registrarStatus } = require('./rotas/status');
const { registrarVendedoraSimuladores } = require('./rotas/vendedora-simuladores');
const { registrarCreditoImobiliarioSimuladores } = require('./rotas/credito-imobiliario-simuladores');
const { registrarLojaDepartamentos } = require('./rotas/loja-departamentos');
const { registrarInfinitePayCheckout } = require('./rotas/infinitepay-checkout');
const { registrarLavaCar } = require('./rotas/lava-car');
const { registrarMecanica } = require('./rotas/mecanica');
const { registrarResort } = require('./rotas/resort');
const { registrarEstacionamento } = require('./rotas/estacionamento');
const { registrarFastFood } = require('./rotas/fast-food');
const { registrarGestaoInteligente } = require('./rotas/gestao-inteligente');
const { registrarMotel } = require('./rotas/motel');
const { registrarAcademia } = require('./rotas/academia');
const { registrarUsuariosPadrao } = require('./rotas/usuarios-padrao');
const { registrarPosto } = require('./rotas/posto');
const { registrarPetshop } = require('./rotas/petshop');
const { registrarSorveteria } = require('./rotas/sorveteria');
const { registrarBorracharia } = require('./rotas/borracharia');
const { registrarSacolao } = require('./rotas/sacolao');
const { registrarBarbearia } = require('./rotas/barbearia');
const { registrarSalao } = require('./rotas/salao');
const { registrarPorteEmpresa } = require('./rotas/porte-empresa');
const { registrarMasterRecuperacaoAdm } = require('./rotas/master-recuperacao-adm');

const FUNCOES_DO_CONTEXTO = ['obterDB', 'empresaIdDe', 'daEmpresa', 'saveDB', 'agora', 'erroCliente'];

// Registro de modulos da camada nova. Funcao nova = arquivo em
// rotas/<dominio>.js + uma linha aqui. Nada do servidor atual entra.
const MODULOS = [
  { nome: 'status', registrar: registrarStatus },
  { nome: 'vendedora-simuladores', registrar: registrarVendedoraSimuladores },
  { nome: 'credito-imobiliario-simuladores', registrar: registrarCreditoImobiliarioSimuladores },
  { nome: 'loja-departamentos', registrar: registrarLojaDepartamentos },
  { nome: 'infinitepay-checkout', registrar: registrarInfinitePayCheckout },
  { nome: 'lava-car', registrar: registrarLavaCar },
  { nome: 'mecanica', registrar: registrarMecanica },
  { nome: 'resort', registrar: registrarResort },
  { nome: 'estacionamento', registrar: registrarEstacionamento },
  { nome: 'fast-food', registrar: registrarFastFood },
  { nome: 'gestao-inteligente', registrar: registrarGestaoInteligente },
  { nome: 'motel', registrar: registrarMotel },
  { nome: 'academia', registrar: registrarAcademia },
  { nome: 'usuarios-padrao', registrar: registrarUsuariosPadrao },
  { nome: 'posto', registrar: registrarPosto },
  { nome: 'petshop', registrar: registrarPetshop },
  { nome: 'sorveteria', registrar: registrarSorveteria },
  { nome: 'borracharia', registrar: registrarBorracharia },
  { nome: 'sacolao', registrar: registrarSacolao },
  { nome: 'barbearia', registrar: registrarBarbearia },
  { nome: 'salao', registrar: registrarSalao },
  { nome: 'porte-empresa', registrar: registrarPorteEmpresa },
  { nome: 'master-recuperacao-adm', registrar: registrarMasterRecuperacaoAdm }
];

function montar(app, contexto) {
  if (!app || typeof app.get !== 'function' || typeof app.use !== 'function') {
    throw new Error('server-supabase2: montar exige o app Express do servidor atual.');
  }
  const faltando = FUNCOES_DO_CONTEXTO.filter((nome) => !contexto || typeof contexto[nome] !== 'function');
  if (faltando.length) {
    throw new Error('server-supabase2: contexto incompleto, faltam: ' + faltando.join(', '));
  }
  const nomes = MODULOS.map((m) => m.nome);
  for (const modulo of MODULOS) modulo.registrar(app, contexto, nomes);
  return { modulos: nomes };
}

module.exports = { montar, MODULOS };
