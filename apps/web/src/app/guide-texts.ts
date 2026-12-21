/**
 * The user guide in every language of the interface (FEAT-0028, SC-0161), written for the person
 * who draws: what to do and what to expect, never how the service protects or checks it.
 * The table of licence types says what the service grants today; a limit or a feature that
 * starts to depend on the type changes it in the same work.
 */
import type { GuidePage, ReadingDocument } from "./reading";

const ES: Record<GuidePage, ReadingDocument> = {
  guide: {
    title: "Cómo se usa",
    intro: "Ximply Design Studio es un estudio de dibujo en el navegador. Puedes empezar a dibujar ahora mismo, sin cuenta.",
    sections: [
      { title: "1. Conoce la pantalla", blocks: [[
        "Arriba están los menús, el idioma, el tema claro u oscuro y tu cuenta.",
        "A la izquierda, las herramientas. Deja el cursor sobre una para ver su nombre.",
        "En el centro, tu dibujo. Puedes tener varios documentos abiertos, cada uno en su pestaña.",
        "A la derecha, las propiedades de lo que tengas seleccionado.",
      ], "En el móvil, los menús se abren con el botón de la esquina y los paneles, desde los bordes de la pantalla."] },
      { title: "2. Dibuja", blocks: ["Elige una herramienta y arrastra sobre el lienzo. Estas son las más habituales, con su tecla:", {
        head: ["Para", "Herramienta", "Tecla"],
        rows: [
          ["Seleccionar y mover objetos", "Seleccionar", "V"],
          ["Editar los puntos de un trazado", "Selección directa", "A"],
          ["Dibujar curvas precisas", "Bézier", "P"],
          ["Dibujar a mano alzada", "Lápiz", "N"],
          ["Pintar trazos", "Pincel", "B"],
          ["Formas", "Rectángulo y Elipse", "M y L"],
          ["Escribir", "Texto", "T"],
          ["Copiar un color", "Cuentagotas", "I"],
        ],
      }, "También hay herramientas para planos (muros, puertas, ventanas y cotas), degradados, símbolos y retoque.",
        "Para recortar una imagen, abre las opciones de las Tijeras y elige Recortar imagen: arrastra el área que quieras conservar y pulsa Intro. Las Tijeras y la Cuchilla también dividen imágenes.",
        "Para manejar varios objetos como uno, selecciónalos y pulsa Ctrl+G. En Capas, el grupo se abre y se cierra con su flecha, un doble clic cambia su nombre, y su opacidad y su modo de mezcla están en Propiedades. Su menú, con el botón derecho, lo colapsa en un solo objeto, que puede volver a ser un grupo, o en una imagen con fondo transparente."] },
      { title: "3. Muévete y corrige", blocks: [[
        "Desplazar la vista: mantén pulsada la barra espaciadora y arrastra.",
        "Ajustar el dibujo a la ventana: Ctrl+0 (en Mac, Cmd en lugar de Ctrl).",
        "Deshacer: Ctrl+Z. Rehacer: Ctrl+Mayús+Z.",
        "Duplicar: Ctrl+Alt+D. Agrupar: Ctrl+G.",
      ], "Puedes cambiar los atajos en Edición > Ajustes > Atajos de teclado."] },
      { title: "4. Guarda tu trabajo", blocks: [[
        "En tu ordenador: Archivo > Guardar proyecto (Ctrl+S). Es la copia más segura y puedes volver a abrirla con Abrir proyecto.",
        "En tu cuenta: Archivo > Servidor > Guardar en servidor, con la sesión iniciada. Cada vez que guardas se crea una copia nueva.",
      ], "El guardado automático conserva además en este navegador lo que tienes abierto: cada 5 minutos si hay cambios, y siempre al cambiar de documento o salir de la página. Lo activas en Archivo y eliges la frecuencia en Edición > Ajustes > Archivos. Si un documento es demasiado grande, el estudio te avisa. Pierdes esa copia si borras los datos del navegador, así que no la uses como la única."] },
      { title: "5. Importa y exporta", blocks: [[
        "Importar: imágenes PNG, JPEG y WebP, y dibujos SVG, DXF, AI, PDF y EPS.",
        "Exportar: PNG, SVG y PDF, o Archivo > Exportar para elegir el formato y sus opciones.",
      ]] },
      { title: "6. Modelado 3D", blocks: [
        "Crea objetos 3D que viven en la página como imágenes. Elige Modelado 3D en la cabecera, o haz doble clic en un objeto 3D de la página, o usa Editar en 3D, para abrirlo.",
        [
          "Vistas: divide la pantalla en una, dos o cuatro vistas. Cada una tiene su sombreado (alambre, contornos, sólido, materiales o render) y un control para girarla. La cámara azul marca la vista principal, la que muestra la página, también con su sombreado.",
          "Piezas: añade formas, luces y cámaras; muévelas, gíralas y escálalas con los tiradores o con números, y enlázalas entre sí. Mayús mantiene recto el arrastre y Alt deja una copia. Sus propiedades y su material están a la derecha.",
          "Modelar: une, resta o interseca piezas, redondea o achaflana aristas, vacía, haz simetrías y repite. La pieza pasa a tener una lista de operaciones que puedes cambiar, dejar fuera o borrar; la que no se puede construir se marca en rojo.",
          "Croquis: con Croquis en una cara, pulsa una cara y dibuja rectángulos, círculos y polígonos; una forma dentro de otra hace un agujero. Escribe sus medidas y después extruye o revoluciona el croquis para añadir, cortar o crear una pieza nueva.",
          "Engranajes y roscas: Engranaje crea un engranaje recto a partir de sus dientes y su módulo. Rosca te pide el aro donde empieza, el borde de un cilindro para un tornillo o el de un agujero para una tuerca, y su paso, su longitud y su sentido.",
          "Desde la página: da profundidad a un dibujo, gira un perfil, lleva un tubo por un trazado o coloca dibujos e imágenes como una imagen en la escena.",
          "Archivos: Importar un archivo 3D lee GLB, glTF, OBJ, STL, PLY, FBX, 3MF, Collada y USDZ. Exportar en 3D escribe GLB, glTF, STL, OBJ, PLY y USDZ, y STEP para una pieza, exacta y en milímetros, para programas CAD.",
          "Generar: con las Herramientas de IA conectadas, Generar objeto 3D a partir de la selección, en las herramientas 3D de Dibujo, convierte la ilustración seleccionada en un objeto 3D con tu proveedor.",
        ],
        "Cada cambio es un paso del historial. La unidad de longitud, el detalle de la imagen en la página, la rejilla y los pasos están en Edición > Ajustes > 3D. La primera vez que construyes una pieza, el estudio descarga su motor de modelado y tarda un momento.",
      ] },
      { title: "7. Herramientas de IA", blocks: [
        "Cambian el estilo de un dibujo, mejoran o limpian imágenes, las convierten en trazados o hacen lo que les pidas con tus palabras. Necesitan una licencia que las incluya y una cuenta tuya en OpenAI, Claude u OpenRouter, que cobra su propio uso.",
        ["Inicia sesión y abre Herramientas de IA.", "Conecta el token de API de tu proveedor.", "Selecciona los objetos, o nada para usar todo el documento, y elige qué hacer.", "El resultado llega como un objeto nuevo, que puedes deshacer."],
        "Si pides varios objetos, cada uno llega por separado y con fondo transparente. Separar en objetos recorta las ilustraciones de una imagen sin redibujarlas.",
        "La calidad decide cuánto tarda una imagen y cuánto te cobra tu proveedor: Rápida para bocetos, Equilibrada para casi todo y Máxima para el resultado final.",
        "Las imágenes grandes se trabajan por piezas que XDS une al final. Antes de generar verás el tamaño y cuántas peticiones hará a tu proveedor. Si algo se interrumpe, Continuar pide solo lo que falta.",
      ] },
      { title: "8. Control de cambios", blocks: ["Guarda la historia de un proyecto: cada versión con su miniatura y sus comentarios, y ramas para probar ideas sin tocar el original. Necesita una licencia que lo incluya. Está en la pestaña Historial, a la derecha."] },
      { title: "9. ¿Necesitas algo más?", blocks: ["Mira [cómo registrarte y activar una licencia](/help/account) y los [tipos de licencia](/about/licences), o escríbenos a [info@ximplicity.es](mailto:info@ximplicity.es)."] },
    ],
  },
  account: {
    title: "Registro y licencias",
    intro: "Para dibujar no necesitas cuenta. Con ella guardas tu trabajo en línea y puedes recibir una licencia para las funciones avanzadas.",
    sections: [
      { title: "1. Crea tu cuenta", blocks: [[
        "Pulsa Crear cuenta, arriba a la derecha. Si la pantalla es estrecha, pulsa Iniciar sesión y después el enlace para registrarte.",
        "Rellena tus datos y acepta las [condiciones de uso](/legal/terms).",
        "Abre el correo que te enviamos y pulsa el enlace para verificar tu dirección.",
        "Elige tu contraseña. Ya puedes usar tu cuenta.",
      ], "Crear la cuenta es gratis."] },
      { title: "2. Si algo no va bien", blocks: [[
        "No llega el correo: espera unos minutos y mira en la carpeta de spam. Si sigue sin llegar, escríbenos.",
        "El enlace ha caducado o has olvidado la contraseña: pulsa Iniciar sesión y después el enlace de contraseña olvidada. Te enviaremos un correo nuevo. Si tu dirección no estaba verificada, al abrirlo recibirás otro para verificarla: sigue también ese enlace.",
      ]] },
      { title: "3. Pide una licencia", blocks: ["Las cuentas nuevas empiezan sin licencia. Escribe a [info@ximplicity.es](mailto:info@ximplicity.es?subject=Licencia%20de%20Ximply%20Design%20Studio) desde el correo de tu cuenta y dinos qué quieres usar: herramientas de IA, control de cambios o ambas. Mira antes los [tipos de licencia](/about/licences)."] },
      { title: "4. Se activa en tu cuenta", blocks: [
        "Nosotros activamos la licencia en tu cuenta: no tienes que instalar nada ni escribir ningún código. Cuando te avisemos, cierra la sesión y vuelve a entrar.",
        "Sabrás que está activa porque el distintivo junto al logotipo cambia de «Demo» al nombre de tu plan. Púlsalo para ver hasta cuándo es válida y qué funciones incluye. También lo verás en el menú de tu cuenta.",
      ] },
      { title: "5. Cuando caduca", blocks: [
        "Las funciones avanzadas dejan de estar disponibles, pero conservas la cuenta, los dibujos que guardaste y todas las herramientas de dibujo. Tus proyectos con control de cambios siguen guardados y vuelves a verlos al renovar.",
        "Para renovarla o ampliarla, escríbenos antes de la fecha de caducidad.",
      ] },
      { title: "6. Gestiona tu cuenta", blocks: ["En el menú de tu cuenta puedes cambiar tus datos y tu contraseña y cerrar la sesión. Para darte de baja, escríbenos a [info@ximplicity.es](mailto:info@ximplicity.es). La [política de privacidad](/legal/privacy) explica qué hacemos con tus datos."] },
    ],
  },
  plans: {
    title: "Tipos de licencia",
    intro: "Dibujar es gratis y no necesita cuenta ni licencia. La licencia activa las funciones avanzadas en tu cuenta durante un tiempo determinado.",
    sections: [
      { title: "1. Qué incluye cada tipo", blocks: [{
        head: ["Tipo", "Dibujo completo", "Guardar en línea", "Herramientas de IA", "Control de cambios"],
        rows: [
          ["Demo, sin cuenta", "Sí", "No", "No", "No"],
          ["Cuenta sin licencia", "Sí", "Sí", "No", "No"],
          ["Free", "Sí", "Sí", "A elegir", "A elegir"],
          ["Pro", "Sí", "Sí", "A elegir", "A elegir"],
          ["Teams", "Sí", "Sí", "A elegir", "A elegir"],
          ["Studio", "Sí", "Sí", "A elegir", "A elegir"],
          ["Enterprise", "Sí", "Sí", "A elegir", "A elegir"],
        ],
      }, "«A elegir» significa que tu licencia puede incluir una de las dos funciones o ambas, según lo que acordemos contigo."] },
      { title: "2. En qué se diferencian hoy", blocks: ["Mientras el estudio sea una versión preliminar, los cinco tipos ofrecen las mismas funciones y los mismos límites. Más adelante podrán distinguirse en aspectos como el número de usuarios o de proyectos. Lo publicaremos en esta página antes de aplicarlo."] },
      { title: "3. Qué es cada función", blocks: [[
        "Dibujo completo: todas las herramientas de dibujo, texto, color, planos y retoque, y la importación y exportación de archivos.",
        "Guardar en línea: hasta 50 documentos y 250 MB en tu cuenta, que abres desde cualquier ordenador.",
        "Herramientas de IA: estilos, mejora y limpieza de imágenes, conversión en trazados y peticiones con tus palabras. Usan tu propia cuenta de OpenAI, Claude u OpenRouter, cuyo coste no está incluido.",
        "Control de cambios: versiones con miniatura y comentarios, ramas e historia de cada proyecto. Por ahora cada proyecto es personal.",
      ]] },
      { title: "4. Uso permitido", blocks: ["Todos los tipos permiten la evaluación, el estudio y el uso interno. El uso comercial necesita un permiso aparte y por escrito, como explican las [condiciones de uso](/legal/terms)."] },
      { title: "5. Cómo conseguir una", blocks: ["Crea tu cuenta y escríbenos. Los pasos están en [Registro y licencias](/help/account)."] },
    ],
  },
};

const EN: Record<GuidePage, ReadingDocument> = {
  guide: {
    title: "How to use",
    intro: "Ximply Design Studio is a drawing studio in your browser. You can start drawing right now, without an account.",
    sections: [
      { title: "1. Know the screen", blocks: [[
        "At the top are the menus, the language, the light or dark theme and your account.",
        "On the left, the tools. Rest the pointer on one to see its name.",
        "In the centre, your drawing. You can have several documents open, each in its own tab.",
        "On the right, the properties of whatever you have selected.",
      ], "On a phone, the menus open with the button in the corner and the panels from the edges of the screen."] },
      { title: "2. Draw", blocks: ["Choose a tool and drag on the canvas. These are the most common ones, with their key:", {
        head: ["To", "Tool", "Key"],
        rows: [
          ["Select and move objects", "Select", "V"],
          ["Edit the points of a path", "Direct selection", "A"],
          ["Draw precise curves", "Bézier", "P"],
          ["Draw freehand", "Pencil", "N"],
          ["Paint strokes", "Paintbrush", "B"],
          ["Shapes", "Rectangle and Ellipse", "M and L"],
          ["Write", "Text", "T"],
          ["Copy a colour", "Eyedropper", "I"],
        ],
      }, "There are also tools for floor plans (walls, doors, windows and dimensions), gradients, symbols and retouching.",
        "To crop a picture, open the options of the Scissors and choose Crop picture: drag the area to keep and press Enter. The Scissors and the Knife also divide pictures.",
        "To handle several objects as one, select them and press Ctrl+G. In Layers, the group opens and closes with its arrow, a double click changes its name, and its opacity and blend mode are in Properties. Its menu, with the right button, collapses it into a single object, which can turn back into a group, or into an image with a transparent background."] },
      { title: "3. Move around and correct", blocks: [[
        "Move the view: hold the space bar and drag.",
        "Fit the drawing in the window: Ctrl+0 (on a Mac, Cmd instead of Ctrl).",
        "Undo: Ctrl+Z. Redo: Ctrl+Shift+Z.",
        "Duplicate: Ctrl+Alt+D. Group: Ctrl+G.",
      ], "You can change the shortcuts in Edit > Settings > Keyboard shortcuts."] },
      { title: "4. Save your work", blocks: [[
        "On your computer: File > Save project (Ctrl+S). It is the safest copy, and Open project opens it again.",
        "In your account: File > Server > Save to server, once signed in. Each save creates a new copy.",
      ], "Autosave also keeps what you have open in this browser: every 5 minutes if there are changes, and always when you switch documents or leave the page. You turn it on or off in File and choose how often in Edit > Settings > Files. If a document is too large, the studio tells you. You lose that copy if you clear the browser data, so do not use it as your only one."] },
      { title: "5. Import and export", blocks: [[
        "Import: PNG, JPEG and WebP pictures, and SVG, DXF, AI, PDF and EPS drawings.",
        "Export: PNG, SVG and PDF, or File > Export to choose the format and its options.",
      ]] },
      { title: "6. 3D Modeling", blocks: [
        "Build 3D objects that live on the page as pictures. Choose 3D Modeling in the header, double-click a 3D object of the page, or use Edit in 3D, to open it.",
        [
          "Views: divide the screen into one, two or four views. Each has its shading (wireframe, outlines, solid, material preview or rendered) and a gizmo to turn it. The blue camera marks the main view, which the page shows, with its shading too.",
          "Pieces: add shapes, lights and cameras; move, turn and scale them with the handles or by number, and link them to one another. Shift keeps a drag straight and Alt leaves a copy. Their properties and their material are on the right.",
          "Model: unite, subtract or intersect pieces, round or bevel edges, hollow out, mirror and repeat. The piece gets a list of steps that you can change, leave out or delete; a step that cannot be built is marked in red.",
          "Sketches: with Sketch on a face, press a face and draw rectangles, circles and polygons; a shape inside another makes a hole. Type their measures, then extrude or revolve the sketch to add, cut or make a new part.",
          "Gears and threads: Gear makes a spur gear from its teeth and its module. Thread asks for the round rim where it starts, the edge of a cylinder for a screw or of a hole for a nut, and its pitch, length and hand.",
          "From the page: give depth to a drawing, turn a profile, run a tube along a path, or place drawings and pictures as a picture in the scene.",
          "Files: Import a 3D file reads GLB, glTF, OBJ, STL, PLY, FBX, 3MF, Collada and USDZ. Export in 3D writes GLB, glTF, STL, OBJ, PLY and USDZ, and STEP for a part, exact and in millimetres, for CAD programs.",
          "Generate: with AI Tools connected, Generate 3D object from selection, in the 3D tools of Drawing, turns the selected illustration into a 3D object with your provider.",
        ],
        "Each change is one step of History. The unit of length, the detail of the picture on the page, the grid and the steps are in Edit > Settings > 3D. The first time you build a part, the studio downloads its modelling engine, which takes a moment.",
      ] },
      { title: "7. AI Tools", blocks: [
        "They change the style of a drawing, improve or clean up pictures, turn them into paths or do what you ask in your own words. They need a licence that includes them and an account of yours with OpenAI, Claude or OpenRouter, which charges for its own use.",
        ["Sign in and open AI Tools.", "Connect the API token of your provider.", "Select the objects, or nothing to use the whole document, and choose what to do.", "The result arrives as a new object, which you can undo."],
        "If you ask for several objects, each one arrives on its own with a transparent background. Split into objects cuts out the illustrations of a picture without redrawing them.",
        "Quality decides how long a picture takes and what your provider charges: Fast for drafts, Balanced for most work and Best for the final result.",
        "Large pictures are worked on in pieces that XDS joins at the end. Before you generate you see the size and how many requests it will make to your provider. If something stops, Continue asks only for what is missing.",
      ] },
      { title: "8. Change control", blocks: ["It keeps the history of a project: each version with its thumbnail and comments, and branches to try ideas without touching the original. It needs a licence that includes it. It is in the History tab, on the right."] },
      { title: "9. Do you need anything else?", blocks: ["See [how to register and activate a licence](/help/account) and the [licence types](/about/licences), or write to [info@ximplicity.es](mailto:info@ximplicity.es)."] },
    ],
  },
  account: {
    title: "Registration and licences",
    intro: "You need no account to draw. With one you save your work online and can receive a licence for the advanced features.",
    sections: [
      { title: "1. Create your account", blocks: [[
        "Press Create account, at the top right. If the screen is narrow, press Sign in and then the link to register.",
        "Fill in your details and accept the [terms of use](/legal/terms).",
        "Open the email we send you and press the link to verify your address.",
        "Choose your password. Your account is ready.",
      ], "Creating the account is free."] },
      { title: "2. If something goes wrong", blocks: [[
        "The email does not arrive: wait a few minutes and look in the spam folder. If it still does not arrive, write to us.",
        "The link has expired or you forgot your password: press Sign in and then the link for a forgotten password. We will send you a new email. If your address was not verified, opening it sends you another one to verify it: follow that link too.",
      ]] },
      { title: "3. Ask for a licence", blocks: ["New accounts start without a licence. Write to [info@ximplicity.es](mailto:info@ximplicity.es?subject=Ximply%20Design%20Studio%20licence) from the email of your account and tell us what you want to use: AI Tools, change control or both. See the [licence types](/about/licences) first."] },
      { title: "4. It is activated in your account", blocks: [
        "We activate the licence in your account: you do not have to install anything or type any code. When we tell you, sign out and sign in again.",
        "You will know it is active because the badge beside the logo changes from \"Demo\" to the name of your plan. Press it to see until when it is valid and which features it includes. The menu of your account shows it too.",
      ] },
      { title: "5. When it expires", blocks: [
        "The advanced features are no longer available, but you keep the account, the drawings you saved and every drawing tool. Your projects with change control stay stored and you see them again when you renew.",
        "To renew or extend it, write to us before the expiry date.",
      ] },
      { title: "6. Manage your account", blocks: ["In the menu of your account you can change your details and your password, and sign out. To close your account, write to [info@ximplicity.es](mailto:info@ximplicity.es). The [privacy policy](/legal/privacy) explains what we do with your data."] },
    ],
  },
  plans: {
    title: "Licence types",
    intro: "Drawing is free and needs neither an account nor a licence. A licence activates the advanced features in your account for a set time.",
    sections: [
      { title: "1. What each type includes", blocks: [{
        head: ["Type", "Full drawing", "Save online", "AI Tools", "Change control"],
        rows: [
          ["Demo, no account", "Yes", "No", "No", "No"],
          ["Account without a licence", "Yes", "Yes", "No", "No"],
          ["Free", "Yes", "Yes", "Optional", "Optional"],
          ["Pro", "Yes", "Yes", "Optional", "Optional"],
          ["Teams", "Yes", "Yes", "Optional", "Optional"],
          ["Studio", "Yes", "Yes", "Optional", "Optional"],
          ["Enterprise", "Yes", "Yes", "Optional", "Optional"],
        ],
      }, "\"Optional\" means that your licence can include one of the two features or both, as agreed with you."] },
      { title: "2. How they differ today", blocks: ["While the studio is a preview, the five types offer the same features and the same limits. Later they may differ in aspects such as the number of users or projects. We will publish it on this page before applying it."] },
      { title: "3. What each feature is", blocks: [[
        "Full drawing: every tool for drawing, text, colour, floor plans and retouching, and importing and exporting files.",
        "Save online: up to 50 documents and 250 MB in your account, which you open from any computer.",
        "AI Tools: styles, improving and cleaning up pictures, conversion to paths and requests in your own words. They use your own account with OpenAI, Claude or OpenRouter, whose cost is not included.",
        "Change control: versions with a thumbnail and comments, branches and the history of each project. For now each project is personal.",
      ]] },
      { title: "4. Permitted use", blocks: ["Every type allows evaluation, study and internal use. Commercial use needs a separate written permission, as the [terms of use](/legal/terms) explain."] },
      { title: "5. How to get one", blocks: ["Create your account and write to us. The steps are in [Registration and licences](/help/account)."] },
    ],
  },
};

export const GUIDE_TEXTS: Record<string, Record<GuidePage, ReadingDocument>> = { en: EN, es: ES };
