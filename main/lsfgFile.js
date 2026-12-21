const { basename } = require('node:path')
const { readFile, stat } = require('node:fs/promises')
const { createHash } = require('node:crypto')

const isVulkanDll = (path) => basename(path).toLowerCase() === 'lsfg-vk.dll'

/** @returns {Promise<'missing'|'invalid'|'classic'|'vulkan'|'lsfg4'>} */
async function identifyLsfg(path, allowVulkan) {
    if (!path) return 'missing'
    const modern = allowVulkan && isVulkanDll(path)
    if (!modern && basename(path).toLowerCase() !== 'lossless.dll') return 'invalid'
    const file = await stat(path).catch(() => null)
    if (!file) return 'missing'
    if (!file.isFile() || !file.size || file.size > 64 * 1024 * 1024) return 'invalid'
    // Steam's LSFG 4.0 uses the same filename as classic LSFG 3.1.
    if (!modern && file.size === 6267904) {
        if (!allowVulkan) return 'invalid'
        try {
            const hash = createHash('sha256').update(await readFile(path)).digest('hex')
            return hash === '91bf76c28891de37b93ebf34c21b4f195da518a0a6f69e9f5dd642e04bb0d540' ? 'lsfg4' : 'invalid'
        } catch {
            return 'invalid'
        }
    }
    if (!modern && file.size !== 2143232) return 'classic'
    if (file.size !== 2143232) return 'invalid'
    try {
        const digest = createHash('sha256').update(await readFile(path)).digest('hex')
        const known = digest === 'd22b2d3f77b31fb7926a08dec2a118c6e83ba6e772fe0f16476abf986c865804'
        return modern !== known ? 'invalid' : modern ? 'vulkan' : 'classic'
    } catch {
        return 'invalid'
    }
}

async function validateLsfg(path, allowVulkan) {
    const model = await identifyLsfg(path, allowVulkan)
    return model === 'missing' || model === 'invalid' ? model : 'ready'
}

module.exports = { isVulkanDll, identifyLsfg, validateLsfg }
