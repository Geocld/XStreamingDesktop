const assert = require('node:assert/strict')
const { before, test } = require('node:test')
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
let createCredentialVault
before(async () => {
    ({ createCredentialVault } = await import('../main/helpers/credentialVault.mjs'))
})

const legacy = {
    gamertag: 'Test user',
    tokenstore: JSON.stringify({ userToken: { refresh_token: 'dummy-refresh' }, jwtKeys: { d: 'dummy-key' } }),
    webToken: { data: { Token: 'dummy-web' } },
    streamToken: { xHomeToken: { data: { gsToken: 'dummy-stream' } } },
}

function backing(user = {}) {
    const data = { user: structuredClone(user), settings: { fullscreen: true } }
    return {
        data,
        get(path, fallback) { return data[path] ?? fallback },
        set(path, value) {
            if (path === 'user') data.user = structuredClone(value)
            else data.user[path.split('.')[1]] = structuredClone(value)
        },
        delete(path) { delete data.user[path.split('.')[1]] },
    }
}

function protector(backend = 'gnome_libsecret') {
    const key = randomBytes(32)
    return {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => backend,
        encryptString(value) {
            const iv = randomBytes(12)
            const cipher = createCipheriv('aes-256-gcm', key, iv)
            const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
            return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
        },
        decryptString(value) {
            const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
            decipher.setAuthTag(value.subarray(12, 28))
            return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString()
        },
    }
}

test('migrates all three entries, restores them after restart, and clears them on sign-out', () => {
    const store = backing(legacy)
    const crypto = protector()
    const vault = createCredentialVault(store, crypto, 'linux', assert.fail)
    assert.doesNotMatch(JSON.stringify(store.data), /dummy-/)
    assert.equal(store.data.user.gamertag, legacy.gamertag)
    assert.deepEqual(store.data.settings, { fullscreen: true })
    const restarted = createCredentialVault(store, crypto, 'linux', assert.fail)
    for (const key of ['tokenstore', 'webToken', 'streamToken']) {
        assert.deepEqual(vault.get(key), legacy[key])
        assert.deepEqual(restarted.get(key), legacy[key])
    }
    restarted.set('webToken', { data: { Token: 'dummy-new' } })
    assert.doesNotMatch(JSON.stringify(store.data), /dummy-/)
    const next = createCredentialVault(store, crypto, 'linux', assert.fail)
    assert.equal(next.get('webToken').data.Token, 'dummy-new')
    next.clearAll()
    assert.deepEqual(store.data.user, { gamertag: legacy.gamertag })
    assert.equal(next.get('tokenstore'), undefined)
})

test('rejects Linux basic_text even when Electron says encryption is available', () => {
    const store = backing(legacy)
    const crypto = protector('basic_text')
    crypto.encryptString = assert.fail
    let warnings = 0
    const vault = createCredentialVault(store, crypto, 'linux', () => warnings++)
    assert.equal(vault.get('tokenstore'), undefined)
    vault.set('tokenstore', 'dummy-session')
    assert.equal(vault.get('tokenstore'), 'dummy-session')
    vault.clear('webToken')
    assert.deepEqual(store.data.user, legacy)
    assert.equal(warnings, 1)
})

test('does not replace unreadable ciphertext on login failure or fresh credentials', () => {
    const store = backing(legacy)
    createCredentialVault(store, protector(), 'linux', assert.fail)
    const before = structuredClone(store.data)
    let warnings = 0
    const vault = createCredentialVault(store, protector(), 'linux', () => warnings++)
    vault.clear('tokenstore')
    vault.set('webToken', { data: { Token: 'dummy-session' } })
    assert.deepEqual(store.data, before)
    assert.equal(warnings, 1)
    vault.clearAll()
    assert.deepEqual(store.data.user, { gamertag: legacy.gamertag })
})

test('a migration verification or write failure leaves the legacy entries intact', () => {
    for (const fail of ['verify', 'write']) {
        const store = backing(legacy)
        const crypto = protector()
        if (fail === 'verify') crypto.decryptString = () => 'wrong'
        else store.set = () => { throw Error('not writable') }
        let warnings = 0
        const vault = createCredentialVault(store, crypto, 'linux', () => warnings++)
        assert.equal(vault.get('tokenstore'), undefined)
        vault.set('tokenstore', 'dummy-session')
        assert.deepEqual(store.data.user, legacy)
        assert.equal(warnings, 1)
    }
})
