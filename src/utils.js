const properties = {
  power: { siid: 2, piid: 1 },
  fanLevel: { siid: 2, piid: 2 },
  mode: { siid: 2, piid: 3 },
  swingMode: { siid: 2, piid: 4 },
  swingModeAngle: { siid: 2, piid: 5 },
  fanSpeed: { siid: 2, piid: 6 },
  powerOffTime: { siid: 3, piid: 1 },
  light: { siid: 4, piid: 1 },
  buzzer: { siid: 5, piid: 1 },
  childLock: { siid: 7, piid: 1 },
}

const actions = {
  setMove: { siid: 6, aiid: 1, piid: 1 },
}

async function withRetry(fn, retries = 3, delay = 500) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      if (attempt === retries) throw error
      await new Promise(r => setTimeout(r, delay * attempt))
    }
  }
}

module.exports = {
  withRetry,

  async setProperties(device, props) {
    const promises = Object.entries(props).map(([propertyName, propertyValue]) => {
      const prop = properties[propertyName]
      if (!prop) throw new Error(`Unknown property: ${propertyName}`)
      return device.setProperty(
        { siid: prop.siid, piid: prop.piid, access: ['write'] },
        propertyValue,
      )
    })

    await Promise.all(promises)
  },

  async callAction(device, actionName, value) {
    const action = actions[actionName]
    if (!action) throw new Error(`Unknown action: ${actionName}`)
    await device.callAction(
      { siid: action.siid, aiid: action.aiid },
      [{ piid: action.piid, value }],
    )
  },

  async getAllProperties(device) {
    const readableProps = Object.entries(properties).map(([name, prop]) => ({
      key: name,
      siid: prop.siid,
      piid: prop.piid,
      access: ['read'],
    }))

    return device.getProperties(readableProps)
  },
}
