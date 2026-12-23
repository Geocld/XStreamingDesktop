#pragma once

#include "v3_1/context.hpp"
#include <array>
#include <memory>

namespace XS {
struct Kernels {
    std::array<std::vector<uint32_t>, 26> spirv;
    std::vector<uint8_t> lsfg4;
};
bool readLsfg4(Kernels&);
bool supportsLsfg4(VkPhysicalDevice);
bool isVulkanDll();
bool supportsVulkanDll(VkPhysicalDevice);
// Authenticate PE data before reading any SPIR-V words.
Kernels readKernels(bool half);

class Frames {
    struct Compute;
    std::unique_ptr<Compute> compute;
    std::unique_ptr<LSFG_3_1::Context> classic;
public:
    Frames(LSFG::Vulkan&, VkExtent2D, const Kernels*);
    ~Frames();
    LSFG::Core::Image& input();
    LSFG::Core::Image& output(size_t);
    void record(VkCommandBuffer, bool pair, bool advance = false);
    void submitClassic(LSFG::Vulkan&);
};
}
