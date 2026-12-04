"""Índice de texto de las visitas; no incluye nombre, NHC ni propietario en la búsqueda."""
from __future__ import annotations

import re
import sqlite3

CLINICAL_FIELDS = (("Diagnóstico", "Diagnostico"), ("Anamnesis", "Anamnesis"), ("Tratamiento", "tratamiento"))
START_MARK = "\x01"
END_MARK = "\x02"


def visit_text(visit: dict) -> str:
    parts = []
    for label, key in CLINICAL_FIELDS:
        value = visit.get(key)
        if value is not None and str(value).strip():
            parts.append(f"{label}: {str(value).strip()}")
    return "\n".join(parts)


def create_schema(db: sqlite3.Connection) -> None:
    db.execute("CREATE TABLE IF NOT EXISTS historia_docs (id INTEGER PRIMARY KEY, nhc TEXT NOT NULL, fecha TEXT NOT NULL)")
    db.execute("CREATE INDEX IF NOT EXISTS idx_historia_docs_nhc ON historia_docs(nhc)")
    db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS historia_fts USING fts5(texto, tokenize='unicode61 remove_diacritics 2')")


def index_ready(db: sqlite3.Connection) -> bool:
    names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE name IN ('historia_docs', 'historia_fts')")}
    return names == {"historia_docs", "historia_fts"}


def index_patient(db: sqlite3.Connection, patient: dict) -> int:
    nhc = str(patient["NHC"])
    ids = [row[0] for row in db.execute("SELECT id FROM historia_docs WHERE nhc=?", (nhc,))]
    for doc_id in ids:
        db.execute("DELETE FROM historia_fts WHERE rowid=?", (doc_id,))
    db.execute("DELETE FROM historia_docs WHERE nhc=?", (nhc,))
    added = 0
    for visit in patient.get("visitas", []):
        content = visit_text(visit)
        if not content:
            continue
        cursor = db.execute("INSERT INTO historia_fts(texto) VALUES (?)", (content,))
        db.execute("INSERT INTO historia_docs(id, nhc, fecha) VALUES (?, ?, ?)",
                   (cursor.lastrowid, nhc, str(visit.get("FechaVisita") or "")))
        added += 1
    return added


def parse_query(query: str) -> str:
    words = re.findall(r"[^\W_]+", query[:120], flags=re.UNICODE)
    words = words[:8]
    if not words or any(len(word) < 2 for word in words):
        raise ValueError("Escribe palabras de al menos dos caracteres")
    return " AND ".join(f'"{word}"*' for word in words)


def search(db: sqlite3.Connection, query: str, patient_limit: int = 500, visit_limit: int = 12000) -> dict:
    expression = parse_query(query)
    rows = db.execute(
        """SELECT historia_docs.nhc, historia_docs.fecha,
                  snippet(historia_fts, 0, ?, ?, ' … ', 24) AS fragmento
           FROM historia_fts JOIN historia_docs ON historia_docs.id = historia_fts.rowid
           WHERE historia_fts MATCH ? ORDER BY rank LIMIT ?""",
        (START_MARK, END_MARK, expression, visit_limit + 1),
    )
    results = []
    seen = set()
    scanned = 0
    for nhc, fecha, fragmento in rows:
        scanned += 1
        if scanned > visit_limit:
            break
        if nhc in seen:
            continue
        seen.add(nhc)
        results.append({"nhc": nhc, "fecha": fecha, "fragmento": fragmento})
        if len(results) >= patient_limit:
            break
    return {"resultados": results, "limitado": len(results) >= patient_limit or scanned > visit_limit}
