'use strict';
const assert = require('assert');
const { resumo } = require('../server-supabase2/rotas/gestao-inteligente');
const hoje = new Date(); const iso = d => new Date(hoje.getTime() - d*864e5).toISOString();
const DB = {
  produtos: [ {id:1,nome:'A',custo:5,status:'ATIVO'}, {id:2,nome:'B',custo:5,status:'ATIVO'}, {id:3,nome:'Parado',custo:10,status:'ATIVO'} ],
  estoque: [ {produto_id:1,qty:10},{produto_id:2,qty:100},{produto_id:3,qty:4} ],
  vendas: [ {data:iso(1),cliente_nome:'Cli1',total:800,itens:[{produto_id:1,produto_nome:'A',qty:80,preco:10,total:800}]},
            {data:iso(2),cliente_nome:'Cli2',total:200,itens:[{produto_id:2,produto_nome:'B',qty:20,preco:10,total:200}]},
            {data:iso(200),cliente_nome:'Velho',total:9999,itens:[{produto_id:2,produto_nome:'B',qty:999,total:9999}]} ],
  contas: [ {id:1,tipo:'RECEBER',status:'ABERTO',valor:100,vencimento:iso(10).slice(0,10),descricao:'vencida'},
            {id:2,tipo:'RECEBER',status:'ABERTO',valor:300,vencimento:iso(-3).slice(0,10)},
            {id:3,tipo:'PAGAR',status:'ABERTO',valor:50,vencimento:iso(40).slice(0,10)} ]
};
const ctx = { obterDB:()=>DB, daEmpresa:(req,l)=>l };
const r = resumo(ctx, {}, {dias:90, lead_dias:7, cobertura_dias:30});
assert.strictEqual(r.vendas_periodo,2);
assert.strictEqual(r.abc_produtos[0].classe,'A'); assert.strictEqual(r.abc_produtos[0].participacao_pct,80);
assert.strictEqual(r.abc_produtos[1].classe,'B');
assert.strictEqual(r.abc_produtos[0].margem_pct,50);
assert.ok(r.sugestao_compra.find(p=>p.produto_id==='1').sugestao_compra>0);
assert.strictEqual(r.parados[0].nome,'Parado'); assert.strictEqual(r.parados[0].valor_parado_custo,40);
assert.strictEqual(r.regua_cobranca.total_vencido,100);
assert.strictEqual(r.regua_cobranca.faixas.find(f=>f.faixa==='8-15').valor,100);
assert.strictEqual(r.contas_pagar.total_vencido,50);
const vazio = resumo({obterDB:()=>({produtos:[],estoque:[],vendas:[],contas:[]}),daEmpresa:(q,l)=>l},{},{});
assert.strictEqual(vazio.abc_produtos.length,0); assert.ok(vazio.aviso.includes('Sem vendas'));
console.log('gestao-inteligente: todos os casos passaram');
