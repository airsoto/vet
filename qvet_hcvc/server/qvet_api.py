#!/usr/bin/env python3
"""API privada de QVet_HCVC. Se publica únicamente detrás de Caddy con HTTPS.

Variables obligatorias: QVET_DB, QVET_PASSWORD_HASH.
Para crear el hash: python3 qvet_api.py hash-password
Para iniciar: python3 qvet_api.py serve
"""
from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import sys
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from importar_json import metadata
from busqueda_clinica import index_patient, index_ready, search

DB_PATH = Path(os.environ.get("QVET_DB", ""))
PASSWORD_HASH = os.environ.get("QVET_PASSWORD_HASH", "")
ALLOWED_ORIGIN = os.environ.get("QVET_ALLOWED_ORIGIN", "").rstrip("/")
SESSION_SECONDS = 8 * 60 * 60
MAX_REQUEST_BYTES = 8 * 1024 * 1024
LOGIN_WINDOW = 15 * 60
LOGIN_LIMIT = 5
failed_logins: dict[str, deque[float]] = defaultdict(deque)


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def unb64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def create_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=131072, r=8, p=1, maxmem=256 * 1024 * 1024)
    return f"scrypt$131072$8$1${b64(salt)}${b64(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        kind, n, r, p, salt, expected = encoded.split("$")
        if kind != "scrypt" or (int(n), int(r), int(p)) != (131072, 8, 1):
            return False
        actual = hashlib.scrypt(password.encode("utf-8"), salt=unb64(salt), n=int(n), r=int(r), p=int(p), maxmem=256 * 1024 * 1024)
        return hmac.compare_digest(actual, unb64(expected))
    except (ValueError, TypeError):
        return False


def database():
    db = sqlite3.connect(DB_PATH, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=15000")
    return db


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


class Handler(BaseHTTPRequestHandler):
    server_version = "QVetHCVC"

    def log_message(self, format, *args):
        # Evita que NHC y datos de pacientes aparezcan en los logs HTTP.
        pass

    def send_json(self, status: int, payload):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin")
        origin = self.headers.get("Origin", "")
        if ALLOWED_ORIGIN and origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        origin = self.headers.get("Origin", "")
        if ALLOWED_ORIGIN and origin == ALLOWED_ORIGIN:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Vary", "Origin")
            self.end_headers()
        else:
            self.send_json(403, {"error": "Origen no permitido"})

    def allowed_origin(self):
        origin = self.headers.get("Origin")
        return not origin or origin == ALLOWED_ORIGIN or (not ALLOWED_ORIGIN and urlsplit(origin).netloc == self.headers.get("Host", ""))

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_REQUEST_BYTES:
                return None
            return json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
            return None

    def authorized(self):
        header = self.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return False
        token = header[7:]
        if len(token) < 32 or len(token) > 128:
            return False
        try:
            hashed = token_hash(token)
        except UnicodeEncodeError:
            return False
        with database() as db:
            row = db.execute("SELECT vence FROM sesiones WHERE token_hash=?", (hashed,)).fetchone()
            return bool(row and row["vence"] > int(time.time()))

    def do_POST(self):
        path = urlsplit(self.path).path
        if not self.allowed_origin():
            return self.send_json(403, {"error": "Origen no permitido"})
        if path == "/api/login":
            ip = self.headers.get("X-Real-IP", "") if self.client_address[0] == "127.0.0.1" else self.client_address[0]
            ip = ip or self.client_address[0]
            attempts = failed_logins[ip]
            now = time.time()
            while attempts and attempts[0] < now - LOGIN_WINDOW:
                attempts.popleft()
            if len(attempts) >= LOGIN_LIMIT:
                return self.send_json(429, {"error": "Demasiados intentos. Espera 15 minutos."})
            data = self.read_json()
            password = data.get("password") if isinstance(data, dict) else None
            if not isinstance(password, str) or not verify_password(password, PASSWORD_HASH):
                attempts.append(now)
                return self.send_json(401, {"error": "Contraseña incorrecta"})
            attempts.clear()
            token = secrets.token_urlsafe(32)
            with database() as db:
                db.execute("DELETE FROM sesiones WHERE vence < ?", (int(now),))
                db.execute("INSERT INTO sesiones VALUES (?, ?)", (token_hash(token), int(now) + SESSION_SECONDS))
            return self.send_json(200, {"token": token, "expiresIn": SESSION_SECONDS})
        if path == "/api/logout":
            if not self.authorized():
                return self.send_json(401, {"error": "Sesión no válida"})
            token = self.headers["Authorization"][7:]
            with database() as db:
                db.execute("DELETE FROM sesiones WHERE token_hash=?", (token_hash(token),))
            return self.send_json(200, {"ok": True})
        return self.send_json(404, {"error": "Ruta inexistente"})

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/health":
            return self.send_json(200, {"ok": True})
        if not self.authorized():
            return self.send_json(401, {"error": "Inicia sesión"})
        if path == "/api/index":
            with database() as db:
                patients = [json.loads(row[0]) for row in db.execute("SELECT datos FROM indice")]
            return self.send_json(200, {"pacientes": patients})
        if path == "/api/buscar":
            query = parse_qs(urlsplit(self.path).query).get("q", [""])[0].strip()
            if len(query) > 120:
                return self.send_json(400, {"error": "Búsqueda demasiado larga"})
            with database() as db:
                if not index_ready(db):
                    return self.send_json(503, {"error": "El índice clínico todavía no está preparado"})
                try:
                    result = search(db, query)
                except ValueError as exc:
                    return self.send_json(400, {"error": str(exc)})
            return self.send_json(200, result)
        if path.startswith("/api/paciente/"):
            nhc = unquote(path[len("/api/paciente/"):])
            with database() as db:
                row = db.execute("SELECT datos FROM pacientes WHERE nhc=?", (nhc,)).fetchone()
            return self.send_json(200, json.loads(row[0])) if row else self.send_json(404, {"error": "Historia no encontrada"})
        return self.send_json(404, {"error": "Ruta inexistente"})

    def do_PUT(self):
        path = urlsplit(self.path).path
        if not self.allowed_origin():
            return self.send_json(403, {"error": "Origen no permitido"})
        if not self.authorized():
            return self.send_json(401, {"error": "Inicia sesión"})
        if not path.startswith("/api/paciente/"):
            return self.send_json(404, {"error": "Ruta inexistente"})
        nhc = unquote(path[len("/api/paciente/"):])
        patient = self.read_json()
        if not isinstance(patient, dict) or str(patient.get("NHC", "")) != nhc or not isinstance(patient.get("visitas"), list):
            return self.send_json(400, {"error": "Ficha inválida"})
        patient["visitas"] = sorted(patient["visitas"], key=lambda v: str(v.get("FechaVisita", "")) if isinstance(v, dict) else "")
        if any(not isinstance(v, dict) for v in patient["visitas"]):
            return self.send_json(400, {"error": "Visitas inválidas"})
        with database() as db:
            if not db.execute("SELECT 1 FROM pacientes WHERE nhc=?", (nhc,)).fetchone():
                return self.send_json(404, {"error": "Historia no encontrada"})
            db.execute("UPDATE pacientes SET datos=? WHERE nhc=?", (json.dumps(patient, ensure_ascii=False, separators=(",", ":")), nhc))
            db.execute("UPDATE indice SET datos=? WHERE nhc=?", (json.dumps(metadata(patient), ensure_ascii=False, separators=(",", ":")), nhc))
            if index_ready(db):
                index_patient(db, patient)
        return self.send_json(200, {"ok": True})


def main():
    if len(sys.argv) == 2 and sys.argv[1] == "hash-password":
        first = getpass.getpass("Contraseña nueva: ")
        second = getpass.getpass("Repite la contraseña: ")
        if len(first) < 16 or first != second:
            raise SystemExit("La contraseña debe tener al menos 16 caracteres y coincidir.")
        print(create_hash(first))
        return
    if len(sys.argv) != 2 or sys.argv[1] != "serve":
        raise SystemExit(__doc__)
    if not DB_PATH.is_file() or not PASSWORD_HASH:
        raise SystemExit("Configura QVET_DB y QVET_PASSWORD_HASH antes de iniciar la API.")
    host = os.environ.get("QVET_HOST", "127.0.0.1")
    port = int(os.environ.get("QVET_PORT", "8765"))
    ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
