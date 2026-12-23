// Node 22.18+. Exercise the installed player's real handshake, without an Xbox.
const assert = require('node:assert/strict')
const Message = require('xstreaming-player/dist/Channel/Message').default
const { configureDimensions } = require('../renderer/lib/streamDimensions.ts')

const Control = require('xstreaming-player/dist/Channel/Control').default

function handshake(resolution, home, width, height) {
  const sent = [], controls = []
  const driver = { start() {} }
  const client = {
    _config: {},
    _inputDriver: driver,
    _keyboardDriver: driver,
    getChannelProcessor: name => name === 'control' ? control : driver,
    getChannel: name => ({
      readyState: 'open',
      send: bytes => (name === 'control' ? controls : sent).push(JSON.parse(new TextDecoder().decode(bytes))),
    }),
  }
  const message = new Message('message', client)
  const control = new Control('control', client)
  configureDimensions(message, resolution, home ? control : undefined)
  const log = console.log
  try {
    // BaseChannel normally logs the entire authorization payload.
    console.log = () => {}
    message.sendMessage('/test/queued', { unaffected: true })
    message._onHandshakeAck({ version: 'messageV1' })
    message._onHandshakeAck({ version: 'messageV1' })
  } finally {
    control.destroy()
    console.log = log
  }
  const expected = ['authorizationRequest', 'gamepadChanged', 'gamepadChanged']
  if (home && [720, 1080, 1081, 1440].includes(resolution)) {
    expected.splice(1, 0, 'VideoPreference', 'userRequestedResolutionUpdate')
    assert.deepEqual(controls[1], {
      message: 'VideoPreference', type: 'VideoPreference',
      dimensions: { width, height }, resolution: { width, height }, maxFPS: 60,
    })
    assert.deepEqual(controls[2], { message: 'userRequestedResolutionUpdate', resolutionAlias: String(height) })
  }
  assert.deepEqual(controls.map(m => m.message), expected)
  const dims = sent.filter(item => item.target === '/streaming/characteristics/dimensionschanged')
  assert.equal(dims.length, 1)
  const request = JSON.parse(dims[0].content)
  assert.equal(request.horizontal, width)
  assert.equal(request.vertical, height)
  assert.equal(request.preferredWidth, width)
  assert.equal(request.preferredHeight, height)
  assert.equal(request.safeAreaRight, width)
  assert.equal(request.safeAreaBottom, height)
  assert.equal(sent.at(-1).target, '/test/queued')
  assert.equal(JSON.parse(sent.at(-1).content).unaffected, true)
  console.log('Verified', home ? 'home' : 'cloud', resolution, 'one dimensions message', width, height)
}

for (const home of [true, false]) {
  handshake(720, home, home ? 1280 : 1920, home ? 720 : 1080)
  handshake(1080, home, 1920, 1080)
  handshake(1081, home, 1920, 1080)
  handshake(1440, home, 2560, 1440)
  handshake(999, home, 1920, 1080)
}
