// Node 22.18+. Exercise the installed player's real handshake, without an Xbox.
const assert = require('node:assert/strict')
const Message = require('xstreaming-player/dist/Channel/Message').default
const { configureDimensions } = require('../renderer/lib/streamDimensions.ts')

for (const resolution of [1080, 1081, 1440]) {
  const sent = []
  const message = new Message('message', {
    _config: {},
    getChannelProcessor: () => ({ start() {} }),
    getChannel: () => ({
      readyState: 'open',
      send: bytes => sent.push(JSON.parse(new TextDecoder().decode(bytes))),
    }),
  })
  configureDimensions(message, resolution)
  message.sendMessage('/test/queued', { unaffected: true })
  message._onHandshakeAck({ version: 'messageV1' })
  const dims = sent.filter(item => item.target === '/streaming/characteristics/dimensionschanged')
  assert.equal(dims.length, 1)
  const request = JSON.parse(dims[0].content)
  const width = resolution === 1440 ? 2560 : 1920
  const height = resolution === 1440 ? 1440 : 1080
  assert.equal(request.horizontal, width)
  assert.equal(request.vertical, height)
  assert.equal(request.preferredWidth, width)
  assert.equal(request.preferredHeight, height)
  assert.equal(request.safeAreaRight, width)
  assert.equal(request.safeAreaBottom, height)
  assert.equal(sent.at(-1).target, '/test/queued')
  assert.equal(JSON.parse(sent.at(-1).content).unaffected, true)
  console.log('Verified', resolution, 'one request', width, height)
}
