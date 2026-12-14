#include "translate.h"
#include "spirv_msl.hpp"
#include <cstring>

// The Apple driver compiles MSL at runtime. SPIRV-Cross also knows the
// literal local size, including OpExecutionModeId, so no disassembler is needed.
char *translate_shader(const void *data, size_t size, uint32_t id, uint32_t *group) {
    if (!data || size < 20 || size % 4) return nullptr;
    try {
        std::vector<uint32_t> words(size / 4);
        std::memcpy(words.data(), data, size);
        spirv_cross::CompilerMSL compiler(std::move(words));
        auto options = compiler.get_msl_options();
        options.set_msl_version(3);
        options.enable_decoration_binding = true;
        compiler.set_msl_options(options);
        compiler.rename_entry_point("main", "lsfg_" + std::to_string(id), spv::ExecutionModelGLCompute);
        for (unsigned i = 0; i < 3; ++i) {
            group[i] = compiler.get_execution_mode_argument(spv::ExecutionModeLocalSize, i);
            if (!group[i] || group[i] > 1024) return nullptr;
        }

        // LSFG uses separate Vulkan binding ranges for samplers and textures.
        auto resources = compiler.get_shader_resources();
        auto remap = [&](const auto &list, unsigned base) {
            for (const auto &r : list) {
                auto binding = compiler.get_decoration(r.id, spv::DecorationBinding);
                if (binding >= base) compiler.set_decoration(r.id, spv::DecorationBinding, binding - base);
            }
        };
        remap(resources.separate_samplers, 16);
        remap(resources.separate_images, 32);
        remap(resources.storage_images, 32);
        auto msl = compiler.compile();
        if (msl.find("gl_WorkGroupSize") != std::string::npos &&
            msl.find("gl_WorkGroupSize =") == std::string::npos) {
            const std::string marker = "using namespace metal;";
            msl.insert(msl.find(marker) + marker.size(), "\nconstant uint3 gl_WorkGroupSize = uint3(" +
                std::to_string(group[0]) + "u," + std::to_string(group[1]) + "u," +
                std::to_string(group[2]) + "u);\n");
        }
        return strdup(msl.c_str());
    } catch (...) {
        return nullptr;
    }
}
