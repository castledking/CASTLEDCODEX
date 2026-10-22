#!/usr/bin/with-contenv bash
# Installs repo-provided custom artisan commands into the BookStack app directory.
#
# The LinuxServer BookStack image bakes the upstream app into /app/www and replaces
# it on every image update, so anything dropped straight into /app/www is lost on the
# next pull. The image has no supported hook for custom console commands (the
# /custom_commands bind mount is a no-op), so we copy them in at container start.
#
# Only files that do not already exist in the image's app directory are copied. This
# keeps the image's own upstream commands intact, so a repo copy of BookStack can
# never downgrade the shipped app on an image update.
set -u

SRC="/custom_commands"
DST="/app/www/app/Console/Commands"

if [ ! -d "$SRC" ] || [ ! -d "$DST" ]; then
    echo "[custom-commands] source or destination missing, skipping"
    exit 0
fi

for file in "$SRC"/*; do
    [ -f "$file" ] || continue

    name="$(basename "$file")"
    case "$name" in
        *.php) ;;
        *) continue ;;
    esac

    if [ -e "$DST/$name" ]; then
        continue
    fi

    if cp "$file" "$DST/$name"; then
        chown root:root "$DST/$name" 2>/dev/null || true
        chmod 644 "$DST/$name" 2>/dev/null || true
        echo "[custom-commands] installed $name"
    else
        echo "[custom-commands] failed to install $name"
    fi
done
