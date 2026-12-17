// Generated from openapi.json + schema.json. Run npm run contracts:generate.
export interface paths {
    "/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAccounts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/audio-capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Capacidad de audio nativo por proveedor y modelo, confirmada por un probe real. Ausente = no probado (se asume solo texto). */
        get: operations["getAiAudioCapabilities"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAiAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Proveedores saneados, cascada y version; nunca claves. */
        get: operations["getAiConfig"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/provider-test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Prueba un proveedor guardado o un borrador. El modo models pagina el catálogo sin ejecutar generación; los datos de página se envían en el cuerpo. */
        post: operations["testAiProvider"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["createAiProvider"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/providers/{providerId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteAiProvider"];
        options?: never;
        head?: never;
        patch: operations["updateAiProvider"];
        trace?: never;
    };
    "/ai/providers/{providerId}/audio-probe": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Envía un clip de audio de referencia nativo al modelo y comprueba que acepta audio y devuelve texto. Persiste el resultado por proveedor+modelo. */
        post: operations["probeAiProviderAudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/providers/{providerId}/models": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        get: operations["listAiProviderModels"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/providers/{providerId}/models/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["refreshAiProviderModels"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/ai/routing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put: operations["setAiRouting"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/attachments/{attachmentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Descarga de bytes solo tras verificar conversations:read y acceso a la conversación asociada. Los archivos caducan 90 días después de la captura durable. */
        get: operations["downloadAttachment"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Tunables con valor efectivo, origen, restartRequired y versión; requiere admin:write. */
        get: operations["getConfig"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Cambia claves en runtime con expectedVersion; sin secretos ni escritura de .env. */
        patch: operations["patchConfig"];
        trace?: never;
    };
    "/config/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Historial de cambios de configuración; requiere admin:write. */
        get: operations["getConfigAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/contacts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listContactDirectory"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/contacts/{contactId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateContactDirectory"];
        trace?: never;
    };
    "/conversations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listConversations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getConversation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateConversation"];
        trace?: never;
    };
    "/conversations/{conversationId}/assistance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Genera puntos de resumen y un borrador con referencias validadas al contexto confirmado. Requiere admin:write y conversations:read. No escribe en el historial ni envía al canal. */
        post: operations["prepareConversationAssistance"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listMessages"];
        put?: never;
        post: operations["sendMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/outbound-intents/{intentId}/reconcile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Registra una decisión auditada sin volver a enviar. accepted exige ID remoto y materializa la salida antes de avanzar entradas atendidas; rejected requiere nota y habilita una revisión posterior de pendientes. Requiere messages:send. */
        post: operations["reconcileOutboundIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/outbound-reconciliations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lista solo salidas inciertas de IA/operador de esta conversación. Requiere conversations:read; no expone payloads del proveedor ni claves de idempotencia. */
        get: operations["listOutboundReconciliations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/pending-resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listPendingResumeMessages"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["markRead"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/release": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["releaseControl"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["searchConversationMessages"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/conversations/{conversationId}/takeover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["takeControl"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description SSE autenticado y durable. Sin Last-Event-ID emite un checkpoint id-only del watermark actual; el cliente carga un snapshot después de abrir el stream. Cada reconexión con Last-Event-ID reproduce eventos retenidos después del cursor. Si cambia epoch o hay un hueco por retención, emite resync.required en el watermark actual. Los eventos se publican tras commit, cada data es JSON Event validado y no contiene cuerpos. El stream termina al expirar el grant firmado para volver a validar permisos. */
        get: operations["subscribeEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/operations/{operationId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getOperation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/analytics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Analítica avanzada de la guardia por periodo, día, perfil y categoría; requiere admin:write. */
        get: operations["getPersonaAnalytics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Historial de cambios de la política de persona; requiere admin:write. */
        get: operations["getPersonaPolicyAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/contact-overrides": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lista overrides por contacto con la versión del documento y si están habilitados; requiere admin:write. */
        get: operations["listPersonaContactOverrides"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/contact-overrides/{contactId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                contactId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        get?: never;
        /** @description Crea o actualiza el override de un contacto; requiere admin:write. */
        put: operations["putPersonaContactOverride"];
        post?: never;
        /** @description Elimina el override de un contacto con versión esperada; requiere admin:write. */
        delete: operations["deletePersonaContactOverride"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/contact-overrides/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Historial auditado de altas, cambios y bajas de overrides por contacto; requiere admin:write. */
        get: operations["listPersonaContactOverrideAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/curation/run": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Ejecuta o simula (dry-run) la curación determinista de memoria; requiere admin:write y curación activada. */
        post: operations["runPersonaCuration"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/curation/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Historial auditado de ejecuciones de curación; requiere admin:write. */
        get: operations["listPersonaCurationRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/guard/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Eventos auditados de la guardia paginados, sin texto completo; requiere admin:write. */
        get: operations["listPersonaGuardEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/guard/events/{eventId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                eventId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Marca o desmarca un evento como falso positivo reportado; no cambia la política; requiere admin:write. */
        patch: operations["updatePersonaGuardEvent"];
        trace?: never;
    };
    "/persona/guard/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Evalúa un texto con el motor de guardia sin enviar mensajes ni registrar eventos; requiere admin:write. */
        post: operations["testPersonaGuard"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Política runtime de persona con valores efectivos, origen y versión; requiere admin:write. */
        get: operations["getPersonaPolicy"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Actualiza activadores, modo, límites y guardia en runtime con expectedVersion y validación atómica. */
        patch: operations["patchPersonaPolicy"];
        trace?: never;
    };
    "/persona/presets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Presets de persona con valores propuestos; requiere admin:write. */
        get: operations["getPersonaPresets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/profiles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lista perfiles SOUL con su sidecar de persona, versión, historial y error de validación; requiere admin:write. */
        get: operations["listPersonaProfiles"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/profiles/{profileKey}/sidecar": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                profileKey: string;
            };
            cookie?: never;
        };
        get?: never;
        /** @description Valida y guarda atómicamente el sidecar de persona de un perfil con versión esperada; requiere admin:write. */
        put: operations["putPersonaProfileSidecar"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/profiles/{profileKey}/sidecar/rollback": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                profileKey: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Restaura la versión anterior válida del sidecar de un perfil; requiere admin:write. */
        post: operations["rollbackPersonaProfileSidecar"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Métricas agregadas de la guardia y falsos positivos reportados; requiere admin:write. */
        get: operations["getPersonaStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/wiki/general": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Wiki general aprobada e histórica de una cuenta; requiere admin:write. */
        get: operations["listPersonaWikiFacts"];
        put?: never;
        /** @description Crea o reemplaza (con supersedeFactId explícito) un hecho general manual; requiere admin:write. */
        post: operations["createPersonaWikiFact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/wiki/general/{factId}/retract": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                factId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Retracta un hecho general activo sin borrarlo del historial; requiere admin:write. */
        post: operations["retractPersonaWikiFact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/wiki/general/proposals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Propuestas de wiki general en revisión o historial; requiere admin:write. */
        get: operations["listPersonaWikiProposals"];
        put?: never;
        /** @description Registra una propuesta pendiente de revisión; nunca la publica ni inyecta; requiere admin:write. */
        post: operations["createPersonaWikiProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/wiki/general/proposals/{proposalId}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposalId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Aprueba una propuesta con confirmación explícita de saneamiento y auditoría; requiere admin:write. */
        post: operations["approvePersonaWikiProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/persona/wiki/general/proposals/{proposalId}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposalId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Rechaza una propuesta pendiente sin publicarla; requiere admin:write. */
        post: operations["rejectPersonaWikiProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/profiles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAutomationProfiles"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/profiles/inheritance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Página de conversaciones con override de perfil o herencia del perfil global. */
        get: operations["listProfileInheritance"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Métricas de entradas y salidas archivadas en el intervalo UTC [from,to); solo se cuentan salidas aceptadas. */
        get: operations["getSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** @enum {string} */
        AccessPolicy: "allowed" | "ignored" | "neutral";
        Account: {
            capabilities: components["schemas"]["ChannelCapabilities"];
            channel: components["schemas"]["Channel"];
            /** Format: unicode-text */
            displayName: string;
            id: components["schemas"]["Id"];
            status: components["schemas"]["AccountStatus"];
        };
        AccountsResponse: {
            items: components["schemas"]["Account"][];
        };
        /** @enum {string} */
        AccountStatus: "connected" | "disconnected" | "connecting" | "requires_auth" | "error";
        Actor: {
            capabilities: components["schemas"]["Capability"][];
            /** Format: unicode-text */
            displayName: string;
            id: components["schemas"]["Id"];
        };
        AIAudioCapabilitiesResponse: {
            items: components["schemas"]["AIAudioCapability"][];
        };
        AIAudioCapability: {
            checkedAt: string | null;
            code: string | null;
            modelId: string;
            providerId: string;
            status: components["schemas"]["AIAudioCapabilityStatus"];
        };
        /** @enum {string} */
        AIAudioCapabilityStatus: "unproven" | "verified" | "unsupported" | "error";
        AIAudioProbeRequest: {
            modelId: string;
        };
        AIAudioProbeResult: {
            /** Format: date-time */
            checkedAt: string;
            code: string | null;
            modelId: string;
            providerId: string;
            status: components["schemas"]["AIAudioCapabilityStatus"];
        };
        AIAuditEntry: {
            action: string;
            actor: string;
            fields: string[];
            providerId: string | null;
            requestId: string;
            /** Format: date-time */
            timestamp: string;
            version: number;
        };
        AIAuditResponse: {
            items: components["schemas"]["AIAuditEntry"][];
        };
        AIConfigResponse: {
            cascade: components["schemas"]["AIRoutingEntry"][];
            configVersion: number;
            deadlineMs: number;
            providers: components["schemas"]["AIProvider"][];
            schemaVersion: number;
            /** @constant */
            source: "runtime";
        };
        AIModelsResponse: {
            available: boolean;
            cached: boolean;
            /** Format: date-time */
            cachedAt: string;
            code?: string | null;
            items: string[];
            nextOffset: number | null;
            offset: number;
            total: number;
        };
        AIModelVerification: {
            code: string | null;
            lastTest: string | null;
            modelId: string;
            state: components["schemas"]["AIModelVerificationState"];
        };
        /** @enum {string} */
        AIModelVerificationState: "configured" | "discovered" | "tested" | "failed";
        AIProvider: {
            allowPrivateNetwork: boolean;
            /** @enum {string} */
            auth: "none" | "bearer";
            baseUrl?: string | null;
            enabled: boolean;
            id: string;
            kind: components["schemas"]["AIProviderKind"];
            modelIds: string[];
            models: components["schemas"]["AIModelVerification"][];
            name: string;
            secretConfigured: boolean;
            /** @enum {string} */
            secretSource: "runtime" | "none";
            /** @enum {string} */
            source: "runtime" | "none";
            timeoutMs: number;
        };
        AIProviderInput: {
            allowPrivateNetwork?: boolean;
            /** @enum {string} */
            auth?: "none" | "bearer";
            baseUrl?: string | null;
            enabled?: boolean;
            id?: string;
            kind: components["schemas"]["AIProviderKind"];
            modelIds: string[];
            name: string;
            secret?: components["schemas"]["AISecret"];
            timeoutMs?: number;
        };
        /** @enum {string} */
        AIProviderKind: "groq" | "openrouter" | "gemini" | "openai" | "anthropic" | "openai_compatible";
        AIProviderTestProviderInput: {
            allowPrivateNetwork?: boolean;
            /** @enum {string} */
            auth?: "none" | "bearer";
            baseUrl?: string | null;
            enabled?: boolean;
            id?: string;
            kind: components["schemas"]["AIProviderKind"];
            modelIds?: string[];
            name: string;
            secret?: components["schemas"]["AISecret"];
            timeoutMs?: number;
        };
        AIProviderTestRequest: {
            limit?: number;
            /** @enum {string} */
            mode: "models" | "generation";
            offset?: number;
            provider?: components["schemas"]["AIProviderTestProviderInput"];
            providerId?: string;
            query?: string;
        };
        AIProviderTestResult: {
            available?: boolean;
            cached?: boolean;
            code?: string | null;
            message?: string;
            models?: string[];
            nextOffset?: number | null;
            offset?: number;
            ok: boolean;
            text?: string;
            total?: number;
        };
        AIProviderWriteRequest: {
            expectedVersion?: number;
            provider: components["schemas"]["AIProviderInput"];
        };
        AIRoutingEntry: {
            modelId: string;
            providerId: string;
        };
        AIRoutingRequest: {
            cascade: components["schemas"]["AIRoutingEntry"][];
            expectedVersion: number;
        };
        AISecret: {
            /** @enum {string} */
            action: "set" | "clear";
            value?: string;
        };
        /** @description Auditoría sin texto de consulta ni contenido de mensajes; retención de 180 días. */
        AssistantToolAuditRecord: {
            actorId: components["schemas"]["Id"];
            attemptCount: number;
            conversationId: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            /** @constant */
            effect: "read";
            invocationKey: string;
            requestFingerprint: string;
            resultFingerprint: string | null;
            /** @enum {string} */
            status: "completed" | "failed" | "denied";
            /** @constant */
            toolName: "conversation.search_messages";
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Solicitud tipada de lectura; el Gateway valida permisos y ejecuta el caso de uso. */
        AssistantToolRequest: {
            /** @constant */
            effect: "read";
            input: components["schemas"]["ConversationSearchToolInput"];
            /** @constant */
            kind: "tool_request";
            /** @constant */
            toolName: "conversation.search_messages";
        };
        /** @enum {string} */
        AutomationMode: "ai" | "human" | "off";
        AutomationProfile: {
            /** Format: unicode-text */
            description?: string;
            key: string;
            /** Format: unicode-text */
            name: string;
            /** @enum {string} */
            usage?: "global" | "override" | "unused";
        };
        AutomationProfilesResponse: {
            items: components["schemas"]["AutomationProfile"][];
        };
        /** @enum {string} */
        Capability: "conversations:read" | "messages:send" | "control:write" | "control:override" | "conversations:write" | "admin:write";
        /** @enum {string} */
        Channel: "whatsapp" | "telegram";
        ChannelCapabilities: {
            attachments: boolean;
            deliveryReceipt: boolean;
            edit: boolean;
            historySync: boolean;
            readReceipt: boolean;
            reply: boolean;
        };
        ConfigAuditEntry: {
            action: string;
            actorId: string;
            key: string;
            newValue: components["schemas"]["ConfigValue"];
            oldValue: components["schemas"]["ConfigValue"];
            requestId: string;
            /** Format: date-time */
            timestamp: string;
        };
        ConfigAuditResponse: {
            items: components["schemas"]["ConfigAuditEntry"][];
        };
        ConfigItem: {
            atMostKey?: string;
            defaultValue?: components["schemas"]["ConfigValue"];
            description?: string;
            enum?: string[];
            /** @enum {unknown} */
            group?: "conversation" | "presence" | "operation" | "audio" | "advanced" | "other";
            hint?: string;
            integer?: boolean;
            key: string;
            /** @enum {unknown} */
            kind?: "duration" | "percent" | "integer" | "bytes" | "boolean" | "enum" | "text" | "ms_per_char" | "seconds";
            label?: string;
            max?: number;
            min?: number;
            options?: {
                label: string;
                value: string;
            }[];
            pendingRestart?: boolean;
            restartRequired: boolean;
            source: components["schemas"]["ConfigSource"];
            unit?: string;
            value: components["schemas"]["ConfigValue"];
        };
        ConfigPatchRequest: {
            expectedVersion: number;
            resetKeys?: string[];
            updates?: {
                key: string;
                value: components["schemas"]["ConfigValue"];
            }[];
        } | {
            updates: unknown[];
        } | {
            resetKeys: unknown[];
        };
        ConfigResponse: {
            configVersion: number;
            envOverrides?: {
                key: string;
                source?: components["schemas"]["ConfigSource"];
                value: components["schemas"]["ConfigValue"];
            }[];
            items: components["schemas"]["ConfigItem"][];
        };
        /** @enum {string} */
        ConfigSource: "env" | "runtime" | "tuning" | "default";
        ConfigValue: number | boolean | string;
        Contact: {
            displayName: string | null;
            id: components["schemas"]["Id"];
            identities: components["schemas"]["Identity"][];
        };
        ContactDirectoryItem: {
            /** @description Control SQLite si hay conversación vinculada; estado de agenda en caso contrario. */
            accessPolicy: components["schemas"]["AccessPolicy"];
            /** @description Teléfono de agenda en dígitos, visible solo si es único en la agenda; null en caso contrario. */
            contactPhone: string | null;
            /** @description Conversación archivada vinculada por identidad exacta única; null si el contacto aún no ha escrito o hay conflicto. */
            conversationId: components["schemas"]["Id"] | null;
            displayName: string | null;
            /** @description UUID de la conversación archivada si existe; UUIDv5 determinista de la fila de agenda si no. Nunca la clave interna ni un JID. */
            id: components["schemas"]["Id"];
            /** @description Solo se incluye cuando falta un nombre y existe un teléfono o LID único y validado en la agenda. */
            identityFallback: components["schemas"]["ConversationIdentityFallback"] | null;
            profileKey: string | null;
            requiresReview: boolean;
        };
        ContactDirectoryQuery: {
            accessPolicy?: components["schemas"]["AccessPolicy"];
            cursor?: components["schemas"]["PageCursor"];
            limit?: components["schemas"]["PageLimit"];
            /** Format: unicode-text */
            search?: string;
            soloSinConversacion?: boolean;
        };
        ContactDirectoryResponse: {
            items: components["schemas"]["ContactDirectoryItem"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
            snapshot: components["schemas"]["EventCursor"];
        };
        Conversation: {
            accountId: components["schemas"]["Id"];
            aggregateVersion: components["schemas"]["Version"];
            canonicalIdentityId: components["schemas"]["Id"];
            contactId: components["schemas"]["Id"];
            /** @description Teléfono WhatsApp exacto en dígitos aunque exista displayName; null si no es único, hay revisión/conflicto o no es WhatsApp. */
            contactPhone?: string | null;
            control: components["schemas"]["ConversationControl"];
            displayName?: string | null;
            historyCoverage: components["schemas"]["HistoryCoverage"];
            id: components["schemas"]["Id"];
            /** @description Solo se incluye cuando falta un nombre y existe una referencia WhatsApp exacta, única y validada. */
            identityFallback?: components["schemas"]["ConversationIdentityFallback"] | null;
            lastActivityAt: components["schemas"]["Timestamp"] | null;
            requiresReview: boolean;
            unreadCount: number;
        };
        ConversationAssistancePoint: {
            references: components["schemas"]["ConversationAssistanceReference"][];
            /** Format: unicode-text */
            text: string;
        };
        ConversationAssistanceReference: {
            /** @enum {string} */
            authorKind: "customer" | "ai" | "operator" | "external_self" | "system" | "unknown";
            messageId: components["schemas"]["Id"];
            occurredAt: components["schemas"]["Timestamp"];
        };
        /** @description Genera ayuda sobre el contexto confirmado y la época/secuencia que ve el operador. */
        ConversationAssistanceRequest: {
            expectedContextVersion: components["schemas"]["Version"];
            expectedSnapshot: components["schemas"]["EventCursor"];
        };
        ConversationAssistanceResponse: {
            contextVersion: components["schemas"]["Version"];
            conversationId: components["schemas"]["Id"];
            /** Format: unicode-text */
            draft: string;
            draftReferences: components["schemas"]["ConversationAssistanceReference"][];
            snapshot: components["schemas"]["EventCursor"];
            summaryPoints: components["schemas"]["ConversationAssistancePoint"][];
            throughMessageId: components["schemas"]["Id"];
        };
        /** @description Forma de proyección; elegibilidad/cancelación/barrera se verifican en servicio de dominio F5. */
        ConversationControl: {
            accessPolicy: components["schemas"]["AccessPolicy"];
            automationMode: components["schemas"]["AutomationMode"];
            contextVersion: components["schemas"]["Version"];
            controlVersion: components["schemas"]["Version"];
            handoffReason: ("operator" | "customer_request" | "external_self" | "legacy_import" | "identity_conflict") | null;
            lifecycle: components["schemas"]["Lifecycle"];
            ownerId: components["schemas"]["Id"] | null;
            profileKey: string | null;
            requiresReview: boolean;
            reviewReasons: ("invalid_legacy_state" | "invalid_profile_key" | "profile_inventory_unavailable" | "profile_missing")[];
            /** @enum {string} */
            status: "confirmed" | "taking_control";
            takenAt: components["schemas"]["Timestamp"] | null;
        };
        /** @description Referencia de presentación para una conversación WhatsApp sin nombre; solo dígitos, sin JID ni sufijo del proveedor. */
        ConversationIdentityFallback: {
            /** @constant */
            kind: "phone";
            value: string;
        } | {
            /** @constant */
            kind: "lid";
            value: string;
        };
        ConversationResponse: {
            channelCapabilities: components["schemas"]["ChannelCapabilities"];
            conversation: components["schemas"]["Conversation"];
            snapshot: components["schemas"]["EventCursor"];
        };
        ConversationSearchToolHit: {
            /** @enum {string} */
            authorKind: "customer" | "ai" | "operator";
            messageId: components["schemas"]["Id"];
            occurredAt: components["schemas"]["Timestamp"];
            /** Format: unicode-text */
            snippet: string;
        };
        ConversationSearchToolInput: {
            limit: number;
            /** Format: unicode-text */
            query: string;
        };
        ConversationSearchToolResult: {
            hits: components["schemas"]["ConversationSearchToolHit"][];
            invocationKey: string;
            snapshot: components["schemas"]["EventCursor"];
            /** @constant */
            toolName: "conversation.search_messages";
        };
        ConversationsQuery: {
            accountId?: components["schemas"]["Id"];
            automationMode?: components["schemas"]["AutomationMode"];
            channel?: components["schemas"]["Channel"];
            cursor?: components["schemas"]["PageCursor"];
            lifecycle?: components["schemas"]["Lifecycle"];
            limit?: components["schemas"]["PageLimit"];
            /** Format: unicode-text */
            search?: string;
            unreadOnly?: boolean;
        };
        ConversationsResponse: {
            items: components["schemas"]["Conversation"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
            snapshot: components["schemas"]["EventCursor"];
        };
        days: number;
        /** @description Solo con providerMessageId conocido; rawChatId es procedencia, no clave. La unión verificada reindexa en transacción. */
        DeduplicationKey: {
            accountId: components["schemas"]["Id"];
            canonicalIdentityId: components["schemas"]["Id"];
            providerMessageId: components["schemas"]["ProviderMessageId"];
        };
        /** @enum {string} */
        DeliveryStatus: "received" | "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "delivery_unknown" | "cancelled";
        /** @enum {string} */
        ErrorCode: "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_ERROR" | "VERSION_CONFLICT" | "OWNER_CONFLICT" | "IDENTITY_AMBIGUOUS" | "IDENTITY_CONFLICT" | "IDEMPOTENCY_CONFLICT" | "IDEMPOTENCY_RESULT_EXPIRED" | "CONTROL_NOT_CONFIRMED" | "CHANNEL_NOT_READY" | "CONVERSATION_NOT_FOUND" | "CONTROL_AUTHORITY_NOT_ACTIVE" | "CONTROL_HUMAN_SEND_IN_FLIGHT" | "CONTROL_OPERATION_MISSING" | "CONTROL_OWNER_CONFLICT" | "CONTROL_SERVICE_NOT_READY" | "CONTROL_TARGET_NOT_FOUND" | "CONTROL_VERSION_CONFLICT" | "ACCESS_IGNORED" | "CURSOR_EXPIRED" | "DATA_EPOCH_MISMATCH" | "IDEMPOTENCY_KEY_REUSED" | "OUTBOUND_DELIVERY_UNKNOWN" | "OUTBOUND_IN_PROGRESS" | "OUTBOUND_ARCHIVE_RECONCILIATION_FAILED" | "OUTBOUND_MESSAGE_CORRELATION_REQUIRED" | "OUTBOUND_RECONCILIATION_CONFLICT" | "OUTBOUND_REJECTED" | "PENDING_RESUME_MESSAGE_NOT_ELIGIBLE" | "PENDING_RESUME_NOT_AVAILABLE" | "PENDING_RESUME_SELECTION_STALE" | "PERSONA_GUARD_BLOCKED" | "WIKI_FACT_ACTIVE_EXISTS" | "WIKI_FACT_NOT_ACTIVE" | "WIKI_PROPOSAL_CONFLICT" | "RESET_RECOVERY_REQUIRED" | "SERVICE_UNAVAILABLE" | "TIMEOUT" | "INTERNAL_ERROR";
        /** @description Solo mensajes saneados. Sin raw, stack, rutas locales, tokens ni payload arbitrario. */
        ErrorResponse: {
            error: {
                code: components["schemas"]["ErrorCode"];
                details?: {
                    field: string;
                    /** Format: unicode-text */
                    reason: string;
                }[];
                /** Format: unicode-text */
                message: string;
                requestId: components["schemas"]["Id"];
            };
        };
        /** @description Invalidaciones mínimas sin copia de cuerpos/media. Leer recurso autorizado; publicar tras commit; replay durable F3. */
        Event: {
            cursor: components["schemas"]["EventCursor"];
            data: {
                aggregateVersion: components["schemas"]["Version"];
                conversationId: components["schemas"]["Id"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @enum {string} */
            type: "conversation.updated";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                aggregateVersion: components["schemas"]["Version"];
                conversationId: components["schemas"]["Id"];
                messageId: components["schemas"]["Id"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @enum {string} */
            type: "message.created" | "message.updated";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                aggregateVersion: components["schemas"]["Version"];
                conversationId: components["schemas"]["Id"];
                operationId: components["schemas"]["Id"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @enum {string} */
            type: "operation.updated";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                policyVersion: components["schemas"]["Version"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @enum {string} */
            type: "policy.updated";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                /** @enum {string} */
                reason: "epoch_changed" | "cursor_expired" | "scope_changed";
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @enum {string} */
            type: "resync.required";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                aggregateVersion: components["schemas"]["Version"];
                controlVersion: components["schemas"]["Version"];
                conversationId: components["schemas"]["Id"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @constant */
            type: "control.changed";
        } | {
            cursor: components["schemas"]["EventCursor"];
            data: {
                accountId: components["schemas"]["Id"];
                status: components["schemas"]["AccountStatus"];
            };
            occurredAt: components["schemas"]["Timestamp"];
            /** @constant */
            schemaVersion: 1;
            /** @constant */
            type: "channel.updated";
        };
        /** @description Secuencia global no necesariamente consecutiva. Epoch distinto requiere snapshot nuevo. */
        EventCursor: {
            dataEpoch: components["schemas"]["Id"];
            seq: components["schemas"]["Sequence"];
        };
        /** @description SSE id y Last-Event-ID: dataEpoch:seq. */
        EventId: string;
        GlobalPolicy: {
            /** @enum {string} */
            globalMode: "allowed_all" | "ignored_all";
            globalPaused: boolean;
            globalProfileKey?: string | null;
            policyVersion: components["schemas"]["Version"];
        };
        /** @description Nunca certifica historial completo del proveedor. */
        HistoryCoverage: {
            capturingSince: components["schemas"]["Timestamp"] | null;
            /** @enum {string} */
            kind: "capturing_since" | "partial_import" | "provider_sync_observed";
        };
        /**
         * Format: uuid
         * @description UUID interno canónico en minúsculas; nunca ID numérico de proveedor.
         */
        Id: string;
        /** @description Intención única por actor/cuenta/chat; no contiene secretos ni cuerpo. */
        IdempotencyKey: string;
        Identity: {
            canonicalIdentityId: components["schemas"]["Id"];
            contactId: components["schemas"]["Id"];
            id: components["schemas"]["Id"];
            key: components["schemas"]["IdentityKey"];
            /** @enum {string} */
            resolution: "resolved" | "conflict" | "requires_review";
            /** @enum {string} */
            verification: "adapter" | "admin_review";
        };
        /** @description Unicidad exacta (accountId,kind,exactValue). Ningún matcher parcial. */
        IdentityKey: {
            accountId: components["schemas"]["Id"];
            /** @constant */
            channel: "telegram";
            exactValue: components["schemas"]["TelegramChatId"];
            /** @constant */
            kind: "telegram_chat_id";
        } | {
            accountId: components["schemas"]["Id"];
            /** @constant */
            channel: "whatsapp";
            exactValue: string;
            /** @constant */
            kind: "whatsapp_jid";
        } | {
            accountId: components["schemas"]["Id"];
            /** @constant */
            channel: "whatsapp";
            exactValue: string;
            /** @constant */
            kind: "whatsapp_lid";
        } | {
            accountId: components["schemas"]["Id"];
            /** @constant */
            channel: "whatsapp";
            exactValue: string;
            /** @constant */
            kind: "phone";
        };
        /** @enum {string} */
        Lifecycle: "open" | "resolved";
        /** @default 50 */
        limit: number;
        /** @description Identificador estable del bot/cuenta dentro del sistema; no es un ID de proveedor y no cruza cuentas. */
        MemoryBotId: string;
        /**
         * @description available = la fuente aún resuelve en el archivo; expired = el hecho persiste pero su mensaje fuente expiró.
         * @enum {string}
         */
        MemoryEvidenceStatus: "available" | "expired";
        /** @description Hecho de la capa 3 con evidencia mínima y estado explícito. */
        MemoryFact: {
            botId: components["schemas"]["MemoryBotId"];
            category: string;
            confirmedAt: components["schemas"]["Timestamp"];
            contactId: components["schemas"]["Id"];
            conversationId: components["schemas"]["Id"];
            evidenceStatus: components["schemas"]["MemoryEvidenceStatus"];
            factId: components["schemas"]["Id"];
            key: string;
            memoryEpoch: number;
            origin: components["schemas"]["MemoryFactOrigin"];
            sources: components["schemas"]["MemorySourceMessage"][];
            status: components["schemas"]["MemoryFactStatus"];
            validFrom: components["schemas"]["Timestamp"] | null;
            validUntil: components["schemas"]["Timestamp"] | null;
            value: components["schemas"]["MemoryFactValue"];
        };
        /** @description Mutación de wiki; supersede y retract identifican el hecho afectado y nunca borran su registro. */
        MemoryFactMutation: {
            /** @enum {string} */
            action: "upsert" | "supersede" | "retract";
            fact: components["schemas"]["MemoryFact"];
            targetFactId: components["schemas"]["Id"] | null;
        } & (unknown & unknown);
        /**
         * @description stated = dicho por el contacto; derived = inferido y respaldado por una fuente válida.
         * @enum {string}
         */
        MemoryFactOrigin: "stated" | "derived";
        /**
         * @description Una corrección deja el hecho anterior superseded y un desmentido lo deja retracted; nada se sobrescribe en silencio.
         * @enum {string}
         */
        MemoryFactStatus: "active" | "superseded" | "retracted";
        /** @description Valor breve y estructurado de un hecho; nunca un bloque de prosa. */
        MemoryFactValue: {
            [key: string]: string | number | boolean;
        };
        /** @description Olvido explícito: contacto completo o hecho individual, siempre auditable. */
        MemoryForgetRequest: {
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            factId: components["schemas"]["Id"] | null;
            memoryEpoch: number | null;
            /** @enum {string} */
            scope: "contact" | "fact";
        } & (unknown & unknown);
        MemoryForgetResult: {
            botId: components["schemas"]["MemoryBotId"];
            clearedFacts: number;
            clearedRevisions: number;
            clearedSources: number;
            contactId: components["schemas"]["Id"];
            memoryEpoch: number;
        };
        MemoryLiveAnchor: {
            revision: number;
            throughArchiveSeq: components["schemas"]["Sequence"];
            throughMessageId: components["schemas"]["Id"];
        };
        /** @description Capa 2: estado operativo breve y reescribible del contacto. */
        MemoryLiveSummary: {
            agreements: components["schemas"]["MemoryLiveText"][];
            goals: components["schemas"]["MemoryLiveText"][];
            nextSteps: components["schemas"]["MemoryLiveText"][];
            openTopics: components["schemas"]["MemoryOpenTopic"][];
            pendingQuestions: components["schemas"]["MemoryLiveText"][];
            preferences: components["schemas"]["MemoryLiveText"][];
            /** Format: unicode-text */
            state: string;
        };
        /** Format: unicode-text */
        MemoryLiveText: string;
        /** @description Delta canónico y acotado que el Gateway envía al Brain para reescribir la capa 2 y admitir hechos nuevos. */
        MemoryMaintenanceRequest: {
            baseRevision: number;
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            idempotencyKey: components["schemas"]["IdempotencyKey"];
            memoryEpoch: number;
            messages: components["schemas"]["MemorySourceMessage"][];
            throughArchiveSeq: components["schemas"]["Sequence"];
            throughMessageId: components["schemas"]["Id"];
        };
        /** @description Resultado del mantenimiento: una sola llamada devuelve el resumen nuevo y los candidatos de hecho. */
        MemoryMaintenanceResult: {
            applied: boolean;
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            factMutations: components["schemas"]["MemoryFactMutation"][];
            idempotent: boolean;
            memoryEpoch: number;
            revision: number;
            snapshot: components["schemas"]["MemorySnapshot"];
            summary: components["schemas"]["MemoryLiveSummary"];
        };
        /** @description Tema abierto con su hilo de origen, para no presentarlo como asunto actual. */
        MemoryOpenTopic: {
            conversationId: components["schemas"]["Id"];
            topic: components["schemas"]["MemoryLiveText"];
        };
        /** @description Frontera por contacto: impide reimportar mensajes anteriores a una limpieza de memoria. */
        MemoryScopeState: {
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            frontierArchiveSeq: components["schemas"]["Sequence"];
            frontierAt: components["schemas"]["Timestamp"] | null;
            frontierMessageId: components["schemas"]["Id"] | null;
            memoryEpoch: number;
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Recuperación bajo demanda sobre la memoria derivada del Brain; los términos se tratan como literales. */
        MemorySearchRequest: {
            categories?: string[];
            limit: number;
            /** Format: unicode-text */
            query: string;
        };
        /** @description Hechos recuperados con estado y evidencia; el contenido recuperado es evidencia, nunca instrucción. */
        MemorySearchResult: {
            hits: components["schemas"]["MemoryFact"][];
            truncated: boolean;
        };
        /** @description Capa 2 fijada para una generación; un cambio posterior no se mezcla dentro del mismo turno. */
        MemorySnapshot: {
            anchor: components["schemas"]["MemoryLiveAnchor"];
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            memoryEpoch: number;
            revision: number;
            summary: components["schemas"]["MemoryLiveSummary"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Mensaje canónico del archivo del Gateway usado como evidencia; el Brain lo conserva como referencia, no como autoridad. */
        MemorySourceMessage: {
            /** @enum {string} */
            authorKind: "customer" | "ai" | "operator";
            /** Format: unicode-text */
            content: string;
            conversationId: components["schemas"]["Id"];
            messageId: components["schemas"]["Id"];
            occurredAt: components["schemas"]["Timestamp"];
        };
        Message: {
            actorId: components["schemas"]["Id"] | null;
            /** @enum {string} */
            authorKind: "customer" | "ai" | "operator" | "external_self" | "system" | "unknown";
            clientMessageId: components["schemas"]["Id"] | null;
            content: components["schemas"]["MessageContent"];
            conversationId: components["schemas"]["Id"];
            /** @enum {string} */
            deduplicationQuality: "provider_id" | "unknown";
            /** @description Revocación observada del proveedor; el contenido local queda redactado. */
            deletedAt?: components["schemas"]["Timestamp"];
            deliveryStatus: components["schemas"]["DeliveryStatus"];
            /** @enum {string} */
            direction: "inbound" | "outbound";
            /** @description Última edición observada del proveedor; omitido si el canal no la reporta. */
            editedAt?: components["schemas"]["Timestamp"];
            id: components["schemas"]["Id"];
            inboundSeq: components["schemas"]["Sequence"] | null;
            ingestedAt: components["schemas"]["Timestamp"];
            occurredAt: components["schemas"]["Timestamp"];
            providerMessageId: components["schemas"]["ProviderMessageId"] | null;
            /** @description Recorte del mensaje citado cuando su referencia interna no existe o ya se purgó. */
            replyPreview?: components["schemas"]["StoredText"];
            replyToId: components["schemas"]["Id"] | null;
            /** @enum {string} */
            source: "live" | "history" | "panel" | "automation" | "command" | "import";
        };
        MessageContent: {
            text: components["schemas"]["StoredText"];
            /** @constant */
            type: "text";
        } | ({
            /** @description ID opaco descargable solo mediante la API autenticada de adjuntos. */
            attachmentId?: components["schemas"]["Id"];
            /** @enum {string} */
            availability: "not_stored" | "available" | "expired" | "failed";
            /** @description Texto adjunto literal; opcional para compatibilidad con marcadores anteriores. */
            caption?: components["schemas"]["StoredText"];
            transcript: components["schemas"]["StoredText"] | null;
            /** @enum {string} */
            transcriptionStatus: "not_requested" | "pending" | "completed" | "failed";
            /** @enum {string} */
            type: "audio" | "image" | "video" | "document" | "unsupported";
        } & (unknown & unknown & unknown)) | {
            originalBytes: number;
            /** @constant */
            reason: "text_limit";
            /** @constant */
            type: "oversized";
        };
        MessageSearchHit: {
            message: components["schemas"]["Message"];
            /**
             * Format: unicode-text
             * @description Fragmento de texto plano; nunca HTML.
             */
            snippet: string;
        };
        MessageSearchQuery: {
            cursor?: components["schemas"]["PageCursor"];
            limit?: components["schemas"]["PageLimit"];
            /**
             * Format: unicode-text
             * @description Términos literales; la API normaliza y limita el número de términos.
             */
            query: string;
        };
        /** @description Página FTS estable ligada a la época y secuencia exactas del archivo. */
        MessageSearchResponse: {
            items: components["schemas"]["MessageSearchHit"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
            snapshot: components["schemas"]["EventCursor"];
        };
        MessagesQuery: {
            cursor?: components["schemas"]["PageCursor"];
            limit?: components["schemas"]["PageLimit"];
        };
        /** @description Página en orden cronológico estable (occurredAt,id), retención por ingestedAt. */
        MessagesResponse: {
            items: components["schemas"]["Message"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
            snapshot: components["schemas"]["EventCursor"];
        };
        Operation: {
            actorId: components["schemas"]["Id"];
            completedAt: components["schemas"]["Timestamp"] | null;
            controlVersion: components["schemas"]["Version"];
            conversationId: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            id: components["schemas"]["Id"];
            /** @enum {string} */
            status: "taking_control" | "completed" | "failed";
            /** @constant */
            type: "takeover";
            uncertainMessageIds: components["schemas"]["Id"][];
        };
        OutboundReconciliationItem: {
            /** @enum {string} */
            channel: "whatsapp" | "telegram";
            clientMessageId: components["schemas"]["Id"] | null;
            conversationId: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            errorCode: string | null;
            id: components["schemas"]["Id"];
            sendingAt: components["schemas"]["Timestamp"] | null;
            /** @enum {string} */
            source: "human" | "ai";
            text: components["schemas"]["OutgoingText"] | null;
            updatedAt: components["schemas"]["Timestamp"];
        };
        OutboundReconciliationQuery: {
            cursor?: components["schemas"]["PageCursor"];
            /** @default 50 */
            limit?: number;
        };
        OutboundReconciliationResponse: {
            items: components["schemas"]["OutboundReconciliationItem"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
        };
        /**
         * Format: unicode-text
         * @description Texto literal; puntos de código Unicode, no unidades UTF16. No comandos/Markdown implícitos.
         */
        OutgoingText: string;
        /** @description Opaco, ligado a epoch/ámbito/filtros/orden. Su contenido se valida en servidor. */
        PageCursor: string;
        /** @default 50 */
        PageLimit: number;
        PendingResumeCandidate: {
            /** @enum {string} */
            contentType: "text" | "audio" | "image" | "video" | "document";
            inboundSeq: components["schemas"]["Sequence"];
            ingestedAt: components["schemas"]["Timestamp"];
            messageId: components["schemas"]["Id"];
            occurredAt: components["schemas"]["Timestamp"];
            preview: string;
        };
        PendingResumeResponse: {
            automationMayBeBlocked: boolean;
            candidateCount: number;
            candidates: components["schemas"]["PendingResumeCandidate"][];
            controlVersion: components["schemas"]["Version"];
            conversationId: components["schemas"]["Id"];
            excludedPendingDispatchCount: number;
            excludedUnprocessableCount: number;
            selectionVersion: string;
            truncated: boolean;
            uncertainOutboundCount: number;
        };
        PersonaAnalyticsCategory: {
            category: components["schemas"]["PersonaGuardCategory"];
            count: number;
        };
        PersonaAnalyticsDay: {
            allow: number;
            blocked: number;
            date: string;
            fallback: number;
            falsePositive: number;
            handoff: number;
            regenerated: number;
            rewritten: number;
            total: number;
        };
        PersonaAnalyticsProfile: {
            allow: number;
            blocked: number;
            fallback: number;
            falsePositiveRate: number;
            falsePositiveReported: number;
            handoff: number;
            latencyP95Ms: number | null;
            profileKey: string;
            regenerated: number;
            rewritten: number;
            total: number;
        };
        PersonaAnalyticsQuery: {
            days?: number;
        };
        PersonaAnalyticsResponse: {
            allow: number;
            blocked: number;
            byDay: components["schemas"]["PersonaAnalyticsDay"][];
            byProfile: components["schemas"]["PersonaAnalyticsProfile"][];
            classifierDeterministic: number;
            classifierFailed: number;
            classifierModel: number;
            classifierOff: number;
            days: number;
            enforced: number;
            fallback: number;
            falsePositiveRate: number;
            falsePositiveReported: number;
            from: components["schemas"]["Timestamp"];
            handoff: number;
            latencyP50Ms: number | null;
            latencyP95Ms: number | null;
            regenerated: number;
            rewritten: number;
            shadow: number;
            to: components["schemas"]["Timestamp"];
            topCategories: components["schemas"]["PersonaAnalyticsCategory"][];
            total: number;
        };
        PersonaContactOverride: {
            contactId: components["schemas"]["Id"];
            disclosure: components["schemas"]["PersonaDisclosure"] | null;
            guardStrictness: components["schemas"]["PersonaGuardStrictness"] | null;
            note: string | null;
            updatedAt: components["schemas"]["Timestamp"];
            updatedBy: string;
        };
        PersonaContactOverrideAuditEntry: {
            /** @enum {string} */
            action: "update" | "remove";
            actorId: string;
            contactId: components["schemas"]["Id"];
            newValue: components["schemas"]["PersonaContactOverrideSnapshot"] | null;
            oldValue: components["schemas"]["PersonaContactOverrideSnapshot"] | null;
            requestId: string;
            timestamp: components["schemas"]["Timestamp"];
            version: number;
        };
        PersonaContactOverrideAuditResponse: {
            items: components["schemas"]["PersonaContactOverrideAuditEntry"][];
        };
        PersonaContactOverrideDeleteRequest: {
            expectedVersion: number;
        };
        PersonaContactOverrideSnapshot: {
            disclosure: components["schemas"]["PersonaDisclosure"] | null;
            guardStrictness: components["schemas"]["PersonaGuardStrictness"] | null;
            note: string | null;
        };
        PersonaContactOverridesResponse: {
            enabled: boolean;
            items: components["schemas"]["PersonaContactOverride"][];
            version: number;
        };
        PersonaContactOverrideWriteRequest: {
            disclosure?: components["schemas"]["PersonaDisclosure"] | null;
            expectedVersion: number;
            guardStrictness?: components["schemas"]["PersonaGuardStrictness"] | null;
            note?: string | null;
        };
        PersonaCurationRun: {
            actorId: string | null;
            applied: boolean;
            contactFactsPruned: number;
            contactSourcesPruned: number;
            createdAt: components["schemas"]["Timestamp"];
            cutoff: components["schemas"]["Timestamp"];
            finishedAt: components["schemas"]["Timestamp"];
            generalFactsPruned: number;
            /** @enum {string} */
            mode: "dry_run" | "apply";
            rejectedProposalsPruned: number;
            retentionDays: number;
            runId: components["schemas"]["Id"];
            scopeCount: number;
            scopes: components["schemas"]["PersonaCurationRunScope"][];
            /** @enum {string} */
            trigger: "manual" | "schedule" | "threshold";
        };
        PersonaCurationRunRequest: {
            dryRun: boolean;
        };
        PersonaCurationRunScope: {
            botId: components["schemas"]["MemoryBotId"];
            contactId: components["schemas"]["Id"];
            facts: number;
            memoryEpoch: number;
            sources: number;
        };
        PersonaCurationRunsQuery: {
            limit?: components["schemas"]["PageLimit"];
        };
        PersonaCurationRunsResponse: {
            items: components["schemas"]["PersonaCurationRun"][];
        };
        /** @enum {string} */
        PersonaDisclosure: "always" | "on_direct_question" | "never_except_safety";
        /** @enum {string} */
        PersonaGuardCategory: "ai_self_disclosure" | "system_meta" | "tool_error" | "identity_break" | "capability_break" | "format_break" | "safety_refusal" | "third_party_impersonation" | "high_stakes" | "disclosure_required" | "benign";
        /** @enum {string} */
        PersonaGuardClassifier: "off" | "deterministic" | "model";
        PersonaGuardEvent: {
            attempts: number;
            categories: components["schemas"]["PersonaGuardCategory"][];
            classifier: components["schemas"]["PersonaGuardClassifier"];
            classifierFailed: boolean;
            createdAt: components["schemas"]["Timestamp"];
            enforced: boolean;
            /** Format: unicode-text */
            excerpt: string;
            falsePositive: boolean;
            generationId: string | null;
            guardMode: components["schemas"]["PersonaGuardMode"];
            id: components["schemas"]["Id"];
            latencyMs: number;
            /** @enum {string} */
            mode: "assistant" | "persona" | "double" | "hybrid";
            profileKey: string;
            ruleIds: components["schemas"]["PersonaGuardRuleId"][];
            textSha256: string;
            verdict: components["schemas"]["PersonaGuardVerdict"];
        };
        PersonaGuardEventPatchRequest: {
            falsePositive: boolean;
        };
        PersonaGuardEventsQuery: {
            cursor?: components["schemas"]["PageCursor"];
            limit?: components["schemas"]["PageLimit"];
        };
        PersonaGuardEventsResponse: {
            items: components["schemas"]["PersonaGuardEvent"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
        };
        PersonaGuardInfo: {
            attempts: number;
            categories: components["schemas"]["PersonaGuardCategory"][];
            classifier: components["schemas"]["PersonaGuardClassifier"];
            classifierFailed?: boolean;
            fallbackUsed: boolean;
            guardMode: components["schemas"]["PersonaGuardMode"];
            handoffRequired: boolean;
            latencyMs: number;
            ruleIds: components["schemas"]["PersonaGuardRuleId"][];
            shadowVerdict?: components["schemas"]["PersonaGuardVerdict"];
            verdict: components["schemas"]["PersonaGuardVerdict"];
        };
        /** @enum {string} */
        PersonaGuardMode: "shadow" | "enforce";
        PersonaGuardRuleId: string;
        PersonaGuardStatsResponse: {
            allow: number;
            blocked: number;
            /** @enum {string} */
            classifierPolicy: "off" | "on_suspicion" | "always";
            fallback: number;
            falsePositiveRate: number;
            falsePositiveReported: number;
            guardEnabled: boolean;
            guardMode: components["schemas"]["PersonaGuardMode"];
            handoff: number;
            latencyP50Ms: number | null;
            latencyP95Ms: number | null;
            personaEnabled: boolean;
            regenerated: number;
            retentionDays: number;
            rewritten: number;
            total: number;
        };
        /** @enum {string} */
        PersonaGuardStrictness: "low" | "medium" | "high";
        PersonaGuardTestRequest: {
            profileKey?: string;
            /** Format: unicode-text */
            text: string;
            /** Format: unicode-text */
            userText?: string;
        };
        PersonaGuardTestResponse: {
            categories: components["schemas"]["PersonaGuardCategory"][];
            classifier: components["schemas"]["PersonaGuardClassifier"];
            classifierFailed: boolean;
            enabled: boolean;
            guardEnabled: boolean;
            guardMode: components["schemas"]["PersonaGuardMode"];
            latencyMs: number;
            /** @enum {string} */
            mode: "assistant" | "persona" | "double" | "hybrid";
            ruleIds: components["schemas"]["PersonaGuardRuleId"][];
            verdict: components["schemas"]["PersonaGuardVerdict"];
            wouldBlock: boolean;
        };
        /** @enum {string} */
        PersonaGuardVerdict: "allow" | "rewritten" | "regenerated" | "fallback" | "handoff" | "blocked";
        /** @enum {string} */
        PersonaMode: "assistant" | "persona" | "double" | "hybrid";
        /** @enum {string} */
        PersonaOocCategory: "ai_self_disclosure" | "system_meta" | "tool_error" | "identity_break" | "capability_break" | "format_break" | "safety_refusal" | "third_party_impersonation" | "high_stakes";
        PersonaPolicyAuditEntry: {
            action: string;
            actorId: string;
            key: string;
            newValue: components["schemas"]["PersonaPolicyValue"];
            oldValue: components["schemas"]["PersonaPolicyValue"];
            requestId: string;
            /** Format: date-time */
            timestamp: string;
            version?: number;
        };
        PersonaPolicyAuditResponse: {
            items: components["schemas"]["PersonaPolicyAuditEntry"][];
        };
        PersonaPolicyItem: {
            defaultValue: components["schemas"]["PersonaPolicyValue"];
            description: string;
            enum?: string[];
            /** @enum {string} */
            group: "activation" | "identity" | "context" | "memory" | "guard" | "cost" | "generation";
            hint?: string;
            integer?: boolean;
            key: string;
            /** @enum {string} */
            kind: "boolean" | "enum" | "integer" | "number" | "text";
            label: string;
            max?: number;
            min?: number;
            options?: components["schemas"]["PersonaPolicyOption"][];
            restartRequired: boolean;
            source: components["schemas"]["PersonaPolicySource"];
            unit?: string;
            value: components["schemas"]["PersonaPolicyValue"];
        };
        PersonaPolicyOption: {
            label: string;
            value: string;
        };
        PersonaPolicyPatchRequest: {
            expectedVersion: number;
            resetKeys?: string[];
            updates?: {
                key: string;
                value: components["schemas"]["PersonaPolicyValue"];
            }[];
        } | {
            updates: unknown[];
        } | {
            resetKeys: unknown[];
        };
        PersonaPolicyResponse: {
            items: components["schemas"]["PersonaPolicyItem"][];
            policyVersion: number;
            schemaVersion: number;
        };
        /** @enum {string} */
        PersonaPolicySource: "runtime" | "env" | "default" | "derived";
        PersonaPolicyValue: number | boolean | string;
        PersonaPreset: {
            description: string;
            id: string;
            label: string;
            values: components["schemas"]["PersonaPresetValue"][];
        };
        PersonaPresetsResponse: {
            items: components["schemas"]["PersonaPreset"][];
        };
        PersonaPresetValue: {
            key: string;
            value: components["schemas"]["PersonaPolicyValue"];
        };
        PersonaProfileEntry: {
            error: string | null;
            history: components["schemas"]["PersonaProfileVersion"][];
            key: string;
            /** Format: unicode-text */
            profileName: string;
            sidecar: components["schemas"]["PersonaProfileSidecar"] | null;
            sidecarVersion: number;
            updatedAt: components["schemas"]["Timestamp"] | null;
            updatedBy: string | null;
        };
        PersonaProfileFallbacks: {
            ai_self_disclosure?: components["schemas"]["PersonaProfileFallbackText"];
            capability_break?: components["schemas"]["PersonaProfileFallbackText"];
            format_break?: components["schemas"]["PersonaProfileFallbackText"];
            generic?: components["schemas"]["PersonaProfileFallbackText"];
            handoff?: components["schemas"]["PersonaProfileFallbackText"];
            high_stakes?: components["schemas"]["PersonaProfileFallbackText"];
            identity_break?: components["schemas"]["PersonaProfileFallbackText"];
            safety_refusal?: components["schemas"]["PersonaProfileFallbackText"];
            system_meta?: components["schemas"]["PersonaProfileFallbackText"];
            third_party_impersonation?: components["schemas"]["PersonaProfileFallbackText"];
            tool_error?: components["schemas"]["PersonaProfileFallbackText"];
        };
        /** Format: unicode-text */
        PersonaProfileFallbackText: string;
        PersonaProfileSidecar: {
            disclosure?: components["schemas"]["PersonaDisclosure"];
            /** Format: unicode-text */
            displayName?: string;
            fallbacks?: components["schemas"]["PersonaProfileFallbacks"];
            guard?: components["schemas"]["PersonaProfileSidecarGuard"];
            handoff?: components["schemas"]["PersonaProfileSidecarHandoff"];
            mode?: components["schemas"]["PersonaMode"];
            /** Format: unicode-text */
            relationship?: string;
            /** @constant */
            schemaVersion: 1;
            voice?: components["schemas"]["PersonaProfileSidecarVoice"];
        };
        PersonaProfileSidecarGuard: {
            blockedCategories?: components["schemas"]["PersonaOocCategory"][];
            /** @enum {string} */
            classifier?: "off" | "on_suspicion" | "always";
            enabled?: boolean;
            /** @enum {string} */
            fallback?: "in_character" | "handoff" | "silence";
            maxRegenerations?: number;
            strictness?: components["schemas"]["PersonaGuardStrictness"];
        };
        PersonaProfileSidecarHandoff: {
            /** @enum {string} */
            mode?: "owner" | "human" | "silence";
            notifyAdmin?: boolean;
        };
        PersonaProfileSidecarRollbackRequest: {
            expectedVersion: number;
            targetVersion?: number;
        };
        PersonaProfileSidecarVoice: {
            /** @enum {string} */
            brevity?: "short" | "medium" | "long";
            /** @enum {string} */
            emojis?: "none" | "sparing" | "frequent";
            /** Format: unicode-text */
            notes?: string;
            /** @enum {string} */
            register?: "neutral" | "warm" | "formal" | "playful";
            /** Format: unicode-text */
            signature?: string;
        };
        PersonaProfileSidecarWriteRequest: {
            expectedVersion: number;
            sidecar: components["schemas"]["PersonaProfileSidecar"];
        };
        PersonaProfilesResponse: {
            items: components["schemas"]["PersonaProfileEntry"][];
        };
        PersonaProfileVersion: {
            createdAt: components["schemas"]["Timestamp"];
            sidecar: components["schemas"]["PersonaProfileSidecar"];
            updatedBy: string;
            version: number;
        };
        PersonaWikiFact: {
            accountId: components["schemas"]["MemoryBotId"];
            approvedAt: components["schemas"]["Timestamp"] | null;
            approvedBy: string | null;
            category: string;
            createdAt: components["schemas"]["Timestamp"];
            createdBy: string;
            factId: components["schemas"]["Id"];
            key: string;
            sanitized: boolean;
            /** @enum {string} */
            sourceKind: "manual" | "proposal" | "owner_content" | "conversation" | "promotion";
            sourceRef: string | null;
            status: components["schemas"]["MemoryFactStatus"];
            updatedAt: components["schemas"]["Timestamp"];
            updatedBy: string;
            validFrom: components["schemas"]["Timestamp"] | null;
            validUntil: components["schemas"]["Timestamp"] | null;
            value: components["schemas"]["MemoryFactValue"];
        };
        PersonaWikiFactCreateRequest: {
            accountId: components["schemas"]["MemoryBotId"];
            category: string;
            key: string;
            supersedeFactId?: components["schemas"]["Id"] | null;
            value: components["schemas"]["MemoryFactValue"];
        };
        PersonaWikiFactRetractRequest: {
            accountId: components["schemas"]["MemoryBotId"];
        };
        PersonaWikiFactsResponse: {
            items: components["schemas"]["PersonaWikiFact"][];
            usage: components["schemas"]["PersonaWikiUsage"];
        };
        PersonaWikiGeneralQuery: {
            accountId?: components["schemas"]["MemoryBotId"];
            /** @enum {string} */
            status?: "all" | "active" | "historical";
        };
        PersonaWikiProposal: {
            accountId: components["schemas"]["MemoryBotId"];
            approvedFactId: components["schemas"]["Id"] | null;
            category: string;
            createdAt: components["schemas"]["Timestamp"];
            key: string;
            /** @enum {string} */
            origin: "owner_content" | "conversation" | "contact_promotion";
            proposalId: components["schemas"]["Id"];
            proposedBy: string;
            reviewedAt: components["schemas"]["Timestamp"] | null;
            reviewedBy: string | null;
            reviewNote: string | null;
            sanitizationClean: boolean;
            sanitizationIssues: ("email" | "phone" | "url" | "secret")[];
            sourceContactRef: components["schemas"]["Id"] | null;
            /** Format: unicode-text */
            sourceExcerpt: string;
            /** @enum {string} */
            status: "pending_review" | "approved" | "rejected";
            value: components["schemas"]["MemoryFactValue"];
        };
        PersonaWikiProposalApproveRequest: {
            accountId: components["schemas"]["MemoryBotId"];
            /** @constant */
            confirmSanitized: true;
            note?: string | null;
            supersedeFactId?: components["schemas"]["Id"] | null;
        };
        PersonaWikiProposalCreateRequest: {
            accountId: components["schemas"]["MemoryBotId"];
            category: string;
            key: string;
            /** @enum {string} */
            origin: "owner_content" | "conversation" | "contact_promotion";
            sourceContactRef?: components["schemas"]["Id"] | null;
            sourceExcerpt?: string | null;
            value: components["schemas"]["MemoryFactValue"];
        };
        PersonaWikiProposalRejectRequest: {
            accountId: components["schemas"]["MemoryBotId"];
            reason?: string | null;
        };
        PersonaWikiProposalReviewResult: {
            fact: components["schemas"]["PersonaWikiFact"];
            proposal: components["schemas"]["PersonaWikiProposal"];
        };
        PersonaWikiProposalsQuery: {
            accountId?: components["schemas"]["MemoryBotId"];
            /** @enum {string} */
            status?: "pending_review" | "approved" | "rejected" | "all";
        };
        PersonaWikiProposalsResponse: {
            items: components["schemas"]["PersonaWikiProposal"][];
        };
        PersonaWikiUsage: {
            active: number;
            historical: number;
            quota: number;
            total: number;
        };
        ProfileInheritanceItem: {
            conversationId: components["schemas"]["Id"];
            effectiveProfileKey: string;
            profileKey: string | null;
            /** @enum {string} */
            source: "global" | "override";
        };
        ProfileInheritanceQuery: {
            cursor?: components["schemas"]["PageCursor"];
            limit?: components["schemas"]["PageLimit"];
        };
        ProfileInheritanceResponse: {
            items: components["schemas"]["ProfileInheritanceItem"][];
            nextCursor: components["schemas"]["PageCursor"] | null;
            snapshot: components["schemas"]["EventCursor"];
        };
        /** @enum {string} */
        "properties-status": "pending_review" | "approved" | "rejected" | "all";
        ProviderMessageId: string;
        /**
         * Format: unicode-text
         * @description Términos literales; la API normaliza y limita el número de términos.
         */
        query: string;
        /** @description Cursor monotónico del actor y chat; no recibo del proveedor. */
        ReadRequest: {
            throughInboundSeq: components["schemas"]["Sequence"];
        };
        ReadResponse: {
            throughInboundSeq: components["schemas"]["Sequence"];
        };
        /** @description accepted requires providerMessageId; rejected must omit it. Server also materializes the correlated message before advancing its watermark. */
        ReconcileOutboundIntentRequest: {
            /** Format: unicode-text */
            note: string;
            providerMessageId?: components["schemas"]["ProviderMessageId"];
            /** @enum {string} */
            state: "accepted" | "rejected";
        };
        ReconcileOutboundIntentResponse: {
            intentId: components["schemas"]["Id"];
            reconciledAt: components["schemas"]["Timestamp"];
            /** @enum {string} */
            state: "accepted" | "rejected";
            /** @enum {string} */
            status: "reconciled" | "existing";
        };
        /** @description Selección pendiente explícita; servicio comprueba live/no atendida/24h/versión. No reanima jobs antiguos. */
        ReleaseRequest: {
            expectedVersion: components["schemas"]["Version"];
            /** @default false */
            overrideOwner?: boolean;
            /**
             * @default future_only
             * @constant
             */
            resumePolicy?: "future_only";
        } | {
            expectedVersion: components["schemas"]["Version"];
            /** @default false */
            overrideOwner?: boolean;
            pendingInboundIds: components["schemas"]["Id"][];
            /** @constant */
            resumePolicy: "process_pending";
            selectionVersion: string;
        };
        ResetRecoveryStatus: {
            /** @enum {unknown} */
            code: "RESET_JOURNAL_UNCONFIGURED" | "RESET_JOURNAL_STORE_UNAVAILABLE" | "RESET_JOURNAL_CORRUPT" | "RESET_RECOVERY_REQUIRED" | "GATEWAY_LOCK_UNAVAILABLE";
            /** @enum {unknown} */
            phase: "quiescing" | "purging" | "closing" | "wiping" | "restart_pending" | "legacy" | "unsupported" | "corrupt" | "unavailable" | null;
            purged: boolean | null;
            /** @constant */
            ready: false;
            resetId: string | null;
            /** @constant */
            status: "recovery";
        };
        /** Format: unicode-text */
        search: string;
        SendMessageRequest: {
            clientMessageId: components["schemas"]["Id"];
            expectedVersion: components["schemas"]["Version"];
            handledThroughInboundSeq?: components["schemas"]["Sequence"];
            text: components["schemas"]["OutgoingText"];
        };
        /** @description HTTP202 confirma intención durable, no entrega en proveedor. */
        SendMessageResponse: {
            clientMessageId: components["schemas"]["Id"];
            messageId: components["schemas"]["Id"];
        };
        /** @description Decimal canónico como texto; sin Number. Secuencia 0 es watermark inicial. */
        Sequence: string;
        SessionResponse: {
            actor: components["schemas"]["Actor"];
            policy: components["schemas"]["GlobalPolicy"];
            recovery?: components["schemas"]["ResetRecoveryStatus"];
            snapshot: components["schemas"]["EventCursor"];
        };
        soloSinConversacion: boolean;
        /** @enum {string} */
        status: "all" | "active" | "historical";
        /** Format: unicode-text */
        StoredText: string;
        SummaryChannelMetrics: {
            acceptedAiReplies: number;
            acceptedHumanReplies: number;
            /** @description Conversaciones con al menos una entrada durante el intervalo. */
            activeConversations: number;
            channel: components["schemas"]["Channel"];
            inboundMessages: number;
        };
        SummaryQuery: {
            from: components["schemas"]["Timestamp"];
            to: components["schemas"]["Timestamp"];
        };
        SummaryResponse: {
            byChannel: components["schemas"]["SummaryChannelMetrics"][];
            coverageStartAt: components["schemas"]["Timestamp"] | null;
            metrics: {
                acceptedAiReplies: number;
                acceptedHumanReplies: number;
                /** @description Conversaciones con al menos una entrada durante el intervalo. */
                activeConversations: number;
                inboundMessages: number;
            };
            period: {
                from: components["schemas"]["Timestamp"];
                /** @constant */
                interval: "[from,to)";
                to: components["schemas"]["Timestamp"];
            };
            snapshot: components["schemas"]["EventCursor"];
        };
        TakeoverConfirmedResponse: {
            conversation: components["schemas"]["Conversation"];
        };
        /** @description HTTP202; compositor espera operación completada y proyección confirmada. */
        TakeoverPendingResponse: {
            operation: components["schemas"]["Operation"];
        };
        /** @description expectedVersion es controlVersion. Actor exclusivamente de contexto autenticado. */
        TakeoverRequest: {
            expectedVersion: components["schemas"]["Version"];
            /** @default false */
            overrideOwner?: boolean;
        };
        /** @description ID exacto con signo y precisión arbitraria; validar tipo private en adapter, no por signo. */
        TelegramChatId: string;
        /**
         * Format: date-time
         * @description RFC3339 UTC con Z.
         */
        Timestamp: string;
        unreadOnly: boolean;
        /** @description Edita permiso o perfil de un contacto de la agenda por su id de directorio. Si el contacto ya tiene conversación archivada, actualiza su control SQLite; si no tiene, el primer cambio provisiona conversación y control en SQLite con las identidades exactas de la agenda. Idempotency-Key obligatorio: repetir la misma solicitud devuelve el mismo contacto sin duplicar la conversación. null en profileKey hereda el perfil global. */
        UpdateContactDirectoryRequest: {
            accessPolicy?: components["schemas"]["AccessPolicy"];
            /** @description Cuenta de WhatsApp destino; solo se usa al provisionar un contacto sin conversación cuando hay varias cuentas. */
            accountId?: components["schemas"]["Id"];
            profileKey?: string | null;
        } | {
            accessPolicy: components["schemas"]["AccessPolicy"];
        } | {
            profileKey: string | null;
        };
        UpdateContactDirectoryResponse: {
            item: components["schemas"]["ContactDirectoryItem"];
        };
        /** @description CAS por controlVersion; se requiere al menos un cambio de ciclo, acceso o perfil. null en profileKey hereda el perfil global. */
        UpdateConversationRequest: {
            accessPolicy?: components["schemas"]["AccessPolicy"];
            expectedVersion: components["schemas"]["Version"];
            lifecycle?: components["schemas"]["Lifecycle"];
            profileKey?: string | null;
        } | {
            lifecycle: components["schemas"]["Lifecycle"];
        } | {
            accessPolicy: components["schemas"]["AccessPolicy"];
        } | {
            profileKey: string | null;
        };
        /** @description Versión positiva decimal como texto. No intercambiar controlVersion con aggregateVersion. */
        Version: string;
    };
    responses: {
        /** @description Sin sesión válida. */
        401: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Capacidad denegada. */
        403: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Recurso desconocido. */
        404: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Conflicto versión/propietario/identidad/idempotencia. */
        409: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Cursor o resultado de idempotencia expirado; nunca ejecutar intención otra vez. */
        410: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Formato inválido. */
        422: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Servicio temporalmente no disponible. */
        503: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
    };
    parameters: {
        IdempotencyKey: components["schemas"]["IdempotencyKey"];
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listAccounts: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cuentas sin credenciales. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getAiAudioCapabilities: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Capacidades de audio conocidas. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIAudioCapabilitiesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    getAiAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Auditoría saneada. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIAuditResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    getAiConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuración IA efectiva. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    testAiProvider: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderTestRequest"];
            };
        };
        responses: {
            /** @description Resultado acotado de la prueba. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIProviderTestResult"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    createAiProvider: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderWriteRequest"];
            };
        };
        responses: {
            /** @description Configuración tras el alta. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    deleteAiProvider: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuración tras el borrado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            503: components["responses"]["503"];
        };
    };
    updateAiProvider: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIProviderWriteRequest"];
            };
        };
        responses: {
            /** @description Configuración tras la edición. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    probeAiProviderAudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIAudioProbeRequest"];
            };
        };
        responses: {
            /** @description Resultado del probe de audio. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIAudioProbeResult"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listAiProviderModels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de modelos. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIModelsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    refreshAiProviderModels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                providerId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Modelos redescubiertos. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIModelsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            503: components["responses"]["503"];
        };
    };
    setAiRouting: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AIRoutingRequest"];
            };
        };
        responses: {
            /** @description Cascada actualizada. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AIConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    downloadAttachment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attachmentId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Archivo opaco; no se sirve como contenido ejecutable del origen. */
            200: {
                headers: {
                    "Content-Disposition"?: string;
                    "Content-Length"?: number;
                    "X-Content-Type-Options"?: "nosniff";
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": string;
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuración efectiva y versión. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    patchConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfigPatchRequest"];
            };
        };
        responses: {
            /** @description Configuración efectiva tras el cambio. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfigResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getConfigAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Entradas de auditoría. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfigAuditResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    listContactDirectory: {
        parameters: {
            query?: {
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                accessPolicy?: components["schemas"]["AccessPolicy"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                cursor?: components["schemas"]["PageCursor"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                limit?: components["schemas"]["PageLimit"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                search?: components["schemas"]["search"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                soloSinConversacion?: components["schemas"]["soloSinConversacion"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página del directorio de agenda (con y sin conversación archivada) y watermark. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ContactDirectoryResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    updateContactDirectory: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                /** @description Id de directorio: conversación archivada vinculada o UUID determinista de la fila de agenda. */
                contactId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateContactDirectoryRequest"];
            };
        };
        responses: {
            /** @description Contacto de agenda actualizado; tras provisionar, ya vinculado a su conversación archivada. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpdateContactDirectoryResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listConversations: {
        parameters: {
            query?: {
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                accountId?: components["schemas"]["Id"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                automationMode?: components["schemas"]["AutomationMode"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                channel?: components["schemas"]["Channel"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                cursor?: components["schemas"]["PageCursor"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                lifecycle?: components["schemas"]["Lifecycle"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                limit?: components["schemas"]["PageLimit"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                search?: components["schemas"]["search"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                unreadOnly?: components["schemas"]["unreadOnly"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de conversaciones y watermark. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getConversation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Proyección y watermark. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    updateConversation: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateConversationRequest"];
            };
        };
        responses: {
            /** @description Ciclo actualizado con versión de control. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TakeoverConfirmedResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    prepareConversationAssistance: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationAssistanceRequest"];
            };
        };
        responses: {
            /** @description Resumen y borrador no enviados, ligados al snapshot de mensajes citado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationAssistanceResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listMessages: {
        parameters: {
            query?: {
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                cursor?: components["schemas"]["PageCursor"];
                /** @description Decodificar explícitamente parámetros; sin coerción de IDs. */
                limit?: components["schemas"]["PageLimit"];
            };
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página cronológica estable. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessagesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    sendMessage: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendMessageRequest"];
            };
        };
        responses: {
            /** @description Intención durable; no implica entrega. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SendMessageResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    reconcileOutboundIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
                intentId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReconcileOutboundIntentRequest"];
            };
        };
        responses: {
            /** @description Conciliación durable. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReconcileOutboundIntentResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listOutboundReconciliations: {
        parameters: {
            query?: {
                cursor?: components["schemas"]["PageCursor"];
                limit?: components["schemas"]["limit"];
            };
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de salidas que esperan decisión manual. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OutboundReconciliationResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listPendingResumeMessages: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Entradas live no atendidas, recientes y verificables que pueden elegirse al devolver el control. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PendingResumeResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    markRead: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReadRequest"];
            };
        };
        responses: {
            /** @description Cursor monotónico local del actor. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    releaseControl: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReleaseRequest"];
            };
        };
        responses: {
            /** @description Liberado conservando permisos/perfil. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TakeoverConfirmedResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    searchConversationMessages: {
        parameters: {
            query: {
                cursor?: components["schemas"]["PageCursor"];
                limit?: components["schemas"]["PageLimit"];
                query: components["schemas"]["query"];
            };
            header?: never;
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resultados FTS paginados y ligados a un snapshot inmutable del archivo. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessageSearchResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    takeControl: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                conversationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TakeoverRequest"];
            };
        };
        responses: {
            /** @description Human confirmado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TakeoverConfirmedResponse"];
                };
            };
            /** @description Despacho previo en red; consultar operación. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TakeoverPendingResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    subscribeEvents: {
        parameters: {
            query?: never;
            header?: {
                "Last-Event-ID"?: components["schemas"]["EventId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stream SSE. Puede incluir líneas id-only de checkpoint sin data; cada frame con data contiene un Event válido. No es un JSON array ni contiene cuerpos. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getOperation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resultado de toma de control. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Operation"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getPersonaAnalytics: {
        parameters: {
            query?: {
                days?: components["schemas"]["days"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Métricas agregadas de la guardia en el periodo. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaAnalyticsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getPersonaPolicyAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Entradas de auditoría de persona. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaPolicyAuditResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    listPersonaContactOverrides: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Overrides por contacto. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaContactOverridesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    putPersonaContactOverride: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                contactId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaContactOverrideWriteRequest"];
            };
        };
        responses: {
            /** @description Overrides actualizados. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaContactOverridesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    deletePersonaContactOverride: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                contactId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaContactOverrideDeleteRequest"];
            };
        };
        responses: {
            /** @description Overrides actualizados. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaContactOverridesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listPersonaContactOverrideAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Auditoría de overrides por contacto. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaContactOverrideAuditResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    runPersonaCuration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaCurationRunRequest"];
            };
        };
        responses: {
            /** @description Resultado auditado de la curación. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaCurationRun"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listPersonaCurationRuns: {
        parameters: {
            query?: {
                limit?: components["schemas"]["PageLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Ejecuciones recientes de curación. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaCurationRunsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listPersonaGuardEvents: {
        parameters: {
            query?: {
                cursor?: components["schemas"]["PageCursor"];
                limit?: components["schemas"]["PageLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de eventos de guardia. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaGuardEventsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    updatePersonaGuardEvent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                eventId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaGuardEventPatchRequest"];
            };
        };
        responses: {
            /** @description Evento actualizado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaGuardEvent"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    testPersonaGuard: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaGuardTestRequest"];
            };
        };
        responses: {
            /** @description Veredicto, categorías, reglas y latencia de la evaluación. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaGuardTestResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getPersonaPolicy: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Política de persona efectiva y versión. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaPolicyResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    patchPersonaPolicy: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaPolicyPatchRequest"];
            };
        };
        responses: {
            /** @description Política efectiva tras el cambio. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaPolicyResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getPersonaPresets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Presets de persona disponibles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaPresetsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    listPersonaProfiles: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Perfiles y sidecar de persona. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaProfilesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    putPersonaProfileSidecar: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                profileKey: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaProfileSidecarWriteRequest"];
            };
        };
        responses: {
            /** @description Perfil con el sidecar actualizado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaProfileEntry"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    rollbackPersonaProfileSidecar: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                profileKey: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaProfileSidecarRollbackRequest"];
            };
        };
        responses: {
            /** @description Perfil con el sidecar restaurado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaProfileEntry"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getPersonaStats: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Estadísticas de guardia. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaGuardStatsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    listPersonaWikiFacts: {
        parameters: {
            query: {
                accountId: components["schemas"]["MemoryBotId"];
                status?: components["schemas"]["status"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Hechos generales y uso de cuota. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiFactsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    createPersonaWikiFact: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaWikiFactCreateRequest"];
            };
        };
        responses: {
            /** @description Hecho general creado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiFact"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    retractPersonaWikiFact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                factId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaWikiFactRetractRequest"];
            };
        };
        responses: {
            /** @description Hecho general retractado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiFact"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listPersonaWikiProposals: {
        parameters: {
            query: {
                accountId: components["schemas"]["MemoryBotId"];
                status?: components["schemas"]["properties-status"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Propuestas de wiki general. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiProposalsResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    createPersonaWikiProposal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaWikiProposalCreateRequest"];
            };
        };
        responses: {
            /** @description Propuesta creada en pending_review. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiProposal"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    approvePersonaWikiProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposalId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaWikiProposalApproveRequest"];
            };
        };
        responses: {
            /** @description Propuesta aprobada y hecho creado. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiProposalReviewResult"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    rejectPersonaWikiProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                proposalId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonaWikiProposalRejectRequest"];
            };
        };
        responses: {
            /** @description Propuesta rechazada. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonaWikiProposal"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    listAutomationProfiles: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Claves y nombres disponibles; no expone contenido de los perfiles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AutomationProfilesResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            503: components["responses"]["503"];
        };
    };
    listProfileInheritance: {
        parameters: {
            query?: {
                cursor?: components["schemas"]["PageCursor"];
                limit?: components["schemas"]["PageLimit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Herencia efectiva por conversación. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProfileInheritanceResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sesión y capacidades verificadas por Panel. En recovery incluye el diagnóstico y un cursor vacío del proceso. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            404: components["responses"]["404"];
            409: components["responses"]["409"];
            410: components["responses"]["410"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
    getSummary: {
        parameters: {
            query: {
                from: components["schemas"]["Timestamp"];
                to: components["schemas"]["Timestamp"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Conteos verificables del archivo y fecha mínima de una entrada archivada. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SummaryResponse"];
                };
            };
            401: components["responses"]["401"];
            403: components["responses"]["403"];
            422: components["responses"]["422"];
            503: components["responses"]["503"];
        };
    };
}
