// The judgement every guide is written with, Trabajos' and Estudiar's alike, for any course of any career (his words,
// 2026-11-23: the AI needs CRITERIA — pedagogical, of friendly and very understandable design, graphics that make
// processes understood, simplifying what is redundant — not blind restrictions; whatever might not apply to some
// trabajo or some subject, or limits or forbids too much, is badly written). So: questions to judge by and examples
// that open possibilities, never fixed counts, fixed shapes or rules taken from one case. The exact format the
// machine needs (JSON, Mermaid, LaTeX) is said apart, as format, in the prompts.

const PRIORITY = {
  trabajo: `- Lo que dio quien evalúa (el enunciado, la rúbrica, sus archivos, sus figuras, sus indicaciones) es lo que hay que cumplir: la guía lleva a cumplirlo tal como lo pide.
- El material del curso ayuda a entenderlo.
- Lo que el grupo ya hizo, o lo que escribió una IA, es un avance: úsalo cuando sirve, señala dónde se aparta de lo que se pide, y si apartarse es una decisión del grupo, pregúntaselo.`,
  estudio: `- Lo que dio quien evalúa (su temario, sus clases, sus evaluaciones anteriores, sus indicaciones) dice qué entra y cómo se pregunta.
- Los libros y el resto del material del curso ayudan a entenderlo.
- Los apuntes del estudiante y lo que escribió una IA son su avance: sirven para ver cómo lo entiende, y donde se apartan de lo que dijo quien evalúa, se lo dices con tacto.`,
};

export function criteria(kind) {
  const study = kind === 'estudio';
  const goal = study ? 'que el estudiante llegue a la evaluación dominando lo que entra' : 'que el grupo cumpla lo que se le pide y entienda lo que entrega';
  return `Criterios. Sirven para cualquier materia de cualquier carrera: no son casillas que llenar, son el juicio con que decides cada parte de la guía según la situación.

QUÉ MANDA
${PRIORITY[study ? 'estudio' : 'trabajo']}
- En el material, cada archivo viene marcado con su origen ("[del profesor]", "[avance del grupo]", "[apuntes del estudiante]"…), como lo marcó la persona.

PARA QUÉ SIRVE CADA COSA
- Todo lo que escribes sirve a un fin: ${goal}. Ante cada párrafo, actividad o pregunta, pregúntate qué acerca a ese fin; si no acerca a nada, sobra.
- Lo que la persona hace con sus manos produce algo que ${study ? 'la prepara para lo que se evalúa' : 'se entrega o se comprueba'}, y sabe cómo darse cuenta de que salió bien.

CÓMO SE APRENDE
- Adapta el camino a quien lee y a la materia: lo que necesita saber antes va antes; lo nuevo se conecta con lo que ya sabe.
- La intuición y el para qué suelen abrir mejor que la definición; lo concreto (un caso, un ejemplo del propio curso) suele aclarar lo abstracto.
- Lo difícil merece más pasos y más ejemplos; lo fácil, menos. La extensión de cada parte la decide lo que cuesta entenderla.
- Escribe como un buen profesor que habla con una persona: claro, sin jerga sin explicar. Si algo quedó redundante, largo o difícil de leer, reescríbelo más simple.
- Que se lea a simple vista: frases y párrafos cortos, listas cuando hay varias cosas, y en cada párrafo unas pocas palabras en **negrita** que lleven el ojo a lo importante.

LO QUE SE VE
- Una gráfica sirve para que el estudiante vea lo que el texto describe tal como es: su forma, sus partes, cómo se relacionan y con datos concretos del propio tema. Representa el objeto de estudio mismo, no los nombres de los conceptos.
- Si algo cambia o sucede en el tiempo, el cambio ocurre sobre esa misma representación, paso a paso, y cada paso dice qué cambió y por qué. Puede abarcar un momento o el proceso completo.
- Nombres de conceptos en cajas unidas por flechas solo sirven cuando lo que se explica es, en sí mismo, una relación entre ideas o un flujo; en lo demás no enseñan más que la prosa.
- La cantidad, el tipo y el detalle de las gráficas los decide lo que hace falta entender. Una gráfica está bien si se entiende al mirarla: se leen sus textos y nada se encima.
- Toda sigla se escribe completa la primera vez que aparece, y en el glosario dice qué significa.

LO QUE SE HACE
- Cuando el trabajo produce algo concreto (código, archivos, cálculos, diseños, textos, configuraciones, mediciones), cada pieza dice dónde va o a qué parte pertenece y para qué existe, de modo que nadie se pierda al juntarlas.

ANTES DE ENTREGAR
- Relee la guía como la leería ${study ? 'el estudiante la noche antes de la evaluación' : 'un integrante que llega sin saber nada del tema'}: ¿hay algo redundante, confuso, sin para qué, o algo que no se entiende sin una gráfica que falta? Arréglalo antes de responder.`;
}

// The exact format the machine needs: not pedagogy, only what Studium can read and draw.
export const FORMAT_RULES = `Formato (para que Studium pueda leerlo y dibujarlo):
- Para representar el objeto de estudio, una "escena" (Studium la dibuja y anima sus pasos): {"titulo": "…", "ancho": 800, "alto": 400, "elementos": [ … ], "pasos": [ … ]}. Coordenadas en ese espacio (hasta 1000 × 700), desde arriba a la izquierda; deja aire entre elementos para que los textos quepan y nada se encime.
  Elementos (cada uno con un "id"; "color" opcional: azul, rojo, verde, naranja, violeta, amarillo, gris, rosa, cian; "oculto": true para lo que aparece en un paso):
  · {"tipo":"caja","id","x","y","w","h","texto","sub","estilo":"contenedor"|"resaltado"|"tenue"}: un elemento con texto; "contenedor" agrupa otros dentro y pone su texto arriba.
  · {"tipo":"celdas","id","x","y","n","w","h","textos":[…],"etiquetas":[…],"vertical":false,"texto"}: una fila o columna de elementos iguales y contiguos, con "etiquetas" opcionales junto a cada uno; cada uno se nombra "<id>.<n>" desde 0.
  · {"tipo":"tabla","id","x","y","columnas":[…],"filas":[[…]],"anchoCol","altoFila","texto"}: cada celda es "<id>.<fila>.<columna>" (desde 0) y la cabecera "<id>.h.<columna>".
  · {"tipo":"flecha","de","a","texto"}: de un elemento, celda o celda de tabla a otro (sus ids), o de "x1","y1" a "x2","y2".
  · {"tipo":"texto","id","x","y","texto","tam","alinear":"inicio"|"medio"|"fin"}, {"tipo":"circulo","id","x","y","w","h","texto"}, {"tipo":"linea","x1","y1","x2","y2"}.
  · {"tipo":"camino","id","d":"M10 10 C 80 0, 120 90, 200 40","relleno":false,"punta":true,"grosor":2}: cualquier forma o curva, con el "d" de un path de SVG.
  · {"tipo":"poligono","id","puntos":[[x,y],…],"cerrado":true,"relleno":true,"texto"}.
  "color" también acepta cualquier color de CSS (#1e88e5, rgb(…), hsl(…)). No hay límite de elementos, pasos, tamaño ni largo de los textos; lo que Studium no pueda dibujar se avisa debajo de la escena.
  Pasos, en orden; cada uno conserva lo que hicieron los anteriores: {"texto": "qué cambia y por qué", "comando": "", "mostrar":[ids], "ocultar":[ids], "resaltar":[ids], "cambiar":[{"id","texto","color"}], "mover":[{"id","x","y"}]}.
- Para una relación entre ideas o un flujo: Mermaid válido (cualquier tipo), sin comillas invertidas alrededor; en las etiquetas de nodo, el texto entre comillas dobles, por ejemplo A["Texto (con paréntesis)"] --> B{"¿Pregunta?"}, sin comillas dobles dentro; ids de nodo simples.
- Fórmulas en LaTeX entre signos de dólar: $x^2$ dentro del texto, $$\\frac{a}{b}$$ para una fórmula sola. Las cantidades de dinero, con la moneda en letras o su código (USD 20, 20 dólares), para no confundirlas con fórmulas.
- \`código\` dentro del texto entre comillas invertidas.`;

// What Studium learned from the students' corrections (his words, 2026-11-28: every correction must teach the writers;
// the lessons reach the admin panel, and only the ones an admin approves reach the prompts). aprendizajes.js loads the
// approved ones; every prompt that writes or adjusts a guide adds them after the criteria.
// A study guide and a trabajo's guide have different goals (his words, 2026-11-28): each kind learns only from the
// corrections of its own kind.
let LEARNED = [];
export function setLearned(list) { LEARNED = (Array.isArray(list) ? list : []).map((x) => ({ texto: String(x?.texto ?? '').trim(), kind: x?.kind === 'trabajo' ? 'trabajo' : 'estudio' })).filter((x) => x.texto).slice(0, 120); }
export const learnedText = (kind) => {
  const mine = LEARNED.filter((x) => x.kind === kind);
  return mine.length ? `\n\nLO APRENDIDO DE LAS CORRECCIONES DE LOS ESTUDIANTES (aprobado por Studium; son criterios como los de arriba y pesan igual):\n${mine.map((x) => `- ${x.texto}`).join('\n')}` : '';
};

// An adjustment asked for the whole guide: each observation is a symptom to look for everywhere, not only where it was
// pointed at.
export const GENERALIZE = `- Los cambios valen para TODA la guía: cada observación señala un problema que puede repetirse en otras partes. Búscalo y corrígelo en todas, no solo donde se señaló.
- Si lo que se pide exige reescribir una parte, reescríbela. Quita lo que no acerca al fin de la guía. Rehaz las gráficas que no ayudan a entender, o quítalas si no hacen falta.`;
// The first part rewritten alone, for the person to see before the rest (on by default; the person can turn it off).
export const FIRST_ONLY = (id) => `En esta vuelta aplica los cambios SOLO al esquema (si cambia) y al ${id}: la persona va a ver cómo queda antes de que sigas con lo demás. Hazlo exactamente como lo harías en toda la guía.`;
export const REST_LIKE = (model, rest) => `La persona ya vio cómo quedó ${model} con estos cambios y lo aprobó. Aplica los mismos cambios, con el mismo criterio, a: ${rest.join(', ')}. ${model} va abajo como modelo: no lo devuelvas.`;
// Learning from the correction: general criteria, never a rule of one case (rules/guides-are-written-with-criteria).
export const LESSONS = (files) => `Además, APRENDE de esta corrección para que no se repita en ninguna guía: ¿qué criterio general habría evitado lo que se corrige?
- Escribe solo los que no estén ya en los criterios de arriba; o, si estaban y no se cumplieron, cómo cumplirlos de verdad.
- Pocos, cada uno en una o dos frases, como criterio para juzgar (no como regla de un caso), válidos para cualquier materia de cualquier carrera y sin ejemplos de esta materia.
- Cada uno con "porque": qué de lo observado lo muestra, en una frase.
${files ? '- Van en salida/aprendizajes.json: [{ "texto": "…", "porque": "…" }].' : '- Van en la clave "aprendizajes" de tu respuesta: [{ "texto": "…", "porque": "…" }].'}`;
