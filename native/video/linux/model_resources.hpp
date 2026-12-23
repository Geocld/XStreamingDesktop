// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <picosha2.h>
#include <cstdint>
#include <span>
#include <stdexcept>
#include <vector>

namespace XS {
// Inspect PE resources as data. Bound both directory traversal and hashing,
// even if many resource entries alias the same payload.
class ModelResources {
    using Bytes = std::span<const uint8_t>;
    Bytes file;
    size_t root = 0, table = 0;
    uint32_t rva = 0;

    static void require(bool valid) {
        if (!valid) throw std::runtime_error("Invalid LSFG model resources");
    }
    uint32_t u32(size_t pos) const {
        require(pos + 4 <= file.size());
        return file[pos] | uint32_t(file[pos+1]) << 8 | uint32_t(file[pos+2]) << 16 | uint32_t(file[pos+3]) << 24;
    }
    unsigned u16(size_t pos) const { return u32(pos) & 65535u; }
    size_t find(size_t dir, unsigned id, bool sub) const {
        const auto count = u16(dir + 12) + u16(dir + 14);
        require(count <= 4096 && dir + 16 + 8 * count <= file.size());
        for (unsigned i = 0; i < count; ++i) {
            auto e = dir + 16 + i * 8;
            auto key = u32(e);
            // Vulkan 3.1 stores its first shader under the UTF-16 name "0".
            if (id == 0 && (key >> 31)) {
                if (u32(root + (key & 0x7fffffff)) != 0x00300001) continue;
            } else if (!id || key != id) continue;
            auto value = u32(e + 4);
            require((value >> 31) == unsigned(sub));
            return root + (value & 0x7fffffff);
        }
        return 0;
    }

public:
    explicit ModelResources(Bytes bytes) : file(bytes) {
        require(file.size() <= 64 * 1024 * 1024 && u16(0) == 0x5a4d);
        size_t pe = u32(60);
        require(u32(pe) == 0x4550 && u16(pe + 24) == 0x20b && u16(pe + 20) >= 136);
        rva = u32(pe + 24 + 128);
        size_t first = pe + 24 + u16(pe + 20);
        require(rva && u16(pe + 6) <= 96);
        for (unsigned i = 0; i < u16(pe + 6); ++i) {
            auto s = first + i * 40;
            auto va = u32(s + 12);
            if (rva >= va && rva - va < u32(s + 16)) {
                root = size_t(u32(s + 20)) + (rva - va);
                break;
            }
        }
        require(root != 0);
        table = find(root, 10, true);
        require(table != 0);
    }

    bool hasFour() const {
        for (unsigned id = 401; id <= 432; ++id)
            if (find(table, id, true)) return true;
        return false;
    }

    Bytes shader(unsigned id) const {
        auto langs = find(table, id, true);
        require(langs != 0);
        auto entry = find(langs, 1033, false);
        require(entry != 0);
        auto ptr = u32(entry), len = u32(entry + 4);
        require(ptr >= rva && len >= 20 && len <= 1024 * 1024);
        size_t offset = root + (ptr - rva);
        require(offset + len <= file.size());
        return file.subspan(offset, len);
    }

    // Same order and little-endian length prefixes as main/lsfgFile.js.
    // Authenticate only bytes used by the graph, independent of Steam packaging.
    void verify(bool four) const {
        picosha2::hash256_one_by_one hash;
        auto add = [&](unsigned id) {
            const auto data = shader(id);
            auto size = uint32_t(data.size());
            uint8_t prefix[] = {uint8_t(size), uint8_t(size >> 8), uint8_t(size >> 16), uint8_t(size >> 24)};
            hash.process(prefix, prefix + 4);
            hash.process(data.begin(), data.end());
        };
        if (four) {
            for (unsigned i = 401; i <= 432; ++i) add(i);
        } else {
            add(0);
            add(1);
            for (unsigned i = 3; i <= 26; ++i) add(i);
            for (unsigned i = 51; i <= 74; ++i) add(i);
        }
        hash.finish();
        require(picosha2::get_hash_hex_string(hash) == (four
            ? "3514a3db9af6e18275760fe150423f190913782445cc13e6cbba9498de359805"
            : "47a1656500623ed735e984d7dbc5c5ad6b8cc540460b59dece8f77d69701e904"));
    }
};
}
