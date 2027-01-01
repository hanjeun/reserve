import importlib.util
import io
import os
from pathlib import Path
import subprocess
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("deployment_database",
                                             Path(__file__).resolve().parents[1] / "check-deployment-database.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

HOST = "reserve-fixture.fixture123.ap-northeast-2.rds.amazonaws.com"


class DeploymentDatabaseTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {key: "false" for key in guard.FLAGS}, clear=True)
        env.start()
        self.addCleanup(env.stop)

    def plan(self, host="", live="blue", target="green"):
        os.environ["RESERVE_RDS_HOST"] = host
        self.live, self.target = live, target
        self.files = ["-f", f"/home/ubuntu/docker-compose-{target}.yml"]
        self.active = {
            "SPRING_PROFILES_ACTIVE": live,
            "DB_USERNAME": "reserve_app",
            "SPRING_JPA_HIBERNATE_DDL_AUTO": "validate",
            "SPRING_DATASOURCE_URL": guard.INTERNAL,
        }
        if host:
            self.files += ["-f", f"/home/ubuntu/docker-compose-{live}.yml",
                           "-f", f"/home/ubuntu/reserve-db/{target}/docker-compose-rds.yml"]
            self.active.update(RESERVE_RDS_HOST=host, SPRING_DATASOURCE_URL=guard.RDS.format(host),
                               RESERVE_RDS_TRUST_PASSWORD="fixture-only",
                               SPRING_CONFIG_ADDITIONAL_LOCATION="file:/run/reserve-db/rds-client.properties")
        self.candidate = dict(self.active, SPRING_PROFILES_ACTIVE=target)
        self.mounts = [
            {"source": "/home/ubuntu/reserve-db/reserve-rds-ca.p12", "target": "/run/secrets/reserve-rds-ca.p12",
             "type": "bind", "read_only": True, "bind": {}},
            {"source": f"/home/ubuntu/reserve-db/{target}/rds-client.properties",
             "target": "/run/reserve-db/rds-client.properties", "type": "bind", "read_only": True,
             "bind": {"create_host_path": False}},
        ]

    def check(self, exists=True, duplicate=False):
        active = [f"{key}={val}" for key, val in self.active.items()]
        if duplicate:
            active.append("DB_USERNAME=fixture")
        service = {"container_name": self.target, "environment": self.candidate, "volumes": self.mounts}
        with (patch.object(guard, "read_docker", side_effect=[active, {"services": {self.target: service}}]) as read,
              patch("os.path.isfile", return_value=exists), patch("os.path.getsize", return_value=64),
              patch("os.path.realpath", side_effect=lambda path: path)):
            guard.validate(self.live, self.target, self.files)
        self.assertEqual(read.call_args_list[0].args[-1], self.live)
        self.assertEqual(read.call_args_list[1].args, ("compose", *self.files, "config", "--format", "json"))

    def test_both_directions_and_legacy_defaults(self):
        for slots in (("blue", "green"), ("green", "blue")):
            for host in ("", HOST):
                self.plan(host, *slots)
                self.candidate.update({key: "false" for key in guard.FLAGS})
                self.check()
                for key in guard.FLAGS:
                    os.environ[key] = self.active[key] = self.candidate[key] = "true"
                self.check()
                os.environ.update({key: "false" for key in guard.FLAGS})

    def test_database_switch_or_missing_overlay(self):
        for host, replacement in (("", guard.RDS.format(HOST)), (HOST, guard.INTERNAL),
                                  (HOST, guard.RDS.format("another." + HOST))):
            self.plan(host)
            self.active["SPRING_DATASOURCE_URL"] = replacement
            self.assertRaises(SystemExit, self.check)
        self.plan(HOST)
        self.files = self.files[:2]
        self.assertRaises(SystemExit, self.check)
        self.plan("unapproved.invalid")
        self.assertRaises(SystemExit, self.check)

    def test_mixed_locks(self):
        for key in guard.FLAGS:
            self.plan()
            self.active[key] = "true"
            self.assertRaises(SystemExit, self.check)
            self.plan()
            self.candidate[key] = "true"
            self.assertRaises(SystemExit, self.check)
            self.plan()
            self.candidate[key] = "1"
            self.assertRaises(SystemExit, self.check)

    def test_conflicting_config_role_and_tls(self):
        for key, bad in (("SPRING_DATASOURCE_URL", guard.INTERNAL), ("DB_USERNAME", "root"),
                         ("SPRING_JPA_HIBERNATE_DDL_AUTO", "update"), ("RESERVE_RDS_TRUST_PASSWORD", ""),
                         ("SPRING_APPLICATION_JSON", "{}"), ("SPRING_DATASOURCE_HIKARI_JDBCURL", guard.INTERNAL),
                         ("SPRING_CONFIG_ADDITIONAL_LOCATION", ""), ("SPRING_PROFILES_ACTIVE", "local")):
            self.plan(HOST)
            self.candidate[key] = bad
            self.assertRaises(SystemExit, self.check)
        self.plan()
        self.assertRaises(SystemExit, self.check, duplicate=True)

    def test_rejects_missing_writable_or_shared_slot_files(self):
        self.plan(HOST)
        self.assertRaises(SystemExit, self.check, exists=False)
        for prop in ({"read_only": False}, {"bind": {"create_host_path": True}},
                     {"source": "/home/ubuntu/reserve-db/blue/rds-client.properties"}):
            self.plan(HOST)
            self.mounts[1].update(prop)
            self.assertRaises(SystemExit, self.check)

    def test_no_docker_metadata_in_errors(self):
        logs = io.StringIO()
        failure = subprocess.CalledProcessError(1, ["docker"], output=b"fixture-only", stderr=b"fixture-only")
        for answer in (failure, subprocess.CompletedProcess([], 0, stdout=b"fixture-only")):
            with (patch.object(subprocess, "run", side_effect=[answer]), redirect_stderr(logs), redirect_stdout(logs),
                  self.assertRaises(SystemExit) as error):
                guard.read_docker("inspect")
            self.assertNotIn("fixture-only", str(error.exception))
        self.assertEqual(logs.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
