// CEO/administrador do grupo (decisao Leandro 17/12; regra 21/12:
// formar/vincular empresas e so do ADM master, CEO isolado no grupo
// dele): hierarquia, criacao pergunta administrador, empresas/filiais,
// tela do CEO.
const fs=require('fs'),assert=require('assert');
const dash=fs.readFileSync('public/dashboard.html','utf8');
const srv=fs.readFileSync('server-supabase.js','utf8');
let n=0; const ok=(c,m)=>{assert(c,m);n++;};
ok(srv.includes("const HIERARQUIA_GRUPO = ['Master geral', 'CEO (administrador do grupo)', 'Diretoria do grupo', 'ADM da empresa']"),'hierarquia');
ok(srv.includes("papel: 'CEO'"),'grupo nasce com CEO');
ok(srv.includes('Informe quem é o administrador do grupo (CEO)'),'administrador obrigatorio');
ok(srv.includes('nome_administrador_grupo')&&dash.includes('Nome do administrador do grupo (CEO) *'),'campo administrador na tela');
ok(srv.includes("codigo || '').toUpperCase() === String(empresaDigitada"),'login pelo codigo do grupo');
ok(srv.includes('filiais: daEmpresa')&&srv.includes("filiais: somar('qtd_filiais')"),'consolidado empresas e filiais');
ok(srv.includes("app.get('/api/grupo/funcionarios-elegiveis'"),'funcionarios elegiveis');
ok(srv.includes('funcionarioElevado')&&dash.includes('Elevar funcionário de empresa do grupo'),'elevar funcionario');
ok(srv.includes('DIRETOR_COMERCIAL')&&dash.includes('Diretor comercial do grupo'),'diretor comercial');
ok(srv.includes('Senha do administrador do grupo não confere'),'empresas com senha CEO');
ok(srv.includes('empresa_adicionada_grupo')&&srv.includes('diretor_grupo_cadastrado'),'auditoria empresas/diretor');
ok(dash.includes('Empresas do grupo — cadastrar ou tirar'),'tela CEO empresas');
// 21/12: CEO nao cadastra/vincula empresa em grupo nenhum (so master);
// e so entra em empresa do grupo dele (outro grupo = nao encontrada).
ok(srv.includes('Somente o ADM master pode vincular ou tirar empresas de um grupo.'),'vincular so master');
ok(srv.includes("Number(e.grupo_id) === Number(ctx.grupo.id)")&&srv.includes('Empresa não encontrada neste grupo.'),'isolamento outro grupo');
console.log('grupo-ceo-administrador:',n,'casos, 0 falhas');
// Transferencia p/ grupo: pedido CEO -> aceite empresa -> folha grupo
ok(srv.includes("app.post('/api/grupo/transferencias'")&&srv.includes('PENDENTE_ACEITE_EMPRESA'),'pedido transferencia');
ok(srv.includes("app.post('/api/grupo/transferencias/:id/aceitar'")&&srv.includes('ATIVO_FOLHA_GRUPO'),'aceite folha grupo');
ok(srv.includes('snapshotBeneficiosFuncionario')&&srv.includes('vinculo_empresa_mantido: true'),'beneficios e vinculo preservados');
ok(srv.includes('Na folha do grupo (transferência aceita)'),'folha empresa pula transferido');
ok(dash.includes('Pedir transferência p/ o grupo')&&dash.includes('Aceitar transferência'),'tela pedido e aceite');
console.log('transferencia-grupo: total',n,'casos, 0 falhas');
