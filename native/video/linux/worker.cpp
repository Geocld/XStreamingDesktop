// One process per stream configuration. Linux can exchange pixels via an
// inherited tmpfs file or use framed pipes. Return earliest phase first.
#include <volk.h>
#include "core/instance.hpp"
#include "vulkan_dll.hpp"
#include "extract/extract.hpp"
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <stdexcept>
#ifdef _WIN32
#include "../effects.h"
#else
#include <unistd.h>
#include <string_view>
#endif

using namespace LSFG;
#ifdef XS_DMABUF
void directStream(Vulkan&, VkInstance, uint32_t parent, const XS::Kernels*);
#endif

static void sync(VkCommandBuffer cmd, VkPipelineStageFlags src, VkPipelineStageFlags dst,
                 VkAccessFlags before, VkAccessFlags after) {
    VkMemoryBarrier barrier{VK_STRUCTURE_TYPE_MEMORY_BARRIER, nullptr, before, after};
    vkCmdPipelineBarrier(cmd, src, dst, 0, 1, &barrier, 0, nullptr, 0, nullptr);
}

static void stream(Vulkan& vk, VkExtent2D size, const XS::Kernels* kernels, auto readFrame, auto writeFrames, unsigned readbackMask) {
    const auto& device = vk.device;
    XS::Frames ctx(vk, size, kernels);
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
    while (int state = readFrame(data, bytes)) {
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
        const bool pair = warm && state != 2;
        ctx.record(upload.handle(), pair);
        upload.end();
        upload.submit(device.getComputeQueue(), std::nullopt);
        ctx.submitClassic(vk);

        Core::CommandBuffer download(device, vk.commandPool);
        download.begin();
        sync(download.handle(), VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
             VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_TRANSFER_READ_BIT);
        for (size_t i = 0; pair && i < count; ++i) {
            if (!(readbackMask & (1u << i))) continue;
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
        if (!writeFrames(data, bytes, pair ? count : 0)) break;
        warm = true;
    }
    vkUnmapMemory(device.handle(), staging.allocation());
}

static void run(unsigned width, unsigned height, unsigned count, auto readFrame, auto writeFrames,
                char* adapter = nullptr, unsigned readbackMask = ~0u) {
    Core::Instance instance;
    // The pinned backend uses this sentinel to select the first device.
    const bool modern = XS::isVulkanDll();
    std::optional<XS::Kernels> kernels;
    const bool four = !modern && XS::readLsfg4(kernels.emplace());
    if (!four) kernels.reset();
    auto compatible = four ? XS::supportsLsfg4 : modern ? XS::supportsVulkanDll : nullptr;
    Vulkan vk{.device{instance, 0x1463ABAC, std::getenv("XS_LSFG_FP32") != nullptr, compatible, four}};
    if (modern) kernels.emplace(XS::readKernels(vk.device.getFP16Support()));
    if (adapter) {
        VkPhysicalDeviceProperties props{};
        vkGetPhysicalDeviceProperties(vk.device.getPhysicalDevice(), &props);
        std::snprintf(adapter, VK_MAX_PHYSICAL_DEVICE_NAME_SIZE, "%s", props.deviceName);
    }
    auto shader = [](const std::string& name, bool fp16) {
        auto code = Extract::getShader(name, fp16);
        if (code.size() < 20 || code.size() % 4 || code[0] != 3 || code[1] != 2 ||
            code[2] != 35 || code[3] != 7) throw std::runtime_error("Invalid SPIR-V resource");
        return code;
    };
    if (!kernels) {
        Extract::extractShaders();
        shader("generate", vk.device.getFP16Support());
    }
    if (!count) return; // import check
    vk.generationCount = count;
    vk.flowScale = 1;
#ifndef _WIN32
    // Scale optical flow only. The generated image stays at the input extent.
    if (const char* scale = std::getenv("XS_LSFG_FLOW")) {
        if (std::string_view(scale) == "75") vk.flowScale = 4.0f / 3.0f;
        if (std::string_view(scale) == "50") vk.flowScale = 2.0f;
    }
#endif
    vk.commandPool = Core::CommandPool(vk.device);
    if (!kernels) {
        vk.descriptorPool = Core::DescriptorPool(vk.device);
        vk.resources = Pool::ResourcePool(false, vk.flowScale);
        vk.shaders = Pool::ShaderPool(shader, vk.device.getFP16Support());
    }
#ifdef XS_DMABUF
    directStream(vk, instance.handle(), width, kernels ? &*kernels : nullptr);
#else
    stream(vk, {width, height}, kernels ? &*kernels : nullptr, readFrame, writeFrames, readbackMask);
#endif
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    if (argc != 3) return 2;
    Channel channel;
    try {
        channel.open(argv[1], false);
        channel.process = OpenProcess(SYNCHRONIZE, FALSE, wcstoul(argv[2], nullptr, 10));
        if (!channel.process) return 2;
        auto& f = *channel.frames;
        const auto size = f.size;
        if (size.w < 128 || size.h < 128 || size.w > 2560 || size.h > 1440 ||
            !f.vulkanOutputs || f.vulkanOutputs > 3 || f.factor) return 2;
        const std::filesystem::path dll(f.path);
        const auto length = std::filesystem::file_size(dll);
        if (!length || length > 64 * 1024 * 1024 ||
            _putenv_s("LSFG_DLL", reinterpret_cast<const char*>(dll.u8string().c_str())))
            throw std::runtime_error("Invalid Lossless.dll");
        HANDLE handles[] = {channel.process, channel.request};
        run(size.w, size.h, f.vulkanOutputs, [&](void* data, size_t bytes) {
            if (WaitForMultipleObjects(2, handles, FALSE, INFINITE) != WAIT_OBJECT_0 + 1 || f.stop)
                return 0;
            memcpy(data, f.input, bytes);
            return f.reset ? 2 : 1;
        }, [&](const void* data, size_t bytes, size_t count) {
            if (f.reset) count = 0;
            for (size_t i = 0; i < count; ++i) {
                if (!(f.readbackMask & (1u << i))) continue;
                memcpy(f.slots[i], static_cast<const BYTE*>(data) + i * bytes, bytes);
            }
            f.valid = count != 0;
            InterlockedExchangeAdd(&f.produced, LONG(count + 1));
            return SetEvent(channel.done) != FALSE;
        }, f.adapter, f.readbackMask);
        return 0;
    } catch (const std::exception& e) {
        if (channel.frames && channel.done) {
            snprintf(channel.frames->error, sizeof(channel.frames->error), "%s", e.what());
            SetEvent(channel.done);
        }
        return 1;
    }
}
#else
int main(int argc, char** argv) try {
#ifdef XS_DMABUF
    if ((argc != 3 && argc != 4) || setenv("LSFG_DLL", argv[1], 1)) return 2;
    // Gamescope's WSI layer can present this child as a full-screen surface,
    // bypassing the X11 Shape cutouts for Electron's HUD and menu. Use normal
    // XCB presentation in this process only, before creating the Vulkan instance.
    if (unsetenv("ENABLE_GAMESCOPE_WSI") || setenv("DISABLE_GAMESCOPE_WSI", "1", 1))
        throw std::runtime_error("Cannot configure X11 presentation");
    const auto factor = argc == 4 ? std::string_view(argv[3]) : "2";
    if (factor != "2" && factor != "3" && factor != "4") return 2;
    run(std::stoul(argv[2]), 0, factor.front() - '1', nullptr, nullptr);
#else
    const bool shared = argc == 6 && std::string_view(argv[5]) == "--shm";
    const bool framed = argc == 6 && std::string_view(argv[5]) == "--framed";
    if (argc != 2 && argc != 5 && !shared && !framed) return 2;
    const auto length = std::filesystem::file_size(argv[1]);
    if (!length || length > 64 * 1024 * 1024 || setenv("LSFG_DLL", argv[1], 1)) return 2;
    unsigned width = 0, height = 0, count = 0;
    if (argc == 5 || shared || framed) {
        width = std::stoul(argv[2]);
        height = std::stoul(argv[3]);
        count = std::stoul(argv[4]);
        if (width < 128 || height < 128 || width > 4096 || height > 4096 || !count || count > 3) return 2;
    }
    run(width, height, count, [shared, framed](void* data, size_t bytes) {
        // 1 advances normally, 2 advances history without generating across a gap.
        const int state = shared || framed ? std::getchar() : 1;
        if (state != 1 && state != 2) return 0;
        const bool ok = shared ? pread(3, data, bytes, 0) == ssize_t(bytes) :
                                 std::fread(data, 1, bytes, stdin) == bytes;
        return ok ? state : 0;
    }, [shared](const void* data, size_t bytes, size_t n) {
        if (shared) {
            if (n && pwrite(3, data, bytes * n, 0) != ssize_t(bytes * n)) return false;
            return std::fputc(n, stdout) != EOF && !std::fflush(stdout);
        }
        return std::fputc(n, stdout) != EOF && (!n || std::fwrite(data, bytes, n, stdout) == n)
            && !std::fflush(stdout);
    });
#endif
    return 0;
} catch (const std::exception& e) {
    std::fprintf(stderr, "LSFG Vulkan: %s\n", e.what());
    return 1;
}
#endif
