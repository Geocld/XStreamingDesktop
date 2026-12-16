// One process per stream configuration. stdin = RGBA frames, stdout = a
// one-byte output count followed by that many RGBA frames, earliest first.
#include <volk.h>
#include "core/instance.hpp"
#include "v3_1/context.hpp"
#include "extract/extract.hpp"
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <stdexcept>

using namespace LSFG;

static void sync(VkCommandBuffer cmd, VkPipelineStageFlags src, VkPipelineStageFlags dst,
                 VkAccessFlags before, VkAccessFlags after) {
    VkMemoryBarrier barrier{VK_STRUCTURE_TYPE_MEMORY_BARRIER, nullptr, before, after};
    vkCmdPipelineBarrier(cmd, src, dst, 0, 1, &barrier, 0, nullptr, 0, nullptr);
}

static void stream(Vulkan& vk, VkExtent2D size) {
    const auto& device = vk.device;
    LSFG_3_1::Context ctx(vk, -1, -1, {}, size, VK_FORMAT_R8G8B8A8_UNORM);
    const size_t bytes = size.width * size.height * 4;
    const size_t count = vk.generationCount;
    Core::Buffer staging(device, std::vector<uint8_t>(bytes * count).data(), bytes * count,
                         VK_BUFFER_USAGE_TRANSFER_SRC_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT);
    void* data = nullptr;
    if (vkMapMemory(device.handle(), staging.allocation(), 0, bytes * count, 0, &data) != VK_SUCCESS)
        throw std::runtime_error("Cannot map staging buffer");
    VkBufferImageCopy region{};
    region.imageSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    region.imageExtent = {size.width, size.height, 1};
    bool warm = false;
    while (std::fread(data, 1, bytes, stdin) == bytes) {
        Core::CommandBuffer upload(device, vk.commandPool);
        upload.begin();
        auto& input = ctx.input();
        VkImageMemoryBarrier barrier{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
        barrier.dstAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
        barrier.oldLayout = VK_IMAGE_LAYOUT_UNDEFINED; // fully overwritten
        barrier.newLayout = VK_IMAGE_LAYOUT_GENERAL;
        barrier.srcQueueFamilyIndex = barrier.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
        barrier.image = input.handle();
        barrier.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
        vkCmdPipelineBarrier(upload.handle(), VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,
            VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, nullptr, 0, nullptr, 1, &barrier);
        input.setLayout(VK_IMAGE_LAYOUT_GENERAL);
        region.bufferOffset = 0;
        vkCmdCopyBufferToImage(upload.handle(), staging.handle(), input.handle(), input.getLayout(), 1, &region);
        sync(upload.handle(), VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
             VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT);
        upload.end();
        upload.submit(device.getComputeQueue(), std::nullopt);
        ctx.present(vk, -1, {});

        Core::CommandBuffer download(device, vk.commandPool);
        download.begin();
        sync(download.handle(), VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
             VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_TRANSFER_READ_BIT);
        for (size_t i = 0; i < count; ++i) {
            region.bufferOffset = bytes * i;
            auto& image = ctx.output(i);
            vkCmdCopyImageToBuffer(download.handle(), image.handle(), image.getLayout(), staging.handle(), 1, &region);
        }
        sync(download.handle(), VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_HOST_BIT,
             VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_HOST_READ_BIT);
        download.end();
        Core::Fence done(device);
        download.submit(device.getComputeQueue(), done);
        if (!done.wait(device)) throw std::runtime_error("Vulkan timeout");
        if (std::fputc(warm ? count : 0, stdout) == EOF ||
            (warm && std::fwrite(data, bytes, count, stdout) != count) || std::fflush(stdout)) break;
        warm = true;
    }
    vkUnmapMemory(device.handle(), staging.allocation());
}

int main(int argc, char** argv) try {
    if (argc != 2 && argc != 5) return 2;
    const auto length = std::filesystem::file_size(argv[1]);
    if (!length || length > 64 * 1024 * 1024 || setenv("LSFG_DLL", argv[1], 1)) return 2;
    Extract::extractShaders();
    Core::Instance instance;
    // The pinned backend uses this sentinel to select the first device.
    Vulkan vk{.device{instance, 0x1463ABAC, false}};
    auto shader = [](const std::string& name, bool fp16) {
        auto code = Extract::getShader(name, fp16);
        if (code.size() < 20 || code.size() % 4 || code[0] != 3 || code[1] != 2 ||
            code[2] != 35 || code[3] != 7) throw std::runtime_error("Invalid SPIR-V resource");
        return code;
    };
    shader("generate", vk.device.getFP16Support());
    if (argc == 2) return 0; // import check
    unsigned width = std::stoul(argv[2]), height = std::stoul(argv[3]), count = std::stoul(argv[4]);
    if (width < 128 || height < 128 || width > 4096 || height > 4096 || !count || count > 3) return 2;
    vk.generationCount = count;
    vk.flowScale = 1;
    vk.commandPool = Core::CommandPool(vk.device);
    vk.descriptorPool = Core::DescriptorPool(vk.device);
    vk.resources = Pool::ResourcePool(false, 1);
    vk.shaders = Pool::ShaderPool(shader, vk.device.getFP16Support());
    stream(vk, {width, height});
} catch (const std::exception& e) {
    std::fprintf(stderr, "LSFG Vulkan: %s\n", e.what());
    return 1;
}
