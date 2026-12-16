/* LcA-ERP i18n — idiomas inglês e espanhol (fase 1, 2026-12-12).
 *
 * Como funciona: o português é o texto original das telas e continua sendo
 * o padrão, idêntico a antes. Para EN/ES, este arquivo traduz os textos
 * conhecidos do dicionário abaixo (menu, páginas públicas, loja, botões,
 * campos, status e mensagens comuns). Texto fora do dicionário fica em
 * português — nunca quebra a tela. A preferência fica salva no aparelho
 * (localStorage "lca_idioma") e pode vir por ?lang=en|es|pt.
 *
 * Para ampliar a cobertura: acrescente linhas [português, inglês, espanhol]
 * em DICIONARIO. A chave é o texto exato em português (sem espaços nas
 * pontas).
 */
(function () {
  'use strict';
  if (window.__lcaI18n) return;
  window.__lcaI18n = true;

  var DICIONARIO = [
    /* ===== seletor / geral ===== */
    ['Idioma', 'Language', 'Idioma'],
    ['Português', 'Portuguese', 'Portugués'],
    ['Inglês', 'English', 'Inglés'],
    ['Espanhol', 'Spanish', 'Español'],
    ['Carregando...', 'Loading...', 'Cargando...'],
    ['Carregando…', 'Loading…', 'Cargando…'],
    ['Verificando...', 'Checking...', 'Verificando...'],
    ['Erro ao carregar.', 'Error loading.', 'Error al cargar.'],
    ['Erro.', 'Error.', 'Error.'],
    ['Salvo!', 'Saved!', '¡Guardado!'],
    ['Cancelado', 'Cancelled', 'Cancelado'],
    ['Operação cancelada', 'Operation cancelled', 'Operación cancelada'],
    ['Pedido não encontrado', 'Order not found', 'Pedido no encontrado'],
    ['Sem conexão com o servidor.', 'No connection to the server.', 'Sin conexión con el servidor.'],
    ['Não salvou — sem conexão com o servidor. Verifique a internet e tente de novo; o formulário continua aberto.',
     'Not saved — no connection to the server. Check your internet and try again; the form stays open.',
     'No se guardó — sin conexión con el servidor. Verifique internet e inténtelo de nuevo; el formulario sigue abierto.'],
    ['Banco local indisponível — não foi gravado.', 'Local database unavailable — nothing was saved.', 'Base local no disponible — no se guardó nada.'],
    ['Senha incorreta — nada foi gravado.', 'Incorrect password — nothing was saved.', 'Contraseña incorrecta — no se guardó nada.'],
    ['Excluir este registro?', 'Delete this record?', '¿Eliminar este registro?'],
    ['Excluído.', 'Deleted.', 'Eliminado.'],
    ['Digite sua senha para confirmar a exclusão.', 'Enter your password to confirm the deletion.', 'Escribe tu contraseña para confirmar la eliminación.'],
    ['Não foi possível excluir.', 'Could not delete.', 'No se pudo eliminar.'],
    /* ===== ADM master ===== */
    ['Master', 'Master', 'Master'],
    ['Trocar de empresa', 'Switch company', 'Cambiar de empresa'],
    ['Master — Trocar de empresa', 'Master — Switch company', 'Master — Cambiar de empresa'],
    ['Master — trocar de empresa', 'Master — switch company', 'Master — cambiar de empresa'],
    ['Master: escolha a empresa para entrar.', 'Master: choose the company to enter.', 'Master: elige la empresa para entrar.'],
    ['Você continua logado como Master. Os dados exibidos passam a ser só os da empresa escolhida.',
     'You stay signed in as Master. The data shown will be only from the chosen company.',
     'Sigues conectado como Master. Los datos mostrados serán solo los de la empresa elegida.'],
    ['Não foi possível listar as empresas.', 'Could not list the companies.', 'No se pudieron listar las empresas.'],
    ['Não foi possível trocar de empresa.', 'Could not switch company.', 'No se pudo cambiar de empresa.'],
    ['Somente o ADM master acessa a lista de empresas.', 'Only the master ADM can access the company list.', 'Solo el ADM master accede a la lista de empresas.'],
    ['Somente o ADM master pode trocar de empresa.', 'Only the master ADM can switch companies.', 'Solo el ADM master puede cambiar de empresa.'],
    ['Empresa inválida — escolha uma empresa da lista.', 'Invalid company — choose a company from the list.', 'Empresa inválida — elige una empresa de la lista.'],
    ['empresa atual', 'current company', 'empresa actual'],

    ['Excluir esta OS?', 'Delete this work order?', '¿Eliminar esta orden de servicio?'],
    ['Excluir esta entrega?', 'Delete this delivery?', '¿Eliminar esta entrega?'],
    ['Excluir esta meta?', 'Delete this goal?', '¿Eliminar esta meta?'],
    ['Excluir esta regra?', 'Delete this rule?', '¿Eliminar esta regla?'],
    ['Remover este compromisso?', 'Remove this appointment?', '¿Quitar este compromiso?'],
    ['Remover esta anotação?', 'Remove this note?', '¿Quitar esta nota?'],
    ['Confirme sua senha para salvar as alterações.', 'Confirm your password to save the changes.', 'Confirma tu contraseña para guardar los cambios.'],
    ['Tesouraria fechada! Abra a tesouraria primeiro.', 'Treasury closed! Open the treasury first.', '¡Tesorería cerrada! Abra la tesorería primero.'],
    ['Produção concluída. Estoque da matriz atualizado.', 'Production completed. Head office stock updated.', 'Producción completada. Stock de la matriz actualizado.'],
    ['Pedido de produção enviado à matriz.', 'Production order sent to head office.', 'Pedido de producción enviado a la matriz.'],
    ['Funcionário excluído.', 'Employee deleted.', 'Empleado eliminado.'],
    ['Código do grupo copiado.', 'Group code copied.', 'Código del grupo copiado.'],
    ['Não foi possível alterar a permissão.', 'Could not change the permission.', 'No se pudo cambiar el permiso.'],
    /* ===== criar-conta / salvamento (mensagens limpas nos 3 idiomas) ===== */
    ['Criando sua conta...', 'Creating your account...', 'Creando tu cuenta...'],
    ['Confirmando sua conta...', 'Confirming your account...', 'Confirmando tu cuenta...'],
    ['Conta criada com sucesso! 🎉', 'Account created successfully! 🎉', '¡Cuenta creada con éxito! 🎉'],
    ['Empresa:', 'Company:', 'Empresa:'],
    ['Matrícula:', 'Registration ID:', 'Matrícula:'],
    ['Período grátis até:', 'Free period until:', 'Período gratis hasta:'],
    ['Agora entre com a matrícula e a senha que você cadastrou.',
     'Now sign in with the registration ID and password you just created.',
     'Ahora entra con la matrícula y la contraseña que acabas de crear.'],
    ['Entrar no LcA-ERP', 'Sign in to LcA-ERP', 'Entrar a LcA-ERP'],
    ['Conta ainda não confirmada. Aguarde alguns segundos e tente entrar com a matrícula e a senha cadastradas.',
     'Account not confirmed yet. Wait a few seconds and try signing in with the registration ID and password you created.',
     'Cuenta aún no confirmada. Espera unos segundos e intenta entrar con la matrícula y la contraseña que creaste.'],
    ['Essa matrícula já está em uso. Escolha outra matrícula para continuar.',
     'This registration ID is already in use. Choose a different one to continue.',
     'Esta matrícula ya está en uso. Elige otra matrícula para continuar.'],
    ['Não foi possível criar a conta agora. Tente novamente em alguns minutos.',
     'We could not create your account right now. Please try again in a few minutes.',
     'No se pudo crear la cuenta ahora. Inténtalo de nuevo en unos minutos.'],
    ['Não foi possível criar a conta agora. Tente novamente.',
     'We could not create your account right now. Please try again.',
     'No se pudo crear la cuenta ahora. Inténtalo de nuevo.'],
    ['Não foi possível confirmar o salvamento agora. Aguarde alguns segundos e confira a lista antes de repetir — o sistema continua tentando salvar automaticamente.',
     'We could not confirm the save right now. Wait a few seconds and check the list before trying again — the system keeps trying to save automatically.',
     'No se pudo confirmar el guardado ahora. Espera unos segundos y revisa la lista antes de repetir — el sistema sigue intentando guardar automáticamente.'],
    ['Não foi possível confirmar o salvamento agora. Tente de novo em alguns segundos.',
     'We could not confirm the save right now. Please try again in a few seconds.',
     'No se pudo confirmar el guardado ahora. Inténtalo de nuevo en unos segundos.'],
    ['Site salvo no servidor ✓', 'Store saved on the server ✓', 'Tienda guardada en el servidor ✓'],
    ['A loja gravou, mas a releitura não confirmou. Salve de novo em alguns segundos; se repetir, avise o suporte.',
     'The store was written, but the read-back did not confirm it. Save again in a few seconds; if it repeats, contact support.',
     'La tienda se grabó, pero la relectura no lo confirmó. Guarde de nuevo en unos segundos; si se repite, avise a soporte.'],
    ['O banco recusou salvar a loja por permissão. Avise o suporte para liberar a gravação da loja.',
     'The database refused to save the store due to permissions. Ask support to allow store saving.',
     'La base de datos rechazó guardar la tienda por permisos. Avise a soporte para liberar el guardado de la tienda.'],
    ['A tabela da loja ainda não existe no banco. Avise o suporte para rodar a sql/31 e salve de novo.',
     'The store table does not exist in the database yet. Ask support to run sql/31 and save again.',
     'La tabla de la tienda aún no existe en la base de datos. Avise a soporte para ejecutar sql/31 y guarde de nuevo.'],
    ['Não foi possível salvar a loja agora. Tente de novo em alguns segundos; se repetir, avise o suporte.',
     'Could not save the store right now. Try again in a few seconds; if it repeats, contact support.',
     'No se pudo guardar la tienda ahora. Inténtelo de nuevo en unos segundos; si se repite, avise a soporte.'],
    ['Produto aprovado para a sua unidade.',
     'Product approved for your unit.',
     'Producto aprobado para tu unidad.'],
    ['Não foi possível aprovar o produto. Tente de novo.',
     'We could not approve the product. Please try again.',
     'No se pudo aprobar el producto. Inténtalo de nuevo.'],
    ['Aprovar', 'Approve', 'Aprobar'],
    ['Escolha um produto cadastrado para movimentar o estoque.',
     'Choose a registered product to move stock.',
     'Elige un producto registrado para mover el stock.'],
    ['Já existe uma empresa cadastrada com este CNPJ.',
     'A company with this CNPJ is already registered.',
     'Ya existe una empresa registrada con este CNPJ.'],
    ['Fechamento não confirmado', 'Closing not confirmed', 'Cierre no confirmado'],
    ['Esta matrícula existe em mais de uma empresa. Escolha a empresa para entrar.',
     'This registration ID exists in more than one company. Choose the company to sign in.',
     'Esta matrícula existe en más de una empresa. Elige la empresa para entrar.'],
    ['Sessão sem empresa válida. Saia e entre novamente.',
     'Session without a valid company. Sign out and sign in again.',
     'Sesión sin empresa válida. Sal e inicia sesión de nuevo.'],
    ['Não foi possível salvar agora. Aguarde alguns segundos e tente de novo.',
     'We could not save right now. Wait a few seconds and try again.',
     'No se pudo guardar ahora. Espera unos segundos e inténtalo de nuevo.'],
    ['Salvo!', 'Saved!', '¡Guardado!'],
    ['Confirmando o salvamento...', 'Confirming the save...', 'Confirmando el guardado...'],
    ['Não salvou — sem conexão com o servidor. Verifique a internet e tente de novo; o que você digitou continua na tela.',
     'Not saved — no connection to the server. Check your internet and try again; what you typed is still on screen.',
     'No se guardó — sin conexión con el servidor. Revisa internet e inténtalo de nuevo; lo que escribiste sigue en pantalla.'],
    ['Itens Vendidos', 'Items Sold', 'Artículos vendidos'],
    ['Catálogo de produtos', 'Product catalog', 'Catálogo de productos'],
    ['Catálogo de produtos e serviços da sua empresa.', 'Catalog of your company products and services.', 'Catálogo de productos y servicios de tu empresa.'],
    ['Ex.: descreva o pedido', 'E.g.: describe the order', 'Ej.: describe el pedido'],
    ['Ex: descreva os itens da entrega', 'E.g.: describe the delivery items', 'Ej.: describe los artículos de la entrega'],

    /* ===== segmento Segurança Corporativa ===== */
    ['Segurança Corporativa', 'Corporate Security', 'Seguridad Corporativa'],
    ['Unidades e bases, viaturas e escolta, pânico e contrassenha, rondas, equipamentos e câmeras e suporte em campo — tudo em uma aba.', 'Units and bases, vehicles and escort, panic and password, patrols, equipment and cameras and field support — everything in one tab.', 'Unidades y bases, vehículos y escolta, pánico y contraseña, rondas, equipos y cámaras y soporte en campo — todo en una pestaña.'],
    ['Operação de vigilância completa: unidades e bases ativas, viaturas, motos e escolta, acionamento e pânico com contrassenha, itinerários de ronda, equipamentos e câmeras por unidade e suporte em campo, com tela viva no banco de dados.', 'Complete guard operation: active units and bases, vehicles, motorcycles and escort, activation and panic with password, patrol itineraries, equipment and cameras per unit and field support, with a live screen backed by the database.', 'Operación de vigilancia completa: unidades y bases activas, vehículos, motos y escolta, activación y pánico con contraseña, itinerarios de ronda, equipos y cámaras por unidad y soporte en campo, con pantalla en vivo en la base de datos.'],
    ['Segmentos avançados: vestuário (grade), farmácia (lote/FEFO), eletrônicos, autopeças (garantia e aplicação veicular) e Segurança Corporativa (unidades, rondas, pânico e câmeras)', 'Advanced segments: apparel (size/color grid), pharmacy (batch/FEFO), electronics, auto parts (warranty and vehicle application) and Corporate Security (units, patrols, panic and cameras)', 'Segmentos avanzados: vestuario (talles/colores), farmacia (lote/FEFO), electrónica, autopartes (garantía y aplicación vehicular) y Seguridad Corporativa (unidades, rondas, pánico y cámaras)'],
    ['30 dias grátis para testar com a sua operação de verdade, sem cartão. Depois, você escolhe o plano — nenhum vem pré-marcado — e paga via Pix na tela Assinatura do sistema.', '30 free days to test with your real operation, no card. Afterwards you choose the plan — none comes pre-selected — and pay via Pix on the Subscription screen.', '30 días gratis para probar con tu operación real, sin tarjeta. Después eliges el plan — ninguno viene preseleccionado — y pagas por Pix en la pantalla de Suscripción.'],
    ['Segurança Corporativa — tudo em uma aba', 'Corporate Security — everything in one tab', 'Seguridad Corporativa — todo en una pestaña'],
    ['Tudo em uma aba', 'Everything in one tab', 'Todo en una pestaña'],
    ['Operação', 'Operations', 'Operación'],
    ['Segurança e pânico', 'Security and panic', 'Seguridad y pánico'],
    ['Rondas', 'Patrols', 'Rondas'],
    ['Atendimento', 'Customer service', 'Atención'],
    ['Suporte e campo', 'Support and field service', 'Soporte y campo'],
    ['Monitoria de unidades', 'Unit monitoring', 'Monitoreo de unidades'],
    ['Unidades ativas', 'Active units', 'Unidades activas'],
    ['Ligar unidade', 'Turn unit on', 'Encender unidad'],
    ['Desligar unidade', 'Turn unit off', 'Apagar unidad'],
    ['Unidade ligada.', 'Unit turned on.', 'Unidad encendida.'],
    ['Unidade desligada.', 'Unit turned off.', 'Unidad apagada.'],
    ['Não foi possível alterar a unidade.', 'Could not change the unit.', 'No se pudo cambiar la unidad.'],
    ['Ativa', 'Active', 'Activa'],
    ['Desligada', 'Off', 'Apagada'],
    ['Unidades ligadas', 'Units on', 'Unidades encendidas'],
    ['Unidades desligadas', 'Units off', 'Unidades apagadas'],
    ['Nenhuma unidade cadastrada ainda. Cadastre em Unidades ativas ou nas unidades da empresa.', 'No units registered yet. Register one in Active units or in the company units.', 'Aún no hay unidades registradas. Registra una en Unidades activas o en las unidades de la empresa.'],
    ['Bases', 'Bases', 'Bases'],
    ['Viaturas, motos e escolta', 'Vehicles, motorcycles and escort', 'Vehículos, motos y escolta'],
    ['Estado das unidades online', 'Online unit status', 'Estado de las unidades en línea'],
    ['Acompanhamento online', 'Online monitoring', 'Seguimiento en línea'],
    ['Integração por unidade', 'Integration by unit', 'Integración por unidad'],
    ['Contrassenha e palavras de pânico', 'Password and panic words', 'Contraseña y palabras de pánico'],
    ['Pânicos acionados', 'Triggered panic alerts', 'Pánicos activados'],
    ['E-mail e senhas de clientes', 'Client e-mails and passwords', 'Correos y contraseñas de clientes'],
    ['Itinerário de ronda fixa', 'Fixed patrol route', 'Itinerario de ronda fija'],
    ['Itinerário temporário', 'Temporary route', 'Itinerario temporal'],
    ['Itinerário de precauções', 'Precaution route', 'Itinerario de precauciones'],
    ['Reclamações', 'Complaints', 'Reclamaciones'],
    ['Visita técnica', 'Technical visit', 'Visita técnica'],
    ['Visita comercial', 'Sales visit', 'Visita comercial'],
    ['Instalação de equipamento', 'Equipment installation', 'Instalación de equipo'],
    ['Troca de equipamento', 'Equipment replacement', 'Cambio de equipo'],
    ['Recolhimento de equipamento', 'Equipment pickup', 'Recogida de equipo'],
    ['Suporte remoto', 'Remote support', 'Soporte remoto'],
    ['Segmento da empresa (pode trocar depois em Configurações)', 'Company segment (can be changed later in Settings)', 'Segmento de la empresa (se puede cambiar después en Configuración)'],
    ['Escolher depois', 'Choose later', 'Elegir después'],
    ['Novo registro', 'New record', 'Nuevo registro'],
    ['Nenhum registro ainda.', 'No records yet.', 'Ningún registro todavía.'],
    ['Não foi possível carregar. Confira o segmento em Configurações.', 'Could not load. Check the segment in Settings.', 'No se pudo cargar. Revisa el segmento en Configuración.'],
    ['Acionar pânico', 'Trigger panic alert', 'Activar pánico'],
    ['Pânico acionado!', 'Panic alert triggered!', '¡Pánico activado!'],
    ['Acionar unidade', 'Activate unit', 'Activar unidad'],
    ['Desativar unidade', 'Deactivate unit', 'Desactivar unidad'],
    ['Unidade acionada.', 'Unit activated.', 'Unidad activada.'],
    ['Unidade desativada.', 'Unit deactivated.', 'Unidad desactivada.'],
    ['Senha definida', 'Password set', 'Contraseña definida'],
    ['Sem senha', 'No password', 'Sin contraseña'],
    ['Nome da unidade', 'Unit name', 'Nombre de la unidad'],
    ['Nome da base', 'Base name', 'Nombre de la base'],
    ['Responsável', 'Person in charge', 'Responsable'],
    ['Placa / identificação', 'Plate / ID', 'Placa / identificación'],
    ['Sistema integrado', 'Integrated system', 'Sistema integrado'],
    ['Campos de conexão prontos: a ligação de verdade com o equipamento depende de API/acesso do fabricante. Para ver a imagem aqui, informe a URL de visualização (snapshot JPEG ou HLS .m3u8) sem senha na URL — use usuário somente-leitura da câmera/DVR. Exemplos: Intelbras/Dahua http://host:porta/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:porta/ISAPI/Streaming/channels/101/picture', 'Connection fields ready: the actual link to the equipment depends on the manufacturer API/access. To see the image here, enter the viewing URL (JPEG snapshot or HLS .m3u8) with no password in the URL — use a read-only camera/DVR user. Examples: Intelbras/Dahua http://host:port/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:port/ISAPI/Streaming/channels/101/picture', 'Campos de conexión listos: el enlace real con el equipo depende de la API/acceso del fabricante. Para ver la imagen aquí, indica la URL de visualización (snapshot JPEG o HLS .m3u8) sin contraseña en la URL — usa un usuario de solo lectura de la cámara/DVR. Ejemplos: Intelbras/Dahua http://host:puerto/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:puerto/ISAPI/Streaming/channels/101/picture'],
    ['Tipo de equipamento', 'Equipment type', 'Tipo de equipo'],
    ['Descrição (se Outro)', 'Description (if Other)', 'Descripción (si es Otro)'],
    ['Nome do equipamento', 'Equipment name', 'Nombre del equipo'],
    ['Marca/modelo', 'Brand/model', 'Marca/modelo'],
    ['Endereço de conexão (IP/host/URL/API)', 'Connection address (IP/host/URL/API)', 'Dirección de conexión (IP/host/URL/API)'],
    ['Porta', 'Port', 'Puerto'],
    ['Usuário de conexão', 'Connection user', 'Usuario de conexión'],
    ['Senha de conexão (só para definir/trocar)', 'Connection password (only to set/change)', 'Contraseña de conexión (solo para definir/cambiar)'],
    ['Última comunicação', 'Last communication', 'Última comunicación'],
    ['URL de visualização (snapshot/HLS)', 'Viewing URL (snapshot/HLS)', 'URL de visualización (snapshot/HLS)'],
    ['Ver câmera', 'View camera', 'Ver cámara'],
    ['Sem conexão com o servidor agora. Os dados exibidos podem estar desatualizados.', 'No connection to the server right now. The data shown may be outdated.', 'Sin conexión con el servidor ahora. Los datos mostrados pueden estar desactualizados.'],
    ['Imagem da câmera', 'Camera image', 'Imagen de la cámara'],
    ['Carregando imagem da câmera...', 'Loading camera image...', 'Cargando imagen de la cámara...'],
    ['Imagem ao vivo (atualiza a cada 2 segundos).', 'Live image (refreshes every 2 seconds).', 'Imagen en vivo (se actualiza cada 2 segundos).'],
    ['Imagem ao vivo.', 'Live image.', 'Imagen en vivo.'],
    ['Não foi possível carregar a imagem da câmera. Confira se ela está online, se o endereço/DDNS e a porta estão liberados e se a URL de visualização está correta.', 'Could not load the camera image. Check that it is online, that the address/DDNS and port are open, and that the viewing URL is correct.', 'No se pudo cargar la imagen de la cámara. Revisa que esté en línea, que la dirección/DDNS y el puerto estén abiertos y que la URL de visualización sea correcta.'],
    ['Este navegador não toca HLS direto. Use a URL de snapshot JPEG da câmera/DVR ou abra num navegador com suporte a HLS.', 'This browser does not play HLS directly. Use the camera/DVR JPEG snapshot URL or open it in a browser with HLS support.', 'Este navegador no reproduce HLS directamente. Usa la URL de snapshot JPEG de la cámara/DVR o ábrelo en un navegador con soporte HLS.'],
    ['Esta câmera é de nuvem fechada do fabricante (Realme Link / My Verisure) e não entrega imagem para fora do aplicativo dela. Aqui ela fica como cadastro e controle. Para imagem dentro do ERP, use câmera/DVR com snapshot HTTP ou HLS e informe a URL de visualização.', 'This camera uses the manufacturer closed cloud (Realme Link / My Verisure) and does not deliver video outside its app. Here it stays as registration and control. For video inside the ERP, use a camera/DVR with HTTP snapshot or HLS and enter the viewing URL.', 'Esta cámara usa la nube cerrada del fabricante (Realme Link / My Verisure) y no entrega imagen fuera de su aplicación. Aquí queda como registro y control. Para imagen dentro del ERP, usa una cámara/DVR con snapshot HTTP o HLS e indica la URL de visualización.'],
    ['O endereço cadastrado é RTSP, e o navegador não toca RTSP direto. Informe a URL de visualização: snapshot HTTP da câmera/DVR (Intelbras/Dahua: /cgi-bin/snapshot.cgi?channel=1 · Hikvision: /ISAPI/Streaming/channels/101/picture) ou um endereço HLS (.m3u8) de gateway. Sem senha na URL — use usuário somente-leitura.', 'The registered address is RTSP, and browsers do not play RTSP directly. Enter the viewing URL: camera/DVR HTTP snapshot (Intelbras/Dahua: /cgi-bin/snapshot.cgi?channel=1 · Hikvision: /ISAPI/Streaming/channels/101/picture) or an HLS (.m3u8) gateway address. No password in the URL — use a read-only user.', 'La dirección registrada es RTSP y el navegador no reproduce RTSP directamente. Indica la URL de visualización: snapshot HTTP de la cámara/DVR (Intelbras/Dahua: /cgi-bin/snapshot.cgi?channel=1 · Hikvision: /ISAPI/Streaming/channels/101/picture) o una dirección HLS (.m3u8) de gateway. Sin contraseña en la URL — usa un usuario de solo lectura.'],
    ['Informe a URL de visualização deste equipamento (snapshot JPEG ou HLS .m3u8) em Editar para ver a imagem aqui. Exemplos: Intelbras/Dahua http://host:porta/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:porta/ISAPI/Streaming/channels/101/picture. Sem senha na URL — use usuário somente-leitura.', 'Enter this equipment viewing URL (JPEG snapshot or HLS .m3u8) under Edit to see the image here. Examples: Intelbras/Dahua http://host:port/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:port/ISAPI/Streaming/channels/101/picture. No password in the URL — use a read-only user.', 'Indica la URL de visualización de este equipo (snapshot JPEG o HLS .m3u8) en Editar para ver la imagen aquí. Ejemplos: Intelbras/Dahua http://host:puerto/cgi-bin/snapshot.cgi?channel=1 · Hikvision http://host:puerto/ISAPI/Streaming/channels/101/picture. Sin contraseña en la URL — usa un usuario de solo lectura.'],
    ['A URL de visualização precisa começar com http:// ou https:// (snapshot JPEG ou HLS .m3u8). RTSP não toca direto no navegador.', 'The viewing URL must start with http:// or https:// (JPEG snapshot or HLS .m3u8). RTSP does not play directly in the browser.', 'La URL de visualización debe empezar con http:// o https:// (snapshot JPEG o HLS .m3u8). RTSP no se reproduce directamente en el navegador.'],
    ['Selecione a unidade', 'Select the unit', 'Selecciona la unidad'],
    ['Alarme e sensores', 'Alarm and sensors', 'Alarma y sensores'],
    ['Central de alarme', 'Alarm panel', 'Central de alarma'],
    ['Sensor de porta/janela', 'Door/window sensor', 'Sensor de puerta/ventana'],
    ['Sensor de presença', 'Motion sensor', 'Sensor de presencia'],
    ['Sensor de quebra de vidro', 'Glass break sensor', 'Sensor de rotura de cristal'],
    ['Sensor de fumaça', 'Smoke sensor', 'Sensor de humo'],
    ['Botão de pânico físico', 'Physical panic button', 'Botón de pánico físico'],
    ['Sirene', 'Siren', 'Sirena'],
    ['Discadora', 'Dialer', 'Marcador telefónico'],
    ['Imagem', 'Video', 'Imagen'],
    ['Câmera IP', 'IP camera', 'Cámara IP'],
    ['DVR/NVR', 'DVR/NVR', 'DVR/NVR'],
    ['Câmera corporal', 'Body camera', 'Cámara corporal'],
    ['Acesso', 'Access', 'Acceso'],
    ['Fechadura eletrônica', 'Electronic lock', 'Cerradura electrónica'],
    ['Leitor biométrico', 'Biometric reader', 'Lector biométrico'],
    ['Leitor de cartão', 'Card reader', 'Lector de tarjeta'],
    ['Portão automático', 'Automatic gate', 'Portón automático'],
    ['Catraca', 'Turnstile', 'Torniquete'],
    ['Interfone/vídeo porteiro', 'Intercom/video doorbell', 'Portero automático/videoportero'],
    ['Frota e ronda', 'Fleet and patrol', 'Flota y ronda'],
    ['GPS/rastreador de viatura', 'Vehicle GPS/tracker', 'GPS/rastreador de vehículo'],
    ['GPS/rastreador de moto', 'Motorcycle GPS/tracker', 'GPS/rastreador de moto'],
    ['Bastão de ronda', 'Patrol wand', 'Bastón de ronda'],
    ['Rádio comunicador', 'Two-way radio', 'Radio comunicador'],
    ['Infraestrutura', 'Infrastructure', 'Infraestructura'],
    ['Nobreak/UPS', 'UPS', 'UPS'],
    ['Roteador/modem', 'Router/modem', 'Router/módem'],
    ['Cerca elétrica', 'Electric fence', 'Cerca eléctrica'],
    ['Outro', 'Other', 'Otro'],
    ['Contrassenha', 'Password', 'Contraseña'],
    ['Palavra de pânico', 'Panic word', 'Palabra de pánico'],
    ['Senha do cliente (só para definir/trocar)', 'Client password (only to set/change)', 'Contraseña del cliente (solo para definir/cambiar)'],
    ['Horários', 'Schedule', 'Horarios'],
    ['Pontos do itinerário', 'Route points', 'Puntos del itinerario'],
    ['Período', 'Period', 'Período'],
    ['Precauções', 'Precautions', 'Precauciones'],
    ['Agendamento', 'Scheduling', 'Programación'],
    ['Equipamento', 'Equipment', 'Equipo'],
    ['Conclusão', 'Completion', 'Conclusión'],
    ['Este módulo só vale para o segmento Segurança Corporativa. Publique o segmento em Configurações > Segmento.', 'This module is only for the Corporate Security segment. Publish the segment in Settings > Segment.', 'Este módulo solo vale para el segmento Seguridad Corporativa. Publica el segmento en Configuración > Segmento.'],
    /* ===== selo do ecossistema (topo do painel) ===== */
    ['— ecossistema ligado', '— ecosystem connected', '— ecosistema conectado'],
    ['— ecossistema desligado', '— ecosystem disconnected', '— ecosistema desconectado'],
    ['LcA Dash AI — ecossistema ligado', 'LcA Dash AI — ecosystem connected', 'LcA Dash AI — ecosistema conectado'],
    ['LcA ERP — ecossistema desligado', 'LcA ERP — ecosystem disconnected', 'LcA ERP — ecosistema desconectado'],
    /* plano junto ao selo: fragmentos (nome · situação · verbo data) */
    ['Essencial', 'Essential', 'Esencial'],
    ['Completo', 'Complete', 'Completo'],
    ['Trial', 'Trial', 'Prueba'],
    ['Isenta', 'Exempt', 'Exenta'],
    ['Sem plano', 'No plan', 'Sin plan'],
    ['ativo', 'active', 'activo'],
    ['trial', 'trial', 'prueba'],
    ['vencido', 'overdue', 'vencido'],
    ['bloqueado', 'blocked', 'bloqueado'],
    ['vence', 'expires', 'vence'],
    ['expira', 'expires', 'expira'],
    ['venceu', 'expired', 'venció'],
    ['expirou', 'expired', 'expiró'],
    ['sem vencimento', 'no expiry', 'sin vencimiento'],
    ['Plano', 'Plan', 'Plan'],
    ['/mês', '/month', '/mes'],
    ['vence em', 'expires on', 'vence el'],
    ['expira em', 'expires on', 'expira el'],
    ['venceu em', 'expired on', 'venció el'],
    ['expirou em', 'expired on', 'expiró el'],
    ['Empresa isenta de cobrança', 'Company exempt from billing', 'Empresa exenta de cobro'],
    ['Sem plano definido', 'No plan defined', 'Sin plan definido'],
    ['Período grátis (trial)', 'Free trial period', 'Período gratuito (prueba)'],
    /* seção de planos do /erp (sem preços públicos: plano a definir com a equipe) */
    ['Planos simples, por empresa', 'Simple plans, per company', 'Planes simples, por empresa'],
    ['30 dias grátis para testar com a sua operação de verdade, sem cartão. Depois, o plano é definido com a equipe — nenhum vem pré-marcado.',
     '30 free days to test with your real operation, no card required. Then the plan is defined with our team — none comes pre-selected.',
     '30 días gratis para probar con su operación real, sin tarjeta. Después, el plan se define con el equipo: ninguno viene preseleccionado.'],
    ['Plano a definir com a equipe', 'Plan to be defined with our team', 'Plan a definir con el equipo'],
    ['/mês por empresa', '/month per company', '/mes por empresa'],
    ['Para a empresa única: operação completa da matriz, com loja online.',
     'For a single company: full head-office operation, with online store.',
     'Para la empresa única: operación completa de la matriz, con tienda en línea.'],
    ['Empresa única (unidade matriz)', 'Single company (head office)', 'Empresa única (unidad matriz)'],
    ['PDV e caixa, comandas e pedidos', 'POS and cash register, tabs and orders', 'PDV y caja, comandas y pedidos'],
    ['Estoque, compras e financeiro/contas', 'Inventory, purchasing and finance/accounts', 'Inventario, compras y finanzas/cuentas'],
    ['Clientes, CRM e fidelidade', 'Customers, CRM and loyalty', 'Clientes, CRM y fidelidad'],
    ['Equipe, cargos e ponto eletrônico', 'Team, roles and electronic time clock', 'Equipo, cargos y reloj de fichaje'],
    ['Loja online própria da empresa', 'Your own online store', 'Tienda en línea propia de la empresa'],
    ['Segmentos comuns (alimentação, papelaria, móveis e comércio em geral)',
     'Common segments (food, stationery, furniture and general retail)',
     'Segmentos comunes (alimentación, papelería, muebles y comercio en general)'],
    ['Começar 30 dias grátis', 'Start 30 free days', 'Empezar 30 días gratis'],
    ['Para quem cresce: filiais, segmentos avançados e grupo de empresas.',
     'For growing businesses: branches, advanced segments and company groups.',
     'Para quien crece: sucursales, segmentos avanzados y grupo de empresas.'],
    ['Tudo do plano Essencial', 'Everything in the Essential plan', 'Todo lo del plan Esencial'],
    ['Filiais (matriz + filiais, permissões por unidade e consolidado)',
     'Branches (head office + branches, per-unit permissions and consolidation)',
     'Sucursales (matriz + sucursales, permisos por unidad y consolidado)'],
    ['Segmentos avançados: vestuário (grade), farmácia (lote/FEFO), eletrônicos e autopeças (garantia e aplicação veicular)',
     'Advanced segments: apparel (size grid), pharmacy (batch/FEFO), electronics and auto parts (warranty and vehicle fitment)',
     'Segmentos avanzados: vestimenta (tallas), farmacia (lote/FEFO), electrónica y autopartes (garantía y aplicación vehicular)'],
    ['Grupo de empresas e diretoria (consolidado, regiões e prestação de contas)',
     'Company group and board (consolidation, regions and accountability)',
     'Grupo de empresas y dirección (consolidado, regiones y rendición de cuentas)'],
    ['O plano é definido com a equipe conforme o tamanho e os módulos da sua empresa. Dúvida sobre qual plano cabe na sua empresa? Chama no WhatsApp.',
     'The plan is defined with our team based on your company size and modules. Not sure which plan fits your company? Message us on WhatsApp.',
     'El plan se define con el equipo según el tamaño y los módulos de su empresa. ¿Dudas sobre qué plan le conviene? Escríbanos por WhatsApp.'],
    /* projeto piloto + ecossistema LcAdvisory (site /erp e criar-conta) */
    ['Nascido numa operação real, ligado ao ecossistema LcAdvisory',
     'Born in a real operation, connected to the LcAdvisory ecosystem',
     'Nacido en una operación real, conectado al ecosistema LcAdvisory'],
    ['O LcA-ERP não nasceu em laboratório nem vive isolado: ele foi validado vendendo de verdade e conversa com o crédito da sua empresa.',
     'LcA-ERP was not born in a lab nor does it live in isolation: it was validated by actually selling, and it talks to your company credit.',
     'LcA-ERP no nació en un laboratorio ni vive aislado: fue validado vendiendo de verdad y conversa con el crédito de su empresa.'],
    ['Projeto piloto: Assados Nobre', 'Pilot project: Assados Nobre', 'Proyecto piloto: Assados Nobre'],
    ['O LcA-ERP nasceu e foi validado dentro de uma operação real — o Assados Nobre, empresa piloto do sistema. Foi no dia a dia do piloto (caixa, estoque, pedidos da loja, equipe e financeiro) que nasceram as regras do produto, antes de abrir para outras empresas. Isso importa porque cada função foi testada vendendo de verdade, não em laboratório.',
     'LcA-ERP was born and validated inside a real operation — Assados Nobre, the system pilot company. The product rules were born in the pilot day-to-day (cash register, inventory, store orders, team and finance), before opening to other companies. That matters because every feature was tested by actually selling, not in a lab.',
     'LcA-ERP nació y fue validado dentro de una operación real: Assados Nobre, la empresa piloto del sistema. Las reglas del producto nacieron en el día a día del piloto (caja, inventario, pedidos de la tienda, equipo y finanzas), antes de abrirse a otras empresas. Esto importa porque cada función fue probada vendiendo de verdad, no en un laboratorio.'],
    ['Ecossistema LcAdvisory', 'LcAdvisory ecosystem', 'Ecosistema LcAdvisory'],
    ['O LcA-ERP faz parte de um ecossistema, não é um sistema isolado. Ligado ao EDRAS 360, o resumo da operação da empresa — financeiro, estoque, vendas e clientes, só com autorização dela — alimenta a avaliação de crédito. Gestão e crédito conversando: a empresa organiza a casa no ERP e ganha força para vender a prazo e negociar com o banco.',
     'LcA-ERP is part of an ecosystem, not an isolated system. Connected to EDRAS 360, the company operation summary — finance, inventory, sales and customers, only with its authorization — feeds the credit assessment. Management and credit talking: the company gets organized in the ERP and gains strength to sell on credit and negotiate with the bank.',
     'LcA-ERP forma parte de un ecosistema, no es un sistema aislado. Conectado a EDRAS 360, el resumen de la operación de la empresa —finanzas, inventario, ventas y clientes, solo con su autorización— alimenta la evaluación de crédito. Gestión y crédito conversando: la empresa ordena la casa en el ERP y gana fuerza para vender a plazo y negociar con el banco.'],
    ['Nascido no projeto piloto Assados Nobre, validado em operação real, e ligado ao EDRAS 360 no ecossistema LcAdvisory: gestão e crédito conversando.',
     'Born in the Assados Nobre pilot project, validated in a real operation, and connected to EDRAS 360 in the LcAdvisory ecosystem: management and credit talking.',
     'Nacido en el proyecto piloto Assados Nobre, validado en una operación real, y conectado a EDRAS 360 en el ecosistema LcAdvisory: gestión y crédito conversando.'],

    /* ===== ações comuns ===== */
    ['Salvar', 'Save', 'Guardar'],
    ['Cancelar', 'Cancel', 'Cancelar'],
    ['Excluir', 'Delete', 'Eliminar'],
    ['Editar', 'Edit', 'Editar'],
    ['Buscar', 'Search', 'Buscar'],
    ['Novo', 'New', 'Nuevo'],
    ['Nova', 'New', 'Nueva'],
    ['Voltar', 'Back', 'Volver'],
    ['Entrar', 'Sign in', 'Ingresar'],
    ['Sair', 'Sign out', 'Salir'],
    ['Fechar', 'Close', 'Cerrar'],
    ['Confirmar', 'Confirm', 'Confirmar'],
    ['Enviar', 'Send', 'Enviar'],
    ['Adicionar', 'Add', 'Agregar'],
    ['Remover', 'Remove', 'Quitar'],
    ['Atualizar', 'Refresh', 'Actualizar'],
    ['Imprimir', 'Print', 'Imprimir'],
    ['Exportar', 'Export', 'Exportar'],
    ['Importar', 'Import', 'Importar'],
    ['Cadastrar', 'Register', 'Registrar'],
    ['Registrar', 'Record', 'Registrar'],
    ['Abrir', 'Open', 'Abrir'],
    ['Ver', 'View', 'Ver'],
    ['Sim', 'Yes', 'Sí'],
    ['Não', 'No', 'No'],
    ['Todas', 'All', 'Todas'],
    ['Todos', 'All', 'Todos'],
    ['Limpar', 'Clear', 'Limpiar'],
    ['Continuar', 'Continue', 'Continuar'],
    ['Consultar', 'Look up', 'Consultar'],
    ['Estornar', 'Reverse', 'Revertir'],
    ['Confirmar pagamento', 'Confirm payment', 'Confirmar pago'],
    ['Finalizar venda', 'Complete sale', 'Finalizar venta'],
    ['Abrir caixa', 'Open register', 'Abrir caja'],
    ['Fechar caixa', 'Close register', 'Cerrar caja'],
    ['Abrir comanda', 'Open tab', 'Abrir comanda'],
    ['Cadastrar cliente', 'Register customer', 'Registrar cliente'],
    ['Cadastrar fornecedor', 'Register supplier', 'Registrar proveedor'],
    ['Cadastrar funcionário', 'Register employee', 'Registrar empleado'],
    ['Cadastrar veículo', 'Register vehicle', 'Registrar vehículo'],
    ['Cadastrar produto', 'Register product', 'Registrar producto'],

    /* ===== campos / colunas / status ===== */
    ['Nome', 'Name', 'Nombre'],
    ['Nome *', 'Name *', 'Nombre *'],
    ['Nome completo', 'Full name', 'Nombre completo'],
    ['Descrição', 'Description', 'Descripción'],
    ['Produto', 'Product', 'Producto'],
    ['Produtos', 'Products', 'Productos'],
    ['Cliente', 'Customer', 'Cliente'],
    ['Clientes', 'Customers', 'Clientes'],
    ['Fornecedor', 'Supplier', 'Proveedor'],
    ['Fornecedores', 'Suppliers', 'Proveedores'],
    ['Funcionário', 'Employee', 'Empleado'],
    ['Funcionários', 'Employees', 'Empleados'],
    ['Empresa', 'Company', 'Empresa'],
    ['Quantidade', 'Quantity', 'Cantidad'],
    ['Qtd', 'Qty', 'Cant.'],
    ['Qtd.', 'Qty.', 'Cant.'],
    ['Valor', 'Amount', 'Importe'],
    ['Total', 'Total', 'Total'],
    ['Subtotal', 'Subtotal', 'Subtotal'],
    ['Preço', 'Price', 'Precio'],
    ['Custo', 'Cost', 'Costo'],
    ['Categoria', 'Category', 'Categoría'],
    ['Unidade', 'Unit', 'Unidad'],
    ['Un.', 'Unit', 'Un.'],
    ['Data', 'Date', 'Fecha'],
    ['Hora', 'Time', 'Hora'],
    ['Status', 'Status', 'Estado'],
    ['Situação', 'Status', 'Situación'],
    ['Tipo', 'Type', 'Tipo'],
    ['Conta', 'Account', 'Cuenta'],
    ['Banco', 'Bank', 'Banco'],
    ['Agência', 'Branch', 'Sucursal'],
    ['Telefone', 'Phone', 'Teléfono'],
    ['Telefone / WhatsApp', 'Phone / WhatsApp', 'Teléfono / WhatsApp'],
    ['E-mail', 'Email', 'Correo electrónico'],
    ['Endereço', 'Address', 'Dirección'],
    ['Responsável', 'Responsible', 'Responsable'],
    ['Observação', 'Note', 'Observación'],
    ['Observações', 'Notes', 'Observaciones'],
    ['Motivo', 'Reason', 'Motivo'],
    ['Título', 'Title', 'Título'],
    ['Código', 'Code', 'Código'],
    ['Saldo', 'Balance', 'Saldo'],
    ['Vencimento', 'Due date', 'Vencimiento'],
    ['Pagamento', 'Payment', 'Pago'],
    ['Competência', 'Period', 'Período'],
    ['Matrícula', 'Employee ID', 'Legajo'],
    ['Cargo', 'Role', 'Cargo'],
    ['Salário', 'Salary', 'Salario'],
    ['Região', 'Region', 'Región'],
    ['Matriz', 'Head office', 'Casa matriz'],
    ['Filial', 'Branch', 'Sucursal'],
    ['Placa', 'License plate', 'Patente'],
    ['Veículo', 'Vehicle', 'Vehículo'],
    ['Lote', 'Batch', 'Lote'],
    ['Validade', 'Expiry date', 'Vencimiento'],
    ['Cor', 'Color', 'Color'],
    ['Tamanho', 'Size', 'Talle'],
    ['Estoque', 'Stock', 'Stock'],
    ['Itens', 'Items', 'Ítems'],
    ['Mesa', 'Table', 'Mesa'],
    ['Entrega', 'Delivery', 'Entrega'],
    ['Retirada', 'Pickup', 'Retiro'],
    ['Encomenda', 'Pre-order', 'Encargo'],
    ['Dinheiro', 'Cash', 'Efectivo'],
    ['Cartão de débito', 'Debit card', 'Tarjeta de débito'],
    ['Cartão de crédito', 'Credit card', 'Tarjeta de crédito'],
    ['Consumidor final', 'Walk-in customer', 'Consumidor final'],
    ['Pendente', 'Pending', 'Pendiente'],
    ['Aberta', 'Open', 'Abierta'],
    ['Aberto', 'Open', 'Abierto'],
    ['Fechada', 'Closed', 'Cerrada'],
    ['Fechado', 'Closed', 'Cerrado'],
    ['Ativo', 'Active', 'Activo'],
    ['Inativo', 'Inactive', 'Inactivo'],
    ['Concluída', 'Completed', 'Completada'],
    ['Concluído', 'Completed', 'Completado'],
    ['Em andamento', 'In progress', 'En curso'],
    ['A receber', 'Receivable', 'A cobrar'],
    ['A pagar', 'Payable', 'A pagar'],
    ['Entrada', 'Inflow', 'Entrada'],
    ['Saída', 'Outflow', 'Salida'],
    ['Conciliado', 'Reconciled', 'Conciliado'],
    ['Modelo', 'Model', 'Modelo'],
    ['Série', 'Series', 'Serie'],
    ['Histórico', 'History', 'Historial'],
    ['Destino', 'Destination', 'Destino'],
    ['Área', 'Area', 'Área'],
    ['Indicador', 'Indicator', 'Indicador'],
    ['Meta', 'Target', 'Meta'],
    ['Realizado', 'Actual', 'Realizado'],
    ['Assunto', 'Subject', 'Asunto'],
    ['Contato', 'Contact', 'Contacto'],
    ['Início', 'Start', 'Inicio'],
    ['Fim', 'End', 'Fin'],
    ['Venda', 'Sale', 'Venta'],
    ['Vendas', 'Sales', 'Ventas'],
    ['Desconectado', 'Disconnected', 'Desconectado'],
    ['Conectado', 'Connected', 'Conectado'],
    ['Nenhuma comanda aberta', 'No open tabs', 'Ninguna comanda abierta'],
    ['Carrinho vazio.', 'Cart is empty.', 'Carrito vacío.'],
    ['Nenhum aniversário neste mês.', 'No birthdays this month.', 'Ningún cumpleaños este mes.'],
    ['Buscar produto', 'Search product', 'Buscar producto'],
    ['Buscar produto...', 'Search product...', 'Buscar producto...'],

    /* ===== menu do painel (grupos) ===== */
    ['Visão Geral', 'Overview', 'Visión general'],
    ['Dashboard', 'Dashboard', 'Panel'],
    ['Meu PDV', 'My POS', 'Mi POS'],
    ['Caixa / PDV', 'Register / POS', 'Caja / POS'],
    ['Loja Online', 'Online Store', 'Tienda en línea'],
    ['Produção', 'Production', 'Producción'],
    ['Estoque / Remessas', 'Stock / Shipments', 'Stock / Remesas'],
    ['Financeiro', 'Finance', 'Finanzas'],
    ['RH', 'HR', 'RR. HH.'],
    ['Cadastros', 'Records', 'Registros'],
    ['Loja e Equipe', 'Store & Team', 'Tienda y equipo'],
    ['Logística', 'Logistics', 'Logística'],
    ['Checklists', 'Checklists', 'Checklists'],
    ['Gestão', 'Management', 'Gestión'],
    ['Ferramentas', 'Tools', 'Herramientas'],
    ['Meeting', 'Meeting', 'Reuniones'],
    ['Inteligência Artificial', 'Artificial Intelligence', 'Inteligencia artificial'],

    /* ===== menu do painel (itens) ===== */
    ['Início', 'Home', 'Inicio'],
    ['Meu Ponto', 'My Time Clock', 'Mi fichaje'],
    ['PDV — Balcão', 'POS — Counter', 'POS — Mostrador'],
    ['Caixas (ADM)', 'Registers (Admin)', 'Cajas (Admin)'],
    ['Configuração do PDV', 'POS Settings', 'Configuración del POS'],
    ['PDV Emergencial', 'Emergency POS', 'POS de emergencia'],
    ['Comandas', 'Tabs', 'Comandas'],
    ['Comandas — Mesas', 'Tabs — Tables', 'Comandas — Mesas'],
    ['Pedidos / iFood', 'Orders / iFood', 'Pedidos / iFood'],
    ['Pedidos & Encomendas', 'Orders & Pre-orders', 'Pedidos y encargos'],
    ['Atendimento WhatsApp', 'WhatsApp Support', 'Atención WhatsApp'],
    ['Eventos / Festas', 'Events / Parties', 'Eventos / Fiestas'],
    ['Acessos & Clientes', 'Access & Customers', 'Accesos y clientes'],
    ['Clientes Cadastrados', 'Registered Customers', 'Clientes registrados'],
    ['Pedidos do Site', 'Website Orders', 'Pedidos del sitio'],
    ['Acessos do site', 'Website access', 'Accesos del sitio'],
    ['Fichas Técnicas', 'Recipe Cards', 'Fichas técnicas'],
    ['Ordens de Serviço', 'Service Orders', 'Órdenes de servicio'],
    ['Produção / Insumos', 'Production / Inputs', 'Producción / Insumos'],
    ['Produção — Controle', 'Production — Control', 'Producción — Control'],
    ['Estoque — WMS', 'Stock — WMS', 'Stock — WMS'],
    ['Compras (Fornecedores)', 'Purchases (Suppliers)', 'Compras (Proveedores)'],
    ['Devoluções', 'Returns', 'Devoluciones'],
    ['Conciliação Bancária', 'Bank Reconciliation', 'Conciliación bancaria'],
    ['Movimentações', 'Movements', 'Movimientos'],
    ['Remessas p/ Filial', 'Shipments to Branch', 'Remesas a sucursal'],
    ['Contas a Pagar/Receber', 'Payables/Receivables', 'Cuentas a pagar/cobrar'],
    ['Financeiro & Fornecedores', 'Finance & Suppliers', 'Finanzas y proveedores'],
    ['Tesouraria', 'Treasury', 'Tesorería'],
    ['Tesouraria — Bancos', 'Treasury — Banks', 'Tesorería — Bancos'],
    ['Notas Fiscais', 'Invoices', 'Facturas'],
    ['Notas Fiscais — Emissão', 'Invoices — Issuing', 'Facturas — Emisión'],
    ['Boletos / Bancos', 'Bank Slips / Banks', 'Boletos / Bancos'],
    ['Integração iFood', 'iFood Integration', 'Integración iFood'],
    ['Autorizações', 'Authorizations', 'Autorizaciones'],
    ['Fluxo de Caixa Futuro', 'Future Cash Flow', 'Flujo de caja futuro'],
    ['Ponto', 'Time Clock', 'Fichaje'],
    ['Férias / 13º', 'Vacation / 13th Salary', 'Vacaciones / Aguinaldo'],
    ['Holerites', 'Payslips', 'Recibos de sueldo'],
    ['Rescisão Simulada', 'Termination Simulation', 'Simulación de despido'],
    ['Documentos RH', 'HR Documents', 'Documentos RR. HH.'],
    ['Cargos e Salários', 'Roles & Salaries', 'Cargos y salarios'],
    ['RH — Folha de Pagamento', 'HR — Payroll', 'RR. HH. — Nómina'],
    ['Clientes + Fidelidade', 'Customers + Loyalty', 'Clientes + Fidelidad'],
    ['Clientes — CRM', 'Customers — CRM', 'Clientes — CRM'],
    ['CRM / Contatos', 'CRM / Contacts', 'CRM / Contactos'],
    ['Unidades (Matriz/Filial)', 'Units (Head Office/Branch)', 'Unidades (Matriz/Sucursal)'],
    ['Patrimônio', 'Assets', 'Patrimonio'],
    ['Imóveis / Aluguel', 'Properties / Rent', 'Inmuebles / Alquiler'],
    ['Equipe', 'Team', 'Equipo'],
    ['Editar Site da Loja', 'Edit Store Website', 'Editar sitio de la tienda'],
    ['Almoxarifado', 'Warehouse', 'Depósito'],
    ['Endomarketing', 'Internal Marketing', 'Endomarketing'],
    ['Cursos / Treinamentos', 'Courses / Training', 'Cursos / Capacitaciones'],
    ['Entregas / Frota', 'Deliveries / Fleet', 'Entregas / Flota'],
    ['Frota — Veículos', 'Fleet — Vehicles', 'Flota — Vehículos'],
    ['Transporte', 'Transport', 'Transporte'],
    ['Executar Checklist (com senha)', 'Run Checklist (with password)', 'Ejecutar checklist (con contraseña)'],
    ['Chamados / Help Desk', 'Tickets / Help Desk', 'Tickets / Help Desk'],
    ['Protocolo de Entregas', 'Delivery Protocol', 'Protocolo de entregas'],
    ['Contabilidade SAP', 'SAP Accounting', 'Contabilidad SAP'],
    ['Jurídico', 'Legal', 'Legal'],
    ['Planejamento & Consultoria', 'Planning & Consulting', 'Planificación y consultoría'],
    ['Permissões de Acesso', 'Access Permissions', 'Permisos de acceso'],
    ['Configurações', 'Settings', 'Configuración'],
    ['Notificações', 'Notifications', 'Notificaciones'],
    ['Enviar teste', 'Send test', 'Enviar prueba'],
    ['Salvar notificações', 'Save notifications', 'Guardar notificaciones'],
    ['Verificar eventos agora', 'Check events now', 'Verificar eventos ahora'],
    ['Últimas tentativas', 'Latest attempts', 'Últimos intentos'],
    ['Grupo de empresas', 'Company Group', 'Grupo de empresas'],
    /* ===== verificação em 2 etapas (2FA) ===== */
    ['Verificação em 2 etapas', 'Two-step verification', 'Verificación en 2 pasos'],
    ['Senha conferida. Informe o código de verificação em 2 etapas para entrar.',
     'Password confirmed. Enter your two-step verification code to sign in.',
     'Contraseña confirmada. Ingrese el código de verificación en 2 pasos para entrar.'],
    ['Código de verificação', 'Verification code', 'Código de verificación'],
    ['Confirmar código', 'Confirm code', 'Confirmar código'],
    ['Enviar código por e-mail', 'Send code by email', 'Enviar código por correo'],
    ['Cancelar e voltar', 'Cancel and go back', 'Cancelar y volver'],
    ['Minha conta', 'My account', 'Mi cuenta'],
    ['Sua senha', 'Your password', 'Su contraseña'],
    ['Ativar com app autenticador', 'Enable with authenticator app', 'Activar con app autenticadora'],
    ['Código de 6 dígitos do app', '6-digit code from the app', 'Código de 6 dígitos de la app'],
    ['Confirmar e ativar', 'Confirm and enable', 'Confirmar y activar'],
    ['Códigos de recuperação — guarde agora', 'Recovery codes — save them now', 'Códigos de recuperación — guárdelos ahora'],
    ['Copiar códigos', 'Copy codes', 'Copiar códigos'],
    ['Gerar novos códigos de recuperação', 'Generate new recovery codes', 'Generar nuevos códigos de recuperación'],
    ['Desativar verificação em 2 etapas', 'Disable two-step verification', 'Desactivar verificación en 2 pasos'],
    ['Código atual (app ou recuperação)', 'Current code (app or recovery)', 'Código actual (app o recuperación)'],
    ['Ativação obrigatória', 'Activation required', 'Activación obligatoria'],
    ['Ativação exigida pelo administrador', 'Activation required by the administrator', 'Activación exigida por el administrador'],
    ['Exigência para a empresa (administrador)', 'Company requirement (administrator)', 'Exigencia para la empresa (administrador)'],
    ['Exigir verificação em 2 etapas', 'Require two-step verification', 'Exigir verificación en 2 pasos'],
    ['Prazo para ativar (dias)', 'Deadline to enable (days)', 'Plazo para activar (días)'],
    ['Sua senha (ADM)', 'Your password (admin)', 'Su contraseña (admin)'],
    ['Salvar exigência', 'Save requirement', 'Guardar exigencia'],
    ['Funcionários da empresa', 'Company employees', 'Empleados de la empresa'],
    ['Não ativada', 'Not enabled', 'No activada'],
    ['Ativa', 'Enabled', 'Activada'],
    ['Resetar', 'Reset', 'Restablecer'],
    ['Auditoria', 'Audit', 'Auditoría'],
    /* ===== integrações / conector IA ===== */
    ['Integrações / Conector IA', 'Integrations / AI Connector', 'Integraciones / Conector IA'],
    ['Novo conector', 'New connector', 'Nuevo conector'],
    ['Nome do conector *', 'Connector name *', 'Nombre del conector *'],
    ['Criar conector e gerar chave', 'Create connector and generate key', 'Crear conector y generar clave'],
    ['Conectores criados', 'Created connectors', 'Conectores creados'],
    ['Copiar chave', 'Copy key', 'Copiar clave'],
    ['Revogar', 'Revoke', 'Revocar'],
    ['Auditoria de uso e gestão', 'Usage and management audit', 'Auditoría de uso y gestión'],
    ['Endpoints para a ferramenta/IA', 'Endpoints for the tool/AI', 'Endpoints para la herramienta/IA'],
    ['Último uso', 'Last use', 'Último uso'],
    ['Criado em', 'Created on', 'Creado el'],
    ['Escopos', 'Scopes', 'Alcances'],
    ['nunca usado', 'never used', 'nunca usado'],
    ['Acesso de funcionários ao conector', 'Employee access to the connector', 'Acceso de empleados al conector'],
    ['Liberar / atualizar acesso', 'Grant / update access', 'Liberar / actualizar acceso'],
    ['Revogar acesso', 'Revoke access', 'Revocar acceso'],
    ['Funcionário', 'Employee', 'Empleado'],
    ['Teto de escopos', 'Scope ceiling', 'Techo de alcances'],
    ['Webhooks (eventos do ERP)', 'Webhooks (ERP events)', 'Webhooks (eventos del ERP)'],
    ['Cadastrar webhook e gerar segredo', 'Register webhook and generate secret', 'Registrar webhook y generar secreto'],
    ['Enviar teste', 'Send test', 'Enviar prueba'],
    ['Verificar eventos agora', 'Check events now', 'Verificar eventos ahora'],
    ['Entregas recentes', 'Recent deliveries', 'Entregas recientes'],
    ['Copiar segredo', 'Copy secret', 'Copiar secreto'],
    ['Metas / Objetivos', 'Targets / Goals', 'Metas / Objetivos'],
    ['Controle Matriz', 'Head Office Control', 'Control matriz'],
    ['Controle Matriz — Indicadores', 'Head Office Control — Indicators', 'Control matriz — Indicadores'],
    ['Segurança / Pânico', 'Security / Panic', 'Seguridad / Pánico'],
    ['Log de auditoria', 'Audit log', 'Registro de auditoría'],
    ['Calculadora', 'Calculator', 'Calculadora'],
    ['Agenda', 'Calendar', 'Agenda'],
    ['Post-it eletrônico', 'Electronic sticky notes', 'Notas electrónicas'],
    ['Config. do Bot', 'Bot Settings', 'Config. del bot'],
    ['Gerente', 'Manager', 'Gerente'],
    ['Ambiente', 'Environment', 'Ambiente'],
    ['IA de Vendas', 'Sales AI', 'IA de ventas'],
    ['Bot no celular', 'Bot on phone', 'Bot en el celular'],
    ['Acesso remoto', 'Remote access', 'Acceso remoto'],
    ['LcA-ERP - Gestão Completa', 'LcA-ERP - Complete Management', 'LcA-ERP - Gestión completa'],

    /* ===== login / conta / senha ===== */
    ['Login - LcA-ERP', 'Login - LcA-ERP', 'Ingreso - LcA-ERP'],
    ['Acesso da equipe', 'Team access', 'Acceso del equipo'],
    ['Senha', 'Password', 'Contraseña'],
    ['Informe sua matrícula', 'Enter your employee ID', 'Ingrese su legajo'],
    ['Sua senha', 'Your password', 'Su contraseña'],
    ['Use as credenciais fornecidas pela administração. A diretoria de grupo de empresas entra aqui também, com o login próprio dela.',
     'Use the credentials provided by management. Company group directors also sign in here with their own login.',
     'Use las credenciales entregadas por la administración. La dirección del grupo de empresas también ingresa aquí, con su propio usuario.'],
    ['Criar conta grátis por 30 dias', 'Create a free 30-day account', 'Crear cuenta gratis por 30 días'],
    ['Bloqueei minha senha / esqueci a senha', 'I locked / forgot my password', 'Bloqueé / olvidé mi contraseña'],
    ['← Voltar para a loja', '← Back to the store', '← Volver a la tienda'],
    ['Conheça o', 'Discover', 'Conozca'],
    ['— sistema de gestão para comércio', '— management system for retail', '— sistema de gestión para comercios'],
    ['Conheça também o', 'Also discover', 'Conozca también'],
    ['— Grupo LcAdvisory', '— LcAdvisory Group', '— Grupo LcAdvisory'],
    ['Limpar sessão e tentar novamente', 'Clear session and try again', 'Limpiar sesión e intentarlo de nuevo'],
    ['Criar conta grátis - LcA-ERP', 'Create free account - LcA-ERP', 'Crear cuenta gratis - LcA-ERP'],
    ['Crie a conta da sua empresa —', 'Create your company account —', 'Cree la cuenta de su empresa —'],
    ['30 dias grátis', '30 days free', '30 días gratis'],
    [', sem cartão.', ', no card required.', ', sin tarjeta.'],
    ['Nome da empresa', 'Company name', 'Nombre de la empresa'],
    ['CNPJ (opcional)', 'Tax ID (optional)', 'CUIT/RUT (opcional)'],
    ['Seu nome (administrador)', 'Your name (administrator)', 'Su nombre (administrador)'],
    ['Matrícula de acesso do administrador', 'Administrator login ID', 'Legajo de acceso del administrador'],
    ['Senha (mínimo 8 caracteres)', 'Password (minimum 8 characters)', 'Contraseña (mínimo 8 caracteres)'],
    ['Confirmar senha', 'Confirm password', 'Confirmar contraseña'],
    ['Sua empresa nasce com unidade matriz, cargos padrão e você como administrador. Depois do período grátis, você escolhe o plano.',
     'Your company starts with a head-office unit, standard roles and you as administrator. After the free period, you choose a plan.',
     'Su empresa nace con unidad matriz, cargos estándar y usted como administrador. Después del período gratis, elige el plan.'],
    ['Já tenho conta — entrar', 'I already have an account — sign in', 'Ya tengo cuenta — ingresar'],
    ['Ex.: Padaria do Bairro', 'E.g.: Neighborhood Bakery', 'Ej.: Panadería del Barrio'],
    ['Somente números', 'Numbers only', 'Solo números'],
    ['Nome do responsável', 'Owner name', 'Nombre del responsable'],
    ['Crie uma senha', 'Create a password', 'Cree una contraseña'],
    ['Repita a senha', 'Repeat the password', 'Repita la contraseña'],
    ['Solicitar nova senha - LcA-ERP', 'Request new password - LcA-ERP', 'Solicitar nueva contraseña - LcA-ERP'],
    ['Senha bloqueada', 'Password locked', 'Contraseña bloqueada'],
    ['Sua senha so e reinicializada por solicitacao ao administrador. Envie o pedido abaixo e aguarde a liberacao.',
     'Your password is only reset by request to the administrator. Send the request below and wait for approval.',
     'Su contraseña solo se restablece por solicitud al administrador. Envíe el pedido abajo y espere la liberación.'],
    ['Matricula', 'Employee ID', 'Legajo'],
    ['Codigo da empresa (opcional)', 'Company code (optional)', 'Código de la empresa (opcional)'],
    ['O que aconteceu (opcional)', 'What happened (optional)', 'Qué pasó (opcional)'],
    ['Enviar solicitacao ao administrador', 'Send request to administrator', 'Enviar solicitud al administrador'],
    ['Voltar ao login', 'Back to login', 'Volver al ingreso'],
    ['Sua matricula', 'Your employee ID', 'Su legajo'],
    ['So se o administrador tiver informado', 'Only if the administrator told you', 'Solo si el administrador lo informó'],
    ['Ex: bloqueei a senha apos varias tentativas', 'E.g.: I locked my password after several attempts', 'Ej.: bloqueé la contraseña tras varios intentos'],
    ['Definir senha - LcA-ERP', 'Set password - LcA-ERP', 'Definir contraseña - LcA-ERP'],
    ['Defina sua senha', 'Set your password', 'Defina su contraseña'],
    ['Primeiro acesso: troque a senha temporaria por uma sua. Depois disso ela so muda por solicitacao ao administrador.',
     'First access: replace the temporary password with your own. After that it only changes by request to the administrator.',
     'Primer acceso: cambie la contraseña temporaria por una propia. Después solo cambia por solicitud al administrador.'],
    ['Senha atual (temporaria)', 'Current password (temporary)', 'Contraseña actual (temporaria)'],
    ['Nova senha', 'New password', 'Nueva contraseña'],
    ['Repita a nova senha', 'Repeat the new password', 'Repita la nueva contraseña'],
    ['Salvar nova senha', 'Save new password', 'Guardar nueva contraseña'],
    ['Sair e entrar depois', 'Sign out and come back later', 'Salir e ingresar después'],
    ['Senha que voce usou para entrar', 'Password you used to sign in', 'Contraseña que usó para ingresar'],
    ['Minimo 8 caracteres, com letras e numeros', 'Minimum 8 characters, with letters and numbers', 'Mínimo 8 caracteres, con letras y números'],

    /* ===== página pública do ERP (/erp) ===== */
    ['LcA-ERP — Sistema de gestão para comércio | 30 dias grátis',
     'LcA-ERP — Management system for retail | 30 days free',
     'LcA-ERP — Sistema de gestión para comercios | 30 días gratis'],
    ['Grupo LcAdvisory', 'LcAdvisory Group', 'Grupo LcAdvisory'],
    ['Criar conta grátis', 'Create free account', 'Crear cuenta gratis'],
    ['30 dias grátis · sem cartão de crédito', '30 days free · no credit card', '30 días gratis · sin tarjeta de crédito'],
    ['O sistema de gestão para o seu comércio,', 'The management system for your business,', 'El sistema de gestión para su comercio,'],
    ['com ou sem filiais', 'with or without branches', 'con o sin sucursales'],
    ['O LcA-ERP junta caixa, estoque, financeiro, pedidos e equipe num sistema só — feito para a rotina real de quem vende, produz e entrega todos os dias.',
     'LcA-ERP brings register, stock, finance, orders and team into one system — built for the real routine of those who sell, produce and deliver every day.',
     'LcA-ERP reúne caja, stock, finanzas, pedidos y equipo en un solo sistema — hecho para la rutina real de quien vende, produce y entrega todos los días.'],
    ['Sua empresa nasce pronta: unidade matriz, cargos padrão e você como administrador.',
     'Your company starts ready: head-office unit, standard roles and you as administrator.',
     'Su empresa nace lista: unidad matriz, cargos estándar y usted como administrador.'],
    ['Tudo que a sua operação precisa, num lugar só', 'Everything your operation needs, in one place', 'Todo lo que su operación necesita, en un solo lugar'],
    ['Do balcão ao financeiro: cada venda, cada item do estoque e cada conta sob controle, sem planilha paralela.',
     'From the counter to finance: every sale, every stock item and every account under control, no side spreadsheets.',
     'Del mostrador a las finanzas: cada venta, cada ítem de stock y cada cuenta bajo control, sin planillas paralelas.'],
    ['PDV e caixa', 'POS and register', 'POS y caja'],
    ['Venda no balcão e por comanda, abertura e fechamento de caixa, formas de pagamento e cupom.',
     'Counter and tab sales, register opening and closing, payment methods and receipts.',
     'Venta en mostrador y por comanda, apertura y cierre de caja, formas de pago y ticket.'],
    ['Saldo por unidade ou consolidado, ajustes, compras e transferência entre filiais.',
     'Balance per unit or consolidated, adjustments, purchases and transfers between branches.',
     'Saldo por unidad o consolidado, ajustes, compras y transferencias entre sucursales.'],
    ['Financeiro e contas', 'Finance and accounts', 'Finanzas y cuentas'],
    ['Contas a pagar e receber, fluxo de caixa, boletos, tesouraria e conciliação bancária.',
     'Payables and receivables, cash flow, bank slips, treasury and bank reconciliation.',
     'Cuentas a pagar y cobrar, flujo de caja, boletos, tesorería y conciliación bancaria.'],
    ['Comandas e mesas', 'Tabs and tables', 'Comandas y mesas'],
    ['Comandas por mesa com QR, total por mesa e envio direto para o caixa na hora de fechar.',
     'Table tabs with QR, total per table and direct sending to the register at closing.',
     'Comandas por mesa con QR, total por mesa y envío directo a caja al cerrar.'],
    ['Pedidos e encomendas', 'Orders and pre-orders', 'Pedidos y encargos'],
    ['Pedidos da loja e encomendas com data, acompanhamento e encaminhamento para o PDV.',
     'Store orders and dated pre-orders, tracking and forwarding to the POS.',
     'Pedidos de la tienda y encargos con fecha, seguimiento y envío al POS.'],
    ['Ordens de produção e fichas técnicas (receitas) com baixa de insumos do estoque.',
     'Production orders and recipe cards with input stock deduction.',
     'Órdenes de producción y fichas técnicas (recetas) con baja de insumos del stock.'],
    ['Emissão de NF a partir do pedido, com DANFE e XML organizados por venda.',
     'Invoice issuing from the order, with DANFE and XML organized per sale.',
     'Emisión de factura desde el pedido, con DANFE y XML organizados por venta.'],
    ['CRM e fidelidade', 'CRM and loyalty', 'CRM y fidelidad'],
    ['Histórico do cliente, pontos de fidelidade, contatos e retornos programados.',
     'Customer history, loyalty points, contacts and scheduled follow-ups.',
     'Historial del cliente, puntos de fidelidad, contactos y seguimientos programados.'],
    ['Frota e entregas', 'Fleet and deliveries', 'Flota y entregas'],
    ['Veículos, entregadores, entregas em andamento e controle de manutenção da frota.',
     'Vehicles, couriers, deliveries in progress and fleet maintenance control.',
     'Vehículos, repartidores, entregas en curso y control de mantenimiento de la flota.'],
    ['Ponto eletrônico', 'Electronic time clock', 'Fichaje electrónico'],
    ['Entrada, intervalo, retorno e saída da equipe, com QR e registro manual do gestor.',
     'Team clock-in, break, return and clock-out, with QR and manager manual entry.',
     'Entrada, pausa, regreso y salida del equipo, con QR y registro manual del gerente.'],
    ['Matriz e filiais', 'Head office and branches', 'Matriz y sucursales'],
    ['Cada funcionário vê só as unidades liberadas para ele; a matriz enxerga o consolidado.',
     'Each employee sees only the units released to them; head office sees the consolidated view.',
     'Cada empleado ve solo las unidades liberadas para él; la matriz ve el consolidado.'],
    ['Meeting interno', 'Internal meeting', 'Reuniones internas'],
    ['Reuniões, recados e presença da equipe dentro do próprio sistema, sem sair dele.',
     'Team meetings, messages and presence inside the system itself.',
     'Reuniones, mensajes y presencia del equipo dentro del propio sistema.'],
    ['Feito para o seu segmento', 'Built for your segment', 'Hecho para su rubro'],
    ['Você escolhe o segmento da empresa e o sistema mostra os módulos essenciais dele — sem tela sobrando, sem função faltando.',
     'You choose the company segment and the system shows its essential modules — no extra screens, no missing features.',
     'Usted elige el rubro de la empresa y el sistema muestra sus módulos esenciales — sin pantallas de más, sin funciones faltantes.'],
    ['Açougue e Casa de Carnes', 'Butcher Shop', 'Carnicería'],
    ['Mercearia e Mercado', 'Grocery and Market', 'Almacén y Mercado'],
    ['Padaria e Confeitaria', 'Bakery and Pastry', 'Panadería y Confitería'],
    ['Restaurante e Lanchonete', 'Restaurant and Diner', 'Restaurante y Bar'],
    ['Vestuário e Calçados', 'Clothing and Footwear', 'Indumentaria y Calzado'],
    ['Autopeças e Mecânica', 'Auto Parts and Mechanic', 'Autopartes y Mecánica'],
    ['Farmácia e Drogaria', 'Pharmacy and Drugstore', 'Farmacia y Droguería'],
    ['Papelaria e Livraria', 'Stationery and Bookstore', 'Papelería y Librería'],
    ['Eletrônicos e Informática', 'Electronics and IT', 'Electrónica e Informática'],
    ['Móveis e Decoração', 'Furniture and Decor', 'Muebles y Decoración'],
    ['Comércio em Geral', 'General Retail', 'Comercio en general'],
    ['Alimentação', 'Food', 'Alimentación'],
    ['Comandas, fichas técnicas, ordens de produção e encomendas para açougue, mercearia, padaria e restaurante.',
     'Tabs, recipe cards, production orders and pre-orders for butcher shops, groceries, bakeries and restaurants.',
     'Comandas, fichas técnicas, órdenes de producción y encargos para carnicería, almacén, panadería y restaurante.'],
    ['Vestuário', 'Clothing', 'Indumentaria'],
    ['Grade de tamanhos e cores com estoque próprio por variação.',
     'Size and color grid with its own stock per variation.',
     'Grilla de talles y colores con stock propio por variación.'],
    ['Farmácia', 'Pharmacy', 'Farmacia'],
    ['Controle de lote e validade com baixa FEFO e alerta do que vence em 30 dias.',
     'Batch and expiry control with FEFO deduction and alerts for items expiring in 30 days.',
     'Control de lote y vencimiento con baja FEFO y alerta de lo que vence en 30 días.'],
    ['Eletrônicos', 'Electronics', 'Electrónica'],
    ['Garantia por venda com número de série e prazo acompanhado no sistema.',
     'Warranty per sale with serial number and term tracked in the system.',
     'Garantía por venta con número de serie y plazo seguido en el sistema.'],
    ['Autopeças e móveis', 'Auto parts and furniture', 'Autopartes y muebles'],
    ['Ordens de serviço, estoque organizado e transporte/entregas acompanhados.',
     'Service orders, organized stock and tracked transport/deliveries.',
     'Órdenes de servicio, stock organizado y transporte/entregas seguidos.'],
    ['Comércio em geral', 'General retail', 'Comercio en general'],
    ['Base completa de vendas, estoque e financeiro, pronta para crescer com filiais.',
     'Complete sales, stock and finance base, ready to grow with branches.',
     'Base completa de ventas, stock y finanzas, lista para crecer con sucursales.'],
    ['Comece em minutos', 'Start in minutes', 'Empiece en minutos'],
    ['Sem instalação, sem cartão e sem compromisso: você testa com a sua operação de verdade.',
     'No installation, no card and no commitment: test it with your real operation.',
     'Sin instalación, sin tarjeta y sin compromiso: pruébelo con su operación real.'],
    ['Crie a conta', 'Create the account', 'Cree la cuenta'],
    ['Sua empresa nasce com unidade matriz, cargos padrão e você como administrador.',
     'Your company starts with a head-office unit, standard roles and you as administrator.',
     'Su empresa nace con unidad matriz, cargos estándar y usted como administrador.'],
    ['Escolha o segmento', 'Choose the segment', 'Elija el rubro'],
    ['Publique o segmento da empresa e veja só os módulos essenciais para o seu ramo.',
     'Publish the company segment and see only the essential modules for your trade.',
     'Publique el rubro de la empresa y vea solo los módulos esenciales para su actividad.'],
    ['Use 30 dias grátis', 'Use 30 days free', 'Use 30 días gratis'],
    ['Venda, controle o estoque e feche o caixa. Depois do período grátis, você escolhe o plano.',
     'Sell, control stock and close the register. After the free period, you choose a plan.',
     'Venda, controle el stock y cierre la caja. Después del período gratis, elige el plan.'],
    ['Teste o LcA-ERP por 30 dias, grátis', 'Try LcA-ERP for 30 days, free', 'Pruebe LcA-ERP por 30 días, gratis'],
    ['Sem cartão de crédito e sem fidelidade. Se fizer sentido para a sua empresa, você continua; se não fizer, seus dados continuam seus.',
     'No credit card and no lock-in. If it makes sense for your company, you continue; if not, your data remains yours.',
     'Sin tarjeta de crédito y sin permanencia. Si tiene sentido para su empresa, continúa; si no, sus datos siguen siendo suyos.'],
    ['Fale com a gente', 'Talk to us', 'Hable con nosotros'],
    ['Dúvida sobre o sistema, o seu segmento ou a implantação? Chama no WhatsApp que a gente responde.',
     'Questions about the system, your segment or setup? Message us on WhatsApp and we will reply.',
     '¿Dudas sobre el sistema, su rubro o la implementación? Escríbanos por WhatsApp y respondemos.'],
    ['Atendimento rápido para conhecer o LcA-ERP e tirar dúvidas.',
     'Quick support to learn about LcA-ERP and ask questions.',
     'Atención rápida para conocer LcA-ERP y resolver dudas.'],
    ['Consultoria e diagnóstico completo da sua empresa, também do Grupo LcAdvisory.',
     'Consulting and complete diagnosis of your company, also from the LcAdvisory Group.',
     'Consultoría y diagnóstico completo de su empresa, también del Grupo LcAdvisory.'],
    ['Conheça o EDRAS 360°', 'Discover EDRAS 360°', 'Conozca EDRAS 360°'],
    ['Sistema de gestão para comércio com ou sem filiais.',
     'Management system for retail with or without branches.',
     'Sistema de gestión para comercios con o sin sucursales.'],
    ['Veja a loja de um cliente', 'See a customer store', 'Vea la tienda de un cliente'],
    ['LcAdvisory — LcA-ERP. Todos os direitos reservados.',
     'LcAdvisory — LcA-ERP. All rights reserved.',
     'LcAdvisory — LcA-ERP. Todos los derechos reservados.'],

    /* ===== loja pública ===== */
    ['Consultar pedido', 'Track order', 'Consultar pedido'],
    ['Minha conta', 'My account', 'Mi cuenta'],
    ['Carrinho', 'Cart', 'Carrito'],
    ['Feito com carinho', 'Made with care', 'Hecho con cariño'],
    ['Seu sabor favorito, no conforto da sua casa', 'Your favorite flavor, in the comfort of your home', 'Su sabor favorito, en la comodidad de su casa'],
    ['Faça seu pedido online e receba com praticidade.', 'Order online and receive it with ease.', 'Haga su pedido en línea y recíbalo con practicidad.'],
    ['Ver produtos', 'See products', 'Ver productos'],
    ['Cardápio online', 'Online menu', 'Menú en línea'],
    ['Escolha seus favoritos', 'Choose your favorites', 'Elija sus favoritos'],
    ['Carregando produtos do banco…', 'Loading products…', 'Cargando productos…'],
    ['Acompanhe seu pedido', 'Track your order', 'Siga su pedido'],
    ['Digite o número do pedido e o telefone usado na compra.',
     'Enter the order number and the phone used for the purchase.',
     'Ingrese el número de pedido y el teléfono usado en la compra.'],
    ['Nº do pedido', 'Order no.', 'N.º de pedido'],
    ['1. Escolha', '1. Choose', '1. Elija'],
    ['Adicione ao carrinho.', 'Add to cart.', 'Agregue al carrito.'],
    ['2. Combine', '2. Arrange', '2. Coordine'],
    ['Entrega, retirada ou encomenda.', 'Delivery, pickup or pre-order.', 'Entrega, retiro o encargo.'],
    ['3. Tire dúvidas', '3. Ask questions', '3. Resuelva dudas'],
    ['Converse com nosso assistente.', 'Chat with our assistant.', 'Hable con nuestro asistente.'],
    ['💬 Precisa de ajuda?', '💬 Need help?', '💬 ¿Necesita ayuda?'],
    ['Assistente', 'Assistant', 'Asistente'],
    ['Seu carrinho', 'Your cart', 'Su carrito'],
    ['Taxa entrega', 'Delivery fee', 'Costo de entrega'],
    ['Endereço (se entrega)', 'Address (if delivery)', 'Dirección (si es entrega)'],
    ['Data encomenda', 'Pre-order date', 'Fecha del encargo'],
    ['Cupom', 'Coupon', 'Cupón'],
    ['Obs', 'Notes', 'Obs.'],
    ['Enviar pedido', 'Send order', 'Enviar pedido'],
    ['Já sou cadastrado - Entrar', 'I already have an account - Sign in', 'Ya tengo cuenta - Ingresar'],
    ['Novo cadastro', 'New account', 'Nuevo registro'],
    ['Login da empresa', 'Company login', 'Ingreso de la empresa'],
    ['Telefone ou E-mail', 'Phone or Email', 'Teléfono o correo'],
    ['Nome completo *', 'Full name *', 'Nombre completo *'],
    ['Telefone *', 'Phone *', 'Teléfono *'],
    ['E-mail *', 'Email *', 'Correo *'],
    ['Senha *', 'Password *', 'Contraseña *'],
    ['Confirmar senha *', 'Confirm password *', 'Confirmar contraseña *'],
    ['Criar conta e entrar', 'Create account and sign in', 'Crear cuenta e ingresar'],
    ['✅ Logado como', '✅ Signed in as', '✅ Sesión iniciada como'],
    ['Sair da conta', 'Sign out', 'Cerrar sesión'],
    ['Ir pro carrinho', 'Go to cart', 'Ir al carrito'],
    ['Digite sua dúvida...', 'Type your question...', 'Escriba su duda...'],
    ['Seu nome', 'Your name', 'Su nombre'],
    ['Conte como foi: gostou, não gostou, o que pode melhorar...',
     'Tell us how it was: liked it, did not, what could improve...',
     'Cuente cómo fue: le gustó, no le gustó, qué puede mejorar...'],
    /* ===== lacunas telas principais (2026-12-13) ===== */
    ['Notas fiscais', 'Invoices', 'Facturas'],
    ['Autopeças e mecânica', 'Auto parts and repair shop', 'Autopartes y mecánica'],
    ['Aplicação veicular por peça, busca por código do fabricante ou equivalente, garantia registrada na venda e ordem de serviço por veículo.',
     'Vehicle fitment per part, search by manufacturer or equivalent code, warranty registered on the sale and service order per vehicle.',
     'Aplicación vehicular por pieza, búsqueda por código del fabricante o equivalente, garantía registrada en la venta y orden de servicio por vehículo.'],
    ['Falar no WhatsApp', 'Chat on WhatsApp', 'Hablar por WhatsApp'],
    ['Código do app, do e-mail ou de recuperação', 'Code from the app, email or recovery', 'Código de la app, del correo o de recuperación'],
    ['Plano depois dos 30 dias grátis (pode trocar depois)', 'Plan after the 30 free days (you can change later)', 'Plan después de los 30 días gratis (puede cambiar después)'],
    ['Decidir depois — testar tudo no período grátis', 'Decide later — try everything during the free period', 'Decidir después — probar todo en el período gratis'],
    ['Essencial — plano a definir com a equipe (empresa única, loja online)', 'Essential — plan to be defined with our team (single company, online store)', 'Esencial — plan a definir con el equipo (empresa única, tienda en línea)'],
    ['Completo — plano a definir com a equipe (filiais, segmentos avançados, grupo)', 'Complete — plan to be defined with our team (branches, advanced segments, group)', 'Completo — plan a definir con el equipo (sucursales, segmentos avanzados, grupo)'],
    ['Sua empresa nasce com unidade matriz, cargos padrão e você como administrador. Depois do período grátis, o plano é definido com a equipe — sem cartão para testar.',
     'Your company starts with a head-office unit, default roles and you as administrator. After the free period, the plan is defined with our team — no card needed to try.',
     'Su empresa nace con unidad matriz, cargos estándar y usted como administrador. Después del período gratis, el plan se define con el equipo: sin tarjeta para probar.'],
    ['LcA-ERP — sem conexão', 'LcA-ERP — offline', 'LcA-ERP — sin conexión'],
    ['Você está sem conexão', 'You are offline', 'Usted está sin conexión'],
    ['O LcA-ERP precisa de internet para mostrar os dados atuais da sua empresa. Nada aqui é dado antigo fingindo ser atual.',
     'LcA-ERP needs internet to show your company\'s current data. Nothing here is old data pretending to be current.',
     'LcA-ERP necesita internet para mostrar los datos actuales de su empresa. Nada aquí es dato antiguo fingiendo ser actual.'],
    ['Confira sua conexão e tente de novo.', 'Check your connection and try again.', 'Revise su conexión e inténtelo de nuevo.'],
    ['Tentar novamente', 'Try again', 'Intentar de nuevo'],
    ['Painel', 'Dashboard', 'Panel'],
    ['Assinatura', 'Subscription', 'Suscripción'],
    ['Empresas e Assinaturas', 'Companies and Subscriptions', 'Empresas y Suscripciones'],
    ['Administrador Geral', 'General Administrator', 'Administrador General'],
    ['Caixa do dia', 'Cash register of the day', 'Caja del día'],
    ['Caixa fechado. Abra com o fundo de troco para começar a vender.',
     'Register closed. Open it with the change fund to start selling.',
     'Caja cerrada. Ábrala con el fondo de cambio para empezar a vender.'],
    ['Registrar sangria', 'Register cash withdrawal', 'Registrar retiro de caja'],
    ['Vendas do dia', 'Sales of the day', 'Ventas del día'],
    ['Novo pedido / encomenda', 'New order', 'Nuevo pedido / encargo'],
    ['Comandas abertas', 'Open tabs', 'Comandas abiertas'],
    ['Ticket médio comanda', 'Average tab ticket', 'Ticket promedio por comanda'],
    ['Histórico de comandas', 'Tab history', 'Historial de comandas'],
    ['Cadastrar cliente — CRM', 'Register customer — CRM', 'Registrar cliente — CRM'],
    ['Termo de adesão', 'Terms of adhesion', 'Término de adhesión'],
  ];

  var MAPAS = { en: {}, es: {} };
  DICIONARIO.forEach(function (linha) {
    MAPAS.en[linha[0]] = linha[1];
    MAPAS.es[linha[0]] = linha[2];
  });

  var LOCALES = { pt: 'pt-BR', en: 'en-US', es: 'es-ES' };
  var idioma = 'pt';
  try {
    var q = new URLSearchParams(location.search).get('lang');
    var salvo = localStorage.getItem('lca_idioma');
    if (q && LOCALES[q]) idioma = q;
    else if (salvo && LOCALES[salvo]) idioma = salvo;
  } catch (e) { /* sem storage: fica PT */ }

  function traduzirTexto(texto, lang) {
    if (lang === 'pt') return texto;
    var mapa = MAPAS[lang];
    if (!mapa) return texto;
    if (Object.prototype.hasOwnProperty.call(mapa, texto)) return mapa[texto];
    return texto;
  }

  var observador = null;
  var aplicando = false;

  function aplicarNo(no) {
    if (!no || no.nodeType !== 1) return;
    var walker = document.createTreeWalker(no, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var pai = n.parentNode;
        if (!pai) return NodeFilter.FILTER_REJECT;
        var tag = (pai.tagName || '').toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'CODE') return NodeFilter.FILTER_REJECT;
        if (pai.closest && pai.closest('#lca-idioma-seletor')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = walker.nextNode())) {
      if (n.__lcaPt === undefined) n.__lcaPt = n.nodeValue;
      var original = n.__lcaPt;
      var aparado = original.trim();
      if (!aparado) continue;
      var traduzido = traduzirTexto(aparado, idioma);
      var novo = original.replace(aparado, traduzido);
      if (n.nodeValue !== novo) n.nodeValue = novo;
    }
    var attrs = ['placeholder', 'title', 'aria-label'];
    var elementos = no.querySelectorAll ? no.querySelectorAll('[placeholder],[title],[aria-label]') : [];
    elementos.forEach(function (el) {
      if (el.closest && el.closest('#lca-idioma-seletor')) return;
      attrs.forEach(function (a) {
        if (!el.hasAttribute(a)) return;
        var chave = '__lcaPt_' + a;
        if (el[chave] === undefined) el[chave] = el.getAttribute(a);
        var novo = traduzirTexto(el[chave].trim(), idioma);
        if (el.getAttribute(a) !== novo) el.setAttribute(a, novo);
      });
    });
  }

  function aplicar() {
    if (aplicando || !document.body) return;
    aplicando = true;
    if (observador) observador.disconnect();
    try {
      document.documentElement.lang = LOCALES[idioma];
      if (document.title) {
        if (document.__lcaTituloPt === undefined) document.__lcaTituloPt = document.title;
        document.title = traduzirTexto(document.__lcaTituloPt.trim(), idioma);
      }
      aplicarNo(document.body);
      marcarSeletor();
    } finally {
      aplicando = false;
      observar();
    }
  }

  var timer = null;
  function observar() {
    if (!document.body || typeof MutationObserver === 'undefined') return;
    if (!observador) {
      observador = new MutationObserver(function () {
        if (idioma === 'pt' || aplicando) return;
        clearTimeout(timer);
        timer = setTimeout(aplicar, 120);
      });
    }
    observador.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function marcarSeletor() {
    var sel = document.getElementById('lca-idioma-seletor');
    if (!sel) return;
    sel.querySelectorAll('button').forEach(function (b) {
      var ativo = b.getAttribute('data-lang') === idioma;
      b.style.background = ativo ? '#092d73' : 'transparent';
      b.style.color = ativo ? '#fff' : '#092d73';
      b.setAttribute('aria-pressed', ativo ? 'true' : 'false');
    });
  }

  function criarSeletor() {
    if (!document.body || document.getElementById('lca-idioma-seletor')) return;
    var caixa = document.createElement('div');
    caixa.id = 'lca-idioma-seletor';
    caixa.className = 'notranslate';
    caixa.setAttribute('translate', 'no');
    caixa.setAttribute('role', 'group');
    caixa.setAttribute('aria-label', 'Idioma / Language / Idioma');
    caixa.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;display:flex;gap:2px;' +
      'background:rgba(255,255,255,.95);border:1px solid #d8d2c2;border-radius:999px;padding:3px;' +
      'box-shadow:0 2px 10px rgba(0,0,0,.18);font:600 12px system-ui,sans-serif';
    [['pt', 'PT'], ['en', 'EN'], ['es', 'ES']].forEach(function (par) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = par[1];
      b.setAttribute('data-lang', par[0]);
      b.title = { pt: 'Português', en: 'English', es: 'Español' }[par[0]];
      b.style.cssText = 'border:0;border-radius:999px;padding:5px 10px;cursor:pointer;background:transparent;color:#092d73;font:inherit';
      b.addEventListener('click', function () { definir(par[0]); });
      caixa.appendChild(b);
    });
    document.body.appendChild(caixa);
    marcarSeletor();
  }

  function definir(lang) {
    if (!LOCALES[lang]) return;
    idioma = lang;
    try { localStorage.setItem('lca_idioma', lang); } catch (e) {}
    aplicar();
  }

  /* Formatação por idioma (valores gravados não mudam; moeda continua BRL,
     só o formato muda: pt R$ 1.234,56 · en R$1,234.56 · es 1234,56 R$). */
  function moeda(valor) {
    try {
      return new Intl.NumberFormat(LOCALES[idioma], { style: 'currency', currency: 'BRL' }).format(Number(valor) || 0);
    } catch (e) { return 'R$ ' + (Number(valor) || 0).toFixed(2); }
  }
  function data(valor) {
    var d = valor instanceof Date ? valor : new Date(valor);
    if (isNaN(d)) return String(valor == null ? '' : valor);
    try { return new Intl.DateTimeFormat(LOCALES[idioma]).format(d); }
    catch (e) { return d.toISOString().slice(0, 10); }
  }


  /* Erro cru de banco/rede nunca aparece para o usuario: vira frase
     generica no idioma escolhido; o detalhe tecnico fica so no console. */
  var ERRO_CRU = /duplicate key|violates|unique constraint|foreign key|relation .* does not exist|column .* does not exist|syntax error|fetch failed|failed to fetch|ECONN|ERR_NETWORK|networkerror|typeerror|referenceerror|supabase|postgres|sqlstate|permission denied for|invalid input syntax|null value in column/i;
  var ERRO_GENERICO = {
    pt: 'Não foi possível concluir a operação. Tente novamente.',
    en: 'The operation could not be completed. Please try again.',
    es: 'No se pudo completar la operación. Inténtelo de nuevo.'
  };
  function sanitizarErro(mensagem) {
    var m = String(mensagem == null ? '' : mensagem).trim();
    if (!m) return ERRO_GENERICO[idioma] || ERRO_GENERICO.pt;
    if (ERRO_CRU.test(m)) {
      try { console.warn('[i18n] erro tecnico ocultado do usuario:', m); } catch (e) {}
      return ERRO_GENERICO[idioma] || ERRO_GENERICO.pt;
    }
    return traduzirTexto(m, idioma);
  }

  window.LCA_I18N = {
    get idioma() { return idioma; },
    definir: definir,
    t: function (texto) { return traduzirTexto(String(texto).trim(), idioma); },
    sanitizarErro: sanitizarErro,
    moeda: moeda,
    data: data,
    aplicar: aplicar
  };

  function protegerContraRetraducao() {
    /* O tradutor automatico do Chrome retraduzia a pagina ja traduzida e
       misturava/corrompia os idiomas; quem manda e o seletor PT/EN/ES. */
    document.documentElement.setAttribute('translate', 'no');
    document.documentElement.classList.add('notranslate');
    if (document.head && !document.querySelector('meta[name="google"][content="notranslate"]')) {
      var m = document.createElement('meta');
      m.name = 'google'; m.content = 'notranslate';
      document.head.appendChild(m);
    }
  }
  function iniciar() { protegerContraRetraducao(); criarSeletor(); aplicar(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
