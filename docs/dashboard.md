# Personal Dashboard Widget

The compact and expanded views display pack quantity, the existing Duck Ops
draft/published post counts, and custom builds (first two, plus a remainder).
They do not infer approval, rewrite, or failure status from counts: the
existing Duck Ops widget API doesn't supply that workflow state in this contract.
Pulse consumes its canonical read-only GET. It does not call approvals,
expose the whole upstream response, or mutate Duck Ops.

1. On the host with Duck Ops on port 8780, start `npm run widget:serve`. Set
   `WIDGET_UPSTREAM_URL` if the Duck Ops read endpoint is on another trusted host.
2. Provide a private, phone-trusted HTTPS listener that routes only
   `/status` to `http://127.0.0.1:8782/status`. For example, use a separate
   tailnet HTTPS listener and allow only your own devices. Do not publish the
   upstream port or expose the endpoint to the public Internet.
3. Run `PULSE_WIDGET_URL=https://<private-host>/status npm run widget:pack`.
   Install `pulse-personal.ehpk` as a private build, then add the widget to
   Dashboard. The ordinary plugin pack remains unchanged. The two packages use the
   same app ID and version; upload only one variant per release.

Even embeds the endpoint in the package, so any URL change requires a
new personal build. The app must be able to reach HTTPS from the phone.
The 60-second interval and behavior while Even is backgrounded are app-owned.
The lens shows the source timestamp. Duck Ops snapshots older than 15 minutes
and upstream failures show a labeled fallback when the feed itself is reachable.
If the feed becomes unreachable, Even can retain the last successful snapshot.

A common **push relay** ships as source under `widget-relay/` (see
`docs/byo-widget-relay.md`). Deploy the Worker yourself, set
`WIDGET_RELAY_ORIGIN`, whitelist that exact origin, pack with
`PULSE_WIDGET_URL=https://<origin>/v1/widget`, then pair in the plugin settings
UI. The local `/status` feed remains available for private HTTPS without the
relay. Nothing in this repo deploys the Worker for you.

On G2: verify Card and Expanded, a changed pack count, the build-list overflow
indicator, refresh across phone lock/reconnect, offline retention, and revision
after Tailscale reconnect. The simulator only verifies the plugin.
