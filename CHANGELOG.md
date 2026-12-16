# Changelog

## 0.16.1

- Retry LAN/public GET fetches with bounded exponential backoff + full jitter after transient failures (Android mobile→Wi-Fi recovery). Cancelable, no timer leaks; POSTs stay single-shot. Helpers in `src/fetch-retry.ts` + `src/lan-fetch.ts`, wired through `src/api.ts` (LAN HTTP lives there; `even.ts` is the BLE bridge). Safe on SDK 0.0.16; 0.0.14/0.0.15 can re-fire `setTimeout`. `KNOWN_QUIRKS.md` stays identical to the shared Cue copy (CI diffs them).
- Integration tests against a flaky/hanging local HTTP server; simulator-ci starts `scripts/flaky-lan-mock.mjs` and asserts `[pulse:retry]` recovery markers.

## 0.16.0

- Add a bring-your-own Dashboard widget **push relay** (`widget-relay/`): Cloudflare Worker + D1, signed expiring write tokens, recipient-id pairing, publish limits (4 card / 7 expanded / 512-byte items). Not deployed in this PR — owner configures origin after deploy.
- Design note comparing pull vs push: `docs/byo-widget-relay.md` (push recommended).
- Plugin settings panel to start/confirm pairing, show/rotate/revoke the write token, and copy a sample `curl` publish command.
- Widget layout aligned to title + 4 card / 7 expanded text slots; personal pack accepts `/status` or `/v1/widget` URLs.
- Local relay HTTP live tests (`npm run test:relay`), widget payload↔manifest schema checks, and simulator-ci settings e2e (`VITE_RELAY_E2E` + `[pulse:relay]` markers).
- Keep SDK pinned at 0.0.16.

## 0.15.0

- Add an opt-in personal Dashboard widget pack and read-only snapshot feed. Regular plugin packs stay widget-free.
- Keep SDK 0.0.16 and use Even Hub CLI 0.3.1 for packaging.
