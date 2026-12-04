#!/usr/bin/env bash
# Kit cifrado de recuperación: reúne los secretos que NO están dentro del
# volumen de estado (Compose, Brain, panel y frase del backup) para poder
# reconstruir el stack tras perder el host.
#
# El kit se cifra con una frase DISTINTA de la del backup. Esa frase no se
# incluye en el kit: debe guardarse en un gestor de contraseñas o medio externo.
#
# Uso: deploy/backup/recovery-kit.sh [--dry-run] [--output-dir DIR]

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
CONFIG_FILE="${SDK_BOT_BACKUP_CONFIG:-$HOME/.config/sdk-bot/backup.env}"

if [[ -r "$CONFIG_FILE" ]]; then
    # shellcheck source=/dev/null
    . "$CONFIG_FILE"
fi

BACKUP_DIR="${BACKUP_DIR:-$HOME/backups/sdk-bot}"
COMPOSE_ENV_FILE="${COMPOSE_ENV_FILE:-$HOME/.config/sdk-bot/compose.env}"
BACKUP_PASSPHRASE_FILE="${BACKUP_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/backup-passphrase}"
KIT_DIR="${RECOVERY_KIT_DIR:-$HOME/recovery-kit}"
KIT_PASSPHRASE_FILE="${RECOVERY_KIT_PASSPHRASE_FILE:-$HOME/.config/sdk-bot/recovery-kit-passphrase}"
KIT_RETAIN="${RECOVERY_KIT_RETAIN:-0}"

DRY_RUN=0
while (($# > 0)); do
    case "$1" in
        --dry-run) DRY_RUN=1; shift ;;
        --output-dir)
            [[ $# -ge 2 ]] || { printf 'Falta el valor de --output-dir.\n' >&2; exit 2; }
            KIT_DIR="$2"
            shift 2
            ;;
        -h|--help)
            sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
            printf '\nUso: %s [--dry-run] [--output-dir DIR]\n' "$0"
            exit 0
            ;;
        *) printf 'Argumento desconocido: %s\n' "$1" >&2; exit 2 ;;
    esac
done

log() {
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
    log "ERROR: $*" >&2
    exit 1
}

[[ "$KIT_RETAIN" =~ ^[0-9]+$ ]] || die "RECOVERY_KIT_RETAIN debe ser un entero >= 0."

command -v docker >/dev/null || die "docker no está disponible."
command -v gpg >/dev/null || die "gpg no está disponible."
command -v openssl >/dev/null || die "openssl no está disponible."
command -v python3 >/dev/null || die "python3 no está disponible."
command -v sha256sum >/dev/null || die "sha256sum no está disponible."
command -v tar >/dev/null || die "tar no está disponible."

case "$KIT_DIR/" in
    "$BACKUP_DIR/"*) die "RECOVERY_KIT_DIR no puede estar dentro de BACKUP_DIR ($BACKUP_DIR)." ;;
esac
case "$KIT_PASSPHRASE_FILE/" in
    "$KIT_DIR/"*) die "La frase del kit no puede estar dentro de RECOVERY_KIT_DIR." ;;
    "$BACKUP_DIR/"*) die "La frase del kit no puede estar dentro de BACKUP_DIR." ;;
esac

SOURCES=(
    "$COMPOSE_ENV_FILE|config/sdk-bot/compose.env"
    "$CONFIG_FILE|config/sdk-bot/backup.env"
    "$BACKUP_PASSPHRASE_FILE|config/sdk-bot/backup-passphrase"
    "$REPO_ROOT/brain/.env|repo/brain/.env"
    "$REPO_ROOT/gateway/panel/.env|repo/gateway/panel/.env"
)

if [[ -r "$HOME/.config/systemd/user/sdk-bot-backup.service" ]]; then
    SOURCES+=("$HOME/.config/systemd/user/sdk-bot-backup.service|config/systemd/user/sdk-bot-backup.service")
fi
if [[ -r "$HOME/.config/systemd/user/sdk-bot-backup.timer" ]]; then
    SOURCES+=("$HOME/.config/systemd/user/sdk-bot-backup.timer|config/systemd/user/sdk-bot-backup.timer")
fi
if [[ -r "$HOME/.config/systemd/user/sdk-bot-backup-alert.service" ]]; then
    SOURCES+=("$HOME/.config/systemd/user/sdk-bot-backup-alert.service|config/systemd/user/sdk-bot-backup-alert.service")
fi

for entry in "${SOURCES[@]}"; do
    src="${entry%%|*}"
    dest="${entry#*|}"
    [[ -f "$src" && -r "$src" && -s "$src" ]] || die "Falta o está vacío el archivo requerido: $src"
    [[ -n "$dest" && "$dest" != *..* ]] || die "Ruta de destino inválida: $dest"
done

if [[ ! -e "$KIT_PASSPHRASE_FILE" ]]; then
    if (( DRY_RUN == 1 )); then
        log "Dry-run: se generaría la frase del kit en $KIT_PASSPHRASE_FILE."
    else
        mkdir -p "$(dirname -- "$KIT_PASSPHRASE_FILE")"
        chmod 700 "$(dirname -- "$KIT_PASSPHRASE_FILE")"
        openssl rand -base64 48 > "$KIT_PASSPHRASE_FILE"
        chmod 600 "$KIT_PASSPHRASE_FILE"
        log "Frase del kit generada: $KIT_PASSPHRASE_FILE"
        log "IMPORTANTE: guárdala en un gestor de contraseñas. No se incluye en el kit."
    fi
elif [[ ! -r "$KIT_PASSPHRASE_FILE" || ! -s "$KIT_PASSPHRASE_FILE" ]]; then
    die "No se puede leer la frase del kit: $KIT_PASSPHRASE_FILE"
fi

if (( DRY_RUN == 1 )); then
    log "Dry-run: ${#SOURCES[@]} archivos de secretos listos; salida en $KIT_DIR."
    log "No se crea el kit ni se escriben secretos."
    exit 0
fi

mkdir -p "$KIT_DIR"
chmod 700 "$KIT_DIR"

NAME="sdk-bot-recovery-$(date -u +%Y%m%dT%H%M%SZ)"
ARTIFACT_PATH="$KIT_DIR/$NAME.tar.gz.gpg"
SHA_NAME="$NAME.sha256"
META_NAME="$NAME.meta"
STAGE=""
VERIFY_DIR=""
TAR_PARTIAL=""
SUCCESS=0

cleanup() {
    local status=$?
    trap - EXIT INT TERM HUP
    [[ -n "$STAGE" ]] && rm -rf -- "$STAGE"
    [[ -n "$VERIFY_DIR" ]] && rm -rf -- "$VERIFY_DIR"
    [[ -n "$TAR_PARTIAL" ]] && rm -f -- "$TAR_PARTIAL"
    if (( SUCCESS == 0 )); then
        rm -f -- "$ARTIFACT_PATH" "$KIT_DIR/$SHA_NAME" "$KIT_DIR/$META_NAME"
    fi
    exit "$status"
}
trap cleanup EXIT INT TERM HUP

STAGE="$(mktemp -d "$KIT_DIR/.staging.XXXXXX")"
chmod 700 "$STAGE"

: > "$STAGE/SOURCES.txt"
for entry in "${SOURCES[@]}"; do
    src="${entry%%|*}"
    dest="${entry#*|}"
    mkdir -p "$STAGE/$(dirname -- "$dest")"
    cp -p -- "$src" "$STAGE/$dest"
    chmod 600 "$STAGE/$dest"
    printf '%s\t%s\n' "$dest" "$src" >> "$STAGE/SOURCES.txt"
done
chmod 600 "$STAGE/SOURCES.txt"

cat > "$STAGE/RESTORE.md" <<'EOF'
# Kit de recuperación de sdk-bot

Este kit contiene los secretos que no forman parte del volumen de estado.
No contiene la frase que lo cifra: esa frase debe estar en un gestor de
contraseñas o en un medio externo separado.

## Restauración

1. Descifrar el kit en un directorio privado:
   `gpg --output kit.tar.gz --decrypt sdk-bot-recovery-<UTC>.tar.gz.gpg`
2. Extraer: `tar -xzf kit.tar.gz`
3. Copiar `config/sdk-bot/compose.env`, `backup.env` y `backup-passphrase` a
   `~/.config/sdk-bot/` con permisos `0600`.
4. Copiar `repo/brain/.env` al repositorio en `brain/.env` y
   `repo/gateway/panel/.env` a `gateway/panel/.env`, también con `0600`.
5. Reinstalar las unidades con `bash deploy/backup/install-systemd.sh`.
6. Restaurar el volumen de datos siguiendo `deploy/backup/README.md`.
7. Verificar que `systemctl --user start sdk-bot-backup.service` y el arranque
   de Compose funcionan antes de dar por recuperado el host.

`SOURCES.txt` conserva la ruta original de cada archivo. `MANIFEST.json` y
`SHA256SUMS` permiten comprobar que el kit no fue alterado.
EOF

python3 - "$STAGE" "$NAME" "$REPO_ROOT" <<'PY'
import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone

stage, name, repo_root = sys.argv[1:4]
sources = {}
with open(os.path.join(stage, "SOURCES.txt"), encoding="utf-8") as fh:
    for line in fh:
        dest, src = line.rstrip("\n").split("\t", 1)
        sources[dest] = src

files = []
for dirpath, _, filenames in os.walk(stage):
    for filename in sorted(filenames):
        path = os.path.join(dirpath, filename)
        rel = os.path.relpath(path, stage)
        if rel in ("MANIFEST.json", "SHA256SUMS"):
            continue
        with open(path, "rb") as fh:
            digest = hashlib.sha256(fh.read()).hexdigest()
        st = os.stat(path)
        files.append({
            "path": rel,
            "source": sources.get(rel),
            "sha256": digest,
            "bytes": st.st_size,
            "mode": oct(st.st_mode & 0o777),
        })

try:
    commit = subprocess.run(
        ["git", "-C", repo_root, "rev-parse", "HEAD"],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
except (OSError, subprocess.CalledProcessError):
    commit = "unknown"

manifest = {
    "name": name,
    "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "hostname": os.uname().nodename,
    "repo_commit": commit,
    "files": files,
}
with open(os.path.join(stage, "MANIFEST.json"), "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, ensure_ascii=False, indent=2, sort_keys=True)
    fh.write("\n")
PY

(cd "$STAGE" && find . -type f ! -name SHA256SUMS -print0 \
    | sort -z | xargs -0 sha256sum > SHA256SUMS)

TAR_PARTIAL="$KIT_DIR/.$NAME.tar.gz.partial"
tar -C "$STAGE" -czf "$TAR_PARTIAL" .

log "Cifrando el kit con AES256..."
gpg --batch --yes --quiet --pinentry-mode loopback \
    --passphrase-file "$KIT_PASSPHRASE_FILE" --symmetric --cipher-algo AES256 \
    --output "$ARTIFACT_PATH" "$TAR_PARTIAL"
rm -f -- "$TAR_PARTIAL"
TAR_PARTIAL=""

log "Verificando el kit descifrado..."
VERIFY_DIR="$(mktemp -d "$KIT_DIR/.verify.XXXXXX")"
chmod 700 "$VERIFY_DIR"
gpg --batch --quiet --pinentry-mode loopback \
    --passphrase-file "$KIT_PASSPHRASE_FILE" --decrypt "$ARTIFACT_PATH" \
    | tar -xzf - -C "$VERIFY_DIR"
(cd "$VERIFY_DIR" && sha256sum -c SHA256SUMS >/dev/null)
[[ -s "$VERIFY_DIR/config/sdk-bot/backup-passphrase" ]] \
    || die "El kit verificado no contiene la frase del backup."
[[ -s "$VERIFY_DIR/config/sdk-bot/compose.env" ]] \
    || die "El kit verificado no contiene compose.env."
rm -rf -- "$VERIFY_DIR"
VERIFY_DIR=""

(cd "$KIT_DIR" && sha256sum "$NAME.tar.gz.gpg" > "$SHA_NAME")
ARTIFACT_HASH="$(cut -d' ' -f1 "$KIT_DIR/$SHA_NAME")"

cat > "$KIT_DIR/$META_NAME" <<EOF
name=$NAME
created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
hostname=$(hostname)
repo_commit=$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || printf 'unknown')
artifact=$NAME.tar.gz.gpg
sha256=$ARTIFACT_HASH
files=${#SOURCES[@]}
encrypted=true
EOF
chmod 600 "$KIT_DIR/$META_NAME" "$KIT_DIR/$SHA_NAME" "$ARTIFACT_PATH"
SUCCESS=1

if (( KIT_RETAIN > 0 )); then
    mapfile -t KITS < <(find "$KIT_DIR" -maxdepth 1 -type f \
        -name 'sdk-bot-recovery-*.tar.gz.gpg' -printf '%f\n' | sort)
    REMOVE_COUNT=$(( ${#KITS[@]} - KIT_RETAIN ))
    if (( REMOVE_COUNT > 0 )); then
        log "Rotando $REMOVE_COUNT kit(s) anteriores."
        for ((i = 0; i < REMOVE_COUNT; i++)); do
            old="$KITS[$i]"
            base="${old%.tar.gz.gpg}"
            rm -f -- "$KIT_DIR/$old" "$KIT_DIR/$base.sha256" "$KIT_DIR/$base.meta"
        done
    fi
elif (( ${#SOURCES[@]} > 0 )); then
    log "RECOVERY_KIT_RETAIN=0: no se borran kits anteriores automáticamente."
fi

log "Kit creado y verificado: $ARTIFACT_PATH ($ARTIFACT_HASH)"
log "Frase del kit: $KIT_PASSPHRASE_FILE (no se incluye en el kit)."
log "Guarda el .gpg y la frase en un gestor de contraseñas o medio externo separado."
