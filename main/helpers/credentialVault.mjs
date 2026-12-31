const keys = ['tokenstore', 'webToken', 'streamToken']
const version = 1

// Inject the backing store and crypto so migration can be tested offline.
export function createCredentialVault(store, crypto, platform, warn = () => {}) {
    const memory = new Map()
    let persistent = false

    function canEncrypt() {
        return crypto.isEncryptionAvailable() &&
            (platform !== 'linux' ||
                ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']
                    .includes(crypto.getSelectedStorageBackend()))
    }

    function seal(value) {
        const json = JSON.stringify(value)
        const ciphertext = crypto.encryptString(json)
        if (crypto.decryptString(ciphertext) !== json) throw new Error('Credential verification failed')
        return { version, ciphertext: ciphertext.toString('base64') }
    }

    function open(record) {
        if (record.version !== version || typeof record.ciphertext !== 'string')
            throw new Error('Unsupported credential format')
        return JSON.parse(crypto.decryptString(Buffer.from(record.ciphertext, 'base64')))
    }

    function disable() {
        persistent = false
        warn()
    }

    try {
        if (canEncrypt()) {
            const user = { ...store.get('user', {}) }
            const loaded = new Map()
            let migrated = false
            for (const key of keys) {
                const record = user[key]
                if (record === undefined) continue
                const encrypted = record && typeof record === 'object' && 'ciphertext' in record
                const value = encrypted ? open(record) : record
                if (key === 'tokenstore') {
                    const auth = typeof value === 'string' ? JSON.parse(value) : null
                    if (!auth || typeof auth !== 'object' || Array.isArray(auth))
                        throw new Error('Invalid saved credentials')
                }
                if (!encrypted) {
                    user[key] = seal(value)
                    migrated = true
                }
                loaded.set(key, value)
            }
            // Replace legacy entries together, only after every entry has
            // been read or verified. Leave unrelated profile fields alone.
            if (migrated) store.set('user', user)
            for (const [key, value] of loaded) memory.set(key, value)
            persistent = true
        } else {
            disable()
        }
    } catch {
        disable()
    }

    function persist(write) {
        if (!persistent) return
        try {
            if (!canEncrypt()) return disable()
            write()
        } catch {
            disable()
        }
    }

    return {
        get: key => memory.get(key),
        set(key, value) {
            memory.set(key, value)
            persist(() => store.set(`user.${key}`, seal(value)))
        },
        clear(key) {
            memory.delete(key)
            persist(() => store.delete(`user.${key}`))
        },
        // Only explicit sign-out/reset may remove a cache we could not unlock.
        clearAll() {
            memory.clear()
            const user = { ...store.get('user', {}) }
            for (const key of keys) delete user[key]
            store.set('user', user)
        },
    }
}
