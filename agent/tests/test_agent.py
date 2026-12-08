from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import os
import sys
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import db  # noqa: E402
import draft  # noqa: E402
import llm  # noqa: E402
import mail  # noqa: E402
import prompts  # noqa: E402
import selfcheck  # noqa: E402
import sources  # noqa: E402

import agent  # noqa: E402
import app  # noqa: E402


def _http_error(code: int, body: bytes = b"{}") -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent", code, "err", {}, io.BytesIO(body))


class LLMTests(unittest.TestCase):
    def setUp(self) -> None:
        self.env = mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key-123", "GEMINI_MODEL": "gemini-3.8-flash", "GEMINI_FALLBACK": "gemini-3.5-flash-lite"}, clear=False)
        self.env.start()
        os.environ.pop("LLM_BASE_URL", None)
        os.environ.pop("LLM_API_KEY", None)
        llm._bad_until.clear()
        llm._disabled_key = ""
        llm._discovered = []
        llm._discovered_at = 0.0

    def tearDown(self) -> None:
        self.env.stop()

    def test_payload_system_instruction_roles_merge_and_json_mode(self) -> None:
        payload = llm._to_gemini_payload(
            [{"role": "system", "content": "Reglas"}, {"role": "user", "content": "Hola"}, {"role": "user", "content": "Más"}, {"role": "assistant", "content": "Ok"}],
            500, 0.4, True,
        )
        self.assertEqual(payload["systemInstruction"]["parts"][0]["text"], "Reglas")
        self.assertEqual(len(payload["contents"]), 2)
        self.assertEqual(len(payload["contents"][0]["parts"]), 2)
        self.assertEqual(payload["generationConfig"]["responseMimeType"], "application/json")

    def test_gemini_primary_429_falls_back_to_lite(self) -> None:
        calls: list[str] = []

        def fake_request(url: str, *, headers: dict, payload: dict | None = None, timeout: float = 12) -> dict:
            calls.append(url)
            self.assertEqual(headers.get("x-goog-api-key"), "test-key-123")
            self.assertNotIn("key=", url, "la clave no debe viajar en query string")
            if "gemini-3.8-flash" in url:
                raise _http_error(429, b'{"error":{"message":"quota"}}')
            return {"candidates": [{"content": {"parts": [{"text": '{"subject":"Hola","body":"Texto"}'}]}}]}

        with mock.patch.object(llm, "_request", side_effect=fake_request):
            out = llm.chat([{"role": "user", "content": "ping"}], 100, json_mode=True)
        self.assertIn("Hola", out)
        self.assertEqual(llm.last_model, "gemini:gemini-3.5-flash-lite")
        self.assertEqual(len(calls), 2)

    def test_404_triggers_model_discovery(self) -> None:
        def fake_request(url: str, *, headers: dict, payload: dict | None = None, timeout: float = 12) -> dict:
            if url.endswith("/models?pageSize=100"):
                return {"models": [{"name": "models/gemini-3.6-flash", "supportedGenerationMethods": ["generateContent"]}]}
            if "gemini-3.8-flash:" in url:
                raise _http_error(404)
            return {"candidates": [{"content": {"parts": [{"text": "recuperado"}]}}]}

        with mock.patch.dict(os.environ, {"GEMINI_FALLBACK": "modelo-retirado"}):
            llm._bad_until.clear()
            with mock.patch.object(llm, "_request", side_effect=fake_request):
                out = llm.chat([{"role": "user", "content": "ping"}], 100)
        self.assertEqual(out, "recuperado")
        self.assertIn("gemini-3.6-flash", llm._discovered)

    def test_without_keys_never_calls_external_proxies(self) -> None:
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "", "GEMINI_KEY": ""}):
            with mock.patch("urllib.request.urlopen") as u:
                self.assertEqual(llm.chat([{"role": "user", "content": "hola"}]), "")
                u.assert_not_called()


class DraftAndMailTests(unittest.TestCase):
    def setUp(self) -> None:
        self.env = mock.patch.dict(os.environ, {"DOWNLOAD_SIGNING_SECRET": "c" * 48, "SITE_URL": "https://midas-tech.duckdns.org", "SENDER_EMAIL": "hola@midas.example", "BREVO_API_KEY": "brevo-test"}, clear=False)
        self.env.start()
        import importlib
        importlib.reload(mail)
        importlib.reload(draft)

    def tearDown(self) -> None:
        self.env.stop()
        import importlib
        importlib.reload(mail)
        importlib.reload(draft)

    def test_unsubscribe_hmac_matches_node_implementation(self) -> None:
        em = "Cliente@Empresa.cl"
        expected = base64.urlsafe_b64encode(
            hmac.new(b"c" * 48, b"midas-unsub:cliente@empresa.cl", hashlib.sha256).digest()
        ).decode().rstrip("=")
        self.assertEqual(mail.unsubscribe_signature(em), expected)
        self.assertIn("s=" + expected, mail.unsubscribe_url(em))

    def test_draft_rejects_invented_19_usd_price_and_uses_vertical_dict(self) -> None:
        lead = {"id": 11, "name": "Estudio Sur", "vertical": "abogado", "email": "contacto@estudiosur.cl", "city": "concepcion"}
        bad_llm = json.dumps({"subject": "PDFs", "body": "Hola Estudio Sur: pack de 100 PDFs por $19 USD. Baja en https://midas-tech.duckdns.org/playground/?o=11&v=B"})
        with mock.patch.object(draft.llm, "enabled", return_value=True), mock.patch.object(draft.llm, "chat", return_value=bad_llm):
            d = draft.generate(lead, 1)
        self.assertNotIn("19", d.body)
        self.assertIn("$5 USD", d.body)
        self.assertTrue(d.llm_model.startswith("template:"))
        self.assertIn("/v1/unsubscribe?e=contacto%40estudiosur.cl", d.body)

    def test_draft_accepts_valid_gemini_output_and_consistent_variant(self) -> None:
        lead = {"id": 10, "name": "Contables Norte", "vertical": "contador", "email": "info@contablesnorte.cl", "city": "santiago"}
        link = f"{mail.SITE}/playground/?o=10&v={prompts.variant_for_lead(10)}"
        good = json.dumps({
            "subject": "Contables Norte: límite de peso en PDFs",
            "body": f"Hola equipo de Contables Norte: en contabilidad los balances rebotan por peso en portales. Optimizamos 20 PDFs por $5 USD con borrado a las 24 h. Mide tu archivo sin subirlo: {link}\nSi no aplica, responde BAJA y no te escribo más.",
        })
        llm.last_model = "gemini:gemini-3.8-flash"
        with mock.patch.object(draft.llm, "enabled", return_value=True), mock.patch.object(draft.llm, "chat", return_value=good):
            d1 = draft.generate(lead, 1)
        d2 = draft.generate(lead, 2)
        d3 = draft.generate(lead, 3)
        self.assertEqual(d1.llm_model, "gemini:gemini-3.8-flash")
        self.assertEqual(d1.variant, d2.variant)
        self.assertEqual(d1.variant, d3.variant)

    def test_brevo_payload_has_one_click_unsubscribe_and_variant_tag(self) -> None:
        captured: dict = {}

        class FakeResp:
            status = 201
            def __enter__(self) -> FakeResp:
                return self
            def __exit__(self, *a: object) -> None:
                return None

        def fake_urlopen(req: object, timeout: int = 10) -> FakeResp:
            captured["url"] = req.full_url  # type: ignore[attr-defined]
            captured["body"] = json.loads(req.data.decode())  # type: ignore[attr-defined]
            return FakeResp()

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch.object(mail, "_smtp") as smtp,
        ):
            ok, err = mail.send("Lead@Empresa.cl", "Asunto", "Cuerpo", "B")
        self.assertTrue(ok, err)
        self.assertEqual(err, "via=brevo")
        smtp.assert_not_called()
        self.assertEqual(captured["url"], "https://api.brevo.com/v3/smtp/email")
        headers = captured["body"]["headers"]
        self.assertEqual(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
        self.assertIn("/v1/unsubscribe?e=lead%40empresa.cl&s=", headers["List-Unsubscribe"])
        self.assertIn("variant-B", captured["body"]["tags"])

    def test_brevo_error_no_hace_fallback_smtp(self) -> None:
        for code in (401, 402, 429):
            with self.subTest(code=code):
                with (
                    mock.patch.object(mail, "BREVO", "test-key"),
                    mock.patch.object(mail, "HOST", "smtp.example.test"),
                    mock.patch.object(mail, "USER", "user@example.test"),
                    mock.patch.object(mail, "PASS", "test-password"),
                    mock.patch.object(mail, "_api", return_value=(False, f"brevo HTTP {code}: error")),
                    mock.patch.object(mail, "_smtp") as smtp,
                ):
                    ok, err = mail.send("lead@example.test", "Asunto", "Cuerpo")
            self.assertFalse(ok)
            self.assertIn(str(code), err)
            smtp.assert_not_called()

    def test_brevo_5xx_si_hace_fallback_smtp(self) -> None:
        with (
            mock.patch.object(mail, "BREVO", "test-key"),
            mock.patch.object(mail, "HOST", "smtp.example.test"),
            mock.patch.object(mail, "USER", "user@example.test"),
            mock.patch.object(mail, "PASS", "test-password"),
            mock.patch.object(mail, "_api", return_value=(False, "brevo HTTP 503: unavailable")),
            mock.patch.object(mail, "_smtp", return_value=(True, "")) as smtp,
        ):
            ok, err = mail.send("lead@example.test", "Asunto", "Cuerpo")
        self.assertTrue(ok)
        self.assertEqual(err, "via=smtp")
        smtp.assert_called_once()

    def test_smtp_solo_se_usa_sin_clave_brevo_y_anota_canal(self) -> None:
        with (
            mock.patch.object(mail, "BREVO", ""),
            mock.patch.object(mail, "HOST", "smtp.example.test"),
            mock.patch.object(mail, "USER", "user@example.test"),
            mock.patch.object(mail, "PASS", "test-password"),
            mock.patch.object(mail, "_smtp", return_value=(True, "")) as smtp,
            mock.patch.object(mail, "_api") as api,
        ):
            ok, channel = mail.send("lead@example.test", "Asunto", "Cuerpo")
        self.assertTrue(ok)
        self.assertEqual(channel, "via=smtp")
        smtp.assert_called_once()
        api.assert_not_called()


class SourcesTests(unittest.TestCase):
    def test_has_mx_queries_google_doh_with_name_and_type(self) -> None:
        seen: list[str] = []
        def fake_get(url: str, timeout: float = 5, data: bytes | None = None) -> str:
            seen.append(url)
            return json.dumps({"Status": 0, "Answer": [{"type": 15, "data": "10 mx.example.cl"}]})
        with mock.patch.object(sources, "_get", side_effect=fake_get):
            self.assertTrue(sources.has_mx("estudio.cl"))
        self.assertIn("dns.google/resolve?name=estudio.cl&type=MX", seen[0])

    def test_emails_from_does_not_fabricate_info_by_default(self) -> None:
        with mock.patch.object(sources, "GUESS_INFO", False), mock.patch.object(sources, "_get", return_value="<html>sin correo</html>"):
            self.assertIsNone(sources.emails_from("https://estudio.cl"))
        with mock.patch.object(sources, "_get", return_value="<html>img@2x.png y contacto: hola@estudio.cl</html>"):
            self.assertEqual(sources.emails_from("https://estudio.cl"), "hola@estudio.cl")


class CycleAndOpsTests(unittest.TestCase):
    def test_cycle_respects_manual_deadline_and_records_run(self) -> None:
        updates: list[tuple] = []

        def slow_action(deadline: float, manual: bool) -> str:
            time.sleep(0.5)
            return "lento"

        with (
            mock.patch.object(agent, "MANUAL_DEADLINE", 1),
            mock.patch.object(agent, "LOCK_FILE", "/tmp/midas-test-cycle.lock"),
            mock.patch.object(agent, "plan", return_value=["source", "enrich", "draft"]),
            mock.patch.dict(agent.ACTIONS, {"source": slow_action, "enrich": slow_action, "draft": slow_action}),
            mock.patch.object(agent.db, "setting", return_value=""),
            mock.patch.object(agent.db, "normalize_states", return_value={}),
            mock.patch.object(agent.db, "one", return_value=(77,)),
            mock.patch.object(agent.db, "ex", side_effect=lambda sql, args=(): updates.append((sql, args)) or 1),
        ):
            t0 = time.monotonic()
            summary = agent.cycle(manual=True)
            elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 2.0, "un ciclo manual debe cortar en su deadline")
        self.assertIn("corte por tiempo", summary)
        run_updates = [u for u in updates if "update agt_runs" in u[0]]
        self.assertEqual(len(run_updates), 1)
        self.assertTrue(run_updates[0][1][1], "el corte por deadline no es un fallo si no hubo excepciones")

    def test_two_consecutive_failures_send_throttled_email(self) -> None:
        sent: list[tuple] = []
        settings: dict[str, str] = {}
        with (
            mock.patch.dict(os.environ, {"ALERT_EMAIL": "ops@midas.example"}),
            mock.patch.object(agent, "consecutive_failures", return_value=2),
            mock.patch.object(agent.mail, "ready", return_value=True),
            mock.patch.object(agent.mail, "send", side_effect=lambda *a, **k: sent.append(a) or (True, "")),
            mock.patch.object(agent.llm, "healthcheck", return_value={"ok": False, "error": "401"}),
            mock.patch.object(agent.db, "setting", side_effect=lambda k, d="": settings.get(k, d)),
            mock.patch.object(agent.db, "set_setting", side_effect=lambda k, v: settings.__setitem__(k, v)),
        ):
            self.assertTrue(agent.maybe_alert_consecutive_failures("fallo A"))
            self.assertFalse(agent.maybe_alert_consecutive_failures("fallo B"))
        self.assertEqual(len(sent), 1)
        self.assertIn("2 ciclos fallidos", sent[0][1])

    def test_ops_auth_fails_closed_and_order_activation_hash_matches_api(self) -> None:
        dummy = mock.Mock()
        with mock.patch.object(app, "ALLOW_OPEN", False), mock.patch.object(app, "TOKEN", ""):
            self.assertFalse(app.Handler.authed(dummy))
        with mock.patch.object(app, "ALLOW_OPEN", False), mock.patch.object(app, "TOKEN", "super-secret-ops"):
            dummy._cookie_token.return_value = "wrong"
            self.assertFalse(app.Handler.authed(dummy))
            dummy._cookie_token.return_value = app._session_cookie()
            self.assertTrue(app.Handler.authed(dummy))

        oid = "11111111-1111-4111-8111-111111111111"
        ref = "MD-TEST-0001"
        with mock.patch.dict(os.environ, {"DOWNLOAD_SIGNING_SECRET": "d" * 48}):
            tok = app.order_access_token(oid, ref)
            expected = base64.urlsafe_b64encode(hmac.new(b"d" * 48, f"midas-order:{oid}:{ref}".encode(), hashlib.sha256).digest()).decode().rstrip("=")
            self.assertEqual(tok, expected)

    def test_db_ex_uses_fetch_helper_without_closed_cursor(self) -> None:
        with mock.patch.object(db, "_fetch", return_value=([], 3, False)) as f:
            self.assertEqual(db.ex("update x set y=1"), 3)
            f.assert_called_once()

    def test_plan_siempre_escanea_imap_antes_de_enviar_o_dar_seguimiento(self) -> None:
        with (
            mock.patch.object(agent, "counts", return_value={"nuevos": 0, "listos": 5, "borradores": 2, "enviados_hoy": 0, "respuestas": 0}),
            mock.patch.object(agent.llm, "enabled", return_value=True),
            mock.patch.object(agent.llm, "chat", return_value='{"order":["followups","send","draft","scan"]}'),
        ):
            ordered = agent.plan(manual=False)
        self.assertLess(ordered.index("scan"), ordered.index("followups"))
        self.assertLess(ordered.index("scan"), ordered.index("send"))

    def test_followups_se_bloquean_si_imap_configurado_no_esta_verificado(self) -> None:
        with (
            mock.patch.dict(os.environ, {"IMAP_HOST": "imap.gmail.com", "IMAP_USER": "u@example.com", "IMAP_PASS": "x"}),
            mock.patch.object(agent.mail, "ready", return_value=True),
            mock.patch.object(agent.db, "setting", side_effect=lambda k, d="": "0" if k == "imap_ok" else d),
            mock.patch.object(agent.db, "qd") as qd,
        ):
            res = agent.act_followups(time.monotonic() + 5, manual=True)
        self.assertIn("omitidos: IMAP sin verificar", res)
        qd.assert_not_called()

    def test_followup_persiste_canal_en_agt_msgs_error(self) -> None:
        lead = {"id": 1, "email": "lead@example.test", "name": "Empresa", "vertical": "contable"}
        insertions: list[tuple[str, tuple]] = []
        with (
            mock.patch.object(agent.mail, "ready", return_value=True),
            mock.patch.object(agent, "imap_configured", return_value=False),
            mock.patch.object(agent, "sent_today", return_value=0),
            mock.patch.object(agent, "GAP", 0),
            mock.patch.object(agent.db, "qd", side_effect=([lead], [])),
            mock.patch.object(agent.db, "is_suppressed", return_value=False),
            mock.patch.object(agent.draft, "generate", return_value=draft.DraftResult("s", "b", "A", "v", "m")),
            mock.patch.object(agent.mail, "send", return_value=(True, "via=brevo")),
            mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: insertions.append((q, a)) or 1),
        ):
            res = agent.act_followups(time.monotonic() + 5, manual=True)
        self.assertIn("1 seguimientos", res)
        self.assertIn("error", insertions[0][0])
        self.assertEqual(insertions[0][1][0][4], "via=brevo")

    def test_scan_busca_ultimos_7_dias_y_marca_imap_ok(self) -> None:
        fake = mock.MagicMock()
        fake.search.return_value = ("OK", [b""])
        written: dict[str, str] = {}
        with (
            mock.patch.dict(os.environ, {"IMAP_HOST": "imap.gmail.com", "IMAP_USER": "u@example.com", "IMAP_PASS": "x"}),
            mock.patch.object(agent.imaplib, "IMAP4_SSL", return_value=fake),
            mock.patch.object(agent.db, "qd", return_value=[]),
            mock.patch.object(agent.db, "set_setting", side_effect=lambda k, v: written.__setitem__(k, v)),
        ):
            res = agent.act_scan(time.monotonic() + 5, manual=True)
        query = fake.search.call_args[0][1]
        self.assertIn("SINCE", query)
        self.assertNotIn("UNSEEN", query)
        self.assertEqual(written["imap_ok"], "1")
        self.assertIn("0 respuestas, 0 bajas", res)

    def test_scan_error_auth_marca_imap_caido(self) -> None:
        written: dict[str, str] = {}
        with (
            mock.patch.dict(os.environ, {"IMAP_HOST": "imap.gmail.com", "IMAP_USER": "u@example.com", "IMAP_PASS": "x"}),
            mock.patch.object(agent.imaplib, "IMAP4_SSL", side_effect=agent.imaplib.IMAP4.error(b"[AUTHENTICATIONFAILED] Invalid credentials")),
            mock.patch.object(agent.db, "set_setting", side_effect=lambda k, v: written.__setitem__(k, v)),
        ):
            res = agent.act_scan(time.monotonic() + 5, manual=True)
        self.assertEqual(written["imap_ok"], "0")
        self.assertIn("seguimientos bloqueados", res)

    def test_normaliza_areas_con_espacios_y_tildes(self) -> None:
        self.assertEqual(sources.normalize_area("Ciudad de Mexico"), "cdmx")
        self.assertEqual(sources.normalize_area("Buenos Aires"), "buenosaires")
        self.assertEqual(sources.normalize_area("Santiago"), "santiago")

    def test_act_draft_recupera_queued_que_solo_tienen_failed(self) -> None:
        queries: list[str] = []
        with mock.patch.object(agent.db, "qd", side_effect=lambda q, *a: queries.append(q) or []):
            agent.act_draft(time.monotonic() + 5, manual=True)
        self.assertIn("m.status in ('draft','queued','sent')", queries[0])
        self.assertIn("m.status='failed' and m.sent_at is not null", queries[0])
        self.assertNotIn("where m.lead_id=l.id)\n", queries[0])

    def test_act_send_precheck_brevo_401_conserva_borradores(self) -> None:
        with (
            mock.patch.object(agent.mail, "ready", return_value=True),
            mock.patch.object(agent.mail, "BREVO", "xkeysib-test"),
            mock.patch.object(agent.mail, "live_check", return_value={"ok": False, "http": 401}),
            mock.patch.object(agent.db, "qd") as qd,
        ):
            res = agent.act_send(time.monotonic() + 5, manual=True)
        self.assertIn("0 enviados, errores: Brevo HTTP 401", res)
        qd.assert_not_called()

    def test_act_send_error_de_operador_no_quema_tries_ni_marca_failed(self) -> None:
        cases = (
            ("Brevo HTTP 401", "x"),
            ("Brevo HTTP 402", "x"),
            ("Brevo HTTP 429", "x"),
            ("smtp auth: 535", ""),
        )
        for error, brevo_key in cases:
            with self.subTest(error=error):
                updates: list[str] = []
                with (
                    mock.patch.object(agent.mail, "ready", return_value=True),
                    mock.patch.object(agent.mail, "BREVO", brevo_key),
                    mock.patch.object(agent.mail, "live_check", return_value={"ok": True}),
                    mock.patch.object(agent, "sent_today", return_value=0),
                    mock.patch.object(agent.db, "qd", return_value=[{"msg_id": 9, "lead_id": 1, "email": "a@b.cl", "subject": "s", "body": "b", "variant": "A"}]),
                    mock.patch.object(agent.db, "is_suppressed", return_value=False),
                    mock.patch.object(agent.mail, "send", return_value=(False, error)),
                    mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: updates.append(q) or 1),
                ):
                    res = agent.act_send(time.monotonic() + 5, manual=True)
                self.assertIn("0 enviados, 1 errores", res)
                self.assertFalse(any("tries" in q or "failed" in q for q in updates))
                self.assertFalse(any("status" in q for q in updates))
                self.assertTrue(any("error=%s" in q for q in updates))

    def test_act_send_persiste_canal_en_agt_msgs_error(self) -> None:
        updates: list[tuple[str, tuple]] = []
        with (
            mock.patch.object(agent.mail, "ready", return_value=True),
            mock.patch.object(agent.mail, "BREVO", ""),
            mock.patch.object(agent, "sent_today", return_value=0),
            mock.patch.object(agent.db, "qd", return_value=[{"msg_id": 9, "lead_id": 1, "email": "a@b.cl", "subject": "s", "body": "b", "variant": "A"}]),
            mock.patch.object(agent.db, "is_suppressed", return_value=False),
            mock.patch.object(agent.mail, "send", return_value=(True, "via=brevo")),
            mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: updates.append((q, a)) or 1),
        ):
            res = agent.act_send(time.monotonic() + 5, manual=True)
        self.assertIn("1 enviados", res)
        self.assertIn("error=%s", updates[0][0])
        self.assertEqual(updates[0][1][0], ("via=brevo", 9))

    def test_selfcheck_reporta_brevo_401(self) -> None:
        with (
            mock.patch.object(selfcheck.db, "init"),
            mock.patch.object(selfcheck.db, "false_state_counts", return_value={}),
            mock.patch.object(selfcheck.db, "qd", return_value=[]),
            mock.patch.object(selfcheck.db, "scalar", return_value=0),
            mock.patch.object(selfcheck.db, "oned", return_value={}),
            mock.patch.object(selfcheck.mail, "config_status", return_value={"ready": True}),
            mock.patch.object(selfcheck.mail, "live_check", return_value={"ok": False, "http": 401}),
            mock.patch.object(selfcheck.llm, "healthcheck", return_value={"ok": True, "model": "m"}),
            mock.patch.object(selfcheck.llm, "enabled", return_value=False),
            mock.patch.object(selfcheck.agent, "consecutive_failures", return_value=0),
            mock.patch.object(selfcheck.agent, "imap_configured", return_value=False),
            mock.patch.object(selfcheck.prompts, "evaluate_experiment", return_value={}),
        ):
            rep = selfcheck.collect()
        self.assertTrue(any("Brevo no autentica (HTTP 401)" in p for p in rep["problemas"]))


class PromptsAndSelfcheckTests(unittest.TestCase):
    def test_load_spec_reads_prompt_md_and_ab_promotion_requires_sample(self) -> None:
        spec = prompts.load_spec()
        self.assertEqual(spec["version"], "writer_v3")
        self.assertIn("A", spec["variants"])
        self.assertIn("B", spec["variants"])

        low = {
            "A": {"sent_mature": 12, "sent_total": 12, "replies": 0, "visits": 2, "reply_rate": 0.0, "visit_rate": 0.16},
            "B": {"sent_mature": 12, "sent_total": 12, "replies": 4, "visits": 5, "reply_rate": 0.33, "visit_rate": 0.41},
        }
        high = {
            "A": {"sent_mature": 50, "sent_total": 50, "replies": 1, "visits": 4, "reply_rate": 0.02, "visit_rate": 0.08},
            "B": {"sent_mature": 50, "sent_total": 50, "replies": 9, "visits": 14, "reply_rate": 0.18, "visit_rate": 0.28},
        }
        written: dict[str, str] = {}
        with (
            mock.patch.object(prompts, "load_spec", return_value=spec),
            mock.patch.object(prompts.db, "set_setting", side_effect=lambda k, v: written.__setitem__(k, v)),
        ):
            with mock.patch.object(prompts, "experiment_metrics", return_value=low):
                r1 = prompts.evaluate_experiment()
            with mock.patch.object(prompts, "experiment_metrics", return_value=high):
                r2 = prompts.evaluate_experiment()
        self.assertIsNone(r1["promoted"])
        self.assertIn("muestra insuficiente", r1["reason"])
        self.assertEqual(r2["promoted"], "B")
        self.assertEqual(written["ab_winner"], "B")

    def test_experiment_metrics_no_usa_subconsultas_correlacionadas(self) -> None:
        calls: list[str] = []

        def fake_qd(sql: str, *a: object) -> list[dict]:
            calls.append(sql)
            if "priceUsd" in sql:
                return [{"variant": "B", "sales": 2, "revenue_usd": 700}]
            return [{"variant": "B", "sent_total": 10, "sent_mature": 8, "visits": 2, "opens": 3, "replies": 1}]

        with mock.patch.object(prompts.db, "qd", side_effect=fake_qd):
            out = prompts.experiment_metrics(5)
        self.assertEqual(len(calls), 2)
        self.assertNotIn("(select count(*)", calls[0])
        self.assertEqual(out["B"]["sales"], 2)
        self.assertEqual(out["B"]["revenue_usd"], 700)
        self.assertEqual(out["B"]["visit_rate"], 0.25)

    def test_selfcheck_always_emits_valid_json(self) -> None:
        with (
            mock.patch.object(selfcheck.db, "init"),
            mock.patch.object(selfcheck.db, "false_state_counts", return_value={"msgs_sent_sin_fecha": 0}),
            mock.patch.object(selfcheck.db, "qd", return_value=[]),
            mock.patch.object(selfcheck.db, "oned", return_value={"paid_orders": 2, "usd": 130, "clp": 120000, "review": 1}),
            mock.patch.object(selfcheck.llm, "healthcheck", return_value={"ok": True, "model": "gemini-3.8-flash"}),
            mock.patch.object(selfcheck.llm, "enabled", return_value=False),
            mock.patch.object(selfcheck.agent, "consecutive_failures", return_value=0),
            mock.patch.object(selfcheck.prompts, "evaluate_experiment", return_value={"reason": "muestra insuficiente"}),
        ):
            rep = selfcheck.collect()
        parsed = json.loads(json.dumps(rep, default=str))
        self.assertGreater(parsed["salud"], 50)
        self.assertEqual(parsed["facturacion"]["paid_orders"], 2)
        self.assertIsInstance(parsed["acciones"], list)


class DbMigrationTests(unittest.TestCase):
    def test_migrate_email_hash_backfills_existing_table_without_duplicates(self) -> None:
        rows = [
            {"id": 1, "email": " Ana@Empresa.com ", "email_hash": None},
            {"id": 2, "email": "ana@empresa.com", "email_hash": None},
            {"id": 3, "email": "sin-arroba", "email_hash": None},
            {"id": 4, "email": "otro@empresa.com", "email_hash": db.email_hash("otro@empresa.com")},
            {"id": 5, "email": None, "email_hash": None},
        ]
        statements: list[str] = []

        class FakeCursor:
            def __init__(self) -> None:
                self._result: list[tuple] = []

            def execute(self, sql: str, args: tuple = ()) -> None:
                statements.append(sql.strip())
                if sql.startswith("select email_hash"):
                    self._result = [(r["email_hash"],) for r in rows if r["email_hash"] is not None]
                elif sql.startswith("select id, email"):
                    self._result = [(r["id"], r["email"]) for r in rows if r["email"] is not None and r["email_hash"] is None]
                elif sql.startswith("update agt_leads set email_hash"):
                    h, lead_id = args
                    for r in rows:
                        if r["id"] == lead_id and r["email_hash"] is None:
                            r["email_hash"] = h
                    self._result = []
                else:
                    self._result = []

            def fetchall(self) -> list[tuple]:
                return self._result

        updated = db._migrate_email_hash(FakeCursor())  # type: ignore[arg-type]
        self.assertEqual(updated, 1)
        self.assertEqual(rows[0]["email_hash"], db.email_hash("ana@empresa.com"))
        self.assertIsNone(rows[1]["email_hash"], "el duplicado no debe chocar con el índice único")
        self.assertIsNone(rows[2]["email_hash"])
        self.assertTrue(any("create unique index if not exists idx_agt_leads_email_hash_uq" in s for s in statements))


if __name__ == "__main__":
    unittest.main()
