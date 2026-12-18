# Security rollout

## Before deployment

1. Back up the database and the mounted uploads directory together. Keep backups private. Deploy the client and server together. Older clients cannot authenticate image requests.
2. Keep JWT_SECRET in the server environment. Use at least 32 random bytes encoded in standard Base64. For a new secret, generate it privately with `openssl rand -base64 32`. Changing it invalidates access tokens. If a secret was compromised, also revoke outstanding refresh sessions. The production access token lifetime is one hour.
3. Existing accounts can sign in normally. Existing households can invite members with their household code. New accounts require at least 15 characters and at most 72 UTF-8 bytes. Registration responses deliberately avoid confirming whether an email exists. Anyone can create a separate household without a code. Only joining an existing household requires its invitation code. Email ownership is not verified.
4. The old keystore has been excluded from Git and packaged releases. Replace any active key from that file and revoke the corresponding credential where applicable. Removing a tracked file leaves historical copies. The test-account file was empty.
5. The first startup indexes existing image owners in `.legacy-file-owners` inside the writable uploads volume. Preserve this file with the uploads. Unreferenced files and files with conflicting ownership remain inaccessible. Review missing images against the backup and re-upload through the correct account. Purge cached public files at the reverse proxy or CDN. Previously downloaded copies cannot be recalled.

```yaml
# Under the backend service
environment:
  JWT_SECRET: ${JWT_SECRET:?Set JWT_SECRET in the server environment}
```

## Network and proxy

Run the following from the production Compose project with Python 3 installed and the checker on the host. The resolved configuration can contain secrets. Pipe it directly into the checker and never save, log or share the resolved JSON.

```sh
docker compose config --format json | python3 tools/check_compose_security.py
```

The checker reads configuration only. It flags recognized database and model ports published beyond loopback, database host networking, and missing or structurally invalid secrets. It cannot verify entropy, external databases, firewall rules, DNS records or certificate ownership.

- Keep the database on an internal Docker network shared with the backend. Remove database port publishing unless a local management tool needs a loopback binding. Restrict external databases to the application host with firewall and database access rules.
- The standalone Ollama Compose file binds to loopback by default. Prefer the private Docker service address from the backend. For a separate model host, set OLLAMA_BIND_ADDRESS to its private interface and restrict the firewall to the backend host.
- Keep TLS termination at the trusted proxy. Preserve the frontend framing policy and private file cache controls. Never serve the uploads volume directly. Trust forwarding headers only from known proxies. Login limits are 8 attempts per account and 30 per servlet address per minute. Registration allows 5 per address and refresh allows 120. Counters reset each minute and on restart. Enforce shared limits at the proxy if running multiple replicas.
- Inspect the authoritative DNS zone. Remove stale aliases and delegations before retiring provider resources. Verify continued ownership of every hostname at its target provider. Enable MFA for DNS and hosting administrators.
- Check authentication rate-limit warnings and server errors after release. Keep logs private. The built-in rate limiter emits at most one warning per minute per instance.

## Smoke checks

Use test households to confirm sign-in, token refresh, image access, avatars, recipe imports and shared catalog cards after rollout. Confirm that the app cannot be framed and private files are never publicly cached. Review AI-produced fields before saving. URL imports now fail closed when public fetch validation fails. Sites requiring the previous proxy fallback may require manual import. New uploads use the Java image decoder and PNG encoding. Convert WebP to PNG or JPEG before upload. Animated GIFs retain only the first frame.

References include [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/), [OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) and [OWASP server-side request forgery prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
