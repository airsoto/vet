#!/usr/bin/env python3
"""Crea/reconstruye el índice clínico de QVet sin reemplazar la base de pacientes.

Uso: python3 indexar_historia.py /var/lib/qvet-hcvc/qvet.sqlite3
Detener qvet-api y hacer una copia de la base antes de ejecutarlo en el VPS.
"""
from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

from busqueda_clinica import create_schema, index_patient


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    path = Path(sys.argv[1])
    if not path.is_file():
        raise SystemExit(f"No existe la base: {path}")
    db = sqlite3.connect(path, timeout=30)
    try:
        db.execute("PRAGMA busy_timeout=30000")
        db.execute("BEGIN IMMEDIATE")
        create_schema(db)
        db.execute("DELETE FROM historia_fts")
        db.execute("DELETE FROM historia_docs")
        patients = visits = 0
        for (encoded,) in db.execute("SELECT datos FROM pacientes"):
            visits += index_patient(db, json.loads(encoded))
            patients += 1
            if patients % 10000 == 0:
                print(f"Indexados {patients:,} pacientes", flush=True)
        db.commit()
        print(f"Índice clínico listo: {patients:,} pacientes y {visits:,} visitas con contenido.")
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
