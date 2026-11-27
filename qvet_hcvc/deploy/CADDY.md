# QVet_HCVC en el VPS actual con Caddy

El VPS ya sirve `vetbotai.com` y `api.vetbotai.com` con Caddy. No detengas Caddy ni actives Nginx. La URL de QVet será `https://vetbotai.com/qvet_hcvc/`.

1. Sube el `app.js` actualizado desde el PC a `/root/app.js` con `scp`. En el VPS: `install -o root -g root -m 644 /root/app.js /var/www/qvet-hcvc/app.js`.
2. Haz copia de `/etc/caddy/Caddyfile`: `cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.antes-qvet`.
3. Edita con `nano /etc/caddy/Caddyfile`, conservando el bloque de `api.vetbotai.com` y cambiando el bloque de `vetbotai.com` según el ejemplo `Caddyfile.vetbotai.com`.
4. Valida: `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`. Si hay errores, no recargues.
5. Aplica sin detener Caddy: `systemctl reload caddy`.
6. Comprueba `https://vetbotai.com/qvet_hcvc/`. Una petición GET sin sesión con `curl -sS -o /dev/null -w '%{http_code}\n' https://vetbotai.com/qvet_hcvc/api/index` debe devolver 401.

La API sigue escuchando solo en `127.0.0.1:8765`. La base está en `/var/lib/qvet-hcvc/qvet.sqlite3`, fuera del directorio público. La contraseña de la web no tiene relación con SSH ni `root`.
