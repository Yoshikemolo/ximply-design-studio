/**
 * Spanish of Generate 3D object from selection (SC-0174); the keys are the English texts, as in
 * i18n.ts. "The request was cancelled." and "Choose the AI provider that receives the request."
 * are already in i18n.ts, and "Unlock the 3D object on the page to change it." in i18n-3d.ts.
 */
export const ES_GENERATE_3D: Record<string, string> = {
  "Generate 3D object from selection": "Generar objeto 3D a partir de la selección",
  "Connect an AI provider in AI Tools first.": "Conecta antes un proveedor de IA en Herramientas de IA.",
  "Select the illustration to build in 3D.": "Selecciona la ilustración que quieres construir en 3D.",
  "The selection could not be captured.": "No se ha podido capturar la selección.",
  "The model answered with a 3D object that cannot be used.": "El modelo ha respondido con un objeto 3D que no se puede usar.",
  "The 3D object was added.": "Se ha añadido el objeto 3D.",
  "The 3D object was added; some parts could not be built and stay as empty pieces.": "Se ha añadido el objeto 3D; algunas piezas no se pudieron construir y quedan como piezas vacías.",
  "The 3D object was added; steps of its parts that could not be built are switched off in their lists.": "Se ha añadido el objeto 3D; los pasos de sus piezas que no se pudieron construir quedan desactivados en sus listas.",
  "The 3D object was added, but its sides could not be drawn, so it was built from the picture alone.": "Se ha añadido el objeto 3D, pero no se pudieron dibujar sus lados y se ha construido solo a partir de la imagen.",
  "The 3D object was added without its last correction, which could not be made.": "Se ha añadido el objeto 3D sin su última corrección, que no se pudo hacer.",
  "This change does not fit in the 3D object.": "Este cambio no cabe en el objeto 3D.",
  "Building the 3D object…": "Construyendo el objeto 3D…",
  "Drawing the object from its sides…": "Dibujando el objeto por todos sus lados…",
  "Modelling the object…": "Modelando el objeto…",
  "Comparing the result with the reference and correcting it…": "Comparando el resultado con la referencia y corrigiéndolo…",
  "The model decides from the picture how to build each part: soft bodies sculpted as one mesh, hard parts with their edges, and the picture laid on them as textures.": "El modelo decide a partir de la imagen cómo construir cada parte: cuerpos blandos esculpidos en una sola malla, piezas duras con sus aristas, y la imagen proyectada sobre ellas como textura.",
  "One request to your provider: the object is built at once from the picture.": "Una petición a tu proveedor: el objeto se construye directamente a partir de la imagen.",
  "Up to 9 requests to your provider: it studies the picture, draws its relief, the object from its side and its back and up to 2 parts that are not clear in it, builds it, and compares it with the picture and corrects it up to 2 times.": "Hasta 9 peticiones a tu proveedor: estudia la imagen, dibuja su relieve, el objeto de lado y por detrás y hasta 2 partes que en ella no se entienden bien, lo construye, y lo compara con la imagen y lo corrige hasta 2 veces.",
  "Up to 17 requests to your provider: it studies the picture, draws its relief and its depth, the object from its side, its back, above and its front, up to 4 parts that are not clear in it, and its finest part from close, builds it, and compares it with the picture and corrects it up to 4 times. It can take many minutes.": "Hasta 17 peticiones a tu proveedor: estudia la imagen, dibuja su relieve y su profundidad, el objeto de lado, por detrás, desde arriba y de frente, hasta 4 partes que en ella no se entienden bien, y su parte más fina de cerca, lo construye, y lo compara con la imagen y lo corrige hasta 4 veces. Puede tardar bastantes minutos.",
  "Up to 4 requests to your provider: it studies the picture, builds the object, and compares it with the picture and corrects it up to 2 times. It draws no pictures, so the sides that are not seen have plain tones.": "Hasta 4 peticiones a tu proveedor: estudia la imagen, construye el objeto, y lo compara con la imagen y lo corrige hasta 2 veces. No dibuja imágenes, así que los lados que no se ven llevan tonos lisos.",
  "Up to 6 requests to your provider: it studies the picture, builds the object, and compares it with the picture and corrects it up to 4 times. It draws no pictures, so the sides that are not seen have plain tones.": "Hasta 6 peticiones a tu proveedor: estudia la imagen, construye el objeto, y lo compara con la imagen y lo corrige hasta 4 veces. No dibuja imágenes, así que los lados que no se ven llevan tonos lisos.",
  "Studying the picture…": "Estudiando la imagen…",
  "Drawing the parts that are not clear in the picture…": "Dibujando las partes que no se entienden bien en la imagen…",
  "References drawn by the model": "Referencias dibujadas por el modelo",
  "Side view": "Vista lateral",
  "Normals of the picture": "Relieve de la imagen (normales)",
  "Depth of the picture": "Profundidad de la imagen",
  "Drawing its finest part from close…": "Dibujando de cerca su parte más fina…",
  // Refusals of the API service, shown as it words them.
  "The model did not describe the picture": "El modelo no describió la imagen",
  "The 3D object the model answered with is too large": "El objeto 3D con el que ha respondido el modelo es demasiado grande",
  "The model did not answer with a 3D object": "El modelo no ha respondido con un objeto 3D",
  "The 3D object the model answered with is not valid JSON": "El objeto 3D con el que ha respondido el modelo no es un JSON válido",
  "The 3D object the model answered with does not follow the format": "El objeto 3D con el que ha respondido el modelo no sigue el formato",
  "Sends the selected illustration to your AI provider, which builds it as 3D pieces.": "Envía la ilustración seleccionada a tu proveedor de IA, que la construye como piezas 3D.",
};
