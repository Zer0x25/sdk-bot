// @ts-check
/**
 * 🎭 SIMULACIÓN HUMANA (funciones puras, sin I/O).
 *
 * Separadas de brainService para que las reglas de realismo (tamaño de
 * globos, tiempos de lectura/tecleo) sean testeables y reutilizables por
 * cualquier canal. Nada aquí toca red, reloj del sistema ni estado global:
 * entra texto, sale texto/tiempo determinista salvo el jitter aleatorio.
 *
 * Todos los parámetros son TUNABLES vía .env.tuning (ver gateway/tuning.js):
 *   GATEWAY_BUBBLE_MAX_CHARS, GATEWAY_READ_DELAY_MIN_MS/_MAX_MS,
 *   GATEWAY_TYPING_MS_PER_CHAR_MIN/_MAX, GATEWAY_TYPING_MIN_MS/_MAX_MS,
 *   GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS/_MAX_MS.
 */

const { getEffectiveSnapshot } = require('./configRegistry');

// Cada función toma su snapshot inmutable al iniciar el trabajo (una respuesta)
// y lo usa íntegramente durante ese trabajo. Un PATCH sin reinicio se aplica
// a la respuesta siguiente, sin valores cacheados al importar el módulo.

/**
 * 🧩 Dividir respuestas largas de la IA en globos de chat naturales (Multi-Bubble)
 * Divide párrafos largos por oraciones (. ! ?) si superan los ~220 caracteres.
 * Acepta cualquier entrada y la devuelve envuelta si no es texto utilizable.
 * @param {any} text
 * @returns {string[]}
 */
function splitIntoHumanBubbles(text) {
    const bubbleMaxChars = getEffectiveSnapshot().GATEWAY_BUBBLE_MAX_CHARS ?? 220;
    if (!text || typeof text !== 'string') return [text];
    const trimmed = text.trim();
    if (trimmed.length <= bubbleMaxChars) return [trimmed];

    // 1. Separar por párrafos / saltos de línea
    const rawBlocks = trimmed.split(/\n+/).map(b => b.trim()).filter(Boolean);
    let chunks = [];

    for (const block of rawBlocks) {
        if (block.length <= 250) {
            chunks.push(block);
        } else {
            // Si el bloque es muy largo (>250 chars) sin saltos de línea, dividir por oraciones (. ! ?)
            const sentences = block.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
            let currentChunk = '';

            for (const s of sentences) {
                if (!currentChunk) {
                    currentChunk = s;
                } else if ((currentChunk.length + s.length + 1) <= bubbleMaxChars) {
                    currentChunk += ' ' + s;
                } else {
                    chunks.push(currentChunk);
                    currentChunk = s;
                }
            }
            if (currentChunk) chunks.push(currentChunk);
        }
    }

    // 2. Reagrupar fragmentos manteniendo un tamaño cómodo por globo (~220 chars máx)
    const finalBubbles = [];
    let currentBubble = '';

    for (const chunk of chunks) {
        if (!currentBubble) {
            currentBubble = chunk;
        } else if ((currentBubble.length + chunk.length + 1) <= bubbleMaxChars) {
            currentBubble += ' ' + chunk;
        } else {
            finalBubbles.push(currentBubble);
            currentBubble = chunk;
        }
    }
    if (currentBubble) finalBubbles.push(currentBubble);

    return finalBubbles.length > 0 ? finalBubbles : [trimmed];
}

/**
 * 🧠 Calcular tiempo de lectura/pensamiento inicial antes de empezar a teclear.
 * @param {string} incomingText
 * @returns {number} ms (800..~3300)
 */
function calculateReadDelay(incomingText) {
    const snap = getEffectiveSnapshot();
    const readDelayMinMs = snap.GATEWAY_READ_DELAY_MIN_MS ?? 1000;
    const readDelayMaxMs = snap.GATEWAY_READ_DELAY_MAX_MS ?? 3000;
    const readDelayJitterMs = snap.GATEWAY_READ_DELAY_JITTER_MS ?? 600;
    const len = (incomingText || '').length;
    const baseReadMs = Math.min(Math.max(len * 15, readDelayMinMs), readDelayMaxMs);
    const readJitter = (Math.random() - 0.5) * readDelayJitterMs; // ±(JITTER/2) de varianza
    return Math.max(Math.round(baseReadMs + readJitter), readDelayMinMs);
}

/**
 * ⌨️ Calcular tiempo de tecleo ultra-realista con ruido estocástico (Jitter)
 * Basado en velocidad rápida de teclado móvil: ~7 a 10 caracteres por segundo (100ms a 135ms por carácter)
 * @param {string} bubbleText
 * @returns {number} ms (TYPING_MIN_MS..TYPING_MAX_MS)
 */
function calculateTypingDelay(bubbleText) {
    const snap = getEffectiveSnapshot();
    const typingMsPerCharMin = snap.GATEWAY_TYPING_MS_PER_CHAR_MIN ?? 100;
    const typingMsPerCharMax = snap.GATEWAY_TYPING_MS_PER_CHAR_MAX ?? 135;
    const typingMinMs = snap.GATEWAY_TYPING_MIN_MS ?? 1500;
    const typingMaxMs = snap.GATEWAY_TYPING_MAX_MS ?? 16000;
    const typingJitterMs = snap.GATEWAY_TYPING_JITTER_MS ?? 1000;
    const len = (bubbleText || '').length;
    const msPerChar = typingMsPerCharMin + Math.random() * (typingMsPerCharMax - typingMsPerCharMin);
    const baseTypingMs = len * msPerChar;
    const typingJitter = (Math.random() - 0.5) * typingJitterMs; // ±(JITTER/2) de ruido estocástico
    return Math.min(Math.max(Math.round(baseTypingMs + typingJitter), typingMinMs), typingMaxMs);
}

/**
 * ☕ Pausa humana entre globos consecutivos.
 * @returns {number} ms
 */
function calculatePauseBetweenBubbles() {
    const snap = getEffectiveSnapshot();
    const pauseMinMs = snap.GATEWAY_PAUSE_BETWEEN_BUBBLES_MIN_MS ?? 1000;
    const pauseMaxMs = snap.GATEWAY_PAUSE_BETWEEN_BUBBLES_MAX_MS ?? 2200;
    return pauseMinMs + Math.floor(Math.random() * (pauseMaxMs - pauseMinMs));
}

module.exports = {
    splitIntoHumanBubbles,
    calculateReadDelay,
    calculateTypingDelay,
    calculatePauseBetweenBubbles
};
