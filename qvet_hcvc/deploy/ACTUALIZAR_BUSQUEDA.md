# Actualizar QVet_HCVC: búsqueda dentro del historial

La web activa utiliza `/var/lib/qvet-hcvc/qvet.sqlite3` en Contabo. **No subas ni reinstales** el JSON local, la base SQLite del PC ni el archivo `qvet-hcvc-datos.sqlite3` antiguo: podrían sustituir ediciones hechas desde la web. El ZIP de esta actualización solo contiene código.

## Desde el PC

```bash
scp /home/angel/Documents/Codex/2026-11-25/tengo-x20/outputs/qvet-hcvc-actualizacion-busqueda.zip root@13.140.171.254:/root/
ssh root@13.140.171.254
```

## En el VPS

Haz una copia de la base **con la API detenida**. El índice de texto se creará sobre la base actual y conservará las posibles ediciones hechas en la web. Hace falta espacio libre para la copia y el índice.

```bash
df -h /var/lib/qvet-hcvc
systemctl stop qvet-api
install -d -m 700 /root/qvet-backups
cp -a /var/lib/qvet-hcvc/qvet.sqlite3 /root/qvet-backups/qvet-antes-busqueda-$(date +%Y%m%d-%H%M%S).sqlite3
ls -lh /root/qvet-backups/
unzip -o /root/qvet-hcvc-actualizacion-busqueda.zip -d /opt/qvet-hcvc
runuser -u qvet-hcvc -- python3 /opt/qvet-hcvc/server/indexar_historia.py /var/lib/qvet-hcvc/qvet.sqlite3
```

Espera a que el indexador indique `Índice clínico listo`. Si falla, **no copies aún los archivos de la web**; vuelve a iniciar la API con `systemctl start qvet-api` y comunica el error. La funcionalidad anterior seguirá disponible.

Si el índice terminó bien:

```bash
systemctl start qvet-api
curl -fsS http://127.0.0.1:8765/api/health
install -o root -g root -m 644 /opt/qvet-hcvc/index.html /opt/qvet-hcvc/app.js /opt/qvet-hcvc/styles.css /var/www/qvet-hcvc/
curl -sS -o /dev/null -w '%{http_code}\n' 'https://vetbotai.com/qvet_hcvc/api/buscar?q=renal'
```

La última petición, sin contraseña, debe devolver `401`. Recarga `https://vetbotai.com/qvet_hcvc/` con `Ctrl+Shift+R`, entra con tu contraseña de QVet y prueba el nuevo campo **Texto de la historia clínica**. El índice busca solo en Diagnóstico, Anamnesis y Tratamiento; la búsqueda existente por paciente/propietario/NHC sigue separada. Una búsqueda muy amplia devuelve un máximo de 500 casos y pide afinar los términos.

La nueva versión no borra las visitas vacías de la base activa. El JSON local depurado y su copia `pacientes_antigua.json` permanecen en el PC; limpiar también la base activa es una operación aparte.
