/**
 * Estandarización de mensajes recibidos de cualquier canal.
 */
class StandardMessage {
    /**
     * @param {Object} params
     * @param {string} params.channel - 'whatsapp', 'telegram', etc.
     * @param {string} params.remoteId - ID unificado (ej. 'whatsapp:569xxxxxxx', 'telegram:12345')
     * @param {string} params.rawId - ID original del canal subyacente (ej. '569xxxxxxx@s.whatsapp.net')
     * @param {string} params.text - Contenido de texto del mensaje
     * @param {string} [params.transcript] - Texto resultante de transcribir audio (STT local).
     *        Si viene de audio, `text` se rellena con esto para que el pipeline común
     *        (debounce/presencia/brain/humanSim) lo trate como texto normal.
     * @param {boolean} [params.isAudio] - true si el mensaje original fue audio/voice.
     * @param {{data:string, mime:string}|null} [params.audio] - Audio nativo en base64
     *        (data) y su mime. Solo se rellena cuando el modelo activo acepta audio
     *        nativo verificado; en ese caso el brain recibe el audio sin pasar por STT.
     * @param {Object} [params.metadata] - Metadatos adicionales opcionales
     * @param {string|null} [params.metadata.pushName] - Nombre público
     * @param {string|null} [params.metadata.savedName] - Nombre en agenda
     * @param {string|null} [params.metadata.phoneNumber] - Número de teléfono limpio
     * @param {string|null} [params.metadata.lid] - ID de plataforma secundario
     * @param {boolean} [params.metadata.isGroup] - Si viene de un grupo
     * @param {boolean} [params.metadata.isBusiness] - Si es cuenta business
     * @param {string} [params.metadata.country] - País detectado
     * @param {boolean} [params.metadata.isFromMe] - Si el mensaje fue enviado por el bot
     * @param {boolean} [params.metadata.isAdminChannel] - Si el chat corresponde al canal del admin
     * @param {any} params.raw - Objeto crudo del canal (solo para casos de escape / media no estandarizada)
     * @param {string|null} [params.archiveMessageId] - ID durable para replay de ingreso
     */
    constructor({ channel, remoteId, rawId, text, transcript, isAudio, audio = null, metadata = {}, raw, archiveMessageId = null }) {
        this.channel = channel;
        this.remoteId = remoteId;
        this.rawId = rawId;
        // Si venía de audio, text se rellena con la transcripción (ver adapters).
        this.text = text || '';
        this.transcript = transcript || '';
        this.isAudio = Boolean(isAudio);
        // Audio nativo (base64 + mime) cuando el modelo activo lo acepta verificado.
        this.audio = audio || null;
        this.metadata = metadata;
        this.raw = raw;
        // Durable archive identity used only for replayable customer ingress.
        this.archiveMessageId = archiveMessageId;
    }
}

module.exports = StandardMessage;
