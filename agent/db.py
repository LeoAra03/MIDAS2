import os
import threading
import time

import psycopg

DSN = os.environ["DATABASE_URL"].split("?")[0]
_lock = threading.Lock()
_conn = None

SCHEMA = """
create table if not exists agt_settings(k text primary key, v text);
create table if not exists agt_leads(
 id serial primary key, name text, domain text unique, email text, email_hash text unique,
 city text, country text, vertical text, website text, status text default 'new',
 score int default 0, value_usd int default 0, notes text,
 created_at timestamptz default now(), sent_at timestamptz, touches int default 0,
 replied_at timestamptz, unsub bool default false);
create table if not exists agt_msgs(
 id serial primary key, lead_id int references agt_leads(id) on delete cascade,
 step int, subject text, body text, status text default 'draft', error text,
 created_at timestamptz default now(), sent_at timestamptz);
create table if not exists agt_runs(id serial primary key, started_at timestamptz default now(),
 finished_at timestamptz, summary text);
"""

def _c():
    global _conn
    if _conn is not None and not _conn.closed:
        return _conn
    for _ in range(60):
        try:
            _conn = psycopg.connect(DSN, autocommit=True, connect_timeout=10)
            return _conn
        except Exception:
            time.sleep(3)
    raise RuntimeError("postgres no disponible")

def _run(sql, args=()):
    global _conn
    with _lock:
        try:
            return _c().execute(sql, args)
        except Exception:
            _conn = None
            return _c().execute(sql, args)

def init():
    _run(SCHEMA)

def q(sql, args=()):
    return _run(sql, args).fetchall()

def one(sql, args=()):
    r = q(sql, args)
    return r[0] if r else None

def ex(sql, args=()):
    _run(sql, args)

def setting(k, d=""):
    r = one("select v from agt_settings where k=%s", (k,))
    return r[0] if r else d

def set_setting(k, v):
    ex("insert into agt_settings(k,v) values(%s,%s) on conflict(k) do update set v=excluded.v", (k, v))
