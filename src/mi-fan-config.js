const { setProperties, withRetry } = require('./utils')

let xmihomeLoaded = null

async function loadXmihome() {
  if (!xmihomeLoaded) {
    xmihomeLoaded = import('xmihome')
  }
  return xmihomeLoaded
}

module.exports = RED => {
  // ── Admin HTTP endpoints ──────────────────────────────────────────────

  /**
   * GET /mi-fan-config/scan
   *
   * Runs local MiIO discovery and returns a list of found devices.
   * No credentials required — this is a LAN broadcast scan only.
   */
  RED.httpAdmin.get('/mi-fan-config/scan', async (_req, res) => {
    try {
      const { XiaomiMiHome } = await loadXmihome()
      const miHome = new XiaomiMiHome({
        connectionType: 'miio',
        logLevel: 'error',
      })

      try {
        const devices = await miHome.getDevices({ timeout: 10000 })
        const results = devices.map(d => ({
          ip: d.address,
          id: d.id,
          model: d.model,
          token: d.token,
          isOnline: d.isOnline,
        }))
        res.json(results)
      } finally {
        miHome.destroy()
      }
    } catch (err) {
      res.status(500).json({ error: err.message || 'Discovery failed' })
    }
  })

  /**
   * Pending 2FA sessions, keyed by a random session ID.
   * Each entry holds { resolve, reject, miHome, timeout } so the
   * verify endpoint can feed the code back into the blocked login() call.
   */
  const pending2fa = new Map()

  /**
   * POST /mi-fan-config/cloud-token
   *
   * One-time cloud login to fetch device tokens.
   * Accepts { username, password, country }.
   * If 2FA is required, returns { needs2fa: true, sessionId } and the
   * login stays suspended until /mi-fan-config/cloud-verify is called.
   * Credentials are used once and NOT stored.
   */
  RED.httpAdmin.post('/mi-fan-config/cloud-token', async (req, res) => {
    const { username, password, country } = req.body || {}

    if (!username || !password) {
      return res
        .status(400)
        .json({ error: 'Username and password are required.' })
    }

    const { XiaomiMiHome } = await loadXmihome()
    const miHome = new XiaomiMiHome({
      credentials: { username, password, country: country || 'de' },
      connectionType: 'cloud',
      logLevel: 'error',
    })

    // Generate a random session ID for 2FA correlation
    const sessionId = Math.random().toString(36).slice(2) + Date.now().toString(36)

    const handlers = {
      on2fa: (_notificationUrl) => {
        // Xiaomi has sent a verification code to the user's phone/email.
        // We tell the browser that 2FA is needed and park the login() call
        // until the verify endpoint resolves our promise.
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            pending2fa.delete(sessionId)
            reject(new Error('2FA code was not provided within 5 minutes.'))
          }, 5 * 60 * 1000)

          pending2fa.set(sessionId, { resolve, reject, miHome, timeout })

          // Respond to the browser — login is still in progress
          res.json({ needs2fa: true, sessionId })
        })
      },
    }

    try {
      await miHome.miot.login(handlers)
      // If login succeeded without 2FA, fetch devices immediately
      const devices = await miHome.getDevices()
      const results = devices.map(d => ({
        ip: d.address,
        id: d.id,
        model: d.model,
        name: d.name,
        token: d.token,
        isOnline: d.isOnline,
      }))
      miHome.destroy()
      res.json(results)
    } catch (err) {
      miHome.destroy()
      // Only send error if we haven't already responded (2FA path responds early)
      if (!res.headersSent) {
        res.status(500).json({ error: err.message || 'Cloud login failed' })
      }
    }
  })

  /**
   * POST /mi-fan-config/cloud-verify
   *
   * Completes a pending 2FA login.
   * Accepts { sessionId, code }.
   */
  RED.httpAdmin.post('/mi-fan-config/cloud-verify', async (req, res) => {
    const { sessionId, code } = req.body || {}

    if (!sessionId || !code) {
      return res
        .status(400)
        .json({ error: 'sessionId and code are required.' })
    }

    const session = pending2fa.get(sessionId)
    if (!session) {
      return res
        .status(404)
        .json({ error: 'Session expired or not found. Please try again.' })
    }

    const { resolve, miHome, timeout } = session
    pending2fa.delete(sessionId)
    clearTimeout(timeout)

    // Feed the code back into the suspended login() call
    resolve(code)

    // Wait for login to complete and then fetch devices
    // Give login a moment to finish the redirect chain
    try {
      // Wait for the login to fully complete by polling credentials
      let attempts = 0
      while (!miHome.config.credentials?.serviceToken && attempts < 30) {
        await new Promise(r => setTimeout(r, 500))
        attempts++
      }

      const devices = await miHome.getDevices()
      const results = devices.map(d => ({
        ip: d.address,
        id: d.id,
        model: d.model,
        name: d.name,
        token: d.token,
        isOnline: d.isOnline,
      }))
      miHome.destroy()
      res.json(results)
    } catch (err) {
      miHome.destroy()
      res.status(500).json({ error: err.message || 'Failed to fetch devices after 2FA' })
    }
  })

  // ── Config node constructor ───────────────────────────────────────────

  function MiFanConfig(config) {
    RED.nodes.createNode(this, config)

    let devicePromise = null
    const node = this

    this.getDevice = () => {
      if (devicePromise) {
        return devicePromise
      }

      node.log('Creating xmihome device connection')
      devicePromise = (async () => {
        const { XiaomiMiHome } = await loadXmihome()
        const miHome = new XiaomiMiHome({
          connectionType: 'miio',
          logLevel: 'error',
        })
        const device = await miHome.getDevice({
          address: config.ip,
          token: node.credentials.token,
          model: config.model,
        })
        await device.connect()
        return device
      })()

      devicePromise.catch(error => {
        node.error(`Failed to connect to fan: ${error.message}`)
        devicePromise = null
      })

      return devicePromise
    }

    this.on('close', async done => {
      if (devicePromise) {
        try {
          const device = await devicePromise
          devicePromise = null
          if (device && typeof device.disconnect === 'function') {
            await device.disconnect()
          }
        } catch (error) {
          node.warn(`Error during device cleanup: ${error.message}`)
          devicePromise = null
        }
      }
      done()
    })
  }

  RED.nodes.registerType('mi-fan-config', MiFanConfig, {
    credentials: {
      token: { type: 'password' },
    },
  })
}
