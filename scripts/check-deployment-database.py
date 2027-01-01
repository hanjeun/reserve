#!/usr/bin/env python3
"""일반 배포로 원장이나 잠금 방식이 바뀌지 않도록 현재 앱과 배포 후보를 대조해요."""

import json
import os
import re
import subprocess
import sys


FLAGS = ("RESERVE_RESERVATION_SLOT_LOCK_ENABLED", "RESERVE_SCHEDULER_LEASES_ENABLED")
INTERNAL = "jdbc:mysql://mysql:3306/reserve?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true"
RDS = "jdbc:mysql://{}:3306/reserve?serverTimezone=UTC&sslMode=VERIFY_IDENTITY&allowPublicKeyRetrieval=false"


def require(ok, stage):
    if not ok:
        raise SystemExit(f"Database deployment check failed: {stage}")


def read_docker(*args):
    # 두 결과에는 비밀값이 포함돼요. 원문과 명령 오류는 배포 로그에 내보내지 않아요.
    try:
        output = subprocess.run(["docker", *args], capture_output=True, check=True, timeout=15)
        return json.loads(output.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise SystemExit("Database deployment check failed: Docker metadata unavailable") from None


def validate(live, target, files):
    require((live, target) in (("blue", "green"), ("green", "blue")), "invalid slots")
    host = os.environ.get("RESERVE_RDS_HOST", "")
    expected_files = ["-f", f"/home/ubuntu/docker-compose-{target}.yml"]
    if host:
        require(re.fullmatch(r"[a-z][a-z0-9-]{0,62}\.[a-z0-9]+\.ap-northeast-2\.rds\.amazonaws\.com", host),
                "invalid RDS endpoint")
        expected_files += ["-f", f"/home/ubuntu/docker-compose-{live}.yml",
                           "-f", f"/home/ubuntu/reserve-db/{target}/docker-compose-rds.yml"]
    require(files == expected_files, "unexpected Compose configuration")
    current = read_docker("inspect", "--type", "container", "--format", "{{json .Config.Env}}", live)
    require(isinstance(current, list), "missing running environment")
    active = {}
    for item in current:
        name, sep, value = item.partition("=")
        require(sep and name not in active, "ambiguous running environment")
        active[name] = value
    planned = read_docker("compose", *files, "config", "--format", "json")
    service = planned["services"][target]
    require(service["container_name"] == target, "unexpected deployment target")
    candidate = service["environment"]
    url = RDS.format(host) if host else INTERNAL
    for slot, env in ((live, active), (target, candidate)):
        require(env.get("SPRING_PROFILES_ACTIVE") == slot, "profile mismatch")
        require(env.get("SPRING_DATASOURCE_URL") == url and env.get("RESERVE_RDS_HOST", "") == host,
                "database change requires a separate cutover")
        require(env.get("DB_USERNAME") == "reserve_app" and env.get("SPRING_JPA_HIBERNATE_DDL_AUTO") == "validate",
                "unexpected schema role or mode")
        require(not any(env.get(name) for name in ("SPRING_APPLICATION_JSON", "SPRING_DATASOURCE_USERNAME",
                                                  "SPRING_DATASOURCE_HIKARI_JDBC_URL", "SPRING_DATASOURCE_HIKARI_JDBCURL")),
                "conflicting overrides")
        if host:
            require(env.get("SPRING_CONFIG_ADDITIONAL_LOCATION") == "file:/run/reserve-db/rds-client.properties"
                    and env.get("RESERVE_RDS_TRUST_PASSWORD"), "missing RDS trust settings")
        else:
            require(not env.get("SPRING_CONFIG_ADDITIONAL_LOCATION"), "unexpected database overlay")
        for key in FLAGS:
            expected = os.environ.get(key)
            require(expected in ("true", "false") and env.get(key, "false") == expected,
                    "lock policy change requires a separate cutover")
    if host:
        mounts = {m["target"]: m for m in service["volumes"] if isinstance(m, dict)}
        for dest, source in (
            ("/run/secrets/reserve-rds-ca.p12", "/home/ubuntu/reserve-db/reserve-rds-ca.p12"),
            ("/run/reserve-db/rds-client.properties", f"/home/ubuntu/reserve-db/{target}/rds-client.properties"),
        ):
            mount = mounts[dest]
            require(mount["type"] == "bind" and mount["source"] == source and mount["read_only"] is True
                    and mount.get("bind", {}).get("create_host_path", False) is False
                    and os.path.isfile(source) and os.path.getsize(source) > 0 and os.path.realpath(source) == source,
                    "missing read-only RDS file")


if __name__ == "__main__":
    require(len(sys.argv) >= 5, "missing launch arguments")
    try:
        validate(sys.argv[1], sys.argv[2], sys.argv[3:])
    except (KeyError, AttributeError, TypeError, ValueError, OSError):
        raise SystemExit("Database deployment check failed: invalid metadata") from None
