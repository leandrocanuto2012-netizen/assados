// PWA + termo de adesão — LcA-ERP
(function () {
  'use strict';
  var TERMO_VERSAO = '1.1';
  var TERMO_TEXTO = "TERMO DE ADESÃO E USO DO APLICATIVO LcA-ERP — Versão 1.1 (15/12/2026)\n\n1. Uso do sistema. O LcA-ERP é a plataforma de gestão da LcAdvisory para a sua empresa operar vendas, estoque, financeiro e demais módulos contratados. Você se compromete a usar o aplicativo apenas para fins lícitos e relacionados ao seu negócio.\n\n2. Dados da empresa. Os dados cadastrados pertencem à sua empresa. A LcAdvisory trata esses dados somente para operar o sistema, prestar suporte e cumprir obrigações legais, conforme a LGPD (Lei 13.709/2018).\n\n3. Ponte com o EDRAS 360°. Nenhum dado sai do ERP sem autorização expressa do administrador da empresa no painel. Autorizado, o EDRAS 360° lê apenas um resumo para diagnóstico, com registro de cada leitura, e a autorização pode ser revogada a qualquer momento, com efeito imediato.\n\n4. Planos e cobrança. Após o período de teste, o plano da empresa (Essencial ou Completo) é definido com a equipe. O não pagamento pode suspender o acesso após o vencimento e a carência informados no painel.\n\n5. Credenciais. Cada usuário é responsável pela sua matrícula e senha. Não compartilhe suas credenciais; ações feitas com o seu acesso são atribuídas a você e à sua empresa.\n\n6. Aceite. Ao marcar \"Li e concordo\", você declara que leu e aceita este termo. Se o termo mudar de versão, um novo aceite será pedido.";
  var CHAVE_ACEITE = 'termo_adesao_aceite';
  var CHAVE_SYNC = 'termo_adesao_sincronizado';

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').then(function (reg) { if (reg && reg.update) reg.update(); }).catch(function () {});
    });
  }

  function instalado() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function aceiteLocal() {
    try { return JSON.parse(localStorage.getItem(CHAVE_ACEITE) || 'null'); } catch (e) { return null; }
  }
  function registrarAceiteServidor() {
    var aceite = aceiteLocal();
    if (!aceite || aceite.versao !== TERMO_VERSAO) return;
    if (localStorage.getItem(CHAVE_SYNC) === TERMO_VERSAO + ':' + aceite.em) return;
    var headers = { 'Content-Type': 'application/json' };
    var token = (localStorage.getItem('erp_token') || localStorage.getItem('token'));
    if (token) headers['Authorization'] = 'Bearer ' + token;
    fetch('/api/termo-adesao/aceite', {
      method: 'POST', headers: headers, credentials: 'same-origin',
      body: JSON.stringify({ versao: TERMO_VERSAO, aceite_em: aceite.em })
    }).then(function (r) {
      if (r.ok) localStorage.setItem(CHAVE_SYNC, TERMO_VERSAO + ':' + aceite.em);
    }).catch(function () {});
  }

  function mostrarTermo() {
    if (document.getElementById('termo-adesao-overlay')) return;
    var overlay = document.createElement('div');
    overlay.id = 'termo-adesao-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(4,8,18,.88);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,sans-serif';
    overlay.innerHTML =
      '<div style="background:#fff;color:#14213d;max-width:560px;width:100%;max-height:92vh;display:flex;flex-direction:column;border-radius:16px;padding:20px;box-shadow:0 20px 60px rgba(0,0,0,.4)">' +
      '<h2 style="margin:0 0 12px;font-size:20px">Termo de adesão</h2>' +
      '<div style="overflow:auto;white-space:pre-wrap;font-size:14px;line-height:1.55;border:1px solid #dde3ee;border-radius:10px;padding:14px;background:#f8fafc">' + TERMO_TEXTO.replace(/</g, '&lt;') + '</div>' +
      '<label style="display:flex;gap:10px;align-items:flex-start;margin:16px 0;font-size:15px;cursor:pointer">' +
      '<input type="checkbox" id="termo-adesao-check" style="width:20px;height:20px;margin-top:1px"> <span>Li e concordo com o termo de adesão (versão ' + TERMO_VERSAO + ')</span></label>' +
      '<button id="termo-adesao-btn" disabled style="background:#1e3a8a;color:#fff;border:0;border-radius:10px;padding:14px;font-size:16px;font-weight:700;opacity:.45">Concordo e entrar</button>' +
      '<p style="margin:10px 0 0;font-size:12px;color:#64748b;text-align:center">Sem o aceite não é possível usar o aplicativo instalado.</p></div>';
    document.body.appendChild(overlay);
    var check = overlay.querySelector('#termo-adesao-check');
    var btn = overlay.querySelector('#termo-adesao-btn');
    check.addEventListener('change', function () {
      btn.disabled = !check.checked;
      btn.style.opacity = check.checked ? '1' : '.45';
    });
    btn.addEventListener('click', function () {
      if (!check.checked) return;
      localStorage.setItem(CHAVE_ACEITE, JSON.stringify({ versao: TERMO_VERSAO, em: new Date().toISOString() }));
      overlay.remove();
      registrarAceiteServidor();
    });
  }

  function paginaPublica() {
    var p = location.pathname;
    return p === '/' || p === '/erp' || p === '/erp.html' || p === '/criar-conta' || p === '/criar-conta.html' ||
      p === '/login' || p === '/login.html' || p.indexOf('/loja') === 0 || p === '/termo-adesao' || p === '/termo-adesao.html';
  }
  function verificarTermo() {
    // O termo nunca abre sozinho antes do site ser visto: nas páginas
    // públicas (site, criar conta, login, loja) ele só aparece quando o
    // cliente clica para criar conta/aceitar (window.abrirTermoAdesao) ou
    // já dentro do sistema instalado e logado.
    if (paginaPublica()) { registrarAceiteServidor(); return; }
    var aceite = aceiteLocal();
    if (instalado() && (!aceite || aceite.versao !== TERMO_VERSAO)) mostrarTermo();
    else registrarAceiteServidor();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', verificarTermo);
  else verificarTermo();
  // appinstalled não abre o termo sozinho; ele aparece no fluxo certo (verificarTermo).
  // Acessível depois: window.abrirTermoAdesao()
  window.abrirTermoAdesao = mostrarTermo;

  // Botão "Instalar aplicativo"
  var promptInstalar = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    promptInstalar = e;
    mostrarBotaoInstalar();
  });
  function ehIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }
  function mostrarBotaoInstalar() {
    if (instalado() || document.getElementById('pwa-instalar-btn')) return;
    if (localStorage.getItem('pwa_instalar_dispensado') === '1' && !promptInstalar) return;
    var btn = document.createElement('button');
    btn.id = 'pwa-instalar-btn';
    btn.textContent = 'Instalar aplicativo';
    btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#d4a72c;color:#14213d;border:0;border-radius:999px;padding:10px 16px;font-size:13px;font-weight:800;box-shadow:0 10px 30px rgba(0,0,0,.35);cursor:pointer;font-family:system-ui,sans-serif';
    btn.addEventListener('click', function () {
      if (promptInstalar) {
        promptInstalar.prompt();
        promptInstalar.userChoice.then(function (escolha) {
          if (escolha && escolha.outcome === 'accepted') btn.remove();
          promptInstalar = null;
        });
      } else if (ehIOS()) {
        alert('Para instalar no iPhone: toque em Compartilhar e depois em "Adicionar à Tela de Início".');
      } else {
        alert('Para instalar: abra o menu do navegador (⋮) e toque em "Instalar aplicativo" ou "Adicionar à tela inicial".');
      }
    });
    var fechar = document.createElement('span');
    fechar.textContent = ' ✕';
    fechar.title = 'Agora não';
    fechar.addEventListener('click', function (ev) {
      ev.stopPropagation();
      localStorage.setItem('pwa_instalar_dispensado', '1');
      btn.remove();
    });
    btn.appendChild(fechar);
    document.body.appendChild(btn);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(mostrarBotaoInstalar, 1200); });
  else setTimeout(mostrarBotaoInstalar, 1200);
})();
