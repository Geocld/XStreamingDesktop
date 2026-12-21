// Desktop Vulkan resource interfaces for LSFG 3.1 and LSFG4-VK.
// Interface reference: AreChen/XStreaming #363 (6eeea79). No DLL code is loaded.
#include <volk.h>
#include <ff4/session.hpp>
#include "vulkan_dll.hpp"
#include "extract/dll.hpp"
#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#ifdef _WIN32
#include <windows.h>
#include <bcrypt.h>
#else
#include <openssl/evp.h>
#endif

namespace XS {
using namespace LSFG;

static void check(VkResult status) {
    if (status != VK_SUCCESS)
        throw std::runtime_error("lsfg-vk.dll Vulkan error " + std::to_string(status));
}

static auto dllPath() {
    return std::filesystem::path(reinterpret_cast<const char8_t*>(std::getenv("LSFG_DLL")));
}

bool isVulkanDll() {
    auto name = dllPath().filename().u8string();
    for (auto& c : name) if (c >= u8'A' && c <= u8'Z') c += u8'a' - u8'A';
    return name == u8"lsfg-vk.dll";
}

bool readLsfg4(Kernels& words) {
    const auto file = dllPath();
    constexpr size_t length = 6267904;
    if (std::filesystem::file_size(file) != length) return false;
    std::ifstream stream(file, std::ios::binary);
    words.lsfg4.resize(length);
    if (!stream.read(reinterpret_cast<char*>(words.lsfg4.data()), length) ||
        !ff4::accepts(words.lsfg4))
        throw std::runtime_error("Unknown LSFG 4.0 Lossless.dll");
    return true;
}

bool supportsLsfg4(VkPhysicalDevice gpu) {
    VkPhysicalDeviceProperties props{};
    vkGetPhysicalDeviceProperties(gpu, &props);
    return props.apiVersion >= VK_API_VERSION_1_2 && ff4::supports(gpu);
}

bool supportsVulkanDll(VkPhysicalDevice gpu) {
    VkPhysicalDeviceProperties props{};
    VkPhysicalDeviceFeatures features{};
    vkGetPhysicalDeviceProperties(gpu, &props);
    vkGetPhysicalDeviceFeatures(gpu, &features);
    auto& l = props.limits;
    return props.apiVersion >= VK_API_VERSION_1_2 && features.shaderStorageImageExtendedFormats &&
        l.maxPerStageDescriptorSampledImages >= 111 && l.maxPerStageDescriptorStorageImages >= 111 &&
        l.maxDescriptorSetSampledImages >= 111 && l.maxDescriptorSetStorageImages >= 111 &&
        l.maxPerStageResources >= 226;
}

Kernels readKernels(bool half) {
    auto file = dllPath();
    constexpr size_t length = 2143232;
    std::ifstream stream(file, std::ios::binary | std::ios::ate);
    std::vector<uint8_t> data(length);
    if (stream.tellg() != length || !stream.seekg(0) ||
        !stream.read(reinterpret_cast<char*>(data.data()), length))
        throw std::runtime_error("Unsupported lsfg-vk.dll size");
    uint8_t digest[32]{};
#ifdef _WIN32
    if (BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, data.data(), ULONG(length), digest, 32))
#else
    if (!EVP_Digest(data.data(), length, digest, nullptr, EVP_sha256(), nullptr))
#endif
        throw std::runtime_error("SHA-256 failed");
    constexpr uint8_t expected[] = {
        0xd2,0x2b,0x2d,0x3f,0x77,0xb3,0x1f,0xb7,0x92,0x6a,0x08,0xde,0xc2,0xa1,0x18,0xc6,
        0xe8,0x3b,0xa6,0xe7,0x72,0xfe,0x0f,0x16,0x47,0x6a,0xbf,0x98,0x6c,0x86,0x58,0x04};
    if (std::memcmp(expected, digest, 32)) throw std::runtime_error("Unknown lsfg-vk.dll SHA-256");
    auto resources = DLL::parse_resources(data);
    Kernels words;
    for (uint32_t i = 0; i < words.spirv.size(); ++i) {
        // The first shader has a named resource ("0"), the rest are numeric.
        uint32_t id = i < 2 ? i : i + 1 + (half ? 48 : 0);
        auto it = resources.find(id);
        if (!id) it = std::find_if(resources.begin(), resources.end(), [](const auto& e) {
            return (e.first >> 31) && e.second.size() >= 20 && !std::memcmp(e.second.data(), "\x03\x02\x23\x07", 4);
        });
        if (it == resources.end() || it->second.size() < 20 || it->second.size() % 4)
            throw std::runtime_error("Missing lsfg-vk.dll shader " + std::to_string(id));
        auto& dst = words.spirv.at(i);
        dst.resize(it->second.size() / 4);
        std::memcpy(dst.data(), it->second.data(), it->second.size());
        if (dst.front() != 0x07230203) throw std::runtime_error("Invalid Vulkan shader");
    }
    return words;
}

static VkExtent2D divide(VkExtent2D size, uint32_t group) {
    return {(size.width + group - 1) / group, (size.height + group - 1) / group};
}

static void dependency(VkCommandBuffer cb) {
    constexpr auto stages = VK_PIPELINE_STAGE_TRANSFER_BIT | VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
    VkMemoryBarrier barrier{VK_STRUCTURE_TYPE_MEMORY_BARRIER, nullptr, VK_ACCESS_MEMORY_WRITE_BIT,
                            VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT};
    vkCmdPipelineBarrier(cb, stages, stages, 0, 1, &barrier, 0, nullptr, 0, nullptr);
}

struct Frames::Compute {
    struct Texture {
        VkImage image{};
        VkImageView view{};
        VkDeviceMemory allocation{};
        uint32_t layers{};
    };
    struct Params {
        float time;
        uint32_t sequence, hdr, reserved;
        float scale, strength;
    };
    static_assert(sizeof(Params) == 24);
    VkDevice device;
    VkPhysicalDeviceMemoryProperties memory{};
    VkExtent2D size{}, flow{}, half[7]{}, quarter[7]{};
    float scale{};
    uint32_t sequence{};
    bool first = true;
    Core::Buffer constants;
    Core::Image source;
    std::vector<Core::Image> results;
    std::unique_ptr<ff4::Session> session;
    std::array<std::vector<Texture>, 56> textures;
    VkSampler samplers[3]{};
    VkDescriptorSetLayout setLayout{};
    VkDescriptorPool pool{};
    std::vector<VkDescriptorSet> sets;
    VkPipelineLayout layout{};
    VkPipeline kernels[26]{};

    explicit Compute(const Core::Device& gpu) : device(gpu.handle()) {
        vkGetPhysicalDeviceMemoryProperties(gpu.getPhysicalDevice(), &memory);
    }
    ~Compute() {
        for (auto p : kernels) vkDestroyPipeline(device, p, nullptr);
        vkDestroyPipelineLayout(device, layout, nullptr);
        vkDestroyDescriptorPool(device, pool, nullptr);
        vkDestroyDescriptorSetLayout(device, setLayout, nullptr);
        for (auto s : samplers) vkDestroySampler(device, s, nullptr);
        for (auto& group : textures) for (auto& t : group) {
            vkDestroyImageView(device, t.view, nullptr);
            vkDestroyImage(device, t.image, nullptr);
            vkFreeMemory(device, t.allocation, nullptr);
        }
    }

    void add(unsigned binding, VkExtent2D extent, uint32_t layers, VkFormat fmt = VK_FORMAT_R8G8B8A8_UNORM) {
        auto& t = textures[binding].emplace_back();
        t.layers = layers;
        VkImageCreateInfo ci{VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO};
        ci.imageType = VK_IMAGE_TYPE_2D;
        ci.format = fmt;
        ci.extent = {extent.width, extent.height, 1};
        ci.arrayLayers = layers;
        ci.mipLevels = 1;
        ci.samples = VK_SAMPLE_COUNT_1_BIT;
        ci.usage = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        check(vkCreateImage(device, &ci, nullptr, &t.image));
        VkMemoryRequirements req{};
        vkGetImageMemoryRequirements(device, t.image, &req);
        uint32_t type = 0;
        for (; type < memory.memoryTypeCount; ++type)
            if ((req.memoryTypeBits & (1u << type)) &&
                (memory.memoryTypes[type].propertyFlags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT)) break;
        if (type == memory.memoryTypeCount) throw std::runtime_error("No device-local image memory");
        VkMemoryAllocateInfo alloc{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, nullptr, req.size, type};
        check(vkAllocateMemory(device, &alloc, nullptr, &t.allocation));
        check(vkBindImageMemory(device, t.image, t.allocation, 0));
        VkImageViewCreateInfo view{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};
        view.image = t.image;
        view.format = fmt;
        view.viewType = fmt == VK_FORMAT_R8G8B8A8_UNORM ?
                        VK_IMAGE_VIEW_TYPE_2D_ARRAY : VK_IMAGE_VIEW_TYPE_2D;
        view.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, layers};
        check(vkCreateImageView(device, &view, nullptr, &t.view));
    }

    void init(Vulkan& vk, VkExtent2D extent, const Kernels& words) {
        size = extent;
        scale = vk.flowScale;
        flow = {uint32_t(size.width / scale), uint32_t(size.height / scale)};
        if (std::min(flow.width, flow.height) < 128) throw std::runtime_error("Flow image below 128 pixels");
        constexpr auto usage = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_SAMPLED_BIT |
                               VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        source = Core::Image(vk.device, size, VK_FORMAT_R8G8B8A8_UNORM, usage);
        for (size_t i = 0; i < vk.generationCount; ++i)
            results.emplace_back(vk.device, size, VK_FORMAT_R8G8B8A8_UNORM, usage);
        if (!words.lsfg4.empty()) {
            ff4::Device gpu{vk.device.getPhysicalDevice(), device};
            gpu.mixedWeightDots = vk.device.getFP16Support();
            ff4::Images images{source.handle()};
            for (auto& image : results) images.outputs.push_back(image.handle());
            ff4::Config config{size, 1.0f / scale, uint32_t(results.size() + 1)};
            session = std::make_unique<ff4::Session>(gpu, config, images, words.lsfg4);
            return;
        }
        constants = Core::Buffer(vk.device, Params{}, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT);
        add(4, size, 2);
        auto mip = [&](unsigned i) { return VkExtent2D{flow.width >> i, flow.height >> i}; };
        // Luma is fine-to-coarse, feature and refinement arrays are coarse-to-fine.
        for (unsigned i = 0; i < 7; ++i) {
            add(5, mip(i), 1, VK_FORMAT_R8_UNORM);
            half[i] = divide(mip(6-i), 2);
            quarter[i] = divide(mip(6-i), 4);
            add(7, half[i], 2);
            add(9, half[i], 2);
            add(11, quarter[i], 4);
            add(13, quarter[i], 12);
            if (i < 6) add(23, mip(i+2), 1, VK_FORMAT_R8_UNORM);
            for (unsigned base : {25, 35, 45}) {
                if (base != 25 && i < 4) continue;
                for (unsigned j = 0; j < 4; ++j)
                    add(base + 2*j, quarter[i], base == 45 ? 2 : j ? 4 : 3);
                add(base + 8, quarter[i], 1, VK_FORMAT_R16G16B16A16_SFLOAT);
            }
        }
        for (unsigned b : {15,17,19,21}) add(b, quarter[6], 2);
        descriptors();
        VkPushConstantRange range{VK_SHADER_STAGE_COMPUTE_BIT, 0, 8};
        VkPipelineLayoutCreateInfo pl{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, nullptr, 0, 1, &setLayout, 1, &range};
        check(vkCreatePipelineLayout(device, &pl, nullptr, &layout));
        for (unsigned i = 0; i < words.spirv.size(); ++i) {
            VkShaderModuleCreateInfo info{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, nullptr, 0,
                                          words.spirv[i].size()*4, words.spirv[i].data()};
            VkShaderModule shader{};
            check(vkCreateShaderModule(device, &info, nullptr, &shader));
            VkComputePipelineCreateInfo pipeline{VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO};
            pipeline.layout = layout;
            pipeline.stage = {VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, nullptr, 0,
                              VK_SHADER_STAGE_COMPUTE_BIT, shader, "main"};
            auto status = vkCreateComputePipelines(device, VK_NULL_HANDLE, 1, &pipeline, nullptr, &kernels[i]);
            vkDestroyShaderModule(device, shader, nullptr);
            check(status);
        }
    }

    void descriptors() {
        VkDescriptorSetLayoutBinding bindings[56]{};
        VkDescriptorPoolSize sizes[] = {{VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER,1}, {VK_DESCRIPTOR_TYPE_SAMPLER,3},
            {VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE,111}, {VK_DESCRIPTOR_TYPE_STORAGE_IMAGE,111}};
        std::array<std::vector<VkDescriptorImageInfo>,56> views;
        for (unsigned i = 0; i < 3; ++i) {
            VkSamplerCreateInfo ci{VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO};
            ci.minFilter = ci.magFilter = VK_FILTER_LINEAR;
            ci.addressModeU = ci.addressModeV = ci.addressModeW =
                i == 2 ? VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_BORDER;
            ci.borderColor = i == 1 ? VK_BORDER_COLOR_FLOAT_OPAQUE_WHITE : VK_BORDER_COLOR_FLOAT_TRANSPARENT_BLACK;
            check(vkCreateSampler(device, &ci, nullptr, &samplers[i]));
            views[i+1].push_back({samplers[i]});
        }
        // Each storage array is also visible at the following sampled binding.
        for (unsigned b = 0; b < 56; ++b) {
            auto type = sizes[b == 0 ? 0 : b < 4 ? 1 : 2 + b%2].type;
            if (b == 55) views[b].push_back({VK_NULL_HANDLE, VK_NULL_HANDLE, VK_IMAGE_LAYOUT_GENERAL});
            else if (b >= 4) for (auto& t : textures[b == 4 || b % 2 ? b : b-1]) {
                views[b].push_back({VK_NULL_HANDLE, t.view, VK_IMAGE_LAYOUT_GENERAL});
            }
            bindings[b] = {b, type, b ? uint32_t(views[b].size()) : 1u, VK_SHADER_STAGE_COMPUTE_BIT};
        }
        VkDescriptorSetLayoutCreateInfo ci{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO,nullptr,0,56,bindings};
        check(vkCreateDescriptorSetLayout(device, &ci, nullptr, &setLayout));
        // Bind each phase directly to its own result. Avoid an extra full-size
        // image and a GPU copy for every intermediate, including the VA path.
        const auto count = uint32_t(results.size());
        for (auto& size : sizes) size.descriptorCount *= count;
        VkDescriptorPoolCreateInfo pi{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,nullptr,0,count,4,sizes};
        check(vkCreateDescriptorPool(device, &pi, nullptr, &pool));
        VkDescriptorSetAllocateInfo ai{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO,nullptr,pool,1,&setLayout};
        VkDescriptorBufferInfo buffer{constants.handle(), 0, sizeof(Params)};
        sets.resize(count);
        for (unsigned i = 0; i < count; ++i) {
            check(vkAllocateDescriptorSets(device, &ai, &sets[i]));
            views[55][0].imageView = results[i].getView();
            VkWriteDescriptorSet writes[56]{};
            for (auto& b : bindings)
                writes[b.binding] = {VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, nullptr, sets[i], b.binding, 0,
                    b.descriptorCount, b.descriptorType, views[b.binding].data(), &buffer};
            vkUpdateDescriptorSets(device, 56, writes, 0, nullptr);
        }
    }

    void initialize(VkCommandBuffer cb) {
        auto prepare = [&](VkImage image, uint32_t layers) {
            VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
            b.image = image;
            b.newLayout = VK_IMAGE_LAYOUT_GENERAL;
            b.dstAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
            b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
            b.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, layers};
            vkCmdPipelineBarrier(cb, VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
                                 0, 0, nullptr, 0, nullptr, 1, &b);
            VkClearColorValue zero{};
            vkCmdClearColorImage(cb, image, b.newLayout, &zero, 1, &b.subresourceRange);
        };
        for (auto& group : textures) for (auto& t : group) prepare(t.image, t.layers);
        for (auto& r : results) {
            prepare(r.handle(), 1);
            r.setLayout(VK_IMAGE_LAYOUT_GENERAL);
        }
        first = false;
    }

    void record(VkCommandBuffer cb, bool pair, bool advance) {
        if (first) initialize(cb);
        if (session) {
            // A gap starts a new history at bank zero, without rebuilding pipelines.
            sequence = (pair || advance) ? (sequence ^ 1u) : 0;
            dependency(cb);
            session->record(cb, sequence, pair ? ff4::Step::interpolate :
                            advance ? ff4::Step::advance : ff4::Step::seed);
            dependency(cb);
            return;
        }
        auto dispatch = [&](unsigned kernel, VkExtent2D extent, uint32_t group = 8,
                            uint32_t level = 0, bool start = false) {
            uint32_t pc[] = {unsigned(start), level};
            vkCmdBindPipeline(cb, VK_PIPELINE_BIND_POINT_COMPUTE, kernels[kernel]);
            vkCmdPushConstants(cb, layout, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(pc), pc);
            auto grid = divide(extent, group);
            vkCmdDispatch(cb, grid.width, grid.height, 1);
        };
        dependency(cb);
        VkImageCopy copy{};
        copy.srcSubresource = copy.dstSubresource = {VK_IMAGE_ASPECT_COLOR_BIT,0,0,1};
        copy.extent = {size.width, size.height, 1};
        copy.dstSubresource.baseArrayLayer = sequence % 2;
        vkCmdCopyImage(cb, source.handle(), VK_IMAGE_LAYOUT_GENERAL, textures[4][0].image,
                       VK_IMAGE_LAYOUT_GENERAL, 1, &copy);
        for (unsigned phase = 0; phase < results.size(); ++phase) {
            vkCmdBindDescriptorSets(cb, VK_PIPELINE_BIND_POINT_COMPUTE, layout, 0, 1, &sets[phase], 0, nullptr);
            Params params{(phase+1.f)/(results.size()+1), sequence, 0, 0, scale, 0.5f};
            vkCmdUpdateBuffer(cb, constants.handle(), 0, sizeof(params), &params);
            dependency(cb);
            if (!phase) {
                dispatch(0, flow, 64);
                dependency(cb);
                for (unsigned k = 12; k <= 15; ++k) {
                    for (unsigned i = 0; i < 7; ++i) dispatch(k, k < 14 ? half[i] : quarter[i], 8, i);
                    dependency(cb);
                }
                for (unsigned k = 21; k <= 25; ++k) {
                    dispatch(k, quarter[6], k == 25 ? 32 : 8);
                    dependency(cb);
                }
            }
            if (!pair) break; // Warm up or rebase after a discontinuity.
            for (unsigned i = 0; i < 7; ++i) {
                for (unsigned pass : {2,7,16}) {
                    if (pass != 2 && i < 4) continue;
                    unsigned level = pass == 2 ? i : i-4;
                    for (unsigned k = 0; k < 5; ++k) {
                        dispatch(pass+k, quarter[i], 8, level, !level && (!k || k == 4));
                        dependency(cb);
                    }
                }
            }
            dispatch(1, size, 16);
            dependency(cb);
        }
        ++sequence;
    }
};

Frames::Frames(Vulkan& vk, VkExtent2D size, const Kernels* words) {
    if (words) {
        compute = std::make_unique<Compute>(vk.device);
        compute->init(vk, size, *words);
    } else {
        classic = std::make_unique<LSFG_3_1::Context>(vk, -1, -1, std::vector<int>{}, size, VK_FORMAT_R8G8B8A8_UNORM);
    }
}
Frames::~Frames() = default;
Core::Image& Frames::input() { return classic ? classic->input() : compute->source; }
Core::Image& Frames::output(size_t i) { return classic ? classic->output(i) : compute->results.at(i); }
void Frames::record(VkCommandBuffer cb, bool pair, bool advance) { if (compute) compute->record(cb, pair, advance); }
void Frames::submitClassic(Vulkan& vk) { if (classic) classic->present(vk, -1, {}); }
}
