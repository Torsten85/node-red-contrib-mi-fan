const { getAllProperties, withRetry } = require('./utils')

module.exports = RED => {
  function MiFanStatus(config) {
    RED.nodes.createNode(this, config)

    const node = this
    const fan = RED.nodes.getNode(config.fan)

    if (!fan) {
      node.status({ fill: 'red', shape: 'ring', text: 'config missing' })
      node.error('Mi Fan config node not found')
      return
    }

    this.on('input', async (_msg, send, done) => {
      let device
      try {
        node.status({ fill: 'yellow', shape: 'dot', text: 'connecting...' })
        device = await withRetry(() => fan.getDevice())
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'connection failed' })
        done(error)
        return
      }

      let payload
      try {
        node.status({ fill: 'yellow', shape: 'dot', text: 'querying...' })
        payload = await withRetry(() => getAllProperties(device))
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'query failed' })
        done(error)
        return
      }

      send({ payload })
      node.status({ fill: 'green', shape: 'dot', text: 'ok' })
      done()
    })
  }

  RED.nodes.registerType('mi-fan-status', MiFanStatus)
}
