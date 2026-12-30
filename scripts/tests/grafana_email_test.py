import json
from pathlib import Path
import subprocess
import sys
import unittest


# 설정 스크립트에서 Compose 검증기만 분리하고 합성 입력을 전달해요.
SCRIPT = Path(__file__).parents[1] / "configure-grafana-email.sh"
CHECK = SCRIPT.read_text(encoding="utf-8").split("config --format json | python3 -c '\n", 1)[1].split(
    '\n\' "$expected_image" "$volume_before" "$template_path" "$container_template"', 1
)[0]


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
