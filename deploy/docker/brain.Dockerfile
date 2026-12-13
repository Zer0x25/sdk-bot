FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Base actualizada a los paquetes de seguridad vigentes de Debian (M5/Trivy).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY apps/brain/requirements.txt apps/brain/requirements.txt
RUN pip install --no-cache-dir -r apps/brain/requirements.txt

COPY apps/brain apps/brain
COPY .env.tuning .env.tuning

ENV SDK_BRAIN_STATE_DIR=/app/brain
RUN mkdir -p /app/brain/logs /app/brain/profiles

WORKDIR /app/apps/brain
CMD ["python", "main.py"]
