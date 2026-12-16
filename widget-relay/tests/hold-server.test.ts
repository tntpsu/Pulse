import { test } from 'vitest'
import { startLocalRelay } from '../src/local-server'

/**
 * Long-running local relay for simulator-ci / manual e2e.
 * Start with: RELAY_SERVE=1 RELAY_PORT=8788 npx vitest run widget-relay/tests/hold-server.test.ts
 * Kill the process when done (simulator-ci.sh traps this).
 */
test(
  'hold local relay until killed',
  async () => {
    if (process.env.RELAY_SERVE !== '1') return
    const port = Number(process.env.RELAY_PORT || 8788)
    const signingKey = process.env.TOKEN_SIGNING_KEY || 'local-test-signing-key-32b!!!!!!!!'
    const relay = await startLocalRelay({ port, signingKey })
    // eslint-disable-next-line no-console
    console.log(`RELAY_READY ${relay.origin}`)
    await new Promise(() => {
      /* park until the parent kills this vitest process */
    })
  },
  3_600_000,
)
