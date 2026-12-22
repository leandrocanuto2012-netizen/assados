'use strict';
/* Foto do candidato (Leandro 21/12): foto de celular e grande, entao
 * a tela aceita ate 15 MB e comprime no proprio navegador antes de
 * enviar (max 1200px, JPEG), sem travar no limite antigo de ~500 KB.
 * O servidor guarda ate 2 MB e confere assinatura/dimensoes. */
(function () {
  var MAX_ORIGINAL = 15 * 1024 * 1024;
  var MAX_LADO = 1200;
  var ALVO_BYTES = 1200000;
  var MAX_DIMENSAO = 12000;
  var MAX_PIXELS = 60 * 1000 * 1000;

  function erro(msg) { var e = new Error(msg); e.fotoCandidato = true; return e; }

  function base64DeBuffer(buf) {
    var bytes = new Uint8Array(buf), bin = '';
    for (var i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(bin);
  }

  function decodificar(arq) {
    if (window.createImageBitmap) {
      return createImageBitmap(arq, { imageOrientation: 'from-image' }).catch(function () {
        return createImageBitmap(arq);
      });
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(arq);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(erro('Não consegui abrir esta foto. Envie um JPG, PNG ou WebP válido.')); };
      img.src = url;
    });
  }

  function canvasParaBlob(canvas, qualidade) {
    return new Promise(function (resolve) {
      if (canvas.toBlob) canvas.toBlob(resolve, 'image/jpeg', qualidade);
      else resolve(null);
    });
  }

  async function comprimir(arq, imagem, largura, altura) {
    var escala = Math.min(1, MAX_LADO / Math.max(largura, altura));
    for (var tentativa = 0; tentativa < 4; tentativa++) {
      var w = Math.max(1, Math.round(largura * escala));
      var h = Math.max(1, Math.round(altura * escala));
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(imagem, 0, 0, w, h);
      var qualidades = [0.88, 0.8, 0.72, 0.64, 0.55];
      for (var q = 0; q < qualidades.length; q++) {
        var blob = await canvasParaBlob(canvas, qualidades[q]);
        if (blob && blob.size <= ALVO_BYTES) return blob;
        if (blob && q === qualidades.length - 1 && tentativa === 3) return blob;
      }
      escala *= 0.75;
    }
    throw erro('Não consegui comprimir esta foto. Tente outra foto.');
  }

  async function prepararFotoCandidato(arq) {
    if (!arq) return undefined;
    if (arq.size > MAX_ORIGINAL) throw erro('Foto muito grande (máximo 15 MB). Escolha outra foto.');
    if (!/\.(jpe?g|png|webp)$/i.test(arq.name || '') && !/^image\/(jpeg|png|webp)$/.test(arq.type || '')) {
      throw erro('Foto em formato não aceito. Envie JPG, PNG ou WebP.');
    }
    var imagem;
    try { imagem = await decodificar(arq); }
    catch (e) { throw (e && e.fotoCandidato) ? e : erro('Não consegui abrir esta foto. Envie um JPG, PNG ou WebP válido.'); }
    var largura = imagem.naturalWidth || imagem.width;
    var altura = imagem.naturalHeight || imagem.height;
    if (!largura || !altura) throw erro('Não consegui abrir esta foto. Envie um JPG, PNG ou WebP válido.');
    if (largura > MAX_DIMENSAO || altura > MAX_DIMENSAO || largura * altura > MAX_PIXELS) {
      throw erro('Foto com dimensões muito grandes (' + largura + 'x' + altura + '). Escolha outra foto.');
    }
    // Ja pequena e dentro do tamanho: guarda como esta.
    if (arq.size <= 900000 && largura <= MAX_LADO && altura <= MAX_LADO) {
      var bufOriginal = await arq.arrayBuffer();
      if (imagem.close) imagem.close();
      return { nome: arq.name, dados_base64: base64DeBuffer(bufOriginal) };
    }
    var blob = await comprimir(arq, imagem, largura, altura);
    if (imagem.close) imagem.close();
    if (!blob || blob.size > 2 * 1024 * 1024) throw erro('Foto muito grande mesmo depois de comprimir. Escolha outra foto.');
    var buf = await blob.arrayBuffer();
    var nome = String(arq.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg';
    return { nome: nome, dados_base64: base64DeBuffer(buf) };
  }

  // Previa grande ao escolher o arquivo, antes de salvar.
  function previaFotoCandidato(input) {
    var arq = input && input.files && input.files[0];
    if (!arq) return;
    var caixa = input.closest ? input.closest('.campo') : null;
    var img = caixa ? caixa.querySelector('img.foto-previa') : null;
    if (!img && input.parentElement) {
      img = input.parentElement.querySelector(':scope > img.foto-previa');
    }
    if (!img) {
      img = document.createElement('img');
      img.className = 'foto-candidato foto-previa';
      img.alt = 'Prévia da sua foto';
      if (caixa) caixa.insertBefore(img, caixa.firstChild);
      else if (input.parentElement) input.parentElement.insertBefore(img, input);
      else return;
    }
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    var url = URL.createObjectURL(arq);
    img.dataset.url = url;
    img.src = url;
    img.style.display = 'block';
  }

  window.LcaFotoCandidato = { preparar: prepararFotoCandidato, previa: previaFotoCandidato, MAX_ORIGINAL: MAX_ORIGINAL };
})();
