FROM python:3.15-slim@sha256:b70a7fb3e60ceaf202ec9643be7d05cfddd334840ec58c54cda64242d743e41d

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Base actualizada a los paquetes de seguridad vigentes de Debian (M5/Trivy).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY apps/brain/requirements.txt apps/brain/requirements.txt
RUN pip install --no-cache-dir -r apps/brain/requirements.txt

# pip/setuptools son solo herramienta de build: al retirarlos (y el bundle de
# ensurepip) la imagen deja de cargar el inventario vendored viejo del pip de
# la base Python 3.13 (msgpack/urllib3/setuptools) que marca el gate Trivy.
RUN pip uninstall -y setuptools pip && rm -rf /usr/local/lib/python3.*/ensurepip

COPY apps/brain apps/brain
COPY .env.tuning .env.tuning

ENV SDK_BRAIN_STATE_DIR=/app/brain
RUN mkdir -p /app/brain/logs /app/brain/profiles

WORKDIR /app/apps/brain
CMD ["python", "main.py"]
