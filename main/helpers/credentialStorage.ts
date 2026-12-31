import { safeStorage } from 'electron'
import Store from 'electron-store'
import { createCredentialVault } from './credentialVault.mjs'

type CredentialKey = 'tokenstore' | 'streamToken' | 'webToken'
let vault: ReturnType<typeof createCredentialVault> | undefined

export function initializeCredentialStorage(onUnavailable: () => void) {
    vault = createCredentialVault(new Store(), safeStorage, process.platform, onUnavailable)
}

function getVault() {
    if (!vault) throw new Error('Credential storage is not initialized')
    return vault
}

export const readCredential = (key: CredentialKey) => getVault().get(key)
export const writeCredential = (key: CredentialKey, value: unknown) => getVault().set(key, value)
export const clearCredential = (key: CredentialKey) => getVault().clear(key)
export const clearSavedCredentials = () => getVault().clearAll()
