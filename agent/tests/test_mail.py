"""Pruebas W1: SMTP fijado a IPv4 (6 s), fallback HTTPS Brevo y traza `via=` en agt_msgs.error."""

from __future__ import annotations

import json
import os
import smtplib
import socket
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mail  # noqa: E402

import agent  # noqa: E402


class _Resp:
    status = 201

    def __enter__(self) -> _Resp:
        return self

    def __exit__(self, *a: object) -> None:
        return None


class MailW1Tests(unittest.TestCase):
    def setUp(self) -> None:
        self.env = mock.patch.dict(
            os.environ,
            {
                "DOWNLOAD_SIGNING_SECRET": "w1" * 24,
                "SITE_URL": "https://midas-tech.duckdns.org",
            },
            clear=False,
        )
        self.env.start()
        self.cfg = mock.patch.multiple(
            mail,
            HOST="smtp.gmail.com",
            PORT=587,
            USER="remitente@midas.example",
            PASS="app-password",
            FROM="remitente@midas.example",
            BREVO="xkeysib-prueba-w1",
            SMTP_TIMEOUT=6.0,
        )
        self.cfg.start()

    def tearDown(self) -> None:
        self.cfg.stop()
        self.env.stop()

    def test_resolve_ipv4_consulta_solo_af_inet(self) -> None:
        with mock.patch.object(
            mail.socket,
            "getaddrinfo",
            return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("203.0.113.10", 587))],
        ) as gai:
            infos = mail.resolve_ipv4("smtp.gmail.com", 587)
        self.assertEqual(gai.call_args.args[:3], ("smtp.gmail.com", 587, socket.AF_INET))
        self.assertEqual(infos[0][4], ("203.0.113.10", 587))

    def test_connect_v4_conecta_ipv4_con_presupuesto_de_6s(self) -> None:
        fake_sock = mock.Mock()
        with (
            mock.patch.object(mail, "resolve_ipv4", return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("203.0.113.10", 587))]),
            mock.patch.object(mail.socket, "socket", return_value=fake_sock),
        ):
            out = mail._connect_v4("smtp.gmail.com", 587, 6.0)
        self.assertIs(out, fake_sock)
        self.assertLessEqual(fake_sock.settimeout.call_args.args[0], 6.0)
        fake_sock.connect.assert_called_once_with(("203.0.113.10", 587))

    def test_host_inalcanzable_con_clave_cae_a_brevo_https(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req: object, timeout: float = 10) -> _Resp:
            captured["url"] = req.full_url  # type: ignore[attr-defined]
            captured["api_key"] = req.get_header("Api-key")  # type: ignore[attr-defined]
            captured["json"] = json.loads(req.data.decode())  # type: ignore[attr-defined]
            return _Resp()

        # Recorre _IPv4SMTP -> _connect_v4 -> socket.connect con OSError real de red.
        fake_sock = mock.Mock()
        fake_sock.connect.side_effect = OSError(101, "Network is unreachable")
        with (
            mock.patch.object(mail, "resolve_ipv4", return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.0.2.1", 587))]),
            mock.patch.object(mail.socket, "socket", return_value=fake_sock),
            mock.patch.object(mail.urllib.request, "urlopen", side_effect=fake_urlopen),
        ):
            ok, detail, channel = mail.send_detailed("Lead@Empresa.cl", "Aviso", "Hola <b>equipo</b>", "A")
        self.assertTrue(ok, detail)
        self.assertEqual((detail, channel), ("", "brevo"))
        self.assertEqual(captured["url"], "https://api.brevo.com/v3/smtp/email")
        self.assertEqual(captured["api_key"], "xkeysib-prueba-w1")
        body = captured["json"]
        self.assertEqual(body["sender"], {"name": mail.NAME, "email": "remitente@midas.example"})  # type: ignore[index]
        self.assertEqual(body["to"], [{"email": "lead@empresa.cl"}])  # type: ignore[index]
        self.assertEqual(body["subject"], "Aviso")  # type: ignore[index]
        self.assertIn("Hola &lt;b&gt;equipo&lt;/b&gt;", body["htmlContent"])  # type: ignore[index,operator]
        self.assertIn("List-Unsubscribe=One-Click", body["headers"]["List-Unsubscribe-Post"])  # type: ignore[index]

    def test_host_inalcanzable_sin_clave_propaga_oserror_original(self) -> None:
        original = OSError(101, "Network is unreachable")
        with (
            mock.patch.object(mail, "BREVO", ""),
            mock.patch.object(mail, "_connect_v4", side_effect=original),
            mock.patch.object(mail.urllib.request, "urlopen") as urlopen,
            self.assertRaises(OSError) as ctx,
        ):
            mail.send("lead@empresa.cl", "Aviso", "Cuerpo")
        self.assertIs(ctx.exception, original)
        urlopen.assert_not_called()

    def test_timeout_sin_clave_propaga_timeout_original(self) -> None:
        original = TimeoutError("timed out")
        with (
            mock.patch.object(mail, "BREVO", ""),
            mock.patch.object(mail, "_connect_v4", side_effect=original),
            self.assertRaises(TimeoutError) as ctx,
        ):
            mail.send("lead@empresa.cl", "Aviso", "Cuerpo")
        self.assertIs(ctx.exception, original)

    def test_error_autenticacion_smtp_con_clave_cae_a_brevo(self) -> None:
        with (
            mock.patch.object(mail, "_connect_v4", side_effect=smtplib.SMTPAuthenticationError(535, b"5.7.8 bad credentials")),
            mock.patch.object(mail.urllib.request, "urlopen", return_value=_Resp()),
        ):
            self.assertEqual(mail.send("lead@empresa.cl", "Aviso", "Cuerpo"), (True, "via=brevo"))

    def test_rechazo_destinatario_no_dispara_fallback(self) -> None:
        class _SMTPRechazo:
            def __init__(self, *a: object, **k: object) -> None:
                pass

            def ehlo(self) -> None:
                return None

            def starttls(self, context: object = None) -> None:
                return None

            def login(self, u: str, p: str) -> None:
                return None

            def send_message(self, msg: object) -> None:
                raise smtplib.SMTPRecipientsRefused({"lead@empresa.cl": (550, b"mailbox unavailable")})

            def quit(self) -> None:
                return None

            def close(self) -> None:
                return None

        with (
            mock.patch.object(mail, "_IPv4SMTP", _SMTPRechazo),
            mock.patch.object(mail.urllib.request, "urlopen") as urlopen,
        ):
            ok, err, channel = mail.send_detailed("lead@empresa.cl", "Aviso", "Cuerpo")
        self.assertFalse(ok)
        self.assertEqual(channel, "smtp")
        self.assertTrue(err.startswith("via=smtp SMTPRecipientsRefused"))
        urlopen.assert_not_called()

    def test_fallo_en_quit_tras_data_aceptado_no_duplica_por_fallback(self) -> None:
        class _SMTPCortaQuit:
            def __init__(self, *a: object, **k: object) -> None:
                pass

            def ehlo(self) -> None:
                return None

            def starttls(self, context: object = None) -> None:
                return None

            def login(self, u: str, p: str) -> None:
                return None

            def send_message(self, msg: object) -> None:
                return None

            def quit(self) -> None:
                raise smtplib.SMTPServerDisconnected("corte en QUIT")

            def close(self) -> None:
                return None

        with (
            mock.patch.object(mail, "_IPv4SMTP", _SMTPCortaQuit),
            mock.patch.object(mail.urllib.request, "urlopen") as urlopen,
        ):
            self.assertEqual(mail.send("lead@empresa.cl", "Aviso", "Cuerpo"), (True, "via=smtp"))
        urlopen.assert_not_called()

    def test_config_status_listo_e_indica_ipv4(self) -> None:
        st = mail.config_status()
        self.assertTrue(st["ready"])
        self.assertTrue(st["smtp"])
        self.assertTrue(st["brevo_api"])
        self.assertEqual(st["smtp_family"], "ipv4")


class AgentSendChannelTests(unittest.TestCase):
    def _row(self) -> dict[str, object]:
        return {"msg_id": 21, "lead_id": 7, "email": "lead@empresa.cl", "subject": "Hola", "body": "Cuerpo", "variant": "B"}

    def test_act_send_guarda_via_brevo_en_exito_por_fallback(self) -> None:
        updates: list[tuple[str, tuple[object, ...]]] = []
        with (
            mock.patch.multiple(mail, HOST="smtp.gmail.com", USER="u", PASS="p", FROM="u@midas.example", BREVO="xkeysib-prueba"),
            mock.patch.object(mail, "_connect_v4", side_effect=TimeoutError("timed out")),
            mock.patch.object(mail.urllib.request, "urlopen", return_value=_Resp()),
            mock.patch.object(agent, "sent_today", return_value=0),
            mock.patch.object(agent, "GAP", 0),
            mock.patch.object(agent.db, "qd", return_value=[self._row()]),
            mock.patch.object(agent.db, "is_suppressed", return_value=False),
            mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: updates.append((q, a)) or 1),
        ):
            res = agent.act_send(time.monotonic() + 30, manual=True)
        self.assertEqual(res, "1 enviados")
        sent_updates = [a for q, a in updates if "set status='sent'" in q]
        self.assertEqual(sent_updates[0][0][0], "via=brevo")

    def test_act_send_guarda_via_smtp_en_exito_directo(self) -> None:
        updates: list[tuple[str, tuple[object, ...]]] = []
        with (
            mock.patch.multiple(mail, HOST="smtp.gmail.com", USER="u", PASS="p", FROM="u@midas.example", BREVO="xkeysib-prueba"),
            mock.patch.object(mail, "live_check", return_value={"ok": False, "http": 401}),
            mock.patch.object(mail, "_smtp", return_value=(True, "")),
            mock.patch.object(agent, "sent_today", return_value=0),
            mock.patch.object(agent, "GAP", 0),
            mock.patch.object(agent.db, "qd", return_value=[self._row()]) as qd,
            mock.patch.object(agent.db, "is_suppressed", return_value=False),
            mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: updates.append((q, a)) or 1),
        ):
            res = agent.act_send(time.monotonic() + 30, manual=True)
        self.assertEqual(res, "1 enviados", "con SMTP configurado no debe abortar por Brevo 401 antes de intentar SMTP")
        qd.assert_called_once()
        sent_updates = [a for q, a in updates if "set status='sent'" in q]
        self.assertEqual(sent_updates[0][0][0], "via=smtp")

    def test_act_send_oserror_sin_clave_no_tumba_ciclo_y_etiqueta_via_smtp(self) -> None:
        updates: list[tuple[str, tuple[object, ...]]] = []
        with (
            mock.patch.multiple(mail, HOST="smtp.gmail.com", USER="u", PASS="p", FROM="u@midas.example", BREVO=""),
            mock.patch.object(mail, "_connect_v4", side_effect=TimeoutError("timed out")),
            mock.patch.object(agent, "sent_today", return_value=0),
            mock.patch.object(agent, "GAP", 0),
            mock.patch.object(agent.db, "qd", return_value=[self._row()]),
            mock.patch.object(agent.db, "is_suppressed", return_value=False),
            mock.patch.object(agent.db, "ex", side_effect=lambda q, *a: updates.append((q, a)) or 1),
            mock.patch.object(agent.db, "scalar", return_value=1),
        ):
            res = agent.act_send(time.monotonic() + 30, manual=True)
        self.assertEqual(res, "0 enviados, 1 errores")
        err_updates = [a for q, a in updates if "set error=%s, tries=" in q]
        self.assertEqual(err_updates[0][0][0], "via=smtp TimeoutError: timed out")


if __name__ == "__main__":
    unittest.main()
