const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { inspect } = require('node:util')
const { runInNewContext } = require('node:vm')
const ts = require('typescript')

test('achievement requests preserve successful results and return safe errors on failure', async () => {
    const source = readFileSync(join(__dirname, '../main/helpers/achivementmanager.ts'), 'utf8')
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
    })
    const logs = []
    let fail = false
    const titles = [{ titleId: '42' }]
    const achievements = [{ id: '1' }]
    class Http {
        async get(_host, path, headers) {
            if (fail) throw Object.assign(new Error('Synthetic request failure'), { config: { headers } })
            return path.includes('/history/') ? { titles } : { achievements }
        }
    }
    const sandbox = {
        exports: {},
        require(name) {
            assert.equal(name, './xhttp')
            return { default: Http }
        },
        console: Object.fromEntries(['log', 'warn', 'error', 'info', 'debug'].map(
            level => [level, (...args) => logs.push(args)]
        )),
    }
    runInNewContext(outputText, sandbox)
    const manager = new sandbox.exports.default({
        _store: { get: () => ({}) },
        webToken: { data: { Token: 'dummy-achievement-token', DisplayClaims: { xui: [{ uhs: 'hash', xid: '1' }] } } },
    })
    assert.deepEqual(await manager.getHistoryAchivements(), titles)
    assert.deepEqual(await manager.getAchivementDetail('42'), achievements)

    fail = true
    for (const [request, message] of [
        [() => manager.getHistoryAchivements(), 'Could not load Xbox achievement history.'],
        [() => manager.getAchivementDetail('42'), 'Could not load Xbox achievement details.'],
    ]) {
        await assert.rejects(request, error => {
            assert.equal(error.message, message)
            assert.doesNotMatch(inspect(error), /Authorization|dummy-achievement-token/)
            return true
        })
    }
    assert.doesNotMatch(inspect(logs), /Authorization|dummy-achievement-token/)
})
