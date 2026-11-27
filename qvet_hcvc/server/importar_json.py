#!/usr/bin/env python3
"""Importa el JSON original a una base SQLite privada sin cargarlo entero en RAM.

Uso: python3 importar_json.py /ruta/pacientes.json /ruta/privada/qvet.sqlite3
"""
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path


def objects(path):
    decoder = json.JSONDecoder()
    with open(path, encoding="utf-8") as stream:
        buf, ended, begun = "", False, False
        while True:
            if len(buf) < 262144 and not ended:
                part = stream.read(262144)
                ended = not part
                buf += part
            buf = buf.lstrip()
            if not begun:
                if not buf.startswith("["):
                    raise ValueError("Se esperaba un array JSON")
                buf, begun = buf[1:], True
            buf = buf.lstrip(" \t\n\r,")
            if buf.startswith("]"):
                return
            try:
                obj, end = decoder.raw_decode(buf)
            except json.JSONDecodeError:
                if ended:
                    raise ValueError("JSON incompleto o inválido") from None
                part = stream.read(262144)
                ended = not part
                buf += part
                continue
            buf = buf[end:]
            yield obj


def text(value):
    return "" if value is None else str(value).strip()


def normalize(obj):
    visits = sorted(obj.get("visitas") or [], key=lambda v: text(v.get("FechaVisita")))
    for field in ("PACIENTE", "NIF", "cp", "CLINICA", "chip", "telsms"):
        if not text(obj.get(field)):
            found = next((v[field] for v in reversed(visits) if text(v.get(field))), None)
            if found is not None:
                obj[field] = found
        if text(obj.get(field)):
            for visit in visits:
                if text(visit.get(field)) == text(obj[field]):
                    visit.pop(field, None)
    obj["visitas"] = visits
    return obj


def metadata(obj):
    visits = obj["visitas"]
    return {"nhc": text(obj.get("NHC")), "nombre": text(obj.get("PACIENTE")),
            "propietario": text(obj.get("CLIENTE")), "especie": text(obj.get("ESPECIE")),
            "raza": text(obj.get("RAZA")), "sexo": text(obj.get("SEXO")),
            "edad": text(obj.get("EDAD")), "nacimiento": text(obj.get("FECHANACIMIENTO")),
            "ultima": text(visits[-1].get("FechaVisita")) if visits else "",
            "visitas": len(visits)}


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    if not source.is_file():
        raise SystemExit(f"No existe {source}")
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise SystemExit(f"La base ya existe: {target}. Indica una ruta nueva para evitar sobrescribirla.")
    fd, temporary = tempfile.mkstemp(prefix=".qvet-import-", suffix=".sqlite3", dir=target.parent)
    os.close(fd)
    db = sqlite3.connect(temporary)
    try:
        db.execute("PRAGMA journal_mode=DELETE")
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("CREATE TABLE pacientes (nhc TEXT PRIMARY KEY, datos TEXT NOT NULL)")
        db.execute("CREATE TABLE indice (nhc TEXT PRIMARY KEY, datos TEXT NOT NULL)")
        db.execute("CREATE TABLE sesiones (token_hash TEXT PRIMARY KEY, vence INTEGER NOT NULL)")
        count = visits = 0
        for obj in objects(source):
            nhc = text(obj.get("NHC"))
            if not nhc:
                raise ValueError(f"Paciente sin NHC en registro {count + 1}")
            obj["NHC"] = nhc
            obj = normalize(obj)
            try:
                db.execute("INSERT INTO pacientes (nhc, datos) VALUES (?, ?)", (nhc, json.dumps(obj, ensure_ascii=False, separators=(",", ":"))))
                db.execute("INSERT INTO indice (nhc, datos) VALUES (?, ?)", (nhc, json.dumps(metadata(obj), ensure_ascii=False, separators=(",", ":"))))
            except sqlite3.IntegrityError:
                raise ValueError(f"NHC duplicado: {nhc}") from None
            count += 1
            visits += len(obj["visitas"])
            if count % 1000 == 0:
                db.commit()
                print(f"{count:,} pacientes importados", flush=True)
        db.commit()
        db.execute("PRAGMA optimize")
        db.close()
        os.chmod(temporary, 0o600)
        os.replace(temporary, target)
        print(f"Listo: {count:,} pacientes y {visits:,} visitas. Base: {target}")
    except BaseException:
        db.close()
        Path(temporary).unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    main()
