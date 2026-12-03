import json, subprocess, llm, db
def log():
    try: return subprocess.run("tail -n 150 /tmp/cyc.log", shell=True, capture_output=True, text=True, timeout=20).stdout
    except Exception as e: return str(e)
runs = db.q("select id, coalesce(summary,'') from agt_runs order by id desc limit 8")
msgs = db.q("select status, coalesce(error,'-'), count(*) from agt_msgs group by 1,2 order by 3 desc limit 10")
leads = db.q("select status, count(*) from agt_leads group by 1")
p = ("Sos el ingeniero de guardia de un agente de prospeccion comercial. "
     "Analiza y devolve SOLO JSON {\"salud\":0-100,\"problemas\":[..],\"acciones\":[..]} sin markdown.\n"
     f"RUNS: {json.dumps(runs, default=str)}\nMSGS: {json.dumps(msgs, default=str)}\n"
     f"LEADS: {json.dumps(leads, default=str)}\nLOG: {log()[-4000:]}")
print(llm.chat([{"role": "user", "content": p}], 900))
