const { basename } = require('node:path')
const { readFile, stat } = require('node:fs/promises')
const { createHash } = require('node:crypto')

const isVulkanDll = (path) => basename(path).toLowerCase() === 'lsfg-vk.dll'

/** @returns {Promise<'missing'|'ready'|'invalid'>} */
async function validateLsfg(path, allowVulkan) {
    if (!path) return 'missing'
    const modern = allowVulkan && isVulkanDll(path)
    if (!modern && basename(path).toLowerCase() !== 'lossless.dll') return 'invalid'
    const file = await stat(path).catch(() => null)
    if (!file) return 'missing'
    if (!file.isFile() || !file.size || file.size > 64 * 1024 * 1024) return 'invalid'
    if (!modern && file.size !== 2143232) return 'ready'
    if (file.size !== 2143232) return 'invalid'
    try {
        const digest = createHash('sha256').update(await readFile(path)).digest('hex')
        const known = digest === 'd22b2d3f77b31fb7926a08dec2a118c6e83ba6e772fe0f16476abf986c865804'
        return modern === known ? 'ready' : 'invalid'
    } catch {
        return 'invalid'
    }
}

module.exports = { isVulkanDll, validateLsfg }
