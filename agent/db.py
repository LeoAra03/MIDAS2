"""Acceso a PostgreSQL del agente MIDAS: esquema idempotente, índices, higiene y retención."""

from __future__ import annotations

import hashlib
import os
import threading
import time
from typing import Any

import psycopg
from psycopg.rows import dict_row

DSN = os.environ.get("DATABASE_URL", "").split("?")[0]
_lock = threading.RLock()
_conn: psycopg.Connection[Any] | None = None

SCHEMA = """
create table if not exists agt_settings(k text primary key, v text);
create table if not exists agt_leads(
 id serial primary key, name text, domain text unique, email text, email_hash text,
 city text, country text, vertical text, website text, status text default 'new',
 score int default 0, value_usd int default 0, notes text,
 created_at timestamptz default now(), updated_at timestamptz default now(),
 sent_at timestamptz, touches int default 0, replied_at timestamptz, unsub bool default false);
create table if not exists agt_msgs(
 id serial primary key, lead_id int references agt_leads(id) on delete cascade,
 step int default 1, subject text, body text, status text default 'draft', error text,
 created_at timestamptz default now(), sent_at timestamptz);
create table if not exists agt_runs(
 id serial primary key, started_at timestamptz default now(), finished_at timestamptz, summary text);
create table if not exists agt_suppressions(
 email_hash text primary key, email text not null, reason text not null default 'unsubscribe',
 created_at timestamptz not null default now());
"""

MIGRATIONS = """
alter table agt_leads add column if not exists email_hash text;
alter table agt_leads add column if not exists updated_at timestamptz default now();
alter table agt_leads add column if not exists enrich_tries int not null default 0;
alter table agt_msgs add column if not exists tries int not null default 0;
alter table agt_msgs add column if not exists variant text not null default 'A';
alter table agt_msgs add column if not exists opened_at timestamptz;
alter table agt_msgs add column if not exists clicked_at timestamptz;
alter table agt_msgs add column if not exists llm_model text;
alter table agt_msgs add column if not exists prompt_version text;
alter table agt_runs add column if not exists ok boolean;
alter table agt_runs add column if not exists duration_ms int;
alter table agt_runs add column if not exists llm_model text;

create index if not exists idx_agt_leads_status on agt_leads(status);
create index if not exists idx_agt_leads_created_status on agt_leads(status, created_at);
create index if not exists idx_agt_msgs_status_created on agt_msgs(status, created_at);
create index if not exists idx_agt_msgs_variant_status on agt_msgs(variant, status);
create index if not exists idx_agt_runs_started on agt_runs(started_at desc);
"""


def email_hash(email: str) -> str:
    return hashlib.sha256(email.strip().lower().encode()).hexdigest()


def _connect() -> psycopg.Connection[Any]:
    global _conn
    if _conn is not None and not _conn.closed:
        return _conn
    if not DSN:
        raise RuntimeError("DATABASE_URL no configurada")
    last: Exception | None = None
    for _ in range(10):
        try:
            _conn = psycopg.connect(DSN, autocommit=True, connect_timeout=5)
            return _conn
        except psycopg.OperationalError as exc:
            last = exc
            time.sleep(1)
    raise RuntimeError(f"postgres no disponible: {last}")


def _fetch(sql: str, args: tuple[Any, ...] = (), *, dicts: bool = False) -> tuple[list[Any], int, bool]:
    global _conn
    with _lock:
        for attempt in range(2):
            conn = _connect()
            cur = conn.cursor(row_factory=dict_row if dicts else None)
            try:
                cur.execute(sql, args)
                has_rows = cur.description is not None
                rows = list(cur.fetchall()) if has_rows else []
                return rows, cur.rowcount, has_rows
            except (psycopg.OperationalError, psycopg.InterfaceError):
                # Solo reconectamos ante fallos de transporte/conexión; los errores SQL suben directo.
                try:
                    conn.close()
                except Exception:
                    pass
                _conn = None
                if attempt == 1:
                    raise
            finally:
                cur.close()
    return [], 0, False


def _migrate_email_hash(cur: psycopg.Cursor[Any]) -> int:
    """Rellena email_hash en tablas preexistentes sin chocar correos duplicados.

    Mantiene el id menor de cada correo normalizado; los duplicados históricos quedan con
    email_hash NULL y siguen cubiertos por las consultas lower(email) de baja/supresión.
    """
    cur.execute("select email_hash from agt_leads where email_hash is not null")
    seen = {str(r[0]) for r in cur.fetchall()}
    cur.execute("select id, email from agt_leads where email is not null and email_hash is null order by id")
    updated = 0
    for lead_id, raw_email in cur.fetchall():
        em = str(raw_email or "").strip().lower()
        if "@" not in em:
            continue
        h = email_hash(em)
        if h in seen:
            continue
        cur.execute("update agt_leads set email_hash=%s where id=%s and email_hash is null", (h, lead_id))
        seen.add(h)
        updated += 1
    # Índice único total (admite múltiples NULL en Postgres) para que ON CONFLICT (email_hash) infiera el índice.
    cur.execute("create unique index if not exists idx_agt_leads_email_hash_uq on agt_leads(email_hash)")
    return updated


def init() -> None:
    with _lock:
        conn = _connect()
        with conn.cursor() as cur:
            cur.execute(SCHEMA)
            cur.execute(MIGRATIONS)
            _migrate_email_hash(cur)


def q(sql: str, args: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    rows, _, _ = _fetch(sql, args)
    return rows


def qd(sql: str, args: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    rows, _, _ = _fetch(sql, args, dicts=True)
    return [dict(r) for r in rows]


def one(sql: str, args: tuple[Any, ...] = ()) -> tuple[Any, ...] | None:
    rows = q(sql, args)
    return rows[0] if rows else None


def oned(sql: str, args: tuple[Any, ...] = ()) -> dict[str, Any] | None:
    rows = qd(sql, args)
    return rows[0] if rows else None


def scalar(sql: str, args: tuple[Any, ...] = (), default: Any = 0) -> Any:
    row = one(sql, args)
    return row[0] if row and row[0] is not None else default


def ex(sql: str, args: tuple[Any, ...] = ()) -> int:
    _, rowcount, _ = _fetch(sql, args)
    return max(0, rowcount)


def setting(k: str, d: str = "") -> str:
    r = one("select v from agt_settings where k=%s", (k,))
    return str(r[0]) if r else d


def set_setting(k: str, v: str) -> None:
    ex("insert into agt_settings(k,v) values(%s,%s) on conflict(k) do update set v=excluded.v", (k, str(v)))


def is_suppressed(email: str) -> bool:
    em = (email or "").strip().lower()
    if not em:
        return True
    h = email_hash(em)
    row = one(
        """select 1 from agt_suppressions where email_hash=%s or lower(email)=%s
           union all select 1 from agt_leads where (lower(email)=%s or email_hash=%s) and unsub=true limit 1""",
        (h, em, em, h),
    )
    return row is not None


def suppress(email: str, reason: str = "unsubscribe") -> None:
    em = (email or "").strip().lower()
    if "@" not in em:
        return
    h = email_hash(em)
    ex(
        "insert into agt_suppressions(email_hash,email,reason) values(%s,%s,%s) on conflict (email_hash) do nothing",
        (h, em, reason),
    )
    ex(
        "update agt_leads set unsub=true, status='unsub', updated_at=now() where lower(email)=%s or email_hash=%s",
        (em, h),
    )
    ex(
        """update agt_msgs set status='cancelled' where status in ('draft','queued')
           and lead_id in (select id from agt_leads where lower(email)=%s or email_hash=%s)""",
        (em, h),
    )


def normalize_states() -> dict[str, int]:
    """Corrige estados inconsistentes heredados sin borrar historial real."""
    false_sent = ex("update agt_msgs set status='draft', error='normalizado: sent sin sent_at' where status='sent' and sent_at is null")
    stuck_queued = ex(
        "update agt_msgs set status='draft' where status='queued' and created_at < now() - interval '2 hours'"
    )
    cancelled = ex(
        """update agt_msgs set status='cancelled' where status in ('draft','queued') and lead_id in (
             select id from agt_leads where unsub=true or status in ('dead','unsub','converted','replied'))"""
    )
    leads_fixed = ex(
        """update agt_leads set status='queued', updated_at=now() where status='sent' and sent_at is null
           and not exists (select 1 from agt_msgs m where m.lead_id=agt_leads.id and m.status='sent')"""
    )
    ex("update agt_leads set status='unsub', updated_at=now() where unsub=true and status<>'unsub'")
    timed_out_runs = ex(
        "update agt_runs set finished_at=now(), ok=false, summary=coalesce(summary,'')||E'\\ncorte: proceso interrumpido' "
        "where finished_at is null and started_at < now() - interval '10 minutes'"
    )
    return {
        "msgs_sent_sin_fecha": false_sent,
        "msgs_queued_atascados": stuck_queued,
        "msgs_cancelados": cancelled,
        "leads_sent_sin_fecha": leads_fixed,
        "runs_interrumpidos": timed_out_runs,
    }


def purge_dead_leads(days: int = 90) -> int:
    """Retención: elimina leads muertos (sin contacto útil) con más de `days` días."""
    return ex(
        "delete from agt_leads where status='dead' and created_at < now() - make_interval(days => %s)",
        (int(days),),
    )


def false_state_counts() -> dict[str, int]:
    return {
        "msgs_sent_sin_fecha": int(scalar("select count(*) from agt_msgs where status='sent' and sent_at is null")),
        "borradores_de_baja_o_muertos": int(
            scalar(
                """select count(*) from agt_msgs m join agt_leads l on l.id=m.lead_id
                   where m.status in ('draft','queued') and (l.unsub=true or l.status in ('dead','unsub'))"""
            )
        ),
        "runs_sin_cerrar": int(
            scalar("select count(*) from agt_runs where finished_at is null and started_at < now() - interval '10 minutes'")
        ),
        "leads_muertos_mayores_90d": int(
            scalar("select count(*) from agt_leads where status='dead' and created_at < now() - interval '90 days'")
        ),
    }
