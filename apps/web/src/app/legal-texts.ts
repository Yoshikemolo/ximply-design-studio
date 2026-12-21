/**
 * The legal documents of the studio in every language of the interface (FEAT-0028, SC-0160).
 * They describe what the software does, so a change to what is stored, for how long or who
 * receives it changes these texts in the same work. The Spanish text is the binding one.
 */
import type { LegalPage, ReadingDocument } from "./reading";

const COMPANY_ES = [
  "Denominación social: Ximplicity Software Solutions, S.L. (en adelante, «Ximplicity»).",
  "NIF: B21907332.",
  "Domicilio: C/ Rafael Alberti, 28942 Fuenlabrada (Madrid), España.",
  "Datos registrales: Registro Mercantil de Madrid, folio electrónico IRUS 1000448783810, hoja M-852835, inscripción 1.ª, de 6 de mayo de 2025.",
  "Correo electrónico: [info@ximplicity.es](mailto:info@ximplicity.es).",
];
const COMPANY_EN = [
  "Company name: Ximplicity Software Solutions, S.L. (\"Ximplicity\").",
  "Tax identification number (NIF): B21907332.",
  "Registered address: C/ Rafael Alberti, 28942 Fuenlabrada (Madrid), Spain.",
  "Registration: Companies Register (Registro Mercantil) of Madrid, electronic folio IRUS 1000448783810, sheet M-852835, entry 1, of 6 May 2025.",
  "Email: [info@ximplicity.es](mailto:info@ximplicity.es).",
];
const UPDATED_ES = "Última actualización: 20 de diciembre de 2026";
const UPDATED_EN = "Last updated: 20 December 2026";
const TRANSLATION = "This is a translation for your convenience. If it differs from the Spanish text, the Spanish text prevails, without prejudice to the rights the law gives you as a consumer.";

const ES: Record<LegalPage, ReadingDocument> = {
  privacy: {
    title: "Política de privacidad",
    updated: UPDATED_ES,
    intro: "Esta política explica qué datos personales trata Ximply Design Studio, para qué y qué derechos tienes, conforme al Reglamento (UE) 2016/679, General de Protección de Datos (RGPD), y a la Ley Orgánica 3/2018, de Protección de Datos Personales y garantía de los derechos digitales (LOPDGDD).",
    sections: [
      { title: "1. Responsable del tratamiento", blocks: [COMPANY_ES, "Para cualquier asunto de protección de datos, escribe a esa dirección con «Protección de datos» en el asunto."] },
      { title: "2. Si usas el estudio sin cuenta", blocks: [
        "Puedes dibujar sin registrarte. Tus dibujos y preferencias se quedan en tu navegador y no se nos envían. El estudio no usa analítica, publicidad ni seguimiento.",
        "Como cualquier servidor web, el nuestro registra las peticiones que recibe: dirección IP, fecha y hora, página solicitada y navegador.",
      ] },
      { title: "3. Si creas una cuenta", blocks: ["Además de lo anterior, tratamos:", [
        "Datos de la cuenta: nombre, apellidos, usuario, correo electrónico, si está verificado, idioma y fecha de alta, que al registrarte es también la de aceptación de las condiciones. La contraseña se guarda cifrada de forma irreversible: no podemos leerla.",
        "Licencia: plan, permisos, fechas y estado, y, si procede, el bloqueo de la cuenta y su motivo.",
        "Actividad de acceso: inicios de sesión, intentos fallidos y cambios en la cuenta, con fecha y dirección IP.",
        "Lo que decides guardar en el servidor: proyectos, imágenes que contengan, versiones con el nombre y el correo de su autor, comentarios y prompts guardados.",
        "Tokens de proveedores de IA, si los conectas. Se guardan cifrados y solo se muestran su comienzo y sus cuatro últimos caracteres.",
        "Registro de administración: qué cambió un administrador en tu cuenta y cuándo.",
      ], "Los datos que pide el formulario de registro son necesarios para crear la cuenta; sin ellos no podemos dártela. No incluyas en tus proyectos datos personales de otras personas si no tienes derecho a hacerlo."] },
      { title: "4. Para qué los usamos y con qué base jurídica", blocks: [[
        "Crear y mantener tu cuenta, guardar tu trabajo, gestionar tu licencia, darte las funciones que pides y enviarte los mensajes necesarios, como la verificación del correo o el cambio de contraseña. Base: la ejecución de las condiciones de uso que aceptas (art. 6.1.b RGPD).",
        "Proteger el servicio frente a accesos indebidos, abusos y ataques, y resolver fallos. Base: nuestro interés legítimo en la seguridad del servicio (art. 6.1.f RGPD).",
        "Cumplir obligaciones legales y atender reclamaciones. Base: la obligación legal (art. 6.1.c RGPD) y nuestro interés legítimo en la defensa de reclamaciones (art. 6.1.f RGPD).",
      ], "No enviamos publicidad, no vendemos datos, no entrenamos modelos con tu trabajo, no elaboramos perfiles y no tomamos decisiones automatizadas que te afecten de forma significativa."] },
      { title: "5. Herramientas de IA", blocks: [
        "Son opcionales. Solo cuando lanzas una petición, nuestro servidor envía al proveedor que hayas elegido (OpenAI, Anthropic u OpenRouter) tu prompt y el contexto que el panel te indica, que puede incluir los objetos seleccionados o el documento y su imagen. El envío se hace con tu propio token y bajo tu contrato con ese proveedor, que trata los datos según sus condiciones.",
        "Con OpenRouter eliges a qué empresas puede reenviar tus peticiones; algunas pueden almacenarlas o entrenar con ellas si eliges la opción más abierta.",
        "Estos proveedores pueden tratar los datos fuera del Espacio Económico Europeo, en particular en Estados Unidos. No envíes datos personales o confidenciales si no quieres que los reciban. No registramos el contenido de tus peticiones, salvo los prompts que decidas guardar.",
        "Consulta sus políticas: [OpenAI](https://openai.com/policies/privacy-policy/), [Anthropic](https://www.anthropic.com/legal/privacy) y [OpenRouter](https://openrouter.ai/privacy).",
      ] },
      { title: "6. Quién puede recibir los datos", blocks: [[
        "Hostinger, como encargado del tratamiento: aloja el servidor, situado en Francia, y el correo desde el que enviamos los mensajes del servicio.",
        "CrowdSec (Francia): recibe la dirección IP y el tipo de ataque cuando nuestro servidor detecta un comportamiento malicioso, para proteger a otros servicios.",
        "Los proveedores de IA, solo si los usas, como explica el apartado anterior.",
        "Autoridades y tribunales, cuando la ley nos obligue.",
      ], "Los administradores del servicio pueden acceder a los datos de las cuentas y a la lista de documentos para gestionarlos. Salvo lo indicado para las herramientas de IA, guardamos tus datos en la Unión Europea."] },
      { title: "7. Cuánto tiempo los conservamos", blocks: [[
        "Cuenta, licencia y trabajo guardado: mientras tengas la cuenta. Puedes borrar tus proyectos guardados desde el menú Archivo > Servidor y quitar tus tokens en Ajustes cuando quieras.",
        "Si pides la baja, suprimimos la cuenta y su contenido en el plazo máximo de un mes, salvo lo que la ley obligue a conservar bloqueado.",
        "Actividad de acceso a la cuenta: 90 días.",
        "Registros del servidor web: unas dos semanas.",
        "Registro de administración: mientras sea necesario para acreditar los cambios hechos en las cuentas y las licencias.",
        "Copias de seguridad: pueden conservar durante un tiempo datos ya suprimidos. Solo se usan para recuperar el servicio; si se restauran, repetimos la supresión.",
      ]] },
      { title: "8. Tus derechos", blocks: [
        "Puedes pedir el acceso a tus datos, su rectificación, supresión, limitación o portabilidad, y oponerte a los tratamientos basados en nuestro interés legítimo. Escribe a [info@ximplicity.es](mailto:info@ximplicity.es?subject=Protecci%C3%B3n%20de%20datos) con «Protección de datos» en el asunto, a ser posible desde el correo de tu cuenta. Respondemos en el plazo de un mes, prorrogable en los casos previstos en el RGPD. Si hay dudas razonables sobre tu identidad, podemos pedirte información para confirmarla.",
        "Si crees que no hemos tratado bien tus datos, puedes reclamar ante la [Agencia Española de Protección de Datos](https://www.aepd.es), C/ Jorge Juan, 6, 28001 Madrid.",
      ] },
      { title: "9. Menores", blocks: ["El servicio no está dirigido a menores de 14 años, que no deben crear una cuenta. Si nos consta que alguno lo ha hecho, la suprimiremos."] },
      { title: "10. Seguridad", blocks: ["Las comunicaciones van cifradas con HTTPS, cada cuenta accede solo a su propio trabajo, los intentos de acceso repetidos se bloquean y los administradores de identidades usan un segundo factor. Ningún sistema es infalible: usa una contraseña única y guarda copia de tus proyectos."] },
      { title: "11. Cambios", blocks: ["Actualizaremos esta política cuando cambie el servicio o la ley, con su fecha al principio. Si el cambio es importante y tienes cuenta, te avisaremos antes por correo o en el estudio. Consulta también la [política de cookies](/legal/cookies) y las [condiciones de uso](/legal/terms)."] },
    ],
  },
  cookies: {
    title: "Política de cookies",
    updated: UPDATED_ES,
    intro: "Esta política explica qué guarda Ximply Design Studio en tu navegador, conforme al artículo 22.2 de la Ley 34/2002, de Servicios de la Sociedad de la Información y de Comercio Electrónico (LSSI-CE).",
    sections: [
      { title: "1. En resumen", blocks: ["El estudio no usa cookies de analítica, publicidad ni seguimiento, ni propias ni de terceros. Solo guardamos lo necesario para darte el servicio que pides, que está exento de consentimiento. Por eso no verás un aviso de cookies."] },
      { title: "2. Almacenamiento del navegador en el estudio", blocks: ["xds.ximplicity.es no instala cookies. Usa el almacenamiento de tu navegador para:", [
        "Tus dibujos abiertos (xds-workspace), para que no los pierdas al cerrar.",
        "Tus preferencias (xds-theme, xds-locale y las claves de ajustes que empiezan por xds-): tema, idioma, colores, atajos y opciones de las herramientas.",
        "Tu sesión (xds-session-tokens y xds-session-pending), solo si inicias sesión. Se borra al cerrar la pestaña o la sesión.",
      ], "Los dibujos y las preferencias permanecen en tu navegador hasta que los borres y no se nos envían, salvo el trabajo que guardes en el servidor o uses con las herramientas de IA."] },
      { title: "3. Cookies del inicio de sesión", blocks: ["Si te registras o inicias sesión, pasas a iam.ximplicity.es, nuestro servicio de identidad, que usa cookies propias y necesarias:", [
        "AUTH_SESSION_ID, KC_AUTH_SESSION_HASH y KC_RESTART: mantienen el proceso de registro o acceso. Duran la sesión del navegador o menos.",
        "KEYCLOAK_IDENTITY y KEYCLOAK_SESSION: te mantienen identificado. Dejan de ser válidas al cerrar sesión, tras 30 minutos de inactividad o, como máximo, a las 10 horas.",
        "KEYCLOAK_LOCALE: recuerda el idioma, solo si lo cambias en esas páginas.",
      ]] },
      { title: "4. Cómo borrarlas", blocks: ["Elimina los datos de xds.ximplicity.es e iam.ximplicity.es en los ajustes de privacidad de tu navegador. Antes guarda tus proyectos en un archivo: si borras esos datos, perderás los dibujos que solo estén en el navegador."] },
      { title: "5. Enlaces a otros sitios", blocks: ["El estudio enlaza a LinkedIn, GitHub y otros sitios. No cargan nada en el estudio: solo se abren si sigues el enlace, y entonces se aplican sus propias políticas."] },
      { title: "6. Cambios", blocks: ["Si algún día usamos cookies que necesiten tu permiso, te lo pediremos antes de instalarlas y actualizaremos esta página. Más información en la [política de privacidad](/legal/privacy)."] },
    ],
  },
  terms: {
    title: "Condiciones de uso",
    updated: UPDATED_ES,
    intro: "Estas condiciones regulan el uso de Ximply Design Studio en xds.ximplicity.es. Al crear una cuenta las aceptas. Si no estás de acuerdo, no la crees.",
    sections: [
      { title: "1. Quién presta el servicio", blocks: ["Ximplicity Software Solutions, S.L., con los datos que figuran en el [aviso legal](/legal/notice)."] },
      { title: "2. Qué es el servicio", blocks: [
        "Un estudio de dibujo en el navegador. Puedes dibujar sin cuenta; con ella puedes guardar tu trabajo en el servidor y, con una licencia, usar las funciones avanzadas.",
        "Es una versión preliminar y actualmente gratuita: puede tener errores, cambiar o interrumpirse. Si en el futuro ofrecemos planes de pago, te informaremos del precio y de sus condiciones antes de que contrates nada.",
      ] },
      { title: "3. Tu cuenta", blocks: [
        "Debes tener al menos 14 años y, si eres menor de edad, el permiso de tus padres o tutores. Danos datos verdaderos, guarda tu contraseña en secreto y avísanos si crees que alguien ha entrado en tu cuenta. La cuenta es personal.",
      ] },
      { title: "4. Licencias de las funciones avanzadas", blocks: ["Un administrador puede concederte una licencia con un plan, unos permisos y una fecha de caducidad. Es personal e intransferible. Podemos ampliarla, suspenderla o retirarla; si termina, conservas la cuenta, pero no esas funciones."] },
      { title: "5. Uso del software", blocks: ["El software pertenece a Ximplicity y a su autor, y se rige por su [licencia de uso limitado](https://github.com/Yoshikemolo/ximply-design-studio/blob/main/LICENSE). Puedes usarlo para evaluación, estudio o uso interno. Para usarlo con fines comerciales, incluidos los trabajos por los que te paguen, o para modificarlo o distribuirlo, necesitas permiso previo y por escrito. Pídelo en [info@ximplicity.es](mailto:info@ximplicity.es).",
        "Los componentes de terceros se rigen por sus propias licencias, que prevalecen sobre estas condiciones en lo que les afecta. El módulo de modelado de sólidos, basado en Open CASCADE Technology, se distribuye bajo la licencia GNU LGPL 2.1: puedes modificarlo o sustituirlo por otra versión, modificar su combinación con el estudio para tu propio uso en lo que eso requiera y hacer la ingeniería inversa necesaria para depurar esas modificaciones. Durante al menos tres años te facilitaremos su código fuente completo si lo pides, como se explica en los [avisos de terceros](/assets/THIRD_PARTY_NOTICES.txt)."] },
      { title: "6. Tu trabajo es tuyo", blocks: ["Conservas todos los derechos sobre lo que creas y guardas. Solo nos autorizas a alojarlo, copiarlo y procesarlo en lo necesario para darte el servicio. Debes tener derecho a usar el contenido que importes o subas."] },
      { title: "7. Lo que no está permitido", blocks: [[
        "Usar el servicio para algo ilícito o que vulnere derechos de otras personas, incluidos los de autor, imagen y protección de datos.",
        "Quitar marcas de agua o modificar obras ajenas sin derecho a hacerlo.",
        "Intentar entrar en cuentas o datos ajenos, eludir los límites o las licencias, o sobrecargar el servicio.",
        "Subir software malicioso.",
      ]] },
      { title: "8. Herramientas de IA", blocks: ["Usan el proveedor y el token que tú conectas. Debes cumplir las condiciones de ese proveedor y asumir su coste. Los resultados los genera un modelo de IA: pueden ser incorrectos o parecerse a obras existentes, así que revísalos antes de usarlos. La [política de privacidad](/legal/privacy) explica qué se envía."] },
      { title: "9. Copias de tu trabajo", blocks: ["Cada cuenta tiene un límite de espacio y de documentos. Guarda siempre una copia de tus proyectos en tu ordenador con Archivo > Guardar proyecto: mientras el servicio sea preliminar, no podemos garantizar la recuperación de lo guardado en el servidor."] },
      { title: "10. Suspensión y baja", blocks: [
        "Puedes dejar el servicio cuando quieras y pedir la baja en [info@ximplicity.es](mailto:info@ximplicity.es).",
        "Podemos suspender o cerrar una cuenta que incumpla estas condiciones o ponga en riesgo el servicio. Si dejamos de prestarlo, te avisaremos con antelación razonable para que descargues tu trabajo, salvo que una causa legal o de seguridad lo impida.",
      ] },
      { title: "11. Responsabilidad", blocks: ["Ofrecemos el servicio tal como está, con la diligencia razonable y sin garantizar que esté siempre disponible o libre de errores. En la medida en que la ley lo permita, no respondemos de daños indirectos ni de la pérdida de trabajo del que no tengas copia. Nada de esto limita nuestra responsabilidad por dolo o culpa grave, ni los derechos que la ley te reconoce como consumidor."] },
      { title: "12. Cambios en las condiciones", blocks: ["Podemos actualizar estas condiciones. Si el cambio es importante y tienes cuenta, te avisaremos con antelación razonable por correo o en el estudio; si no lo aceptas, puedes pedir la baja."] },
      { title: "13. Ley aplicable", blocks: ["Se aplica la ley española. Si eres consumidor, son competentes los tribunales de tu domicilio y conservas la protección de las normas imperativas de tu país de residencia. En los demás casos, los que correspondan según la ley."] },
    ],
  },
  notice: {
    title: "Aviso legal",
    updated: UPDATED_ES,
    intro: "En cumplimiento del artículo 10 de la Ley 34/2002, de Servicios de la Sociedad de la Información y de Comercio Electrónico (LSSI-CE), estos son los datos del titular de Ximply Design Studio.",
    sections: [
      { title: "1. Titular", blocks: [[...COMPANY_ES, "Sitio web corporativo: [ximplicity.es](https://ximplicity.es)."]] },
      { title: "2. Objeto", blocks: ["xds.ximplicity.es ofrece Ximply Design Studio, un estudio de dibujo en el navegador, en versión preliminar. Su uso con cuenta se rige por las [condiciones de uso](/legal/terms)."] },
      { title: "3. Propiedad intelectual e industrial", blocks: [
        "El software, el diseño, los textos, los logotipos y las marcas propias pertenecen a Ximplicity o a Jorge Rodríguez Rengel. Se ofrecen bajo la [licencia de uso limitado](https://github.com/Yoshikemolo/ximply-design-studio/blob/main/LICENSE); no es software de código abierto.",
        "Los componentes, tipografías y marcas de terceros pertenecen a sus titulares y conservan sus propias licencias, recogidas en los [avisos de terceros](/assets/THIRD_PARTY_NOTICES.txt). Los dibujos que creas son tuyos.",
      ] },
      { title: "4. Responsabilidad y enlaces", blocks: ["Procuramos que el sitio funcione y que su información sea correcta, pero no podemos garantizar que esté libre de errores o siempre disponible, sin perjuicio de la responsabilidad que la ley no permita excluir. No controlamos los sitios de terceros a los que enlazamos. Si conoces un contenido ilícito, escríbenos y lo revisaremos."] },
      { title: "5. Protección de datos", blocks: ["Consulta la [política de privacidad](/legal/privacy) y la [política de cookies](/legal/cookies)."] },
      { title: "6. Legislación aplicable", blocks: ["Este aviso se rige por la ley española. Las controversias se someten a los tribunales competentes según la ley; si eres consumidor, a los de tu domicilio."] },
    ],
  },
};

const EN: Record<LegalPage, ReadingDocument> = {
  privacy: {
    title: "Privacy policy",
    updated: UPDATED_EN,
    note: TRANSLATION,
    intro: "This policy explains which personal data Ximply Design Studio processes, what for and which rights you have, under Regulation (EU) 2016/679, the General Data Protection Regulation (GDPR), and Spanish Organic Law 3/2018 on data protection and digital rights (LOPDGDD).",
    sections: [
      { title: "1. Data controller", blocks: [COMPANY_EN, "For any data protection matter, write to that address with \"Data protection\" in the subject."] },
      { title: "2. If you use the studio without an account", blocks: [
        "You can draw without registering. Your drawings and preferences stay in your browser and are not sent to us. The studio uses no analytics, advertising or tracking.",
        "Like any web server, ours records the requests it receives: IP address, date and time, page requested and browser.",
      ] },
      { title: "3. If you create an account", blocks: ["In addition to the above, we process:", [
        "Account data: first and last name, username, email address, whether it is verified, language and date of creation, which when you register is also the date you accepted the terms. Your password is stored in an irreversible form: we cannot read it.",
        "Licence: plan, permissions, dates and state and, where applicable, a ban of the account and its reason.",
        "Access activity: sign-ins, failed attempts and changes to the account, with date and IP address.",
        "What you choose to save to the server: projects, the pictures in them, versions with the name and email of their author, comments and saved prompts.",
        "Tokens of AI providers, if you connect them. They are stored encrypted, and only their start and last four characters are shown.",
        "Administration log: what an administrator changed in your account and when.",
      ], "The data the registration form asks for is needed to create the account; without it we cannot give you one. Do not include other people's personal data in your projects unless you are entitled to."] },
      { title: "4. What we use it for and on which legal basis", blocks: [[
        "To create and maintain your account, keep your work, manage your licence, provide the features you ask for and send you the messages they need, such as email verification or a password change. Basis: performance of the terms of use you accept (Art. 6(1)(b) GDPR).",
        "To protect the service from improper access, abuse and attacks, and to solve failures. Basis: our legitimate interest in the security of the service (Art. 6(1)(f) GDPR).",
        "To meet legal obligations and deal with claims. Basis: legal obligation (Art. 6(1)(c) GDPR) and our legitimate interest in defending claims (Art. 6(1)(f) GDPR).",
      ], "We send no advertising, sell no data, train no models on your work, build no profiles and take no automated decisions that significantly affect you."] },
      { title: "5. AI tools", blocks: [
        "They are optional. Only when you start a request does our server send the provider you chose (OpenAI, Anthropic or OpenRouter) your prompt and the context the panel shows you, which may include the selected objects or the document and its picture. It is sent with your own token and under your contract with that provider, which processes the data under its own terms.",
        "With OpenRouter you choose which companies it may pass your requests on to; some may store them or train on them if you choose the more open option.",
        "These providers may process the data outside the European Economic Area, in particular in the United States. Do not send personal or confidential data you do not want them to receive. We do not record the content of your requests, except the prompts you choose to save.",
        "See their policies: [OpenAI](https://openai.com/policies/privacy-policy/), [Anthropic](https://www.anthropic.com/legal/privacy) and [OpenRouter](https://openrouter.ai/privacy).",
      ] },
      { title: "6. Who may receive the data", blocks: [[
        "Hostinger, as data processor: it hosts the server, located in France, and the mailbox that sends the messages of the service.",
        "CrowdSec (France): it receives the IP address and the type of attack when our server detects malicious behaviour, to protect other services.",
        "The AI providers, only if you use them, as the previous section explains.",
        "Authorities and courts, when the law requires it.",
      ], "The administrators of the service can access account data and the list of documents in order to manage them. Except as stated for the AI tools, we store your data in the European Union."] },
      { title: "7. How long we keep it", blocks: [[
        "Account, licence and saved work: while you have the account. You can delete your saved projects from the menu File > Server and remove your tokens in Settings at any time.",
        "If you ask us to close the account, we erase it and its content within one month at most, except what the law requires us to keep blocked.",
        "Access activity of the account: 90 days.",
        "Web server logs: about two weeks.",
        "Administration log: as long as it is needed to evidence the changes made to accounts and licences.",
        "Backups: they may hold data already erased for some time. They are only used to recover the service; if one is restored, we erase that data again.",
      ]] },
      { title: "8. Your rights", blocks: [
        "You can ask for access to your data, its rectification, erasure, restriction or portability, and object to processing based on our legitimate interest. Write to [info@ximplicity.es](mailto:info@ximplicity.es?subject=Data%20protection) with \"Data protection\" in the subject, from the address of your account if possible. We reply within one month, which may be extended in the cases the GDPR provides for. If there are reasonable doubts about your identity, we may ask you for information to confirm it.",
        "If you believe we have not handled your data properly, you can complain to the [Spanish Data Protection Agency](https://www.aepd.es), C/ Jorge Juan, 6, 28001 Madrid, or to the authority of your country.",
      ] },
      { title: "9. Children", blocks: ["The service is not aimed at children under 14, who must not create an account. If we learn that one has, we will erase it."] },
      { title: "10. Security", blocks: ["Communications are encrypted with HTTPS, each account reaches only its own work, repeated sign-in attempts are blocked and identity administrators use a second factor. No system is infallible: use a unique password and keep a copy of your projects."] },
      { title: "11. Changes", blocks: ["We will update this policy when the service or the law changes, with its date at the top. If the change is important and you have an account, we will tell you beforehand by email or in the studio. See also the [cookie policy](/legal/cookies) and the [terms of use](/legal/terms)."] },
    ],
  },
  cookies: {
    title: "Cookie policy",
    updated: UPDATED_EN,
    note: TRANSLATION,
    intro: "This policy explains what Ximply Design Studio keeps in your browser, under Article 22.2 of Spanish Law 34/2002 on information society services and electronic commerce (LSSI-CE).",
    sections: [
      { title: "1. In short", blocks: ["The studio uses no analytics, advertising or tracking cookies, its own or of third parties. We only keep what is needed to give you the service you ask for, which does not require consent. That is why you see no cookie notice."] },
      { title: "2. Browser storage in the studio", blocks: ["xds.ximplicity.es sets no cookies. It uses the storage of your browser for:", [
        "Your open drawings (xds-workspace), so that you do not lose them when you close.",
        "Your preferences (xds-theme, xds-locale and the settings keys that start with xds-): theme, language, colours, shortcuts and tool options.",
        "Your session (xds-session-tokens and xds-session-pending), only if you sign in. It is removed when you close the tab or sign out.",
      ], "Drawings and preferences stay in your browser until you delete them and are not sent to us, except the work you save to the server or use with the AI tools."] },
      { title: "3. Sign-in cookies", blocks: ["If you register or sign in, you move to iam.ximplicity.es, our identity service, which uses its own necessary cookies:", [
        "AUTH_SESSION_ID, KC_AUTH_SESSION_HASH and KC_RESTART: they keep the registration or sign-in process. They last the browser session or less.",
        "KEYCLOAK_IDENTITY and KEYCLOAK_SESSION: they keep you signed in. They stop being valid when you sign out, after 30 minutes of inactivity or after 10 hours at most.",
        "KEYCLOAK_LOCALE: it remembers the language, only if you change it on those pages.",
      ]] },
      { title: "4. How to delete them", blocks: ["Remove the data of xds.ximplicity.es and iam.ximplicity.es in the privacy settings of your browser. Save your projects to a file first: if you remove that data, you lose the drawings that are only in the browser."] },
      { title: "5. Links to other sites", blocks: ["The studio links to LinkedIn, GitHub and other sites. They load nothing in the studio: they only open if you follow the link, and then their own policies apply."] },
      { title: "6. Changes", blocks: ["If we ever use cookies that need your permission, we will ask for it before setting them and update this page. More information in the [privacy policy](/legal/privacy)."] },
    ],
  },
  terms: {
    title: "Terms of use",
    updated: UPDATED_EN,
    note: TRANSLATION,
    intro: "These terms govern the use of Ximply Design Studio at xds.ximplicity.es. You accept them when you create an account. If you do not agree, do not create one.",
    sections: [
      { title: "1. Who provides the service", blocks: ["Ximplicity Software Solutions, S.L., with the details given in the [legal notice](/legal/notice)."] },
      { title: "2. What the service is", blocks: [
        "A drawing studio in the browser. You can draw without an account; with one you can save your work to the server and, with a licence, use the advanced features.",
        "It is a preview and currently free of charge: it may have errors, change or be interrupted. If we offer paid plans in the future, we will tell you their price and conditions before you contract anything.",
      ] },
      { title: "3. Your account", blocks: [
        "You must be at least 14 years old and, if you are a minor, have the permission of your parents or guardians. Give us true information, keep your password secret and tell us if you think someone has entered your account. The account is personal.",
      ] },
      { title: "4. Licences for the advanced features", blocks: ["An administrator may grant you a licence with a plan, permissions and an expiry date. It is personal and not transferable. We may extend, suspend or withdraw it; when it ends you keep the account, but not those features."] },
      { title: "5. Use of the software", blocks: ["The software belongs to Ximplicity and its author and is governed by its [limited use licence](https://github.com/Yoshikemolo/ximply-design-studio/blob/main/LICENSE). You may use it for evaluation, study or internal use. To use it commercially, including for work you are paid for, or to modify or distribute it, you need prior written permission. Ask at [info@ximplicity.es](mailto:info@ximplicity.es).",
        "Third-party components are governed by their own licences, which prevail over these terms as far as they concern them. The solid modelling module, based on Open CASCADE Technology, is distributed under the GNU LGPL 2.1: you may modify it or replace it with another build, modify its combination with the studio for your own use as far as that needs, and do the reverse engineering needed to debug such modifications. For at least three years we will give you its complete source code if you ask, as the [third-party notices](/assets/THIRD_PARTY_NOTICES.txt) explain."] },
      { title: "6. Your work is yours", blocks: ["You keep every right over what you create and save. You only authorise us to host, copy and process it as far as needed to give you the service. You must be entitled to use the content you import or upload."] },
      { title: "7. What is not allowed", blocks: [[
        "Using the service for anything unlawful or that infringes the rights of others, including copyright, image and data protection rights.",
        "Removing watermarks or modifying the work of others without the right to do so.",
        "Trying to enter the accounts or data of others, getting around limits or licences, or overloading the service.",
        "Uploading malicious software.",
      ]] },
      { title: "8. AI tools", blocks: ["They use the provider and the token you connect. You must comply with the terms of that provider and bear its cost. Results are generated by an AI model: they may be wrong or resemble existing works, so review them before using them. The [privacy policy](/legal/privacy) explains what is sent."] },
      { title: "9. Copies of your work", blocks: ["Each account has a limit of space and documents. Always keep a copy of your projects on your computer with File > Save project: while the service is a preview, we cannot guarantee that what is saved on the server can be recovered."] },
      { title: "10. Suspension and closing", blocks: [
        "You can leave the service at any time and ask us to close your account at [info@ximplicity.es](mailto:info@ximplicity.es).",
        "We may suspend or close an account that breaks these terms or puts the service at risk. If we stop providing the service, we will tell you reasonably in advance so that you can download your work, unless a legal or security reason prevents it.",
      ] },
      { title: "11. Liability", blocks: ["We provide the service as it is, with reasonable care and without guaranteeing that it is always available or free of errors. As far as the law allows, we are not liable for indirect damage or for the loss of work you have no copy of. None of this limits our liability for wilful misconduct or gross negligence, or the rights the law gives you as a consumer."] },
      { title: "12. Changes to the terms", blocks: ["We may update these terms. If the change is important and you have an account, we will tell you reasonably in advance by email or in the studio; if you do not accept it, you can ask us to close your account."] },
      { title: "13. Governing law", blocks: ["Spanish law applies. If you are a consumer, the courts of your place of residence are competent and you keep the protection of the mandatory rules of your country of residence. Otherwise, the courts the law designates."] },
    ],
  },
  notice: {
    title: "Legal notice",
    updated: UPDATED_EN,
    note: TRANSLATION,
    intro: "As required by Article 10 of Spanish Law 34/2002 on information society services and electronic commerce (LSSI-CE), these are the details of the owner of Ximply Design Studio.",
    sections: [
      { title: "1. Owner", blocks: [[...COMPANY_EN, "Corporate website: [ximplicity.es](https://ximplicity.es)."]] },
      { title: "2. Purpose", blocks: ["xds.ximplicity.es offers Ximply Design Studio, a drawing studio in the browser, as a preview. Its use with an account is governed by the [terms of use](/legal/terms)."] },
      { title: "3. Intellectual and industrial property", blocks: [
        "The software, design, texts, logos and own trademarks belong to Ximplicity or to Jorge Rodríguez Rengel. They are offered under the [limited use licence](https://github.com/Yoshikemolo/ximply-design-studio/blob/main/LICENSE); this is not open source software.",
        "Third-party components, typefaces and trademarks belong to their owners and keep their own licences, listed in the [third-party notices](/assets/THIRD_PARTY_NOTICES.txt). The drawings you create are yours.",
      ] },
      { title: "4. Liability and links", blocks: ["We try to keep the site working and its information correct, but cannot guarantee that it is free of errors or always available, without prejudice to any liability the law does not allow us to exclude. We do not control the third-party sites we link to. If you know of unlawful content, write to us and we will review it."] },
      { title: "5. Data protection", blocks: ["See the [privacy policy](/legal/privacy) and the [cookie policy](/legal/cookies)."] },
      { title: "6. Governing law", blocks: ["This notice is governed by Spanish law. Disputes are submitted to the courts that are competent under the law; if you are a consumer, those of your place of residence."] },
    ],
  },
};

export const LEGAL_TEXTS: Record<string, Record<LegalPage, ReadingDocument>> = { en: EN, es: ES };
