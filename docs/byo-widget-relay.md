# Bring-your-own Dashboard widget relay

Even Hub widgets cannot reach an arbitrary user endpoint with a custom API key.
The widget source URL is baked in at pack time, `app.json` whitelists exact
origins only, and widget GETs carry only `Accept`, `X-EvenHub-Plugin-Version`,
and (when notifications are enabled) `X-EvenHub-Recipient-Id` — no
`Authorization` header. Expanding a widget does not refresh it, refresh is at
most once a minute, and widgets only render after publishing.

A fixed-origin **relay** is therefore required: the packaged widget always hits
the same Worker URL; per-user data is selected by recipient binding.

## Pull vs push

| | **Pull** | **Push** (recommended) |
|---|---|---|
| Data path | Relay cron/on-GET fetches the user's HTTPS endpoint, attaching their stored API key | User's script/agent `POST`s display-ready JSON to the relay with a write token |
| Secrets on the relay | Third-party API keys must live in D1 | Only relay write tokens (and optional setup secrets) |
| Freshness | Bounded by relay poll + widget interval (≥60s) | Bounded by when the user publishes + widget interval |
| Failure modes | Upstream down, key revoked, SSRF to private IPs, schema drift | Stale if the user stops publishing; rate limits on write |
| Fits Even constraints | Yes (widget still GETs the relay only) | Yes (same) |
| Reference | — | [Widget Bridge](https://github.com/3mintimer/widget-bridge) |

### Recommendation: **push**

Push matches the platform: the phone never needs the user's third-party key, the
relay never needs to reach arbitrary hosts, and agents already know how to
`POST` JSON. Widget Bridge's `POST /v1/publish` + `GET /v1/widget` shape is the
reference; Pulse's `widget-relay/` follows it with signed, versioned write
tokens and recipient-id pairing.

Pull remains a possible later add-on for users who cannot run a publisher. If
implemented: store third-party keys **encrypted at rest** (AES-GCM with a Worker
secret as the wrapping key), never log plaintext keys, and treat query-string
keys as a last resort — query strings appear in CDN/access logs and Referer
leakage. Document that risk in the pull ADR before shipping it.

## Token model

| Token | Prefix | Lifetime | Purpose |
|---|---|---|---|
| Setup secret | `pwo_` | Until rotated in settings storage | Authenticates settings → relay (`PUT`/`GET` `/v1/setup`, rotate/revoke) |
| Binding code | `pwb_` | Until rebound | Stored in Even localStorage; widget GETs send it as `?binding=` |
| Write token | `pwr_` | Signed JWT-like blob with `exp` (default 90 days); invalidated on rotate/revoke via `writer_version` | `Authorization: Bearer` on `POST /v1/publish` |

Write tokens are HMAC-SHA256 signed with the Worker secret `TOKEN_SIGNING_KEY`.
The payload embeds `owner` version + `writer_version` + `exp`. D1 stores only
hashes of setup/binding material and the current `writer_version` — never the
raw write token after issue.

## Limits (enforced on publish)

Aligned with Even widget layout budgets and Widget Bridge:

- Card items: at most **4**
- Expanded items: at most **7**
- Each text item: at most **512** UTF-8 bytes
- Optional PNG thumbnails: at most **100×100** px (validated when present)
- Notifications (if used): keep titles/descriptions short; Even truncates around
  **143** characters on the lens

## Owner deploy checklist (not done in this PR)

1. Create a D1 database and set `database_id` in `widget-relay/wrangler.toml`.
2. Set Worker secrets: `TOKEN_SIGNING_KEY` (32+ random bytes, hex or base64).
3. `npx wrangler d1 migrations apply DB --remote` then `npx wrangler deploy`
   from `widget-relay/`.
4. Set `WIDGET_RELAY_ORIGIN` in `src/settings/relay-config.ts` to the exact
   `https://….workers.dev` (or custom) origin — **no path, no trailing slash**.
5. Add that same exact origin to `app.json` → `permissions.network.whitelist`.
6. Re-pack the personal widget with
   `PULSE_WIDGET_URL=https://<origin>/v1/widget npm run widget:pack`, upload,
   publish, enable glasses notifications if you want recipient-id pairing, and
   complete pairing in the plugin settings UI.

Do **not** deploy from CI in this change set; the origin stays a marked config
value until the owner fills it in.
