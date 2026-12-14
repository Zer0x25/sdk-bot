FROM python:3.15-slim@sha256:b70a7fb3e60ceaf202ec9643be7d05cfddd334840ec58c54cda64242d743e41d

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STT_MODEL=base \
    STT_DEVICE=cpu \
    STT_COMPUTE_TYPE=int8 \
    STT_CACHE=/var/lib/sdk-bot-stt/models \
    STT_PORT=9000

# Base actualizada a los paquetes de seguridad vigentes de Debian (M5/Trivy).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Deps primero (capa cacheable). faster-whisper tira de torch/ctranslate2.
COPY apps/stt/requirements.txt /app/stt/requirements.txt
RUN pip install --no-cache-dir -r /app/stt/requirements.txt

# pip/setuptools son solo herramienta de build: al retirarlos (y el bundle de
# ensurepip) la imagen deja de cargar el inventario vendored viejo del pip de
# la base Python 3.13 (msgpack/urllib3/setuptools) que marca el gate Trivy.
RUN pip uninstall -y setuptools pip && rm -rf /usr/local/lib/python3.*/ensurepip

COPY apps/stt /app/stt

# El modelo se descarga en runtime al primer uso y se cachea en el volumen
# montado en STT_CACHE (ver compose.yml). No lo bajamos en build para
# mantener la imagen ligera y permitir swapear de modelo sin rebuild.
RUN mkdir -p /var/lib/sdk-bot-stt/models

WORKDIR /app/stt
EXPOSE 9000
CMD ["python", "server.py"]
