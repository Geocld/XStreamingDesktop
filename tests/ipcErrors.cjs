// Node 22.18+. Every IPC request must get a reply, also when the action throws.
const assert = require('node:assert/strict')
const IpcBase = require('../main/ipc/base.ts').default

class Channel extends IpcBase {
  calls = []
  resolves(data) { this.calls.push(data); return Promise.resolve({ ok: true }) }
  rejects() { return Promise.reject(new Error('rejected')) }
  // Same shape as triggerNativeGamepadTestTriggerRumble without trigger motors.
  throws() {
    const service = () => { throw new Error('not supported') }
    return Promise.resolve(service())
  }
}

async function request(action, data) {
  const replies = []
  const channel = new Channel({
    log() {},
    _mainWindow: { webContents: { send: (name, reply) => replies.push({ name, ...reply }) } },
  })
  const log = console.log
  try {
    // Failed actions are also logged with their stack.
    console.log = () => {}
    channel.onEvent('app', {}, { action, id: 7, data })
    await new Promise(resolve => setImmediate(resolve))
  } finally {
    console.log = log
  }
  assert.equal(replies.length, 1)
  assert.deepEqual([replies[0].name, replies[0].action, replies[0].id], ['app', action, 7])
  return { reply: replies[0], calls: channel.calls }
}

async function main() {
  const withData = await request('resolves', { left: 1 })
  assert.deepEqual(withData.calls, [{ left: 1 }])
  assert.deepEqual(withData.reply.data, { ok: true })
  assert.equal(withData.reply.error, undefined)
  assert.deepEqual((await request('resolves', {})).calls, [undefined])

  assert.equal((await request('rejects', {})).reply.error.message, 'rejected')
  assert.match((await request('missing', {})).reply.error, /Action was not found: app:missing/)
  assert.equal((await request('throws', {})).reply.error.message, 'not supported')
  assert.equal((await request('throws', { left: 1 })).reply.error.message, 'not supported')
  console.log('Checked replies for resolved, rejected, missing and throwing actions')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
