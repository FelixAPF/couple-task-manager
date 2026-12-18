"""Read resolved Compose JSON on stdin. No network calls, secret values or file output."""
import base64
import binascii
import json
import sys

DB_IMAGES = {"postgres", "postgresql", "mysql", "mariadb", "mongo", "redis", "mssql", "mssql-server"}
DB_PORTS = {1433, 3306, 5432, 6379, 27017}


def check(services):
    jwt_seen = False
    database_seen = False
    for name, service in services.items():
        image = service.get("image", "").split("/")[-1].split(":")[0].split("@")[0]
        is_database = image in DB_IMAGES
        database_seen |= is_database
        if is_database and service.get("network_mode") == "host":
            yield f"{name} uses host networking for the database."
        for port in service.get("ports", []):
            if not isinstance(port, dict):
                yield f"{name} has unresolved port settings. Use resolved Compose JSON."
                continue
            target = int(port.get("target", 0))
            if is_database or target in DB_PORTS or target == 11434:
                if port.get("host_ip") not in {"127.0.0.1", "::1"}:
                    yield f"{name} publishes a database or model port beyond loopback."
        env = service.get("environment") or {}
        if "JWT_SECRET" in env:
            jwt_seen = True
            try:
                raw = base64.b64decode((env["JWT_SECRET"] or "").strip(), validate=True)
            except (binascii.Error, ValueError):
                raw = b""
            if len(raw) < 32 or len(set(raw)) < 2:
                yield f"{name} needs a random Base64 JWT_SECRET of at least 32 decoded bytes."
    if not database_seen:
        yield "Database service not identified. Check external database access separately."
    if not jwt_seen:
        yield "JWT_SECRET not found in Compose environment. Verify runtime secret injection separately."


if __name__ == "__main__":
    try:
        services = json.load(sys.stdin)["services"]
        findings = list(check(services))
    except (KeyError, TypeError, ValueError, AttributeError):
        sys.exit("Unable to read resolved Compose JSON. No values have been printed.")
    if findings:
        print("\n".join(findings))
        sys.exit(1)
    print("Compose checks passed for recognized services. DNS, firewall and runtime exposure remain unverified.")
