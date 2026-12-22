# Production deployment

GitHub Actions builds and publishes `ghcr.io/sexyahri/cyanyi-drama:latest` whenever code is pushed to `main`. The workflow uses GitHub-hosted runners; no Actions Runner is installed on the server. The production Compose project has its own PostgreSQL and Redis containers and named data volumes, so it does not take over the server's existing containers. Only the app is exposed, on `127.0.0.1:3456`.

## Publish the image

Keep both runtime secret files out of the image and Git. For a fresh installation, independently generate `APP_SECRET` and `POSTGRES_PASSWORD` with `openssl rand -hex 32`. Give both Web and Worker the same application secret. Store an encrypted backup of that secret separately from the database. **Changing an existing APP_SECRET without a migration makes stored channel credentials, mail passwords, payment keys and frozen execution data unreadable.** If an installation used the public development default, migrate the encrypted records in a private environment or provision a new database and re-enter credentials before going public.

Wait for the **Build and publish production image** workflow to finish successfully. On the first publish, open the `cyanyi-drama` package under the GitHub account's Packages, then set **Package settings → Change visibility → Public** so the server can pull without registry credentials.

## Pull and run on the server

Keep `/opt/cyanyi-drama/.env.production` on the server with `DOMAIN=image.cyanyi.com`, a unique hexadecimal `POSTGRES_PASSWORD`, and a unique `APP_SECRET`. Then run:

```bash
cd /opt/cyanyi-drama
bash scripts/deploy-production.sh
```

The script updates the Compose files from `main`, pulls the published image, applies Prisma migrations, and starts the app and worker. Run the same command after a later image build to update the server.

## Database upgrades in 1Panel

1. Back up the application database and the existing `APP_SECRET`. Use a dedicated database on your PostgreSQL instance. Create the database first and set an explicit `DATABASE_URL` with its host and database name on both services. The migration user needs permission to create and alter the application schema and tables.
2. Let active jobs finish. For updates that change table structures, stop both old services before upgrading. Pull the same published image for both, preferably the same `sha-…` tag. Recreate both containers with the original secret, database, Redis URL and port mapping. Keep the image entrypoint. Use the default Web command (`pnpm start`) and set the Worker command to `pnpm worker`.
3. Check both logs for `[migrate] 数据库迁移已就绪。` and confirm the site and worker start. Pulling a tag alone leaves existing containers on their old image. A restart of the old containers does the same.

The entrypoint runs `prisma migrate deploy` before starting each service. It applies all bundled migrations to an empty database and uses `_prisma_migrations` to skip completed changes on subsequent starts. Prisma serializes deployments with a PostgreSQL advisory lock. Connection failures and timeouts (P1001 and P1002) get up to six attempts per container start, two seconds apart. Failure exits the entrypoint before the service runs. A container restart policy may retry the startup sequence.

The image does not copy development data, reconcile arbitrary schema drift, or roll back schema changes when an older image starts. Only use `AUTO_MIGRATE=false` on **both** services if you apply migrations separately before starting them. The switch leaves manual commands and the explicit migration step in `scripts/deploy-production.sh` intact. Local pnpm commands are unchanged.

### Troubleshooting startup

Stop a failing restart loop and check the first migration error in the logs. For the bundled Compose file, inspect the database using the new image and the same production environment. In a custom 1Panel stack, run `pnpm exec prisma migrate status` as a one-off command with the same image, network and environment.

```bash
docker compose --env-file .env.production -f compose.production.yml run --rm --no-deps app pnpm exec prisma migrate status
```

- For connection or lock failures, check database readiness, credentials, permissions and any deployment still running. Allow the active migration to finish.
- For P3005 or a missing baseline, verify the target database. A database created by `db push` may have tables without a matching migration history. Compare its schema with the migration files on a backup before planning a manual baseline. Never mark migrations applied without verifying their effects.
- For P3009, P3018 or SQL errors, inspect the failed migration and its record in `_prisma_migrations`. Check for partial changes and follow [Prisma's production recovery procedure](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing) before restarting. Do not bypass a failed upgrade by disabling migrations, resetting the database or using `db push`.

## Public HTTPS and private services

1. Keep TCP 3456 on the server loopback interface. Keep 5432 and 6379 on the private Compose network. Expose the HTTPS reverse proxy on 443. If you serve port 80, reject API requests there and redirect only ordinary page navigation to the fixed HTTPS origin. A redirect cannot protect credentials already sent in plaintext.
2. Use a valid, renewable origin certificate and TLS 1.2 or 1.3. With Cloudflare, use Full (strict), bypass caching for `/api/*` and restrict the origin to trusted edge addresses. An earlier report noted an expired origin certificate. Verify the current certificate before accepting traffic.
3. Include [nginx-http.conf](deployment/nginx-http.conf) in the Nginx `http` block and [nginx-location.conf](deployment/nginx-location.conf) in the HTTPS server for the configured domain. Replace the existing root location there. Run `nginx -t` before reloading. Set the default virtual host to reject unknown names. The template enables one year of HSTS for this host. Confirm certificate renewal first.
4. The proxy must **overwrite** Host, X-Real-IP, X-Forwarded-For and X-Forwarded-Proto. If using another proxy or CDN, trust client addresses only from its verified source ranges before assigning `$remote_addr`. Direct access to the application port defeats this trust boundary.
5. Keep the site private until the first administrator account exists. For a personal installation, restrict the whole site to your devices using a VPN or identity-aware access policy. Allow the specific signed media and payment callbacks your providers require. Never bypass application authorization on admin routes.

Web and Worker check the configured HTTPS origin, the application secret and certificate verification at startup. The production Compose file derives `APP_BASE_URL` from `DOMAIN`. Use the canonical domain without a path, credentials, query string or fragment. Leave `NODE_TLS_REJECT_UNAUTHORIZED` unset. Use a trusted CA for private upstream certificates.

Browser writes use the canonical origin. Requests carrying session cookies and writes to management, authentication and billing endpoints must include that Origin. Payment notifications use the existing signature verification. Redis applies one-minute limits per trusted client IP for management writes (60), registration and verification (15), and generation entry points (120). An unavailable limiter returns 503. Login retains its separate email and IP limits. Task ownership, pricing, concurrency and quota checks still apply.

## Provider credentials and logs

- Prefer a narrow `PROVIDER_ALLOWED_ORIGINS` on both Web and Worker. List exact HTTPS origins separated by commas, including any non-default ports. Include `https://ai-gateway.vercel.sh` only when using the gateway. Omit paths such as `/v1` from this list. Empty allows configured HTTPS providers. Restrict network egress to the required services where your deployment supports it.
- Replace any remote HTTP channel with a trusted HTTPS endpoint. Revoke the old provider key if it may have travelled over HTTP. Enter a fresh key for the new address and test model discovery. Direct requests to the final endpoint are required because authenticated redirects are blocked. A saved task can still deliver a previously generated result after a change. Check the provider for accepted work before recreating a task.
- Enter new keys only in the administrator fields. A browser can inspect what its operator submits. Normal generation requests should carry channel and model identifiers. Do not save keys in URL paths, query strings, media templates or custom diagnostics. Use the dedicated authorization header placeholder `Bearer {{api_key}}` when a template needs it.
- Disable request and response body collection in reverse proxies, APM, session replay and CDNs. Omit authorization headers, cookies, full URLs and query strings. The included Nginx access format omits them. Review error logs and retention separately. OAuth codes, short-lived media signatures and payment signatures can appear in callback URLs. Treat old logs, task histories and exports as sensitive until checked.
- Local development defaults to loopback only. The development server accepts HTTP on the same machine. Published development database ports take the new loopback bindings when those Compose containers are recreated. Production never permits plaintext authenticated provider calls.

## Verification

Use a disposable channel first. Confirm that a same-origin administrator can save it and refresh models without resending the key. Verify that the application rejects cross-origin writes, that a non-admin cannot manage channels, that the session cookie is Secure and HttpOnly, and that the reverse proxy does not cache private responses. Check the actual proxy and CDN logs with a synthetic marker before using live keys.

Useful commands:

```bash
docker compose --env-file .env.production -f compose.production.yml ps
docker compose --env-file .env.production -f compose.production.yml logs -f app worker
```

Back up the Compose project's `postgres_data` volume regularly. It contains the application's records and settings.
