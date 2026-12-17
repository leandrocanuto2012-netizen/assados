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
ok(dash.includes('Escolha o segmento para fechar com o padrão'),'sem segmento aviso claro, nao fecha vazio');
// salvar modulos vazio/so fixos -> padrao, universais sempre
ok(srv.includes('soEssenciais')&&srv.includes('aplicou_padrao'),'modulos vazio padrao servidor');
ok(dash.includes('Nada selecionado: aplicado o padrão do segmento, com site, bot e IA.'),'cfg vazio padrao front');
ok(srv.includes("req.usuario.master === true)) return res.status(403)"),'master nao conclui/ajusta pela empresa');
console.log('master-primeiro-acesso:',n,'casos, 0 falhas');
