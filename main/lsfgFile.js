const { basename } = require('node:path')
const { readFile, stat } = require('node:fs/promises')
const { createHash } = require('node:crypto')

const isVulkanDll = (path) => basename(path).toLowerCase() === 'lsfg-vk.dll'
const maxSize = 64 * 1024 * 1024

// Read PE32+ RCDATA as data only. Buffer reads throw on truncated offsets.
// Match the worker's resource IDs and order in linux/model_resources.hpp.
function identifyResources(bytes, modern, allowVulkan) {
    const u32 = offset => bytes.readUInt32LE(offset)
    const u16 = offset => bytes.readUInt16LE(offset)
    const pe = u32(60)
    if (u16(0) !== 0x5a4d || u32(pe) !== 0x4550 || u16(pe + 24) !== 0x20b ||
        u16(pe + 20) < 136 || u16(pe + 6) > 96) return 'invalid'
    const rva = u32(pe + 24 + 128)
    let root = 0
    for (let i = 0; i < u16(pe + 6); ++i) {
        const section = pe + 24 + u16(pe + 20) + i * 40
        const delta = rva - u32(section + 12)
        if (delta >= 0 && delta < u32(section + 16)) {
            root = u32(section + 20) + delta
            break
        }
    }
    if (!root || !rva) return 'invalid'

    function find(dir, id, sub = true) {
        if (!dir) return 0
        const count = u16(dir + 12) + u16(dir + 14)
        if (count > 4096 || dir + 16 + 8 * count > bytes.length) throw Error('Invalid directory')
        for (let i = 0; i < count; ++i) {
            const entry = dir + 16 + 8 * i
            const key = u32(entry)
            // The first Vulkan shader is named "0" in UTF-16.
            if (id === 0 ? !(key >>> 31) || u32(root + (key & 0x7fffffff)) !== 0x00300001 : key !== id) continue
            const value = u32(entry + 4)
            if (!!(value >>> 31) !== sub) throw Error('Invalid resource')
            return root + (value & 0x7fffffff)
        }
        return 0
    }

    const table = find(root, 10)
    if (!table) return 'invalid'
    const hash = createHash('sha256')
    function add(id) {
        const entry = find(find(table, id), 1033, false)
        if (!entry) throw Error('Missing shader')
        const size = u32(entry + 4)
        const start = root + u32(entry) - rva
        if (size < 20 || size > 1024 * 1024 || start < root || start + size > bytes.length)
            throw Error('Invalid shader size')
        hash.update(bytes.subarray(entry + 4, entry + 8))
        hash.update(bytes.subarray(start, start + size))
    }
    if (modern) {
        add(0)
        add(1)
        for (let i = 3; i <= 26; ++i) add(i)
        for (let i = 51; i <= 74; ++i) add(i)
        return hash.digest('hex') === '47a1656500623ed735e984d7dbc5c5ad6b8cc540460b59dece8f77d69701e904' ? 'vulkan' : 'invalid'
    }
    // 4.0 also contains classic resources. Never downgrade a partial 4.0 file.
    for (let id = 401; id <= 432; ++id) {
        if (!find(table, id)) continue
        if (!allowVulkan) return 'invalid'
        for (let i = 401; i <= 432; ++i) add(i)
        return hash.digest('hex') === '3514a3db9af6e18275760fe150423f190913782445cc13e6cbba9498de359805' ? 'lsfg4' : 'invalid'
    }
    for (let id = 255; id <= 279; ++id) if (!find(table, id)) return 'invalid'
    return 'classic'
}

/** @returns {Promise<'missing'|'invalid'|'classic'|'vulkan'|'lsfg4'>} */
async function identifyLsfg(path, allowVulkan) {
    if (!path) return 'missing'
    const modern = allowVulkan && isVulkanDll(path)
    if (!modern && basename(path).toLowerCase() !== 'lossless.dll') return 'invalid'
    const file = await stat(path).catch(() => null)
    if (!file) return 'missing'
    if (!file.isFile() || !file.size || file.size > maxSize) return 'invalid'
    try {
        const bytes = await readFile(path)
        return bytes.length === file.size ? identifyResources(bytes, modern, allowVulkan) : 'invalid'
    } catch {
        return 'invalid'
    }
}

async function validateLsfg(path, allowVulkan) {
    const model = await identifyLsfg(path, allowVulkan)
    return model === 'missing' || model === 'invalid' ? model : 'ready'
}

module.exports = { isVulkanDll, identifyLsfg, validateLsfg }
