import { TokenStore } from '../xal'
import { readCredential, writeCredential, clearCredential } from './credentialStorage'

export default class AuthTokenStore extends TokenStore {

    load() {
        const tokens = readCredential('tokenstore')
        this.reset()
        return typeof tokens === 'string' ? this.loadJson(tokens) : false
    }

    save() {
        this._tokenUpdateTime = Date.now()
        const data = JSON.stringify({
            userToken: this._userToken?.data,
            sisuToken: this._sisuToken?.data,
            jwtKeys: this._jwtKeys,
            tokenUpdateTime: this._tokenUpdateTime,
        })

        writeCredential('tokenstore', data)
    }

    getTokenUpdateTime() {
        return this._tokenUpdateTime;
    }

    reset() {
        this._userToken = undefined
        this._sisuToken = undefined
        this._jwtKeys = undefined
        this._tokenUpdateTime = 0
    }

    clear() {
        this.reset()
        clearCredential('tokenstore')
    }

    removeAll() {
        this.clear()
    }
}
