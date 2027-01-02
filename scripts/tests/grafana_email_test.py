from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import unittest
from unittest.mock import patch


# 운영 명령은 실행하지 않고 두 검증기에 합성 입력만 전달해요.
SCRIPT = Path(__file__).parents[1] / "configure-grafana-email.sh"
SOURCE = SCRIPT.read_text(encoding="utf-8")
FINGERPRINT = SOURCE.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]
CHECK = SOURCE.split("config --format json | python3 -c '\n", 1)[1].split(
    '\n\' "$expected_image" "$volume_before" "$template_path" "$container_template"', 1
)[0]


class GrafanaAlertsTest(unittest.TestCase):
    def setUp(self):
        names = [
            "메일 발송 실패", "지표 수집 중단", "ERROR 급증", "로그인 실패 급증", "결제 운영 큐 미결",
            "OAuth 연동 해제 미결", "미결 환불", "S3 삭제 outbox 실패", "정기 백업 부재",
            "앱 로그 수집 확인", "릴리스 백업 실패", "릴리스 백업 지연",
        ]
        self.rules = [(1, f"generated-{i}", "RESERVE · " + name, 0) for i, name in enumerate(names)]
        self.rules[9] = (1, "reserve-app-log-heartbeat", self.rules[9][2], 0)

    def fingerprint(self, rules, change=""):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE alert_rule(id INTEGER PRIMARY KEY, org_id, uid, title, is_paused);
            CREATE TABLE alert_configuration(id INTEGER PRIMARY KEY, payload);
            CREATE TABLE ngalert_configuration(id INTEGER PRIMARY KEY, payload);
            INSERT INTO alert_configuration VALUES (1, 'route');
            INSERT INTO ngalert_configuration VALUES (1, 'contact');
        """ + change)
        with db:
            db.executemany("INSERT INTO alert_rule(org_id, uid, title, is_paused) VALUES (?,?,?,?)", rules)
        output = StringIO()
        with patch.object(sqlite3, "connect", return_value=db), patch.object(sys, "argv", ["-", "test"]), \
                redirect_stdout(output):
            exec(compile(FINGERPRINT, str(SCRIPT), "exec", optimize=1), {})
        return output.getvalue().strip()

    def test_supported_sets(self):
        for count in (9, 10, 12):
            with self.subTest(count=count):
                self.assertRegex(self.fingerprint(self.rules[:count]), "^[a-f0-9]{64}$")

    def test_rejects_partial_or_substituted_sets(self):
        rows = self.rules
        for invalid in (rows[:-1], rows[:-2] + [(1, "a", "unknown", 0), rows[-1]],
                        rows[1:10], rows[:9] + [rows[-1]], rows[:9] + [(1, "other", rows[9][2], 0)],
                        rows[:-1] + [(1, "other", rows[-2][2], 0)],
                        rows[:-1] + [(1, rows[0][1], rows[-1][2], 0)],
                        rows[:-1] + [(2, "other", rows[-1][2], 0)]):
            with self.subTest(rules=invalid), self.assertRaisesRegex(SystemExit, "alert rules"):
                self.fingerprint(invalid)

    def test_paused_rule_and_contact_routing_are_preserved(self):
        before = self.fingerprint(self.rules)
        self.rules[8] = (*self.rules[8][:3], 1)
        paused = self.fingerprint(self.rules)
        self.assertNotEqual(paused, before)
        self.assertNotEqual(self.fingerprint(self.rules, "UPDATE ngalert_configuration SET payload='changed'"), paused)
        with self.assertRaisesRegex(SystemExit, "alert configuration"):
            self.fingerprint(self.rules, "DELETE FROM alert_configuration")


class GrafanaEmailTest(unittest.TestCase):
    def setUp(self):
        self.template = {"type": "bind", "source": "/reviewed", "target": "/email", "read_only": True}
        self.grafana = {
            "image": "test", "environment": {},
            "volumes": [{"type": "volume", "source": "data", "target": "/var/lib/grafana"}, self.template],
        }

    def validate(self):
        settings = {"services": {"grafana": self.grafana}, "volumes": {"data": {"name": "test-data"}}}
        return subprocess.run(
            [sys.executable, "-I", "-O", "-c", CHECK, "test", "test-data", "/reviewed", "/email"],
            input=json.dumps(settings), capture_output=True, text=True, timeout=10,
        )

    def test_html(self):
        self.assertEqual(self.validate().returncode, 0)
        self.grafana["environment"] = {"GF_EMAILS_CONTENT_TYPES": "text/html"}
        self.assertEqual(self.validate().returncode, 0)

    def test_rejects_alternate_body_and_screenshots(self):
        for key, value in {
            "GF_EMAILS_CONTENT_TYPES": "text/plain, text/html",
            "GF_EMAILS_TEMPLATES_PATTERN": "other/*.html",
            "GF_UNIFIED_ALERTING_SCREENSHOTS_CAPTURE": "true",
            "GF_EMAILS_CONTENT_TYPES__FILE": "/example",
            "GF_UNIFIED_ALERTING_SCREENSHOTS_CAPTURE__FILE": "/example",
        }.items():
            with self.subTest(key=key):
                self.grafana["environment"] = {"GF_SMTP_CONTENT_TYPES": "text/html", key: value}
                self.assertNotEqual(self.validate().returncode, 0)

    def test_requires_reviewed_read_only_template(self):
        for field, value in {"read_only": False, "type": "volume", "source": "/other", "target": "/other"}.items():
            with self.subTest(field=field):
                self.grafana["volumes"][1] = {**self.template, field: value}
                self.assertNotEqual(self.validate().returncode, 0)


if __name__ == "__main__":
    unittest.main()
