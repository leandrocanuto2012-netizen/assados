'use strict';
// Barbearia (2026-12-26): validacao servidor sem subir o servidor
// inteiro. Agenda barbeiro conflito, servicos preco cadastrado, fila,
// assinatura mensal, fidelidade, produtos/venda PDV, comissao,
// fornecedor/compra, sorteios (participante real, apuracao sem
// inventar ganhador), figurinhas/album/troca, lead LGPD + filtro
// cliente + cargos.
const assert = require('assert');
const {
  COLECOES, validarRegistroBarbearia, filtrarDadosBarbearia,
  podeColecaoBarbearia, avisosBarbearia, resumoBarbearia, resumoAlbumBarbearia
} = require('../server-supabase2/rotas/barbearia');

const dados = {};
for (const c of COLECOES) dados[c] = [];
function salvar(colecao, registro, extras) {
  const erro = validarRegistroBarbearia(colecao, registro, dados, extras || { vendasExistentes: ['9001'] });
  if (!erro) {
    const idx = dados[colecao].findIndex(r => String(r.id) === String(registro.id));
    if (idx >= 0) dados[colecao][idx] = { ...dados[colecao][idx], ...registro };
    else dados[colecao].push(registro);
  }
  return erro;
}
const hoje = new Date().toISOString().slice(0, 10);
const mes = hoje.slice(0, 7);
const mais = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// Clientes/barbeiro/servicos
assert.ok(salvar('clientes_barb', { nome: 'Cliente X', documento: '123' }).includes('11 (CPF)'));
assert.strictEqual(salvar('clientes_barb', { id: 'c1', nome: 'Cliente Barb Teste', documento: '11144477735', telefone: '41999990000', email: 'cli.barb@teste.local', matricula_acesso: 'BARB-2612', consentimento_lgpd: 'Sim' }), null);
assert.ok(salvar('clientes_barb', { nome: 'Outro', documento: '11144477735' }).includes('já cadastrado'));
assert.strictEqual(salvar('clientes_barb', { id: 'c2', nome: 'Cliente Dois Teste', documento: '52998224725', telefone: '41999990001', matricula_acesso: 'BARB2-2612' }), null);
assert.strictEqual(salvar('barbeiros_barb', { id: 'b1', nome: 'Barbeiro Teste', matricula: 'BARB-1', especialidade: 'Corte e barba', comissao_percentual: '40' }), null);
assert.ok(salvar('barbeiros_barb', { nome: 'Barbeiro Teste' }).includes('já cadastrado'));
assert.ok(salvar('servicos_barb', { nome: 'Corte' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('servicos_barb', { id: 's1', nome: 'Corte', tipo: 'Corte', preco: '50', duracao_min: '30' }), null);
assert.strictEqual(salvar('servicos_barb', { id: 's2', nome: 'Combo corte+barba', tipo: 'Combo', preco: '80', duracao_min: '60' }), null);
assert.ok(salvar('servicos_barb', { nome: 'Corte', preco: '55' }).includes('já cadastrado'));

// Agenda conflito barbeiro/cliente, etapas
const agenda1 = { id: 'a1', data: hoje, cliente_id: 'c1', barbeiro_id: 'b1', servico_id: 's2', hora: '09:00', status: 'Agendado' };
assert.strictEqual(salvar('agenda_barb', agenda1), null);
assert.strictEqual(Number(agenda1.valor_total), 80);
assert.strictEqual(agenda1.hora_fim, '10:00');
assert.ok(salvar('agenda_barb', { data: hoje, cliente_id: 'c2', barbeiro_id: 'b1', servico_id: 's1', hora: '09:30' }).includes('Conflito de agenda'));
assert.strictEqual(salvar('agenda_barb', { id: 'a2', data: hoje, cliente_id: 'c2', barbeiro_id: 'b1', servico_id: 's1', hora: '10:00', status: 'Agendado' }), null);
for (const etapa of ['Confirmado', 'Em atendimento', 'Concluído']) {
  assert.strictEqual(salvar('agenda_barb', { ...agenda1, status: etapa }), null, etapa);
}
assert.ok(salvar('agenda_barb', { ...agenda1, status: 'Agendado' }).includes('não regride'));
assert.strictEqual(salvar('agenda_barb', { ...dados.agenda_barb.find(r => r.id === 'a2'), status: 'Concluído' }), null);

// Fila posicao/tempo, chamar/atender/desistir
const fila1 = { id: 'q1', data: hoje, cliente_id: 'c1', servico_id: 's1', hora_chegada: '11:00' };
assert.strictEqual(salvar('fila_barb', fila1), null);
assert.strictEqual(fila1.posicao, '1');
assert.strictEqual(fila1.tempo_espera_estimado_min, '0');
const fila2 = { id: 'q2', data: hoje, cliente_id: 'c2', servico_id: 's1', hora_chegada: '11:05' };
assert.strictEqual(salvar('fila_barb', fila2), null);
assert.strictEqual(fila2.posicao, '2');
assert.strictEqual(fila2.tempo_espera_estimado_min, '30'); // 1 antes x 30 min cadastrados
assert.strictEqual(salvar('fila_barb', { ...fila1, status: 'Chamado' }), null);
assert.strictEqual(salvar('fila_barb', { ...fila1, status: 'Em atendimento' }), null);
assert.strictEqual(salvar('fila_barb', { ...fila1, status: 'Atendido' }), null);
assert.ok(salvar('fila_barb', { ...fila1, status: 'Aguardando' }).includes('não regride'));
const fila3 = { id: 'q3', data: hoje, nome: 'Passante Teste', hora_chegada: '11:10', status: 'Aguardando' };
assert.strictEqual(salvar('fila_barb', fila3), null);

// Assinatura mensal duplicada/fidelidade
assert.ok(salvar('assinaturas_barb', { cliente_id: 'c1', plano: 'Mensal ilimitado' }).includes('nenhum preço é inventado'));
const assinatura = { id: 'as1', cliente_id: 'c1', plano: 'Mensal ilimitado', valor_mensal: '150', periodicidade_dias: '30', inicio: hoje, servicos_incluidos: 'cortes ilimitados' };
assert.strictEqual(salvar('assinaturas_barb', assinatura), null);
assert.strictEqual(assinatura.proxima_cobranca, mais(30));
assert.ok(salvar('assinaturas_barb', { cliente_id: 'c1', plano: 'Mensal ilimitado', valor_mensal: '150', inicio: hoje }).includes('já tem esta assinatura'));
assert.strictEqual(salvar('fidelidade_barb', { id: 'fd1', cliente_id: 'c1', programa: 'Clube da barbearia', pontos: '500', pontos_resgatados: '100', vencimento: mais(10) }), null);
assert.strictEqual(Number(dados.fidelidade_barb[0].saldo_pontos), 400);

// Produtos/fornecedor/compra/venda PDV
assert.ok(salvar('produtos_barb', { nome: 'Pomada modeladora' }).includes('nenhum preço é inventado'));
assert.strictEqual(salvar('produtos_barb', { id: 'p1', nome: 'Pomada modeladora', categoria: 'Finalizador', preco: '40', custo: '20', estoque_atual: '10', estoque_minimo: '12', validade: mais(20) }), null);
assert.strictEqual(salvar('fornecedores_barb', { id: 'f1', nome: 'Distribuidora Barb Teste', documento: '11222333000181' }), null);
assert.ok(salvar('compras_barb', { data: hoje, fornecedor_id: 'f1', produto_id: 'p1', quantidade: '5' }).includes('nenhum custo é inventado'));
const compra = { id: 'cp1', data: hoje, fornecedor_id: 'f1', produto_id: 'p1', quantidade: '5', custo_unitario: '20', vencimento: mais(7) };
assert.strictEqual(salvar('compras_barb', compra), null);
assert.strictEqual(Number(compra.valor_total), 100); // 5 x 20
assert.strictEqual(compra.status, 'Concluída');
assert.strictEqual(Number(dados.produtos_barb[0].estoque_atual), 15);
assert.ok(salvar('vendas_barb', { data: hoje, produto_id: 'p1', quantidade: '1', venda_pdv_id: '9999' }).includes('PDV não encontrada'));
assert.ok(salvar('vendas_barb', { data: hoje, produto_id: 'p1', quantidade: '999' }).includes('Estoque insuficiente'));
const venda = { id: 'v1', data: hoje, produto_id: 'p1', quantidade: '2', cliente_id: 'c1', barbeiro_id: 'b1', venda_pdv_id: '9001', status: 'Paga' };
assert.strictEqual(salvar('vendas_barb', venda), null);
assert.strictEqual(Number(venda.valor_total), 80); // 2 x 40
assert.strictEqual(Number(dados.produtos_barb[0].estoque_atual), 13);

// Comissao barbeiro: base agenda concluida (80+50) + venda 80 = 210, 40% = 84
const comissao = { id: 'cm1', responsavel: 'Barbeiro Teste', periodo: mes };
assert.strictEqual(salvar('comissoes_barb', comissao), null);
assert.strictEqual(Number(comissao.realizado), 210);
assert.strictEqual(Number(comissao.valor_comissao), 84);

// Sorteio regras + participante real + apuracao sem inventar
assert.ok(salvar('sorteios_barb', { nome: 'Sorteio do mês', data_inicio: hoje, data_fim: mais(7), quem_participa: 'atendimento concluído' }).includes('prêmio'));
const sorteioVazio = { id: 'so0', nome: 'Sorteio vazio', premio: 'Corte grátis', data_inicio: hoje, data_fim: mais(7), quem_participa: 'atendimento concluído', status: 'Aberto' };
assert.strictEqual(salvar('sorteios_barb', sorteioVazio), null);
assert.ok(salvar('sorteios_barb', { ...sorteioVazio, status: 'Apurado', data_apuracao: mais(7) }).includes('sem participantes reais'));
const sorteio = { id: 'so1', nome: 'Sorteio do mês', premio: 'Combo corte+barba grátis', data_inicio: hoje, data_fim: mais(3), quem_participa: 'cliente com atendimento concluído ou assinatura ativa no período', regra_numero: '1 número por atendimento concluído ou assinatura ativa', status: 'Aberto' };
assert.strictEqual(salvar('sorteios_barb', sorteio), null);
assert.ok(salvar('participantes_sorteio_barb', { sorteio_id: 'so1', cliente_id: 'c1', origem_tipo: 'atendimento', origem_id: 'inexistente' }).includes('não encontrado'));
const part1 = { id: 'pa1', sorteio_id: 'so1', cliente_id: 'c1', origem_tipo: 'atendimento', origem_id: 'a1' };
assert.strictEqual(salvar('participantes_sorteio_barb', part1), null);
assert.strictEqual(part1.numero_sorte, '1');
assert.ok(salvar('participantes_sorteio_barb', { sorteio_id: 'so1', cliente_id: 'c1', origem_tipo: 'atendimento', origem_id: 'a1' }).includes('já gerou número'));
const part2 = { id: 'pa2', sorteio_id: 'so1', cliente_id: 'c2', origem_tipo: 'atendimento', origem_id: 'a2' };
assert.strictEqual(salvar('participantes_sorteio_barb', part2), null);
assert.strictEqual(part2.numero_sorte, '2');
assert.ok(salvar('participantes_sorteio_barb', { sorteio_id: 'so1', cliente_id: 'c1', origem_tipo: 'assinatura', origem_id: 'as1', numero_sorte: '2' }).includes('já é de outro participante'));
const part3 = { id: 'pa3', sorteio_id: 'so1', cliente_id: 'c1', origem_tipo: 'assinatura', origem_id: 'as1' };
assert.strictEqual(salvar('participantes_sorteio_barb', part3), null);
assert.strictEqual(part3.numero_sorte, '3');
assert.ok(salvar('sorteios_barb', { ...sorteio, status: 'Apurado', data_apuracao: mais(3), numero_sorteado: '99' }).includes('não é de nenhum participante'));
const apurado = { ...sorteio, status: 'Apurado', data_apuracao: mais(3), numero_sorteado: '2' };
assert.strictEqual(salvar('sorteios_barb', apurado), null);
assert.strictEqual(apurado.ganhador, 'Cliente Dois Teste');
assert.strictEqual(apurado.ganhador_cliente_id, 'c2');
assert.strictEqual(apurado.participantes_qtd, '3');
assert.ok(salvar('sorteios_barb', { ...apurado, numero_sorteado: '1' }).includes('não muda'));
assert.ok(salvar('participantes_sorteio_barb', { sorteio_id: 'so1', cliente_id: 'c2', origem_tipo: 'atendimento', origem_id: 'a2' }).includes('depois da apuração'));

// Figurinhas/album/troca
assert.ok(salvar('figurinhas_barb', { nome: 'Navalha dourada' }).includes('regra cadastrada'));
assert.strictEqual(salvar('figurinhas_barb', { id: 'fg1', nome: 'Barbeiro clássico', numero_album: '1', raridade: 'Comum', regra_ganho: '1 por atendimento concluído', origem_tipo: 'atendimento' }), null);
assert.strictEqual(salvar('figurinhas_barb', { id: 'fg2', nome: 'Navalha dourada', numero_album: '2', raridade: 'Rara', regra_ganho: '1 por compra de produto', origem_tipo: 'compra' }), null);
assert.strictEqual(salvar('figurinhas_barb', { id: 'fg3', nome: 'Cadeira vintage', numero_album: '3', raridade: 'Comum', regra_ganho: '1 por assinatura ativa', origem_tipo: 'assinatura' }), null);
assert.ok(salvar('album_barb', { cliente_id: 'c1', figurinha_id: 'fg2', data: hoje, origem_tipo: 'atendimento', origem_id: 'a1' }).includes('Regra cadastrada'));
const album1 = { id: 'al1', cliente_id: 'c1', figurinha_id: 'fg1', data: hoje, origem_tipo: 'atendimento', origem_id: 'a1' };
assert.strictEqual(salvar('album_barb', album1), null);
assert.strictEqual(album1.repetida, 'Não');
assert.ok(salvar('album_barb', { cliente_id: 'c1', figurinha_id: 'fg1', data: hoje, origem_tipo: 'atendimento', origem_id: 'a1' }).includes('já gerou esta figurinha'));
// segunda copia da fg1 p/ c1 via outro atendimento concluido dele: cria agenda c1 concluida
assert.strictEqual(salvar('agenda_barb', { id: 'a3', data: hoje, cliente_id: 'c1', barbeiro_id: 'b1', servico_id: 's1', hora: '13:00', status: 'Concluído' }), null);
const album2 = { id: 'al2', cliente_id: 'c1', figurinha_id: 'fg1', data: hoje, origem_tipo: 'atendimento', origem_id: 'a3' };
assert.strictEqual(salvar('album_barb', album2), null);
assert.strictEqual(album2.repetida, 'Sim');
assert.strictEqual(album2.copias_total, '2');
const albumCompra = { id: 'al3', cliente_id: 'c1', figurinha_id: 'fg2', data: hoje, origem_tipo: 'compra', origem_id: 'v1' };
assert.strictEqual(salvar('album_barb', albumCompra), null);
let resumoAlbum = resumoAlbumBarbearia(dados, 'c1');
assert.strictEqual(resumoAlbum.catalogo_total, 3);
assert.strictEqual(resumoAlbum.coladas_qtd, 2);
assert.strictEqual(resumoAlbum.faltantes_qtd, 1);
assert.strictEqual(resumoAlbum.faltantes[0].nome, 'Cadeira vintage');
assert.strictEqual(resumoAlbum.repetidas_qtd, 1);
assert.ok(salvar('trocas_figurinhas_barb', { data: hoje, cliente_origem_id: 'c2', cliente_destino_id: 'c1', figurinha_id: 'fg1' }).includes('não tem repetida'));
const troca = { id: 'tr1', data: hoje, cliente_origem_id: 'c1', cliente_destino_id: 'c2', figurinha_id: 'fg1' };
assert.strictEqual(salvar('trocas_figurinhas_barb', troca), null);
resumoAlbum = resumoAlbumBarbearia(dados, 'c1');
assert.strictEqual(resumoAlbum.repetidas_qtd, 0);
assert.strictEqual(resumoAlbum.coladas_qtd, 2);
const resumoAlbumC2 = resumoAlbumBarbearia(dados, 'c2');
assert.strictEqual(resumoAlbumC2.coladas_qtd, 1);
assert.strictEqual(resumoAlbumC2.faltantes_qtd, 2);

// Lead LGPD
assert.ok(salvar('leads_barb', { nome: 'Lead Teste', telefone: '41977770000', interesse: 'Corte', consentimento_lgpd: 'Não' }).includes('LGPD'));
assert.strictEqual(salvar('leads_barb', { id: 'l1', nome: 'Lead Teste', telefone: '41977770000', interesse: 'Corte e barba', consentimento_lgpd: 'Sim' }), null);

// Avisos/resumo dados reais
const avisos = avisosBarbearia(dados, hoje);
assert.ok(avisos.some(a => a.rotulo.includes('Fila aguardando')), 'aviso fila');
assert.ok(avisos.some(a => a.rotulo.includes('Figurinha nova')), 'aviso figurinha');
assert.ok(avisos.some(a => a.rotulo.includes('Solicitação do site')), 'aviso lead');
assert.ok(avisos.some(a => a.rotulo.includes('Fidelidade vencendo')), 'aviso fidelidade');
const resumo = resumoBarbearia(dados, hoje);
assert.strictEqual(resumo.assinaturas_ativas, 1);
assert.strictEqual(resumo.sorteios_apurados, 1);
assert.strictEqual(resumo.participantes_sorteio_total, 3);
assert.strictEqual(resumo.figurinhas_catalogo_total, 3);
assert.strictEqual(resumo.trocas_total, 1);
// receita mes: agenda concluida 80+50+50 + venda 80 = 260
assert.strictEqual(resumo.receita_mes, 260);

// Filtro cliente so dele + cargos
const reqCliente = { usuario: { role: 'cliente-barbearia', matricula: 'BARB-2612' } };
const filtrado = filtrarDadosBarbearia(reqCliente, dados);
assert.strictEqual(filtrado.clientes_barb.length, 1);
assert.strictEqual(filtrado.clientes_barb[0].documento, undefined);
assert.strictEqual(filtrado.agenda_barb.length, 2);
assert.strictEqual(filtrado.assinaturas_barb.length, 1);
assert.strictEqual(filtrado.participantes_sorteio_barb.length, 2);
assert.strictEqual(filtrado.album_barb.length, 2); // al1 + al3 (al2 trocada fora)
assert.strictEqual(filtrado.sorteios_barb.length, 2);
assert.strictEqual(filtrado.figurinhas_barb.length, 3);
assert.strictEqual(filtrado.produtos_barb[0].estoque_atual, undefined);
assert.strictEqual(filtrado.barbeiros_barb[0].comissao_percentual, undefined);
assert.strictEqual(filtrado.compras_barb.length, 0);
assert.strictEqual(filtrado.comissoes_barb.length, 0);
assert.strictEqual(filtrado.leads_barb.length, 0);
assert.strictEqual(podeColecaoBarbearia(reqCliente, 'agenda_barb', true), false);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'barbeiro' } }, 'agenda_barb', true), true);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'barbeiro' } }, 'comissoes_barb', true), false);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'atendente-barbearia' } }, 'fila_barb', true), true);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'atendente-barbearia' } }, 'compras_barb', true), false);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'caixa-barbearia' } }, 'vendas_barb', true), true);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'estoquista-barbearia' } }, 'compras_barb', true), true);
assert.strictEqual(podeColecaoBarbearia({ usuario: { role: 'gerente-barbearia' } }, 'sorteios_barb', true), true);

console.log('barbearia.test.js OK');
