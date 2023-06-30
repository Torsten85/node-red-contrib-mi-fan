const z = require('zod')

const { setProperties, callAction, withRetry } = require('./utils')

const inputSchema = z.object({
  power: z.boolean().optional(),
  fanLevel: z.number().int().min(1).max(4).optional(),
  childLock: z.boolean().optional(),
  fanSpeed: z.number().int().min(1).max(100).optional(),
  swingMode: z.boolean().optional(),
  swingModeAngle: z
    .union([
      z.literal(30),
      z.literal(60),
      z.literal(90),
      z.literal(120),
      z.literal(140),
    ])
    .optional(),
  buzzer: z.boolean().optional(),
  light: z.boolean().optional(),
  mode: z.union([z.literal('straight'), z.literal('natural')]).optional(),
  setMove: z.union([z.literal('left'), z.literal('right')]).optional(),
})

module.exports = RED => {
  function MiFan(config) {
    RED.nodes.createNode(this, config)

    const node = this
    const fan = RED.nodes.getNode(config.fan)

    if (!fan) {
      node.status({ fill: 'red', shape: 'ring', text: 'config missing' })
      node.error('Mi Fan config node not found')
      return
    }

    this.on('input', async (msg, send, done) => {
      let parsedMsg
      try {
        parsedMsg = inputSchema.parse(msg.payload)
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'invalid input' })
        done(error)
        return
      }

      let device
      try {
        node.status({ fill: 'yellow', shape: 'dot', text: 'connecting...' })
        device = await withRetry(() => fan.getDevice())
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'connection failed' })
        done(error)
        return
      }

      const { mode, setMove, ...props } = parsedMsg
      if (mode) {
        props.mode = mode === 'natural' ? 1 : 0
      }

      try {
        node.status({ fill: 'yellow', shape: 'dot', text: 'sending...' })

        // Set regular properties
        if (Object.keys(props).length > 0) {
          await withRetry(() => setProperties(device, props))
        }

        // Execute setMove action separately (MIoT action, not a property)
        if (setMove) {
          const moveValue = setMove === 'left' ? 1 : 2
          await withRetry(() => callAction(device, 'setMove', moveValue))
        }

        node.status({ fill: 'green', shape: 'dot', text: 'ok' })
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'send failed' })
        done(error)
        return
      }

      send(msg)
      done()
    })
  }

  RED.nodes.registerType('mi-fan', MiFan)
}
