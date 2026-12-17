// Master sem primeiro acesso + fechar sem selecionar aplica padrao (17/12)
const fs=require('fs'),assert=require('assert');
const dash=fs.readFileSync('public/dashboard.html','utf8');
const srv=fs.readFileSync('server-supabase.js','utf8');
let n=0; const ok=(c,m)=>{assert(c,m);n++;};
// master: front nao abre assistente e menu liberado
ok(dash.includes("if (currentUser.master) { aplicarFiltroSegmentoMenu(); return; }"),'master sem assistente');
ok(dash.includes("if (currentUser && currentUser.master && view !== 'empresa-pai') return true;"),'menu master liberado');
// cliente intacto: assistente continua para pendente nao-master
ok(dash.includes("if (!estado.pendente || currentUser.tipo_usuario === 'diretoria' || currentUser.master) return;"),'cliente pendente ve assistente');
ok(srv.includes("if (!req.usuario || req.usuario.master === true) return false;"),'servidor pendente false master');
// fechar sem selecionar: botao + usar_padrao servidor
ok(dash.includes('paFecharPadrao')&&dash.includes('usar_padrao: true'),'fechar aplica padrao');
ok(srv.includes('usarPadrao ? modulosDoSegmentoPrimeiroAcesso(segmento)'),'servidor padrao segmento');
ok(dash.includes('Menu bloqueado até escolher o segmento'),'sem segmento aviso claro, nao fecha vazio');
ok(dash.includes('if (primeiroAcessoSemSegmento) return false;'),'sem segmento menu bloqueado, nunca liberado sem filtro');
ok(dash.includes('btnEscolherSegmento')&&dash.includes('Escolher segmento'),'caminho claro de volta a tela de segmento');
ok(dash.indexOf("passo = 1; desenhar(); erroEl.textContent = 'Menu bloqueado")>-1,'aviso nao e apagado pelo desenhar');
// salvar modulos vazio/so fixos -> padrao, universais sempre
ok(srv.includes('soEssenciais')&&srv.includes('aplicou_padrao'),'modulos vazio padrao servidor');
ok(dash.includes('Nada selecionado: aplicado o padrão do segmento, com site, bot e IA.'),'cfg vazio padrao front');
ok(srv.includes("req.usuario.master === true)) return res.status(403)"),'master nao conclui/ajusta pela empresa');
console.log('master-primeiro-acesso:',n,'casos, 0 falhas');
// Dependencia automatica recursiva (premissa Leandro 17/12)
const mapaDep = eval('(' + srv.match(/const DEPENDENCIAS_MODULOS_PRIMEIRO_ACESSO = (\{[\s\S]*?\n\});/)[1] + ')');
function fechar(mods){const r=new Set(mods);let m=true;while(m){m=false;[...r].forEach(v=>(mapaDep[v]||[]).forEach(d=>{if(!r.has(d)){r.add(d);m=true;}}));}return r;}
const f1=fechar(['comandas-mesas']);
ok(['comandas','pdv','caixa','estoque','contas','fornecedores','clientes'].every(x=>f1.has(x)),'marcar puxa dependencias recursivas');
ok(dash.includes('marcarComDependencias')&&dash.includes('desmarcarDependentes'),'tela primeiro acesso marca/desmarca dependentes');
ok(dash.includes('Dependencia automatica na tela'),'tela configuracoes dependencia automatica');
ok(srv.includes('nunca os dois separados'),'filtro liberacao nao separa dependente');
ok(srv.includes('fecharDependenciasPrimeiroAcesso(modulosDoSegmentoPrimeiroAcesso(segmento)'),'padrao fechado com dependencias');
console.log('dependencias: total',n,'casos, 0 falhas');
