// CEO/administrador do grupo (decisao Leandro 17/12): hierarquia,
// criacao pergunta administrador, empresas/filiais, tela do CEO.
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
ok(srv.includes('O administrador do grupo só cadastra empresas no grupo dele'),'isolamento outro grupo');
console.log('grupo-ceo-administrador:',n,'casos, 0 falhas');
