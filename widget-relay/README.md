# Pulse widget relay (Cloudflare Worker + D1)

Push-path relay so a packaged Even Dashboard widget can show bring-your-own
data. Design notes: [`docs/byo-widget-relay.md`](../docs/byo-widget-relay.md).

**This folder is not deployed by the Pulse PR.** You deploy it once, then put
the origin into `src/settings/relay-config.ts` and `app.json`.

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `PUT` | `/v1/setup` | Bearer `pwo_…` setup secret | Create account + binding code |
| `GET` | `/v1/setup` | Bearer `pwo_…` | Status, write token when paired |
| `POST` | `/v1/setup/rotate` | Bearer `pwo_…` | Mint a new signed write token |
| `POST` | `/v1/setup/revoke` | Bearer `pwo_…` | Invalidate write tokens |
| `POST` | `/v1/setup/rebind` | Bearer `pwo_…` | New binding code; clears recipient |
| `POST` | `/v1/publish` | Bearer `pwr_…` write token | Replace widget payload |
| `GET` | `/v1/widget?binding=` | optional `X-EvenHub-Recipient-Id` | Even widget fetch + pairing |
| `POST` | `/v1/notifications` | `X-EvenHub-Recipient-Id` | Empty stub so Even attaches recipient id |
| `GET` | `/health` | — | Liveness |

Publish limits: 4 card items, 7 expanded items, 512 UTF-8 bytes/item, optional
PNG ≤100×100. Write tokens are HMAC-signed and expire (default 90 days);
rotation bumps `writer_version` so older tokens fail verification.

## Owner deploy

```bash
cd widget-relay
npx wrangler d1 create pulse-widget-relay
# paste database_id into wrangler.toml
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put TOKEN_SIGNING_KEY   # 32+ random bytes
npx wrangler deploy
curl -fsS "https://<your-worker>.workers.dev/health"
```

Then in the Pulse repo:

1. Set `WIDGET_RELAY_ORIGIN` in `src/settings/relay-config.ts`.
2. Add that exact origin to `app.json` → `permissions.network.whitelist`.
3. `npm run build && PULSE_WIDGET_URL=https://<origin>/v1/widget npm run widget:pack`
4. Upload/publish the personal `.ehpk`, enable glasses notifications for Pulse,
   open settings → **Start / confirm pairing**, place the widget on Dashboard.

## Sample publish

After pairing, the settings panel shows a ready-to-copy curl. Shape:

```bash
curl -sS -X POST 'https://YOUR-WORKER.workers.dev/v1/publish' \
  -H 'Authorization: Bearer pwr_…' \
  -H 'Content-Type: application/json' \
  -H 'User-Agent: Mozilla/5.0' \
  -d '{"widget":{"title":"Pulse","card":{"items":["Pack 4","2 drafts"]},"expanded":{"items":["Pack 4","2 drafts","1 custom"]}}}'
```

## Tests

From the repo root:

```bash
npm run test:relay
# unit + real-HTTP live flow (startLocalRelay: Worker handler + in-memory D1)
```

`test:relay` covers setup → pair → publish (valid / oversize / too many items / >100px PNG / bad / expired / revoked) → rotate → GET with and without `X-EvenHub-Recipient-Id`, CORS preflight for settings `Authorization` and pairing `X-EvenHub-Recipient-Id`, and asserts the JSON shape matches `widget/manifest.json` + `widget/layout.json`.

Optional Cloudflare-parity local Worker (not required for `test:relay`):

```bash
cd widget-relay
npx wrangler d1 migrations apply DB --local
TOKEN_SIGNING_KEY='local-test-signing-key-32b!!!!!!!!' npx wrangler dev --local --port 8788
```

Simulator settings e2e (macOS; starts local relay + Vite + simulator):

```bash
npm run test:e2e:ci
# or: bash scripts/simulator-ci.sh
```
