"""List models using the durable provider configuration and Brain adapters."""

from __future__ import annotations

from provider_registry import discover_models
from provider_store import ProviderConfigError, ProviderStore


def list_provider_models(kind: str) -> int:
    try:
        providers = ProviderStore().data()["providers"]
        provider = next((item for item in providers if item.get("kind") == kind), None)
        if not provider:
            print(f"No hay un proveedor {kind} configurado en ai_providers.json.")
            return 1
        result = discover_models(provider, limit=50)
        if not result["available"]:
            print(f"No se pudo listar el catálogo: {result['code'] or 'DISCOVERY_UNAVAILABLE'}")
            return 1
        print(f"Modelos disponibles en {provider['name']}:")
        for model in result["items"]:
            print(f"- {model}")
        return 0
    except ProviderConfigError as error:
        print(f"No se pudo leer la configuración IA: {error}")
        return 1

