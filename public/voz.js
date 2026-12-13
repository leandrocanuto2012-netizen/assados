/* LcA-ERP — Operação por voz (2026-12-13).
 *
 * Botão de microfone grande no painel + comandos seguros de navegação e
 * consulta usando a Web Speech API do navegador (SpeechRecognition /
 * webkitSpeechRecognition + speechSynthesis), em pt-BR por padrão (segue o
 * idioma escolhido no sistema: pt/en/es).
 *
 * Privacidade: o áudio NÃO é gravado nem enviado ao nosso servidor. O
 * reconhecimento é feito pelo navegador (no Chrome, o áudio vai para o
 * serviço de voz do próprio navegador/Google, como em qualquer site que
 * usa essa API) e só o texto transcrito chega aqui. A permissão de
 * microfone só é pedida ao tocar no botão. Sem suporte ou sem permissão,
 * o mesmo painel aceita o comando digitado — o uso sem voz nunca trava.
 *
 * Segurança: por voz só se NAVEGA e CONSULTA (abrir telas pelo nome,
 * buscar produto/cliente/filial, ler o resumo da tela, voltar/parar).
 * Comando que grava/altera dado exige confirmação explícita na tela e,
 * mesmo confirmado, a voz não grava: abre a tela certa para a pessoa
 * concluir com as próprias mãos. Única escrita: o comunicado às filiais,
 * que tem fluxo próprio com prévia (título, texto e destinatários),
 * confirmação explícita na tela e registro de quem enviou/quando/para
 * quem no servidor — sem confirmar, nada é enviado.
 *
 * As funções puras (parser/matchers/fluxo do comunicado) são exportadas
 * para os testes em Node (testes/voz-unit.test.js); a interface só monta
 * no navegador, dentro do painel (dashboard.html carrega este arquivo).
 */
(function (global) {
  'use strict';

  /* ================= funções puras (testáveis) ================= */

  function normalizar(texto) {
    return String(texto == null ? '' : texto)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* Sinônimos falados por tela (view -> nomes que a pessoa realmente fala).
   * O rótulo do menu também entra na busca, então tela nova no menu já
   * pode ser aberta pelo nome sem tocar neste arquivo. */
  var SINONIMOS_TELA = {
    'dashboard': ['inicio', 'visao geral', 'painel', 'home', 'tela inicial'],
    'caixa': ['caixa', 'pdv', 'frente de caixa'],
    'pdv': ['pdv balcao', 'balcao'],
    'vendas': ['vendas', 'historico de vendas'],
    'comandas': ['comandas'],
    'comandas-mesas': ['comandas mesas', 'mesas'],
    'pedidos': ['pedidos', 'encomendas'],
    'pedidos-site': ['pedidos do site', 'pedidos ifood', 'ifood pedidos'],
    'atendimento': ['atendimento', 'whatsapp', 'atendimento whatsapp'],
    'estoque': ['estoque', 'inventario'],
    'compras': ['compras', 'pedidos de compra'],
    'contas': ['contas', 'contas a pagar', 'contas a receber', 'contas pagar receber'],
    'financeiro': ['financeiro', 'financeiro e fornecedores'],
    'tesouraria': ['tesouraria'],
    'tesouraria-bancos': ['tesouraria bancos', 'bancos'],
    'fluxo-caixa': ['fluxo de caixa', 'fluxo'],
    'notas-fiscais': ['notas fiscais', 'notas'],
    'boletos': ['boletos'],
    'funcionarios': ['funcionarios', 'equipe rh'],
    'ponto': ['ponto', 'bater ponto', 'registro de ponto'],
    'ferias': ['ferias'],
    'holerites': ['holerites', 'contracheques'],
    'produtos': ['produtos', 'catalogo', 'cardapio'],
    'clientes': ['clientes', 'fidelidade'],
    'clientes-crm': ['clientes crm', 'crm clientes'],
    'crm': ['crm', 'contatos'],
    'fornecedores': ['fornecedores'],
    'unidades': ['unidades', 'filiais', 'matriz e filiais', 'unidades matriz filial'],
    'logistica': ['logistica', 'entregas'],
    'frota': ['frota', 'veiculos'],
    'checklists': ['checklist', 'checklists'],
    'chamados': ['chamados', 'help desk', 'suporte'],
    'configuracoes': ['configuracoes', 'configuracao', 'ajustes'],
    'permissoes': ['permissoes', 'permissoes de acesso'],
    'grupo-empresas': ['grupo de empresas', 'grupo', 'diretoria'],
    'assinatura': ['assinatura', 'plano', 'mensalidade'],
    'metas': ['metas', 'objetivos'],
    'agenda': ['agenda', 'calendario'],
    'calculadora': ['calculadora'],
    'post-its': ['post it', 'post its', 'lembretes'],
    'meeting': ['meeting', 'reuniao', 'reunioes'],
    'producao': ['producao', 'insumos'],
    'producao-controle': ['producao controle', 'controle de producao'],
    'fichas-tecnicas': ['fichas tecnicas', 'fichas', 'receitas'],
    'ordens-servico': ['ordens de servico', 'ordem de servico'],
    'remessas': ['remessas', 'remessas para filial'],
    'movimentos': ['movimentacoes', 'movimentos'],
    'conciliacao': ['conciliacao', 'conciliacao bancaria'],
    'devolucoes': ['devolucoes'],
    'cargos': ['cargos', 'cargos e salarios'],
    'patrimonio': ['patrimonio'],
    'imoveis': ['imoveis', 'aluguel'],
    'endomarketing': ['endomarketing', 'comunicados', 'mural'],
    'cursos': ['cursos', 'treinamentos'],
    'almoxarifado': ['almoxarifado'],
    'seguranca': ['seguranca', 'panico'],
    'integracoes': ['integracoes', 'email excel word'],
    'autorizacoes': ['autorizacoes'],
    'eventos': ['eventos', 'festas'],
    'transporte': ['transporte'],
    'ponto-usuario': ['meu ponto'],
    'pdv-usuario': ['meu pdv', 'inicio pdv']
  };

  /* Pontua quanto `termo` (já normalizado) casa com um nome candidato. */
  function pontuarNome(termo, nome) {
    var n = normalizar(nome);
    if (!termo || !n) return 0;
    if (n === termo) return 100;
    if (n.indexOf(termo) === 0) return 80;
    var palavrasTermo = termo.split(' ').filter(Boolean);
    var palavrasNome = n.split(' ').filter(Boolean);
    var todas = palavrasTermo.every(function (p) {
      return palavrasNome.some(function (q) { return q === p || q.indexOf(p) === 0; });
    });
    if (todas) return 60 + Math.min(15, palavrasTermo.length * 5);
    if (n.indexOf(termo) >= 0) return 50;
    var alguma = palavrasTermo.some(function (p) { return p.length > 2 && palavrasNome.indexOf(p) >= 0; });
    return alguma ? 25 : 0;
  }

  /* telas: [{view, rotulo}] visíveis no menu do usuário. Devolve as que
   * casam, melhor primeiro, sem repetir view. */
  function encontrarTelas(termo, telas) {
    var t = normalizar(termo).replace(/^(a|o|as|os|tela|modulo|menu)\s+/, '');
    var porView = {};
    (telas || []).forEach(function (tela) {
      if (!tela || !tela.view) return;
      var nomes = [tela.rotulo || '', tela.view.replace(/-/g, ' ')].concat(SINONIMOS_TELA[tela.view] || []);
      var pontos = 0;
      nomes.forEach(function (nome) { pontos = Math.max(pontos, pontuarNome(t, nome)); });
      if (pontos > 0 && (!porView[tela.view] || porView[tela.view].pontos < pontos)) {
        porView[tela.view] = { view: tela.view, rotulo: tela.rotulo || tela.view, pontos: pontos };
      }
    });
    return Object.keys(porView).map(function (k) { return porView[k]; })
      .sort(function (a, b) { return b.pontos - a.pontos; });
  }

  /* Busca genérica por nome/código em itens já filtrados pela permissão
   * no servidor (produto, cliente, filial). `campos` = chaves de texto. */
  function encontrarItens(termo, itens, campos) {
    var t = normalizar(termo);
    if (!t) return [];
    return (itens || []).map(function (item) {
      var pontos = 0;
      (campos || ['nome']).forEach(function (campo) {
        var valor = item ? item[campo] : '';
        if (valor == null || valor === '') return;
        if (/^\d+$/.test(t) && String(valor) === t) pontos = Math.max(pontos, 100);
        pontos = Math.max(pontos, pontuarNome(t, String(valor)));
      });
      return { item: item, pontos: pontos };
    }).filter(function (r) { return r.pontos >= 50; })
      .sort(function (a, b) { return b.pontos - a.pontos; })
      .map(function (r) { return r.item; });
  }

  function encontrarFiliais(termo, unidades) {
    return encontrarItens(termo, unidades, ['nome', 'cidade', 'id', 'codigo', 'tipo']);
  }

  var VERBOS_ESCRITA = [
    'excluir', 'apagar', 'deletar', 'remover', 'salvar', 'cadastrar', 'criar',
    'lancar', 'pagar', 'receber', 'fechar caixa', 'abrir caixa', 'registrar',
    'alterar', 'editar', 'dar baixa', 'baixar estoque', 'cancelar venda',
    'delete', 'save', 'create', 'borrar', 'guardar', 'crear'
  ];

  var ORDINAIS = {
    'primeira': 0, 'primeiro': 0, 'segunda': 1, 'segundo': 1, 'terceira': 2,
    'terceiro': 2, 'quarta': 3, 'quarto': 3, 'quinta': 4, 'quinto': 4,
    'first': 0, 'second': 1, 'third': 2, 'primera': 0, 'primero': 0
  };

  /* Parser principal. `telas` = telas visíveis no menu (para "abrir X").
   * Devolve sempre um objeto com `tipo`; nunca lança. */
  function analisarComando(textoOriginal, telas) {
    var bruto = String(textoOriginal == null ? '' : textoOriginal).trim();
    var t = normalizar(bruto);
    if (!t) return { tipo: 'desconhecido', texto: bruto };
    t = t.replace(/^(por favor|ei|ola|oi)\s+/, '');

    if (/^(parar|para|silencio|calar|stop|detener|chega)$/.test(t)) return { tipo: 'parar' };
    if (/^(voltar|volta|anterior|back|volver|atras)$/.test(t)) return { tipo: 'voltar' };
    if (/^(ajuda|comandos|o que voce faz|help|ayuda|exemplos)$/.test(t)) return { tipo: 'ajuda' };
    if (/^(confirmar|confirmo|sim|pode|enviar|confirm|si)$/.test(t)) return { tipo: 'confirmar' };
    if (/^(cancelar|cancela|nao|desistir|cancel|no)$/.test(t)) return { tipo: 'cancelar' };
    if (/^(ler resumo|resumo|resumo da tela|ler a tela|leia o resumo|summary|resumen)$/.test(t) ||
        /^(ler|leia|fala|fale)\s+(o\s+)?resumo/.test(t)) return { tipo: 'resumo' };
    if (/^(ver|mostrar|ler|leia|fala|fale|qual e|qual|check|show|read)?\s*(a\s+|o\s+)?(pontuacao|score|nota)( da empresa| do diagnostico)?$/.test(t)) {
      return { tipo: 'pontuacao' };
    }

    var mOrdinal = t.match(/^(a\s+|o\s+)?(primeira|primeiro|segunda|segundo|terceira|terceiro|quarta|quarto|quinta|quinto|first|second|third|primera|primero)$/) ||
      t.match(/^(numero|opcao|item)\s+(\d+)$/);
    if (mOrdinal) {
      var idx = mOrdinal[2] && /^\d+$/.test(mOrdinal[2]) ? Number(mOrdinal[2]) - 1 : ORDINAIS[mOrdinal[2]];
      return { tipo: 'escolha', indice: idx };
    }

    /* Comunicado às filiais: "fazer comunicado às filiais",
     * "comunicado para a filial Curitiba", "avisar as filiais". */
    var mCom = t.match(/^(fazer|enviar|mandar|criar|publicar)?\s*(um\s+)?(comunicado|aviso|recado)\s*(as|a|para as|para a|para|pras?)?\s*(filiais|filial|unidades|unidade)?\s*(de|do|da)?\s*(.*)$/);
    if (mCom && (mCom[5] || /comunicado/.test(t))) {
      var destino = (mCom[7] || '').trim();
      return { tipo: 'comunicado', destinoTermo: destino && destino !== 'todas' ? destino : null };
    }
    if (/^(avisar|comunicar)\s+(as\s+|a\s+)?(filiais|filial|unidades)/.test(t)) {
      var resto = t.replace(/^(avisar|comunicar)\s+(as\s+|a\s+)?(filiais|filial|unidades|unidade)\s*(de|do|da)?\s*/, '');
      return { tipo: 'comunicado', destinoTermo: resto && resto !== 'todas' ? resto : null };
    }

    /* Buscas: filial/unidade, produto, cliente. */
    var mFilial = t.match(/^(achar|buscar|encontrar|procurar|localizar|mostrar|abrir|ver|find|search|buscar la|encontrar la)?\s*(a\s+|o\s+)?(filial|unidade|loja|branch)\s+(.+)$/);
    if (mFilial) return { tipo: 'buscar-filial', termo: mFilial[4].trim() };
    var mProduto = t.match(/^(achar|buscar|encontrar|procurar|localizar|find|search)?\s*(o\s+|a\s+)?(produto|item|product|producto)\s+(.+)$/);
    if (mProduto) return { tipo: 'buscar-produto', termo: mProduto[4].trim() };
    var mCliente = t.match(/^(achar|buscar|encontrar|procurar|localizar|find|search)?\s*(o\s+|a\s+)?(cliente|customer|client)\s+(.+)$/);
    if (mCliente) return { tipo: 'buscar-cliente', termo: mCliente[4].trim() };
    var mBusca = t.match(/^(buscar|procurar|achar|encontrar|search|find)\s+(.+)$/);
    if (mBusca) return { tipo: 'buscar-geral', termo: mBusca[2].trim() };

    /* Escrita: nunca executa por voz; pede confirmação e abre a tela. */
    for (var i = 0; i < VERBOS_ESCRITA.length; i++) {
      if (t === VERBOS_ESCRITA[i] || t.indexOf(VERBOS_ESCRITA[i] + ' ') === 0) {
        var alvo = t.slice(VERBOS_ESCRITA[i].length).trim();
        var telasAlvo = alvo ? encontrarTelas(alvo, telas) : [];
        return { tipo: 'escrita', verbo: VERBOS_ESCRITA[i], alvo: alvo, tela: telasAlvo[0] || null };
      }
    }

    /* Navegação: "abrir estoque", "ir para vendas", ou só o nome da tela. */
    var mAbrir = t.match(/^(abrir|abre|ir para|ir pra|vai para|vai pra|mostrar|mostra|entrar em|acessar|open|go to|abrir la|ir a)\s+(.+)$/);
    var termoTela = mAbrir ? mAbrir[2].trim() : t;
    var achadas = encontrarTelas(termoTela, telas);
    if (achadas.length === 1) return { tipo: 'abrir', view: achadas[0].view, rotulo: achadas[0].rotulo };
    if (achadas.length > 1) {
      /* Empate no topo = ambíguo de verdade; senão o melhor vence. */
      if (achadas[0].pontos === achadas[1].pontos) {
        return { tipo: 'ambiguo', opcoes: achadas.slice(0, 5) };
      }
      return { tipo: 'abrir', view: achadas[0].view, rotulo: achadas[0].rotulo };
    }
    return { tipo: 'desconhecido', texto: bruto };
  }

  function comandoExigeConfirmacao(cmd) {
    return !!cmd && (cmd.tipo === 'escrita' || cmd.tipo === 'comunicado');
  }

  /* ---- fluxo do comunicado (prévia -> confirmar/cancelar) ---- */
  function montarPreviaComunicado(dados) {
    var titulo = String((dados && dados.titulo) || '').trim();
    var mensagem = String((dados && dados.mensagem) || '').trim();
    var destinatarios = (dados && dados.destinatarios) || [];
    var erros = [];
    if (!titulo) erros.push('Informe o título do comunicado.');
    if (titulo.length > 120) erros.push('Título muito longo (máximo 120 caracteres).');
    if (!mensagem) erros.push('Informe o texto do comunicado.');
    if (mensagem.length > 1500) erros.push('Texto muito longo (máximo 1500 caracteres).');
    if (!destinatarios.length) erros.push('Nenhuma filial destinatária: escolha pelo menos uma filial que você pode ver.');
    return {
      ok: erros.length === 0, erros: erros, titulo: titulo, mensagem: mensagem,
      destinatarios: destinatarios.map(function (u) {
        return { unidade_id: Number(u.id != null ? u.id : u.unidade_id), nome: u.nome || '', cidade: u.cidade || '' };
      })
    };
  }

  /* Máquina de estados testável: cancelar nunca chama `enviar`;
   * confirmar chama uma única vez, e só a partir da prévia válida. */
  function criarFluxoComunicado(enviar) {
    var estado = 'rascunho'; /* rascunho | previa | enviando | enviado | cancelado */
    var previa = null;
    return {
      estado: function () { return estado; },
      previa: function () { return previa; },
      mostrarPrevia: function (dados) {
        previa = montarPreviaComunicado(dados);
        estado = previa.ok ? 'previa' : 'rascunho';
        return previa;
      },
      cancelar: function () {
        if (estado === 'enviado' || estado === 'enviando') return false;
        estado = 'cancelado'; previa = null; return true;
      },
      confirmar: function () {
        if (estado !== 'previa' || !previa || !previa.ok) {
          return Promise.resolve({ sucesso: false, erro: 'Nada para confirmar: mostre a prévia do comunicado antes de enviar.' });
        }
        estado = 'enviando';
        var dados = previa;
        return Promise.resolve(enviar(dados)).then(function (r) {
          estado = r && r.sucesso ? 'enviado' : 'previa';
          return r;
        }, function (e) {
          estado = 'previa';
          return { sucesso: false, erro: String((e && e.message) || e || 'Falha ao enviar.') };
        });
      }
    };
  }

  /* Velocidade da fala: pausada, para acompanhar sem esforço. */
  var VELOCIDADE_FALA = 0.85;

  var MESES_FALA = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  /* Converte o texto da tela em texto para FALAR: sempre diz de que é e
   * qual é o valor, nunca número solto. "Score: 100" vira "O score é 100
   * de 100."; "R$ 289,90" vira "289 reais e 90 centavos"; "100%" vira
   * "100 por cento"; "18/12/2026" vira "18 de dezembro de 2026";
   * "2 resultado(s)" vira "2 resultados"; separadores viram pausa. */
  function textoParaFala(texto) {
    var s = String(texto == null ? '' : texto).replace(/\s+/g, ' ').trim();
    if (!s) return s;
    /* Score/pontuação com contexto: de que é + qual é. */
    s = s.replace(/\bscore\b([^:.\n]{0,40}?):\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*100)?/gi,
      function (m, contexto, valor) {
        var v = String(valor).replace(/[.,]0$/, '');
        var ctx = String(contexto || '').trim();
        return (ctx ? 'A pontuação é do score ' + ctx + '. ' : '') +
          'O score é ' + v + ' de 100.';
      });
    s = s.replace(/\bpontua[çc][ãa]o\b([^:.\n]{0,40}?):\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*100)?/gi,
      function (m, contexto, valor) {
        var v = String(valor).replace(/[.,]0$/, '');
        var ctx = String(contexto || '').trim();
        return (ctx ? 'A pontuação é ' + ctx + '. ' : '') +
          'A pontuação é ' + v + ' de 100.';
      });
    /* Dinheiro por extenso compreensível. */
    s = s.replace(/R\$\s*([\d.]+)(?:,(\d{1,2}))?\s*(\/m[êe]s)?/g,
      function (m, reais, centavos, porMes) {
        var r = Number(String(reais).replace(/\./g, ''));
        var c = centavos ? Number(String(centavos).padEnd(2, '0')) : 0;
        var partes = [];
        if (r > 0 || c === 0) partes.push(r + (r === 1 ? ' real' : ' reais'));
        if (c > 0) partes.push(c + (c === 1 ? ' centavo' : ' centavos'));
        return partes.join(' e ') + (porMes ? ' por mês' : '');
      });
    /* Data e hora faladas. */
    s = s.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, function (m, d, mes, ano) {
      var nome = MESES_FALA[Number(mes) - 1];
      return nome ? Number(d) + ' de ' + nome + ' de ' + ano : m;
    });
    s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, function (m, h, min) {
      return Number(h) + (Number(h) === 1 ? ' hora' : ' horas') +
        (Number(min) > 0 ? ' e ' + Number(min) + (Number(min) === 1 ? ' minuto' : ' minutos') : '');
    });
    /* Porcentagem e decimais. */
    s = s.replace(/(\d+(?:[.,]\d+)?)\s*%/g, '$1 por cento');
    s = s.replace(/\bpct\b/gi, 'por cento');
    s = s.replace(/\bqtd\b\.?/gi, 'quantidade');
    /* Plural entre parênteses, conforme a quantidade. */
    s = s.replace(/(\d+)\s+([A-Za-zÀ-ÿ]+)\((is|es|s)\)/g, function (m, n, palavra, sufixo) {
      if (Number(n) === 1) return n + ' ' + palavra;
      if (palavra.toLowerCase() === 'filial') return n + ' filiais';
      return n + ' ' + palavra + (sufixo === 's' ? 's' : sufixo);
    });
    s = s.replace(/\((?:is|es|s)\)/g, '');
    /* Estoque com unidade, nunca número solto. */
    s = s.replace(/\bestoque\s+(\d+(?:[.,]\d+)?)\b/gi, function (m, n) {
      return 'estoque de ' + n + (Number(String(n).replace(',', '.')) === 1 ? ' unidade' : ' unidades');
    });
    /* Opções numeradas e rótulo: valor ("Faturamento: X" -> "é X"). */
    s = s.replace(/(^|\.\s+)(\d+):\s*/g, '$1Opção $2. ');
    s = s.replace(/([A-Za-zÀ-ÿ][^:.\n]{0,60}?):\s*/g, '$1 é ');
    /* Separadores viram pausa; decimal solto vira "vírgula". */
    s = s.replace(/\s*[—–·;|]\s*/g, '. ');
    s = s.replace(/(\d+)[.,](\d+)\b/g, function (m, a, b) {
      return Number(b) === 0 ? a : a + ' vírgula ' + b;
    });
    s = s.replace(/\s+/g, ' ').replace(/\.\s*\./g, '.').replace(/\s+([.,])/g, '$1').trim();
    return s;
  }

  /* Confirmação falada do comando, antes de executar: a pessoa ouve que
   * o sistema entendeu, ele executa e depois retorna o resultado. */
  function confirmarComando(cmd, codigo) {
    if (!cmd) return '';
    var pt = {
      'pontuacao': 'Confirmado, vou verificar a pontuação.',
      'resumo': 'Confirmado, vou ler o resumo.',
      'buscar-filial': 'Confirmado, vou procurar a filial.',
      'buscar-produto': 'Confirmado, vou procurar o produto.',
      'buscar-cliente': 'Confirmado, vou procurar o cliente.',
      'buscar-geral': 'Confirmado, vou procurar.',
      'comunicado': 'Confirmado, vou preparar o comunicado às filiais.',
      'voltar': 'Confirmado, vou voltar.',
      'ajuda': 'Confirmado, vou dizer os comandos.',
      'escolha': 'Confirmado, vou abrir a opção escolhida.'
    };
    var en = {
      'pontuacao': 'Confirmed, I will check the score.',
      'resumo': 'Confirmed, I will read the summary.',
      'buscar-filial': 'Confirmed, I will look for the branch.',
      'buscar-produto': 'Confirmed, I will look for the product.',
      'buscar-cliente': 'Confirmed, I will look for the customer.',
      'buscar-geral': 'Confirmed, I will search.',
      'comunicado': 'Confirmed, I will prepare the announcement.',
      'voltar': 'Confirmed, going back.',
      'ajuda': 'Confirmed, I will list the commands.',
      'escolha': 'Confirmed, opening your choice.'
    };
    var es = {
      'pontuacao': 'Confirmado, voy a verificar la puntuación.',
      'resumo': 'Confirmado, voy a leer el resumen.',
      'buscar-filial': 'Confirmado, voy a buscar la sucursal.',
      'buscar-produto': 'Confirmado, voy a buscar el producto.',
      'buscar-cliente': 'Confirmado, voy a buscar el cliente.',
      'buscar-geral': 'Confirmado, voy a buscar.',
      'comunicado': 'Confirmado, voy a preparar el comunicado.',
      'voltar': 'Confirmado, voy a volver.',
      'ajuda': 'Confirmado, voy a decir los comandos.',
      'escolha': 'Confirmado, voy a abrir la opción elegida.'
    };
    var mapa = codigo === 'en' ? en : (codigo === 'es' ? es : pt);
    if (cmd.tipo === 'abrir') {
      var rotulo = cmd.rotulo || cmd.view || '';
      if (codigo === 'en') return 'Confirmed, opening ' + rotulo + '.';
      if (codigo === 'es') return 'Confirmado, voy a abrir ' + rotulo + '.';
      return 'Confirmado, vou abrir ' + rotulo + '.';
    }
    return mapa[cmd.tipo] || '';
  }

  function suporteVoz(janela) {
    var w = janela || {};
    return {
      reconhecimento: !!(w.SpeechRecognition || w.webkitSpeechRecognition),
      sintese: !!(w.speechSynthesis && w.SpeechSynthesisUtterance)
    };
  }

  function idiomaVoz(salvo, query) {
    var mapa = { pt: 'pt-BR', en: 'en-US', es: 'es-ES' };
    if (query && mapa[query]) return { codigo: query, locale: mapa[query] };
    if (salvo && mapa[salvo]) return { codigo: salvo, locale: mapa[salvo] };
    return { codigo: 'pt', locale: 'pt-BR' };
  }

  var TEXTOS = {
    pt: {
      abrir: 'Comandos por voz', titulo: 'Operação por voz', ouvindo: 'Ouvindo… fale agora',
      toque: 'Toque no microfone e fale, ou digite o comando.',
      privacidade: 'O áudio não é gravado nem enviado ao nosso servidor: o reconhecimento é do seu navegador e só o texto do comando chega aqui.',
      semSuporte: 'Este navegador não reconhece voz (use Chrome/Edge no Android ou no computador). Você pode digitar o comando abaixo — funciona igual.',
      semPermissao: 'Microfone não autorizado. Libere o microfone para este site nas configurações do navegador, ou digite o comando abaixo.',
      digite: 'Digite um comando… ex.: abrir estoque', executar: 'Executar',
      lerRespostas: 'Ler respostas em voz alta', parar: 'Parar', fechar: 'Fechar',
      exemplos: 'Exemplos', naoEntendi: 'Não entendi. Tente um destes exemplos:',
      abrindo: 'Abrindo ', voltei: 'Voltei para ', semVolta: 'Não há tela anterior para voltar.',
      parei: 'Parei de falar.', ajuda: 'Você pode dizer: abrir estoque, buscar produto, achar filial, ler resumo, ver pontuação, fazer comunicado às filiais, voltar ou parar.',
      confirmacaoTitulo: 'Confirmar antes de continuar',
      escritaAviso: 'Por segurança, a voz não grava nem altera dados. Confirmando, eu abro a tela certa para você concluir com as próprias mãos. Nada foi alterado.',
      confirmar: 'Confirmar', cancelar: 'Cancelar', cancelado: 'Cancelado. Nada foi feito.',
      comunicadoTitulo: 'Comunicado às filiais', campoTitulo: 'Título', campoTexto: 'Texto do comunicado',
      campoDestino: 'Para quem', todasFiliais: 'Todas as filiais que posso ver',
      ditar: 'Ditar', verPrevia: 'Ver prévia', previaTitulo: 'Prévia — confira antes de enviar',
      destinatarios: 'Destinatários', enviarComunicado: 'Enviar comunicado',
      canalPainel: 'Entrega: aviso no painel da filial. E-mail/celular só se a notificação estiver ativada pelo destinatário — sem isso, nada é enviado para fora.',
      enviado: 'Comunicado enviado para ', filiais: ' filial(is). Registrado quem enviou, quando e para quem.',
      qualDelas: 'Achei mais de uma. Qual delas? Toque ou diga “a primeira”, “a segunda”…',
      nenhumaFilial: 'Não achei nenhuma filial com esse nome, cidade ou código entre as que você pode ver.',
      nenhumProduto: 'Não achei produto com esse nome.', nenhumCliente: 'Não achei cliente com esse nome.',
      achei: 'Achei ', resultados: ' resultado(s):', erroConsulta: 'Não consegui consultar: rede fora ou servidor não respondeu. Nada foi alterado. Tente de novo quando a conexão voltar.',
      silencio: 'Não ouvi nada. Toque no microfone e fale perto do aparelho, ou digite o comando.',
      redeFora: 'Rede fora: o reconhecimento de voz precisa de internet neste navegador. Digite o comando abaixo — funciona sem voz.',
      semMicrofone: 'Não achei microfone neste aparelho. Digite o comando abaixo — funciona sem voz.',
      resumoVazio: 'Esta tela não tem um resumo para ler agora.',
      situacao: 'situação', matriz: 'matriz', filial: 'filial', ativa: 'ativa', inativa: 'inativa',
      cidade: 'cidade', codigo: 'código'
    },
    en: {
      abrir: 'Voice commands', titulo: 'Voice operation', ouvindo: 'Listening… speak now',
      toque: 'Tap the microphone and speak, or type the command.',
      privacidade: 'Audio is not recorded or sent to our server: recognition is done by your browser and only the command text reaches here.',
      semSuporte: 'This browser does not recognize speech (use Chrome/Edge on Android or desktop). You can type the command below — it works the same.',
      semPermissao: 'Microphone not allowed. Allow the microphone for this site in the browser settings, or type the command below.',
      digite: 'Type a command… e.g.: open stock', executar: 'Run',
      lerRespostas: 'Read answers aloud', parar: 'Stop', fechar: 'Close',
      exemplos: 'Examples', naoEntendi: 'I did not understand. Try one of these examples:',
      abrindo: 'Opening ', voltei: 'Back to ', semVolta: 'There is no previous screen.',
      parei: 'Stopped speaking.', ajuda: 'You can say: open stock, search product, find branch, summary, announcement to branches, back or stop.',
      confirmacaoTitulo: 'Confirm before continuing',
      escritaAviso: 'For safety, voice never writes or changes data. Confirming opens the right screen so you can finish it yourself. Nothing was changed.',
      confirmar: 'Confirm', cancelar: 'Cancel', cancelado: 'Cancelled. Nothing was done.',
      comunicadoTitulo: 'Announcement to branches', campoTitulo: 'Title', campoTexto: 'Announcement text',
      campoDestino: 'To whom', todasFiliais: 'All branches I can see',
      ditar: 'Dictate', verPrevia: 'Preview', previaTitulo: 'Preview — check before sending',
      destinatarios: 'Recipients', enviarComunicado: 'Send announcement',
      canalPainel: 'Delivery: notice in the branch panel. Email/phone only if the recipient enabled notifications — otherwise nothing is sent outside.',
      enviado: 'Announcement sent to ', filiais: ' branch(es). Sender, time and recipients were recorded.',
      qualDelas: 'I found more than one. Which one? Tap or say “the first”, “the second”…',
      nenhumaFilial: 'No branch with that name, city or code among those you can see.',
      nenhumProduto: 'No product with that name.', nenhumCliente: 'No customer with that name.',
      achei: 'Found ', resultados: ' result(s):', erroConsulta: 'Could not query: network down or server did not answer. Nothing was changed. Try again when the connection returns.',
      silencio: 'I heard nothing. Tap the microphone and speak close to the device, or type the command.',
      redeFora: 'Network down: speech recognition needs internet in this browser. Type the command below — it works without voice.',
      semMicrofone: 'No microphone found on this device. Type the command below — it works without voice.',
      resumoVazio: 'This screen has no summary to read right now.',
      situacao: 'status', matriz: 'head office', filial: 'branch', ativa: 'active', inativa: 'inactive',
      cidade: 'city', codigo: 'code'
    },
    es: {
      abrir: 'Comandos por voz', titulo: 'Operación por voz', ouvindo: 'Escuchando… hable ahora',
      toque: 'Toque el micrófono y hable, o escriba el comando.',
      privacidade: 'El audio no se graba ni se envía a nuestro servidor: el reconocimiento es de su navegador y solo llega aquí el texto del comando.',
      semSuporte: 'Este navegador no reconoce voz (use Chrome/Edge en Android o en la computadora). Puede escribir el comando abajo — funciona igual.',
      semPermissao: 'Micrófono no autorizado. Permita el micrófono para este sitio en el navegador, o escriba el comando abajo.',
      digite: 'Escriba un comando… ej.: abrir stock', executar: 'Ejecutar',
      lerRespostas: 'Leer respuestas en voz alta', parar: 'Parar', fechar: 'Cerrar',
      exemplos: 'Ejemplos', naoEntendi: 'No entendí. Pruebe uno de estos ejemplos:',
      abrindo: 'Abriendo ', voltei: 'Volví a ', semVolta: 'No hay pantalla anterior.',
      parei: 'Dejé de hablar.', ajuda: 'Puede decir: abrir stock, buscar producto, encontrar sucursal, resumen, comunicado a las sucursales, volver o parar.',
      confirmacaoTitulo: 'Confirmar antes de continuar',
      escritaAviso: 'Por seguridad, la voz no graba ni altera datos. Al confirmar, abro la pantalla correcta para que usted lo concluya. Nada fue alterado.',
      confirmar: 'Confirmar', cancelar: 'Cancelar', cancelado: 'Cancelado. Nada fue hecho.',
      comunicadoTitulo: 'Comunicado a las sucursales', campoTitulo: 'Título', campoTexto: 'Texto del comunicado',
      campoDestino: 'Para quién', todasFiliais: 'Todas las sucursales que puedo ver',
      ditar: 'Dictar', verPrevia: 'Ver vista previa', previaTitulo: 'Vista previa — revise antes de enviar',
      destinatarios: 'Destinatarios', enviarComunicado: 'Enviar comunicado',
      canalPainel: 'Entrega: aviso en el panel de la sucursal. Correo/celular solo si el destinatario activó la notificación — sin eso, nada se envía afuera.',
      enviado: 'Comunicado enviado a ', filiais: ' sucursal(es). Quedó registrado quién envió, cuándo y a quién.',
      qualDelas: 'Encontré más de una. ¿Cuál? Toque o diga “la primera”, “la segunda”…',
      nenhumaFilial: 'No encontré ninguna sucursal con ese nombre, ciudad o código entre las que usted puede ver.',
      nenhumProduto: 'No encontré producto con ese nombre.', nenhumCliente: 'No encontré cliente con ese nombre.',
      achei: 'Encontré ', resultados: ' resultado(s):', erroConsulta: 'No pude consultar: red caída o el servidor no respondió. Nada fue alterado. Inténtelo cuando vuelva la conexión.',
      silencio: 'No escuché nada. Toque el micrófono y hable cerca del aparato, o escriba el comando.',
      redeFora: 'Red caída: el reconocimiento de voz necesita internet en este navegador. Escriba el comando abajo — funciona sin voz.',
      semMicrofone: 'No encontré micrófono en este aparato. Escriba el comando abajo — funciona sin voz.',
      resumoVazio: 'Esta pantalla no tiene un resumen para leer ahora.',
      situacao: 'situación', matriz: 'matriz', filial: 'sucursal', ativa: 'activa', inativa: 'inactiva',
      cidade: 'ciudad', codigo: 'código'
    }
  };
  var EXEMPLOS = ['abrir estoque', 'achar filial Curitiba', 'buscar produto frango',
    'buscar cliente Maria', 'ler resumo', 'ver pontuação', 'fazer comunicado às filiais', 'voltar', 'parar'];

  var api = {
    normalizar: normalizar, analisarComando: analisarComando,
    encontrarTelas: encontrarTelas, encontrarItens: encontrarItens,
    encontrarFiliais: encontrarFiliais, pontuarNome: pontuarNome,
    comandoExigeConfirmacao: comandoExigeConfirmacao,
    montarPreviaComunicado: montarPreviaComunicado,
    criarFluxoComunicado: criarFluxoComunicado,
    suporteVoz: suporteVoz, idiomaVoz: idiomaVoz, SINONIMOS_TELA: SINONIMOS_TELA,
    textoParaFala: textoParaFala, confirmarComando: confirmarComando,
    VELOCIDADE_FALA: VELOCIDADE_FALA,
    TEXTOS: TEXTOS, EXEMPLOS: EXEMPLOS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LcaVoz = api;

  /* ================= interface (só navegador/painel) ================= */
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (global.__lcaVozMontado) return;
  global.__lcaVozMontado = true;

  function idiomaAtual() {
    var q = null, salvo = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (e) {}
    try { salvo = localStorage.getItem('lca_idioma'); } catch (e) {}
    return idiomaVoz(salvo, q);
  }
  var idioma = idiomaAtual();
  var T = TEXTOS[idioma.codigo] || TEXTOS.pt;
  var suporte = suporteVoz(window);

  var historicoTelas = [];
  var opcoesPendentes = null; /* [{rotulo, acao}] aguardando escolha */
  var confirmacaoPendente = null; /* função ao confirmar */
  var reconhecimento = null;
  var ouvindo = false;
  var ditandoPara = null; /* id do campo que recebe o ditado */
  var unidadesCache = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(id) { return document.getElementById(id); }

  /* Fala pausada (rate 0,85), frases curtas em fila: a confirmação do
   * comando ("Confirmado, vou verificar…") não é cortada pelo resultado
   * que vem depois. Quem cancela a fila é comando novo ou "parar". */
  function falar(texto) {
    var caixa = el('lcaVozResposta');
    if (caixa) caixa.textContent = texto;
    var ler = el('lcaVozLer');
    if (!suporte.sintese || (ler && !ler.checked)) return;
    try {
      var paraFala = textoParaFala(String(texto).slice(0, 900));
      var frases = paraFala.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) || [paraFala];
      frases.forEach(function (frase) {
        var limpa = frase.trim();
        if (!limpa) return;
        var fala = new SpeechSynthesisUtterance(limpa);
        fala.lang = idioma.locale;
        fala.rate = VELOCIDADE_FALA;
        window.speechSynthesis.speak(fala);
      });
    } catch (e) {}
  }
  function pararFala() { try { if (suporte.sintese) window.speechSynthesis.cancel(); } catch (e) {} }

  function telasVisiveis() {
    var telas = [];
    document.querySelectorAll('.menu-item[data-view]').forEach(function (item) {
      if (item.classList.contains('hidden') || item.classList.contains('hidden-segmento')) return;
      var grupo = item.closest('.menu-group');
      if (grupo && (grupo.classList.contains('hidden') || grupo.classList.contains('hidden-segmento'))) return;
      if (window.getComputedStyle(item).display === 'none') return;
      var rotulo = (item.textContent || '').replace(/\s+/g, ' ').trim();
      telas.push({ view: item.dataset.view, rotulo: rotulo });
    });
    return telas;
  }

  function abrirTela(view, rotulo) {
    var atual = window.currentView;
    if (atual && atual !== view) historicoTelas.push(atual);
    if (typeof window.showView === 'function') window.showView(view);
    falar(T.abrindo + (rotulo || view) + '.');
  }

  function mostrarOpcoes(opcoes) {
    opcoesPendentes = opcoes;
    var caixa = el('lcaVozOpcoes');
    if (!caixa) return;
    caixa.innerHTML = opcoes.map(function (op, i) {
      return '<button type="button" class="lca-voz-opcao" data-indice="' + i + '">' +
        (i + 1) + '. ' + esc(op.rotulo) + '</button>';
    }).join('');
    caixa.querySelectorAll('.lca-voz-opcao').forEach(function (btn) {
      btn.addEventListener('click', function () { escolherOpcao(Number(btn.dataset.indice)); });
    });
  }
  function limparOpcoes() {
    opcoesPendentes = null;
    var caixa = el('lcaVozOpcoes');
    if (caixa) caixa.innerHTML = '';
  }
  function escolherOpcao(indice) {
    if (!opcoesPendentes || !opcoesPendentes[indice]) { falar(T.naoEntendi); return; }
    var op = opcoesPendentes[indice];
    limparOpcoes();
    op.acao();
  }

  function pedirConfirmacao(texto, aoConfirmar) {
    confirmacaoPendente = aoConfirmar;
    var caixa = el('lcaVozConfirmacao');
    if (!caixa) return;
    caixa.hidden = false;
    caixa.innerHTML = '<b>' + esc(T.confirmacaoTitulo) + '</b><p>' + esc(texto) + '</p>' +
      '<div class="lca-voz-linha"><button type="button" id="lcaVozConfirmar" class="lca-voz-primario">' + esc(T.confirmar) + '</button>' +
      '<button type="button" id="lcaVozCancelar">' + esc(T.cancelar) + '</button></div>';
    el('lcaVozConfirmar').addEventListener('click', function () {
      caixa.hidden = true;
      var fn = confirmacaoPendente; confirmacaoPendente = null;
      if (fn) fn();
    });
    el('lcaVozCancelar').addEventListener('click', function () {
      caixa.hidden = true; confirmacaoPendente = null;
      falar(T.cancelado);
    });
    el('lcaVozConfirmar').focus();
  }

  function consultar(caminho) {
    if (typeof window.apiGET === 'function') return window.apiGET(caminho);
    return fetch(caminho, { credentials: 'same-origin' }).then(function (r) { return r.json(); });
  }
  function enviarJson(caminho, dados) {
    if (typeof window.apiPOST === 'function') return window.apiPOST(caminho, dados);
    return fetch(caminho, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados)
    }).then(function (r) { return r.json(); });
  }

  function carregarUnidades() {
    if (unidadesCache) return Promise.resolve(unidadesCache);
    return consultar('/api/unidades/visiveis').then(function (r) {
      if (!r || r.erro) throw new Error((r && r.erro) || T.erroConsulta);
      unidadesCache = r.unidades || [];
      return unidadesCache;
    });
  }

  function descreverFilial(u) {
    var tipo = String(u.tipo || '').toLowerCase() === 'matriz' ? T.matriz : T.filial;
    var situacao = u.ativo === false ? T.inativa : T.ativa;
    return (u.nome || ('Unidade ' + u.id)) + ' — ' + tipo +
      (u.cidade ? ', ' + T.cidade + ' ' + u.cidade : '') +
      ', ' + T.codigo + ' ' + u.id + ', ' + T.situacao + ' ' + situacao + '.';
  }

  function mostrarFilial(u) {
    falar(descreverFilial(u));
    limparOpcoes();
    var telas = telasVisiveis();
    if (telas.some(function (t) { return t.view === 'unidades'; })) {
      var atual = window.currentView;
      if (atual && atual !== 'unidades') historicoTelas.push(atual);
      if (typeof window.showView === 'function') window.showView('unidades');
      setTimeout(function () {
        var alvo = null;
        document.querySelectorAll('#unidadesLista > div').forEach(function (card) {
          if (!alvo && u.nome && card.textContent.indexOf(u.nome) >= 0) alvo = card;
        });
        if (alvo) {
          alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
          alvo.style.outline = '3px solid #d4a72c';
          setTimeout(function () { alvo.style.outline = ''; }, 4000);
        }
      }, 700);
    }
  }

  function buscarFilial(termo) {
    return carregarUnidades().then(function (unidades) {
      var achadas = encontrarFiliais(termo, unidades);
      if (!achadas.length) { limparOpcoes(); falar(T.nenhumaFilial); return; }
      if (achadas.length === 1) { mostrarFilial(achadas[0]); return; }
      falar(T.qualDelas + ' ' + achadas.slice(0, 5).map(function (u, i) {
        return (i + 1) + ': ' + descreverFilial(u);
      }).join(' '));
      mostrarOpcoes(achadas.slice(0, 5).map(function (u) {
        return { rotulo: descreverFilial(u), acao: function () { mostrarFilial(u); } };
      }));
    }).catch(function () { falar(T.erroConsulta); });
  }

  function buscarProduto(termo) {
    return consultar('/api/produtos').then(function (r) {
      if (!r || r.erro) throw new Error(T.erroConsulta);
      var achados = encontrarItens(termo, r.produtos || [], ['nome', 'sku', 'id']).slice(0, 5);
      if (!achados.length) { limparOpcoes(); falar(T.nenhumProduto); return; }
      var linhas = achados.map(function (p) {
        var preco = Number(p.preco_venda);
        return p.nome + (isFinite(preco) && preco > 0 ? ' — R$ ' + preco.toFixed(2).replace('.', ',') : '') +
          (p.estoque != null ? ' — estoque ' + Number(p.estoque || 0) : '');
      });
      falar(T.achei + achados.length + T.resultados + ' ' + linhas.join('. '));
      mostrarOpcoes(linhas.map(function (linha) {
        return { rotulo: linha, acao: function () { abrirTela('produtos', 'Produtos'); } };
      }));
    }).catch(function () { falar(T.erroConsulta); });
  }

  function buscarCliente(termo) {
    return consultar('/api/clientes').then(function (r) {
      if (!r || r.erro) throw new Error(T.erroConsulta);
      var achados = encontrarItens(termo, r.clientes || [], ['nome', 'id']).slice(0, 5);
      if (!achados.length) { limparOpcoes(); falar(T.nenhumCliente); return; }
      var linhas = achados.map(function (c) {
        return c.nome + (c.cidade ? ' — ' + c.cidade : '');
      });
      falar(T.achei + achados.length + T.resultados + ' ' + linhas.join('. '));
      mostrarOpcoes(linhas.map(function (linha) {
        return { rotulo: linha, acao: function () { abrirTela('clientes', 'Clientes'); } };
      }));
    }).catch(function () { falar(T.erroConsulta); });
  }

  function lerResumo() {
    var conteudo = el('content');
    if (!conteudo) { falar(T.resumoVazio); return; }
    var partes = [];
    var titulo = conteudo.querySelector('h1, .page-title');
    if (titulo) partes.push(titulo.textContent.replace(/\s+/g, ' ').trim());
    conteudo.querySelectorAll('.kpi-card').forEach(function (card) {
      if (partes.length >= 9) return;
      var rotulo = card.querySelector('.kpi-label');
      var valor = card.querySelector('.kpi-value');
      if (rotulo && valor) {
        partes.push(rotulo.textContent.trim() + ': ' + valor.textContent.replace(/\s+/g, ' ').trim());
      }
    });
    if (partes.length < 2) {
      var sub = conteudo.querySelector('.page-sub');
      if (sub) partes.push(sub.textContent.replace(/\s+/g, ' ').trim());
    }
    falar(partes.length ? partes.join('. ') : T.resumoVazio);
  }

  /* "Ver pontuação": diz de que é e qual é, sempre os dois juntos. */
  function lerPontuacao() {
    var caixa = el('edScoreBox');
    var texto = caixa ? caixa.textContent.replace(/\s+/g, ' ').trim() : '';
    var m = texto.match(/(\d+(?:[.,]\d+)?)/);
    if (!m) {
      falar('A pontuação ainda não foi calculada nesta tela. Abra a análise EDRAS Ambiente para calcular o score da empresa.');
      return;
    }
    var valor = String(m[1]).replace(/[.,]0$/, '');
    var analise = texto.match(/[ÚU]ltima an[áa]lise:?\s*(.+)$/i);
    falar('A pontuação é do score EDRAS Ambiente da empresa. O score é ' + valor + ' de 100.' +
      (analise ? ' Última análise: ' + analise[1].trim() + '.' : ''));
  }

  /* ---- comunicado às filiais ---- */
  var fluxoComunicado = criarFluxoComunicado(function (previa) {
    return enviarJson('/api/comunicados-filiais/enviar', {
      titulo: previa.titulo, mensagem: previa.mensagem,
      unidade_ids: previa.destinatarios.map(function (d) { return d.unidade_id; }),
      confirmado: true, origem: 'voz'
    });
  });

  function abrirComunicado(destinoTermo) {
    var caixa = el('lcaVozComunicado');
    if (!caixa) return;
    caixa.hidden = false;
    carregarUnidades().then(function (unidades) {
      var select = el('lcaVozComDestino');
      if (!select) return;
      select.innerHTML = '<option value="">' + esc(T.todasFiliais) + '</option>' +
        unidades.map(function (u) {
          return '<option value="' + u.id + '">' + esc(descreverFilial(u)) + '</option>';
        }).join('');
      if (destinoTermo) {
        var achadas = encontrarFiliais(destinoTermo, unidades);
        if (achadas.length === 1) select.value = String(achadas[0].id);
        else if (achadas.length > 1) {
          falar(T.qualDelas);
          mostrarOpcoes(achadas.slice(0, 5).map(function (u) {
            return { rotulo: descreverFilial(u), acao: function () { select.value = String(u.id); } };
          }));
        } else falar(T.nenhumaFilial);
      }
      var titulo = el('lcaVozComTitulo');
      if (titulo) titulo.focus();
    }).catch(function () { falar(T.erroConsulta); });
    falar(T.comunicadoTitulo + '. ' + T.canalPainel);
  }

  function destinatariosEscolhidos() {
    var select = el('lcaVozComDestino');
    return carregarUnidades().then(function (unidades) {
      if (select && select.value) {
        return unidades.filter(function (u) { return String(u.id) === select.value; });
      }
      var filiais = unidades.filter(function (u) { return String(u.tipo || '').toLowerCase() !== 'matriz'; });
      return filiais.length ? filiais : unidades;
    });
  }

  function previaComunicado() {
    return destinatariosEscolhidos().then(function (destinatarios) {
      var previa = fluxoComunicado.mostrarPrevia({
        titulo: el('lcaVozComTitulo') ? el('lcaVozComTitulo').value : '',
        mensagem: el('lcaVozComTexto') ? el('lcaVozComTexto').value : '',
        destinatarios: destinatarios
      });
      var caixa = el('lcaVozComPrevia');
      if (!previa.ok) {
        if (caixa) { caixa.hidden = false; caixa.innerHTML = '<p>' + esc(previa.erros.join(' ')) + '</p>'; }
        falar(previa.erros.join(' '));
        return;
      }
      if (caixa) {
        caixa.hidden = false;
        caixa.innerHTML = '<b>' + esc(T.previaTitulo) + '</b>' +
          '<p><b>' + esc(previa.titulo) + '</b></p><p>' + esc(previa.mensagem) + '</p>' +
          '<p>' + esc(T.destinatarios) + ' (' + previa.destinatarios.length + '): ' +
          esc(previa.destinatarios.map(function (d) {
            return d.nome + (d.cidade ? ' (' + d.cidade + ')' : '');
          }).join('; ')) + '</p><p>' + esc(T.canalPainel) + '</p>' +
          '<div class="lca-voz-linha"><button type="button" id="lcaVozComEnviar" class="lca-voz-primario">' +
          esc(T.enviarComunicado) + '</button>' +
          '<button type="button" id="lcaVozComCancelar">' + esc(T.cancelar) + '</button></div>';
        el('lcaVozComEnviar').addEventListener('click', function () {
          fluxoComunicado.confirmar().then(function (r) {
            if (r && r.sucesso) {
              caixa.hidden = true;
              var form = el('lcaVozComunicado'); if (form) form.hidden = true;
              falar(T.enviado + previa.destinatarios.length + T.filiais);
            } else {
              falar((r && r.erro) || T.erroConsulta);
            }
          });
        });
        el('lcaVozComCancelar').addEventListener('click', function () {
          fluxoComunicado.cancelar();
          caixa.hidden = true;
          falar(T.cancelado);
        });
        el('lcaVozComEnviar').focus();
      }
      falar(T.previaTitulo + '. ' + previa.titulo + '. ' + T.destinatarios + ': ' +
        previa.destinatarios.map(function (d) { return d.nome; }).join(', ') + '.');
    }).catch(function () { falar(T.erroConsulta); });
  }

  function executarComando(texto) {
    if (!String(texto == null ? '' : texto).trim()) { falar(T.silencio); return { tipo: 'desconhecido', texto: '' }; }
    var cmd = analisarComando(texto, telasVisiveis());
    var transcrito = el('lcaVozTranscrito');
    if (transcrito) transcrito.textContent = '“' + String(texto || '').trim() + '”';
    /* Comando novo cancela a fala anterior; confirma antes de executar
     * e o resultado entra na fila depois da confirmação. */
    pararFala();
    var confirmacao = confirmarComando(cmd, idioma.codigo);
    if (confirmacao) falar(confirmacao);
    switch (cmd.tipo) {
      case 'parar': pararFala(); falar(T.parei); break;
      case 'voltar': {
        var anterior = historicoTelas.pop();
        if (!anterior) { falar(T.semVolta); break; }
        if (typeof window.showView === 'function') window.showView(anterior);
        falar(T.voltei + anterior + '.');
        break;
      }
      case 'ajuda': falar(T.ajuda); mostrarExemplos(); break;
      case 'resumo': lerResumo(); break;
      case 'pontuacao': lerPontuacao(); break;
      case 'abrir': limparOpcoes(); abrirTela(cmd.view, cmd.rotulo); break;
      case 'ambiguo':
        falar(T.qualDelas);
        mostrarOpcoes(cmd.opcoes.map(function (op) {
          return { rotulo: op.rotulo, acao: function () { abrirTela(op.view, op.rotulo); } };
        }));
        break;
      case 'escolha': escolherOpcao(cmd.indice); break;
      case 'buscar-filial': buscarFilial(cmd.termo); break;
      case 'buscar-produto': buscarProduto(cmd.termo); break;
      case 'buscar-cliente': buscarCliente(cmd.termo); break;
      case 'buscar-geral': {
        var telas = encontrarTelas(cmd.termo, telasVisiveis());
        if (telas.length && telas[0].pontos >= 80) abrirTela(telas[0].view, telas[0].rotulo);
        else buscarProduto(cmd.termo);
        break;
      }
      case 'comunicado': abrirComunicado(cmd.destinoTermo); break;
      case 'escrita':
        pedirConfirmacao(T.escritaAviso, function () {
          if (cmd.tela) abrirTela(cmd.tela.view, cmd.tela.rotulo);
          else falar(T.ajuda);
        });
        falar(T.confirmacaoTitulo + '. ' + T.escritaAviso);
        break;
      case 'confirmar': {
        var btn = el('lcaVozConfirmar');
        if (btn && confirmacaoPendente) btn.click();
        else falar(T.naoEntendi);
        break;
      }
      case 'cancelar': {
        var btnC = el('lcaVozCancelar');
        if (btnC && confirmacaoPendente) btnC.click();
        else { limparOpcoes(); falar(T.cancelado); }
        break;
      }
      default:
        falar(T.naoEntendi);
        mostrarExemplos();
    }
    return cmd;
  }

  function mostrarExemplos() {
    var caixa = el('lcaVozExemplos');
    if (!caixa) return;
    caixa.innerHTML = '<span>' + esc(T.exemplos) + ':</span> ' + EXEMPLOS.map(function (ex) {
      return '<button type="button" class="lca-voz-exemplo">' + esc(ex) + '</button>';
    }).join(' ');
    caixa.querySelectorAll('.lca-voz-exemplo').forEach(function (btn) {
      btn.addEventListener('click', function () { executarComando(btn.textContent); });
    });
  }

  function definirOuvindo(ativo) {
    ouvindo = ativo;
    var btn = el('lcaVozMic');
    var status = el('lcaVozStatus');
    if (btn) {
      btn.classList.toggle('lca-voz-ouvindo', ativo);
      btn.setAttribute('aria-pressed', ativo ? 'true' : 'false');
    }
    if (status) status.textContent = ativo ? T.ouvindo : T.toque;
  }

  function ouvir(campoId) {
    if (!suporte.reconhecimento) { falar(T.semSuporte); return; }
    if (ouvindo && reconhecimento) { try { reconhecimento.stop(); } catch (e) {} return; }
    pararFala();
    ditandoPara = campoId || null;
    var Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
    reconhecimento = new Reconhecimento();
    reconhecimento.lang = idioma.locale;
    reconhecimento.interimResults = true;
    reconhecimento.continuous = false;
    reconhecimento.maxAlternatives = 1;
    reconhecimento.onstart = function () { definirOuvindo(true); };
    reconhecimento.onresult = function (evento) {
      var texto = '';
      var final = false;
      for (var i = evento.resultIndex; i < evento.results.length; i++) {
        texto += evento.results[i][0].transcript;
        if (evento.results[i].isFinal) final = true;
      }
      var transcrito = el('lcaVozTranscrito');
      if (transcrito) transcrito.textContent = '“' + texto.trim() + '”';
      if (final && texto.trim()) {
        if (ditandoPara && el(ditandoPara)) {
          var campo = el(ditandoPara);
          campo.value = (campo.value ? campo.value + ' ' : '') + texto.trim();
          campo.focus();
          ditandoPara = null;
        } else {
          executarComando(texto.trim());
        }
      }
    };
    reconhecimento.onerror = function (evento) {
      definirOuvindo(false);
      if (evento.error === 'not-allowed' || evento.error === 'service-not-allowed') falar(T.semPermissao);
      else if (evento.error === 'no-speech') falar(T.silencio);
      else if (evento.error === 'network') falar(T.redeFora);
      else if (evento.error === 'audio-capture') falar(T.semMicrofone);
      else if (evento.error === 'aborted') { /* cancelado pela pessoa: sem erro, sem ação */ }
      else falar(T.semSuporte);
    };
    reconhecimento.onend = function () { definirOuvindo(false); };
    try { reconhecimento.start(); } catch (e) { definirOuvindo(false); falar(T.semSuporte); }
  }

  function montar() {
    if (!document.body || el('lcaVozMic')) return;
    var estilo = document.createElement('style');
    estilo.textContent =
      '#lcaVozMic{position:fixed;right:16px;bottom:88px;z-index:2147483645;width:64px;height:64px;border-radius:50%;' +
      'border:0;background:#14213d;color:#fff;font-size:28px;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.35)}' +
      '#lcaVozMic.lca-voz-ouvindo{background:#b91c1c;animation:lcaVozPulso 1.2s infinite}' +
      '@keyframes lcaVozPulso{0%{box-shadow:0 0 0 0 rgba(185,28,28,.55)}100%{box-shadow:0 0 0 22px rgba(185,28,28,0)}}' +
      '@media (prefers-reduced-motion:reduce){#lcaVozMic.lca-voz-ouvindo{animation:none}}' +
      '#lcaVozPainel{position:fixed;right:16px;bottom:164px;z-index:2147483645;width:min(420px,calc(100vw - 32px));' +
      'max-height:min(72vh,640px);overflow:auto;background:#fff;color:#14213d;border-radius:16px;' +
      'box-shadow:0 18px 50px rgba(0,0,0,.35);padding:16px;font-family:system-ui,sans-serif;font-size:15px}' +
      '#lcaVozPainel h2{margin:0 0 6px;font-size:18px}#lcaVozPainel p{margin:6px 0}' +
      '#lcaVozPainel input[type=text],#lcaVozPainel textarea,#lcaVozPainel select{width:100%;box-sizing:border-box;' +
      'padding:10px;border:1px solid #cbd5e1;border-radius:10px;font:inherit;margin:4px 0 10px}' +
      '#lcaVozPainel button{font:inherit;padding:10px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;cursor:pointer}' +
      '#lcaVozPainel button:focus-visible,#lcaVozMic:focus-visible{outline:3px solid #d4a72c;outline-offset:2px}' +
      '#lcaVozPainel .lca-voz-primario{background:#14213d;color:#fff;border-color:#14213d;font-weight:700}' +
      '.lca-voz-linha{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}' +
      '.lca-voz-opcao,.lca-voz-exemplo{display:block;width:100%;text-align:left;margin:6px 0}' +
      '.lca-voz-exemplo{display:inline-block;width:auto;padding:6px 10px!important;font-size:13px}' +
      '#lcaVozStatus{font-weight:700}#lcaVozTranscrito{color:#475569;min-height:1.2em}' +
      '#lcaVozConfirmacao,#lcaVozComPrevia{background:#fff7ed;border:1px solid #fdba74;border-radius:12px;padding:12px;margin-top:12px}' +
      '.lca-voz-privacidade{font-size:13px;color:#475569}';
    document.head.appendChild(estilo);

    var mic = document.createElement('button');
    mic.id = 'lcaVozMic';
    mic.type = 'button';
    mic.textContent = '🎙';
    mic.title = T.abrir;
    mic.setAttribute('aria-label', T.abrir);
    mic.setAttribute('aria-pressed', 'false');
    mic.setAttribute('aria-haspopup', 'dialog');
    document.body.appendChild(mic);

    var painel = document.createElement('section');
    painel.id = 'lcaVozPainel';
    painel.hidden = true;
    painel.setAttribute('role', 'dialog');
    painel.setAttribute('aria-label', T.titulo);
    painel.innerHTML =
      '<h2>' + esc(T.titulo) + '</h2>' +
      '<p id="lcaVozStatus">' + esc(suporte.reconhecimento ? T.toque : T.semSuporte) + '</p>' +
      '<p id="lcaVozTranscrito" aria-live="polite"></p>' +
      '<p id="lcaVozResposta" aria-live="polite"></p>' +
      '<div id="lcaVozOpcoes"></div>' +
      '<div class="lca-voz-linha"><button type="button" id="lcaVozFalar" class="lca-voz-primario">🎙 ' + esc(T.abrir) + '</button>' +
      '<button type="button" id="lcaVozParar">' + esc(T.parar) + '</button>' +
      '<button type="button" id="lcaVozFechar">' + esc(T.fechar) + '</button></div>' +
      '<label style="display:block;margin-top:10px"><input type="checkbox" id="lcaVozLer" checked> ' + esc(T.lerRespostas) + '</label>' +
      '<form id="lcaVozForm"><input type="text" id="lcaVozDigitado" autocomplete="off" placeholder="' + esc(T.digite) + '">' +
      '<button type="submit" class="lca-voz-primario">' + esc(T.executar) + '</button></form>' +
      '<div id="lcaVozExemplos" style="margin-top:10px"></div>' +
      '<div id="lcaVozConfirmacao" hidden></div>' +
      '<div id="lcaVozComunicado" hidden><h3>' + esc(T.comunicadoTitulo) + '</h3>' +
      '<label>' + esc(T.campoTitulo) + '<input type="text" id="lcaVozComTitulo" maxlength="120"></label>' +
      '<button type="button" data-ditar="lcaVozComTitulo">🎙 ' + esc(T.ditar) + ' ' + esc(T.campoTitulo.toLowerCase()) + '</button>' +
      '<label style="display:block;margin-top:10px">' + esc(T.campoTexto) +
      '<textarea id="lcaVozComTexto" rows="4" maxlength="1500"></textarea></label>' +
      '<button type="button" data-ditar="lcaVozComTexto">🎙 ' + esc(T.ditar) + ' ' + esc(T.campoTexto.toLowerCase()) + '</button>' +
      '<label style="display:block;margin-top:10px">' + esc(T.campoDestino) +
      '<select id="lcaVozComDestino"></select></label>' +
      '<div class="lca-voz-linha"><button type="button" id="lcaVozComPreviaBtn" class="lca-voz-primario">' + esc(T.verPrevia) + '</button>' +
      '<button type="button" id="lcaVozComFechar">' + esc(T.cancelar) + '</button></div>' +
      '<div id="lcaVozComPrevia" hidden></div></div>' +
      '<p class="lca-voz-privacidade">' + esc(T.privacidade) + '</p>';
    document.body.appendChild(painel);
    mostrarExemplos();

    function alternarPainel(abrir) {
      painel.hidden = abrir === undefined ? !painel.hidden : !abrir;
      if (!painel.hidden) {
        var campo = el('lcaVozDigitado');
        if (campo && !suporte.reconhecimento) campo.focus();
      }
    }
    mic.addEventListener('click', function () {
      /* Permissão de microfone só aqui, ao tocar no botão. */
      alternarPainel(true);
      ouvir(null);
    });
    el('lcaVozFalar').addEventListener('click', function () { ouvir(null); });
    el('lcaVozParar').addEventListener('click', function () {
      pararFala();
      if (ouvindo && reconhecimento) { try { reconhecimento.stop(); } catch (e) {} }
      falar(T.parei);
    });
    el('lcaVozFechar').addEventListener('click', function () { alternarPainel(false); mic.focus(); });
    el('lcaVozForm').addEventListener('submit', function (evento) {
      evento.preventDefault();
      var campo = el('lcaVozDigitado');
      if (campo && campo.value.trim()) { executarComando(campo.value.trim()); campo.value = ''; }
    });
    painel.querySelectorAll('[data-ditar]').forEach(function (btn) {
      btn.addEventListener('click', function () { ouvir(btn.dataset.ditar); });
    });
    el('lcaVozComPreviaBtn').addEventListener('click', previaComunicado);
    el('lcaVozComFechar').addEventListener('click', function () {
      fluxoComunicado.cancelar();
      el('lcaVozComunicado').hidden = true;
      falar(T.cancelado);
    });
    document.addEventListener('keydown', function (evento) {
      if (evento.key === 'Escape' && !painel.hidden) { alternarPainel(false); mic.focus(); }
    });

    global.LcaVoz.executarComando = executarComando;
    global.LcaVoz.abrirPainel = function () { alternarPainel(true); };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
  else montar();
})(typeof window !== 'undefined' ? window : globalThis);
