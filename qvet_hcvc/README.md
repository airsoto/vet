# QVet_HCVC

**Instalación actual en vetbotai.com:** este VPS ya utiliza Caddy. Sigue `deploy/CADDY.md` y no la sección antigua de Nginx/Certbot que aparece más abajo. La dirección prevista es `https://vetbotai.com/qvet_hcvc/`.

**Actualización de búsqueda clínica:** sigue `deploy/ACTUALIZAR_BUSQUEDA.md`. La API necesita un índice de texto en la base activa; no basta con copiar `app.js`. La nueva búsqueda se hace únicamente en Diagnóstico, Anamnesis y Tratamiento, muestra un fragmento resaltado y conserva las ediciones existentes del servidor.

Visor privado de historias clínicas veterinarias. El código puede ser público, pero **la base clínica y el hash de la contraseña permanecen únicamente en Contabo**. La página se sirve desde Contabo en `https://13.140.171.254/qvet_hcvc/`; la dirección `https://airsoto.github.io/vet/qvet_hcvc/` sería GitHub Pages, no esta instalación privada.

## Qué subir

Hay dos entregables separados:

- `qvet-hcvc-codigo.zip`: web, API y configuración; no contiene historias ni contraseñas. Es el único contenido apto para el repositorio público.
- `qvet-hcvc-datos.sqlite3`: base clínica privada. **Nunca** subir a GitHub ni copiar dentro de `/var/www`.

No subas la carpeta local `GestorPacientes` completa: también contiene `pacientes.json`, archivos Excel y fragmentos JSON antiguos con datos personales. Las ediciones de fichas y visitas de la nueva web se guardan en SQLite, no en el navegador.

## Instalación manual en Contabo

Estos comandos están preparados para Ubuntu/Debian con `systemd` y Nginx, en un VPS nuevo. Si ya alojas otros sitios, revisa la configuración de Nginx antes de activar el sitio para evitar conflictos. Necesitas acceso SSH de administrador; la contraseña de esta web será distinta de la contraseña SSH/root.

Desde **tu ordenador**, situándote en la carpeta de los dos entregables:

```bash
scp qvet-hcvc-codigo.zip qvet-hcvc-datos.sqlite3 root@13.140.171.254:/root/
ssh root@13.140.171.254
```

En el **VPS**:

```bash
apt update
apt install -y nginx python3 unzip snapd
id qvet-hcvc || useradd --system --home /var/lib/qvet-hcvc --shell /usr/sbin/nologin qvet-hcvc
install -d -o root -g root -m 755 /opt/qvet-hcvc /var/www/qvet-hcvc /var/www/certbot
install -d -o qvet-hcvc -g qvet-hcvc -m 700 /var/lib/qvet-hcvc
unzip -o /root/qvet-hcvc-codigo.zip -d /opt/qvet-hcvc
install -o qvet-hcvc -g qvet-hcvc -m 600 /root/qvet-hcvc-datos.sqlite3 /var/lib/qvet-hcvc/qvet.sqlite3
install -o root -g root -m 644 /opt/qvet-hcvc/index.html /opt/qvet-hcvc/app.js /opt/qvet-hcvc/styles.css /opt/qvet-hcvc/favicon.svg /var/www/qvet-hcvc/
install -o root -g root -m 644 /opt/qvet-hcvc/deploy/qvet-api.service /etc/systemd/system/qvet-api.service
```

Crea una contraseña **única** de 16 caracteres o más. Este comando la pide sin mostrarla y devuelve un hash; no guarda la contraseña en el código:

```bash
python3 /opt/qvet-hcvc/server/qvet_api.py hash-password
```

Guarda el hash resultante en `/etc/qvet-hcvc.env` (puedes usar `nano`). El archivo debe contener **estas dos líneas**; sustituye `PEGA_AQUI_EL_HASH` por la salida completa del comando anterior:

```text
QVET_DB=/var/lib/qvet-hcvc/qvet.sqlite3
QVET_PASSWORD_HASH=PEGA_AQUI_EL_HASH
```

Después:

```bash
chmod 600 /etc/qvet-hcvc.env
chown root:root /etc/qvet-hcvc.env
systemctl daemon-reload
systemctl enable --now qvet-api
curl -fsS http://127.0.0.1:8765/api/health
```

El último comando debe responder `{"ok":true}`. La API escucha solo en `127.0.0.1`; no abras el puerto 8765 en el cortafuegos.

### HTTPS sobre la IP

No publiques esta web clínica por HTTP. Para el certificado de la IP necesitas Certbot **5.4 o posterior**. Comprueba `certbot --version`. Si la versión de `apt` es antigua, instala/actualiza Certbot desde `snap`:

```bash
snap install core
snap refresh core
snap install --classic certbot
ln -s /snap/bin/certbot /usr/local/bin/certbot
certbot --version
```

Si ya existe `/usr/local/bin/certbot`, no repitas el enlace. Asegúrate de que los puertos 80 y 443 estén abiertos. Primero configura HTTP solo para la validación del certificado:

```bash
install -o root -g root -m 644 /opt/qvet-hcvc/deploy/nginx-http-bootstrap.conf /etc/nginx/sites-available/qvet-hcvc
ln -s /etc/nginx/sites-available/qvet-hcvc /etc/nginx/sites-enabled/qvet-hcvc
nginx -t
systemctl reload nginx
```

Si el sitio por defecto de Nginx ocupa la IP, desactívalo antes de probar, sin borrar su archivo: `unlink /etc/nginx/sites-enabled/default`. Si ya tienes otros sitios, no uses `unlink` sin revisarlos.

Pide el certificado con la versión actual de Certbot:

```bash
certbot certonly --preferred-profile shortlived --webroot --webroot-path /var/www/certbot --ip-address 13.140.171.254
```

Certbot solicitará un correo y aceptar sus condiciones. El certificado de IP dura **6 días**, por lo que la renovación automática es imprescindible. Activa la configuración final y un hook de recarga:

```bash
install -o root -g root -m 644 /opt/qvet-hcvc/deploy/nginx-qvet-hcvc.conf /etc/nginx/sites-available/qvet-hcvc
nginx -t
systemctl reload nginx
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
install -o root -g root -m 755 /opt/qvet-hcvc/deploy/reload-nginx.sh /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
systemctl enable --now snap.certbot.renew.timer
certbot renew --dry-run
```

Si `snap.certbot.renew.timer` no existe, consulta `systemctl list-timers '*certbot*'` y activa el temporizador instalado. Finalmente visita `https://13.140.171.254/qvet_hcvc/`. Una petición sin sesión a `https://13.140.171.254/api/index` debe devolver HTTP 401.

## Seguridad y mantenimiento

- El acceso web solo autoriza a la API de historias; no concede acceso SSH, `root`, archivos generales del VPS ni panel de Contabo.
- Usa una contraseña distinta de la del VPS y no la envíes por chat ni la publiques. El hash tampoco debe ir al repositorio.
- Haz copias cifradas y periódicas de `/var/lib/qvet-hcvc/qvet.sqlite3`; los cambios de la web se guardan ahí. Para una copia en caliente usa `sqlite3 .backup` o detén temporalmente el servicio, no copies un archivo abierto sin más.
- Para cambiar la contraseña, genera otro hash, reemplázalo en `/etc/qvet-hcvc.env` y reinicia `qvet-api`. Las sesiones ya emitidas siguen vigentes hasta caducar; para revocarlas de inmediato, vacía la tabla `sesiones`.
- La aplicación es de una sola contraseña compartida y no incorpora usuarios individuales ni auditoría de quién editó cada historia. Para uso multiusuario clínico, conviene añadir cuentas individuales y registro de cambios.

Las instrucciones del certificado IP siguen la [guía de Let's Encrypt](https://letsencrypt.org/2026/03/11/shorter-certs-certbot).
