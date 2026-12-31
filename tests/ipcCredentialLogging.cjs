const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

test('IPC diagnostics do not log credential payloads or errors', async () => {
    const source = readFileSync(join(__dirname, '../main/ipc/base.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    })
    const logs = []
    const capture = (...args) => logs.push(args)
    const sandbox = { exports: {}, console: { log: capture, error: capture } }
    runInNewContext(outputText, sandbox)
    const Base = sandbox.exports.default
    const sent = []
    class Ipc extends Base {
        msalLogin() { return Promise.resolve({ device_code: 'dummy-device-secret' }) }
        poll() { return Promise.reject(new Error('dummy-error-secret')) }
    }
    const ipc = new Ipc({
        log: (...args) => logs.push(args),
        _mainWindow: { webContents: { send: (...args) => sent.push(args) } },
    })
    ipc.onEvent('app', null, { action: 'msalLogin', id: 1, data: { user_code: 'dummy-user-secret' } })
    ipc.onEvent('app', null, { action: 'poll', id: 2, data: {} })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(sent[0][1].data.device_code, 'dummy-device-secret')
    assert.equal(sent[1][1].error.message, 'dummy-error-secret')
    const text = require('node:util').inspect(logs)
    assert.doesNotMatch(text, /dummy-/)
    assert.match(text, /msalLogin/)
    assert.match(text, /Backend action failed/)
})
