// Linux-only standalone presenter. Only compressed access units and counters
// cross the process boundary. No CPU mapping of decoded or generated images.
#include <volk.h>
#include <xcb/xcb.h>
#include <xcb/shape.h>
#include <vulkan/vulkan_xcb.h>
#include <gst/app/gstappsrc.h>
#include <gst/app/gstappsink.h>
#include <gst/va/gstvaallocator.h>
#include <gst/va/gstvadisplay.h>
#include <va/va_drmcommon.h>
#include <drm_fourcc.h>
#include "vulkan_dll.hpp"
#include "nv12.h"
#include <algorithm>
#include <atomic>
#include <bit>
#include <chrono>
#include <cstdio>
#include <memory>
#include <thread>
#include <unistd.h>
#include <poll.h>

using namespace LSFG;
namespace {
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
double ms() { return std::chrono::duration<double, std::milli>(Clock::now().time_since_epoch()).count(); }
void require(bool ok, const char* why) {
    if (!ok) throw std::runtime_error(why);
}
void check(VkResult r, const char* op) {
    if (r != VK_SUCCESS) throw std::runtime_error(std::string(op) + " " + std::to_string(r));
}
constexpr VkImageSubresourceRange color{VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
constexpr auto foreign = VK_QUEUE_FAMILY_FOREIGN_EXT;
void barrier(VkCommandBuffer cmd, VkImage image, VkImageLayout before, VkImageLayout after,
             VkAccessFlags src, VkAccessFlags dst, uint32_t from = VK_QUEUE_FAMILY_IGNORED,
             uint32_t to = VK_QUEUE_FAMILY_IGNORED) {
    VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER, nullptr, src, dst,
        before, after, from, to, image, color};
    vkCmdPipelineBarrier(cmd, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
                         0, 0, nullptr, 0, nullptr, 1, &b);
}

// Export separate luma and interleaved chroma layers. They may share an
// allocation. Each Vulkan import consumes its own duplicate of the PRIME fd.
struct Surface {
    VADRMPRIMESurfaceDescriptor desc{};
    explicit Surface(GstBuffer* buffer) {
        auto display = gst_va_buffer_peek_display(buffer);
        auto surface = gst_va_buffer_get_surface(buffer);
        require(display && surface != VA_INVALID_SURFACE, "VA surface");
        auto dpy = gst_va_display_get_va_dpy(display);
        require(vaSyncSurface(dpy, surface) == VA_STATUS_SUCCESS, "VA sync");
        require(vaExportSurfaceHandle(dpy, surface, VA_SURFACE_ATTRIB_MEM_TYPE_DRM_PRIME_2,
            VA_EXPORT_SURFACE_READ_ONLY | VA_EXPORT_SURFACE_SEPARATE_LAYERS, &desc) == VA_STATUS_SUCCESS,
            "VA PRIME export");
    }
    ~Surface() {
        for (unsigned i=0; i<desc.num_objects; ++i) close(desc.objects[i].fd);
    }
};
struct Plane {
    VkDevice device;
    VkImage image{};
    VkDeviceMemory memory{};
    VkImageView view{};
    explicit Plane(VkDevice d) : device(d) {}
    void import(const VADRMPRIMESurfaceDescriptor& desc, unsigned i) {
        const auto& l = desc.layers[i];
        require(l.num_planes == 1 && l.object_index[0] < desc.num_objects &&
            l.drm_format == (i ? DRM_FORMAT_GR88 : DRM_FORMAT_R8), "unsupported NV12 plane");
        const auto& obj = desc.objects[l.object_index[0]];
        VkSubresourceLayout layout{l.offset[0], 0, l.pitch[0], 0, 0};
        VkImageDrmFormatModifierExplicitCreateInfoEXT mod{
            VK_STRUCTURE_TYPE_IMAGE_DRM_FORMAT_MODIFIER_EXPLICIT_CREATE_INFO_EXT, nullptr,
            obj.drm_format_modifier, 1, &layout};
        constexpr auto dma = VK_EXTERNAL_MEMORY_HANDLE_TYPE_DMA_BUF_BIT_EXT;
        VkExternalMemoryImageCreateInfo ext{VK_STRUCTURE_TYPE_EXTERNAL_MEMORY_IMAGE_CREATE_INFO, &mod, dma};
        VkImageCreateInfo info{VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO, &ext};
        info.imageType = VK_IMAGE_TYPE_2D;
        info.extent = {desc.width >> i, desc.height >> i, 1};
        info.mipLevels = info.arrayLayers = 1;
        info.format = i ? VK_FORMAT_R8G8_UNORM : VK_FORMAT_R8_UNORM;
        info.samples = VK_SAMPLE_COUNT_1_BIT;
        info.usage = VK_IMAGE_USAGE_SAMPLED_BIT;
        info.tiling = VK_IMAGE_TILING_DRM_FORMAT_MODIFIER_EXT;
        check(vkCreateImage(device, &info, nullptr, &image), "DMA image");
        VkMemoryRequirements req;
        vkGetImageMemoryRequirements(device, image, &req);
        VkMemoryFdPropertiesKHR props{VK_STRUCTURE_TYPE_MEMORY_FD_PROPERTIES_KHR};
        check(vkGetMemoryFdPropertiesKHR(device, dma, obj.fd, &props), "DMA fd");
        const auto bits = props.memoryTypeBits & req.memoryTypeBits;
        require(bits && req.size <= obj.size, "DMA allocation incompatible");
        VkImportMemoryFdInfoKHR fd{VK_STRUCTURE_TYPE_IMPORT_MEMORY_FD_INFO_KHR, nullptr, dma, dup(obj.fd)};
        require(fd.fd >= 0, "DMA dup");
        VkMemoryAllocateInfo alloc{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, &fd, obj.size,
                                    static_cast<uint32_t>(std::countr_zero(bits))};
        auto result = vkAllocateMemory(device, &alloc, nullptr, &memory);
        if (result != VK_SUCCESS) close(fd.fd);
        check(result, "DMA import");
        check(vkBindImageMemory(device, image, memory, 0), "DMA bind");
        VkImageViewCreateInfo ci{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};
        ci.image = image;
        ci.viewType = VK_IMAGE_VIEW_TYPE_2D;
        ci.format = info.format;
        ci.subresourceRange = color;
        check(vkCreateImageView(device, &ci, nullptr, &view), "DMA view");
    }
    ~Plane() {
        vkDestroyImageView(device, view, nullptr);
        vkDestroyImage(device, image, nullptr);
        vkFreeMemory(device, memory, nullptr);
    }
};

struct Convert {
    VkDevice device;
    VkDescriptorSetLayout layout{};
    VkDescriptorPool pool{};
    VkDescriptorSet set{};
    VkSampler sampler{};
    VkPipelineLayout pipelineLayout{};
    VkPipeline pipeline{};
    explicit Convert(VkDevice d): device(d) {
        constexpr auto read = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
        constexpr auto write = VK_DESCRIPTOR_TYPE_STORAGE_IMAGE;
        constexpr auto compute = VK_SHADER_STAGE_COMPUTE_BIT;
        VkDescriptorSetLayoutBinding bindings[]={{0,read,1,compute},{1,read,1,compute},{2,write,1,compute}};
        VkDescriptorSetLayoutCreateInfo ci{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO,nullptr,0,3,bindings};
        check(vkCreateDescriptorSetLayout(d,&ci,nullptr,&layout),"layout");
        VkDescriptorPoolSize sizes[]={{read,2},{write,1}};
        VkDescriptorPoolCreateInfo pi{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,nullptr,0,1,2,sizes};
        check(vkCreateDescriptorPool(d,&pi,nullptr,&pool),"pool");
        VkDescriptorSetAllocateInfo ai{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO,nullptr,pool,1,&layout};
        check(vkAllocateDescriptorSets(d,&ai,&set),"set");
        VkSamplerCreateInfo si{VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO};
        check(vkCreateSampler(d,&si,nullptr,&sampler),"sampler");
        VkPushConstantRange range{compute,0,8};
        VkPipelineLayoutCreateInfo li{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO,nullptr,0,1,&layout,1,&range};
        check(vkCreatePipelineLayout(d,&li,nullptr,&pipelineLayout),"pipeline layout");
        VkShaderModule shader{};
        VkShaderModuleCreateInfo sm{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO,nullptr,0,sizeof(convertSpv),convertSpv};
        check(vkCreateShaderModule(d,&sm,nullptr,&shader),"conversion shader");
        VkComputePipelineCreateInfo cp{VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO};
        cp.layout = pipelineLayout;
        cp.stage = {VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO,nullptr,0,compute,shader,"main"};
        auto status = vkCreateComputePipelines(d,VK_NULL_HANDLE,1,&cp,nullptr,&pipeline);
        vkDestroyShaderModule(d,shader,nullptr);
        check(status,"conversion pipeline");
    }
    void run(Vulkan& vk, GstBuffer* buf, Core::Image& dest, GstVideoColorimetry colors) {
        Surface surface(buf);
        const auto& desc = surface.desc;
        const auto size = dest.getExtent();
        require(desc.fourcc == VA_FOURCC_NV12 && desc.num_layers == 2 &&
                desc.width >= size.width && desc.height >= size.height, "NV12 expected");
        Plane y(device), uv(device);
        y.import(desc,0);
        uv.import(desc,1);
        constexpr auto general = VK_IMAGE_LAYOUT_GENERAL;
        VkDescriptorImageInfo images[] = {{sampler,y.view,general},{sampler,uv.view,general},
                                           {VK_NULL_HANDLE,dest.getView(),general}};
        VkWriteDescriptorSet writes[3]{};
        for (unsigned i=0;i<3;i++) {
            writes[i] = {VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET,nullptr,set,i,0,1,
                i==2 ? VK_DESCRIPTOR_TYPE_STORAGE_IMAGE : VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, &images[i]};
        }
        vkUpdateDescriptorSets(device,3,writes,0,nullptr);
        Core::CommandBuffer cb(vk.device,vk.commandPool);
        cb.begin();
        auto cmd = cb.handle();
        auto queue = vk.device.getComputeFamilyIdx();
        for (auto img : {y.image,uv.image})
            barrier(cmd,img,general,general,0,VK_ACCESS_SHADER_READ_BIT,foreign,queue);
        barrier(cmd,dest.handle(),VK_IMAGE_LAYOUT_UNDEFINED,general,0,VK_ACCESS_SHADER_WRITE_BIT);
        dest.setLayout(general);
        vkCmdBindPipeline(cmd,VK_PIPELINE_BIND_POINT_COMPUTE,pipeline);
        vkCmdBindDescriptorSets(cmd,VK_PIPELINE_BIND_POINT_COMPUTE,pipelineLayout,0,1,&set,0,nullptr);
        const int params[]={colors.range==GST_VIDEO_COLOR_RANGE_0_255,colors.matrix==GST_VIDEO_COLOR_MATRIX_BT601};
        vkCmdPushConstants(cmd,pipelineLayout,VK_SHADER_STAGE_COMPUTE_BIT,0,sizeof(params),params);
        vkCmdDispatch(cmd,(size.width+15)/16,(size.height+15)/16,1);
        for (auto img : {y.image,uv.image})
            barrier(cmd,img,general,general,VK_ACCESS_SHADER_READ_BIT,0,queue,foreign);
        barrier(cmd,dest.handle(),general,general,VK_ACCESS_SHADER_WRITE_BIT,VK_ACCESS_SHADER_READ_BIT);
        cb.end();
        Core::Fence done(vk.device);
        cb.submit(vk.device.getComputeQueue(),done);
        require(done.wait(vk.device),"VA conversion timeout");
    }
    ~Convert() {
        vkDestroyPipeline(device,pipeline,nullptr);
        vkDestroyPipelineLayout(device,pipelineLayout,nullptr);
        vkDestroyDescriptorPool(device,pool,nullptr);
        vkDestroyDescriptorSetLayout(device,layout,nullptr);
        vkDestroySampler(device,sampler,nullptr);
    }
};

// An input-transparent child of the Electron X11 window. Chromium handles
// controls and resumes video at the next keyframe if the presenter exits.
struct Presenter {
    VkInstance instance;
    Vulkan& vk;
    VkDevice device;
    xcb_connection_t* x{};
    xcb_window_t window{}, parent;
    VkSurfaceKHR surface{};
    VkSwapchainKHR chain{};
    VkExtent2D extent{};
    std::vector<VkImage> images;
    int left{}, top{};
    uint32_t shape = ~0u, menuShape = ~0u;
    Presenter(VkInstance ins, Vulkan& v, uint32_t xid) :
        instance(ins), vk(v), device(v.device.handle()), parent(xid) {
        x = xcb_connect(nullptr,nullptr);
        require(!xcb_connection_has_error(x), "X11 connection");
        const auto* shapeExtension=xcb_get_extension_data(x,&xcb_shape_id);
        require(shapeExtension && shapeExtension->present, "X11 Shape unavailable");
        window = xcb_generate_id(x);
        auto created=xcb_create_window_checked(x,XCB_COPY_FROM_PARENT,window,parent,0,0,64,64,0,
            XCB_WINDOW_CLASS_INPUT_OUTPUT,XCB_COPY_FROM_PARENT,0,nullptr);
        require(!xcb_request_check(x,created), "Invalid X11 parent");
        xcb_shape_rectangles(x,XCB_SHAPE_SO_SET,XCB_SHAPE_SK_INPUT,0,window,0,0,0,nullptr);
        xcb_flush(x);
        auto create = reinterpret_cast<PFN_vkCreateXcbSurfaceKHR>(vkGetInstanceProcAddr(ins,"vkCreateXcbSurfaceKHR"));
        require(create,"XCB surface unavailable");
        VkXcbSurfaceCreateInfoKHR ci{VK_STRUCTURE_TYPE_XCB_SURFACE_CREATE_INFO_KHR,nullptr,0,x,window};
        check(create(ins,&ci,nullptr,&surface),"X11 surface");
        VkBool32 supported{};
        auto gpu = v.device.getPhysicalDevice();
        check(vkGetPhysicalDeviceSurfaceSupportKHR(gpu,v.device.getComputeFamilyIdx(),surface,&supported),"present");
        require(supported,"present queue unsupported");
    }
    void resize(VkExtent2D src, uint32_t mask, uint32_t menu) {
        auto* g = xcb_get_geometry_reply(x,xcb_get_geometry(x,parent),nullptr);
        require(g,"parent gone");
        const double scale = std::min(double(g->width)/src.width,double(g->height)/src.height);
        uint32_t w = std::max(1u,uint32_t(src.width*scale+0.5)), h = std::max(1u,uint32_t(src.height*scale+0.5));
        left = (g->width-w)/2;
        top = (g->height-h)/2;
        free(g);
        const uint32_t bounds[]={uint32_t(left),uint32_t(top),w,h,XCB_STACK_MODE_ABOVE};
        xcb_configure_window(x,window,XCB_CONFIG_WINDOW_X|XCB_CONFIG_WINDOW_Y|XCB_CONFIG_WINDOW_WIDTH|
                             XCB_CONFIG_WINDOW_HEIGHT|XCB_CONFIG_WINDOW_STACK_MODE,bounds);
        if (shape != mask || menuShape != menu || extent.width != w || extent.height != h) {
            shape=mask;
            menuShape=menu;
            xcb_rectangle_t full{0,0,uint16_t(w),uint16_t(h)};
            xcb_shape_rectangles(x,XCB_SHAPE_SO_SET,XCB_SHAPE_SK_BOUNDING,0,window,0,0,1,&full);
            if (menu) {
                xcb_rectangle_t cut{int16_t(w+left-(menu>>16)),int16_t(-top),uint16_t(menu>>16),uint16_t(menu)};
                xcb_shape_rectangles(x,XCB_SHAPE_SO_SUBTRACT,XCB_SHAPE_SK_BOUNDING,0,window,0,0,1,&cut);
            }
            if (mask) {
                xcb_rectangle_t cut{int16_t(-left),int16_t(-top),uint16_t(mask>>16),uint16_t(mask)};
                xcb_shape_rectangles(x,XCB_SHAPE_SO_SUBTRACT,XCB_SHAPE_SK_BOUNDING,0,window,0,0,1,&cut);
            }
        }
        xcb_flush(x);
        if (extent.width==w && extent.height==h && chain) return;
        check(vkDeviceWaitIdle(device),"resize");
        auto gpu=vk.device.getPhysicalDevice();
        VkSurfaceCapabilitiesKHR caps{};
        check(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(gpu,surface,&caps),"surface caps");
        require(caps.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_DST_BIT,"unsupported blit");
        uint32_t n=0;
        check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu,surface,&n,nullptr),"surface formats");
        std::vector<VkSurfaceFormatKHR> formats(n);
        check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu,surface,&n,formats.data()),"surface formats");
        auto it = std::find_if(formats.begin(),formats.end(),[](auto f){
            return f.format == VK_FORMAT_B8G8R8A8_UNORM || f.format == VK_FORMAT_R8G8B8A8_UNORM;
        });
        require(it!=formats.end(),"8-bit swapchain required");
        VkSwapchainCreateInfoKHR ci{VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR};
        ci.surface=surface;
        ci.minImageCount=caps.minImageCount+1;
        if (caps.maxImageCount) ci.minImageCount=std::min(ci.minImageCount,caps.maxImageCount);
        ci.imageFormat=it->format;
        ci.imageColorSpace=it->colorSpace;
        ci.imageExtent=extent={w,h};
        ci.imageArrayLayers=1;
        ci.imageUsage=VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        ci.preTransform=caps.currentTransform;
        ci.compositeAlpha=VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
        ci.presentMode=VK_PRESENT_MODE_FIFO_KHR;
        ci.clipped=VK_TRUE;
        ci.oldSwapchain=chain;
        check(vkCreateSwapchainKHR(device,&ci,nullptr,&chain),"swapchain");
        vkDestroySwapchainKHR(device,ci.oldSwapchain,nullptr);
        check(vkGetSwapchainImagesKHR(device,chain,&n,nullptr),"images");
        images.resize(n);
        check(vkGetSwapchainImagesKHR(device,chain,&n,images.data()),"images");
    }
    void show(Core::Image& src) {
        uint32_t i=0;
        Core::Fence acquired(vk.device);
        auto status = vkAcquireNextImageKHR(device,chain,500000000,VK_NULL_HANDLE,acquired.handle(),&i);
        if (status != VK_SUBOPTIMAL_KHR) check(status,"acquire");
        require(acquired.wait(vk.device),"acquire timeout");
        Core::CommandBuffer cb(vk.device,vk.commandPool);
        cb.begin();
        auto cmd=cb.handle();
        barrier(cmd,src.handle(),src.getLayout(),VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
                VK_ACCESS_MEMORY_WRITE_BIT|VK_ACCESS_MEMORY_READ_BIT,VK_ACCESS_TRANSFER_READ_BIT);
        barrier(cmd,images[i],VK_IMAGE_LAYOUT_UNDEFINED,VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,0,VK_ACCESS_TRANSFER_WRITE_BIT);
        VkImageBlit region{};
        region.srcSubresource=region.dstSubresource={VK_IMAGE_ASPECT_COLOR_BIT,0,0,1};
        region.srcOffsets[1]={int(src.getExtent().width),int(src.getExtent().height),1};
        region.dstOffsets[1]={int(extent.width),int(extent.height),1};
        vkCmdBlitImage(cmd,src.handle(),VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,images[i],
                       VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,1,&region,VK_FILTER_LINEAR);
        barrier(cmd,src.handle(),VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,src.getLayout(),
                VK_ACCESS_TRANSFER_READ_BIT,VK_ACCESS_MEMORY_READ_BIT|VK_ACCESS_MEMORY_WRITE_BIT);
        barrier(cmd,images[i],VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,VK_IMAGE_LAYOUT_PRESENT_SRC_KHR,
                VK_ACCESS_TRANSFER_WRITE_BIT,0);
        cb.end();
        Core::Fence done(vk.device);
        cb.submit(vk.device.getComputeQueue(),done);
        require(done.wait(vk.device),"present timeout");
        VkPresentInfoKHR pi{VK_STRUCTURE_TYPE_PRESENT_INFO_KHR};
        pi.swapchainCount=1;
        pi.pSwapchains=&chain;
        pi.pImageIndices=&i;
        status=vkQueuePresentKHR(vk.device.getComputeQueue(),&pi);
        if (status!=VK_SUBOPTIMAL_KHR) check(status,"present");
    }
    ~Presenter(){
        vkDeviceWaitIdle(device);
        vkDestroySwapchainKHR(device,chain,nullptr);
        vkDestroySurfaceKHR(instance,surface,nullptr);
        xcb_disconnect(x);
    }
};

constexpr uint64_t sampleFps=30;
constexpr bool continuousPair(uint64_t previous, uint64_t current, uint32_t missed) {
    // Allow half a source period of jitter. Use media time, not packet arrival
    // time, and never bridge a sample evicted by the bounded sink queue.
    constexpr uint64_t limit=GST_SECOND*3/(2*sampleFps);
    return !missed && current>previous && current-previous<=limit;
}
static_assert(continuousPair(0,GST_SECOND/30,0));
static_assert(continuousPair(0,50*GST_MSECOND,0));
static_assert(!continuousPair(0,50*GST_MSECOND+1,0));
static_assert(!continuousPair(0,2*GST_SECOND/30,0));
static_assert(!continuousPair(0,GST_SECOND/30,1));
static_assert(!continuousPair(1,1,0) && !continuousPair(1,0,0));

struct Feed {
    // Little-endian length, RTP timestamp, HUD and menu cut-outs.
    struct Header { uint32_t size, timestamp, mask, menu; };
    GstElement* pipe;
    GstAppSrc* source;
    GstAppSink* sink;
    std::atomic_uint mask{}, menu{};
    struct Gap {
        double last{};
        std::atomic<double> peak{};
        void mark() {
            const double now=ms();
            if(last && now-last>peak.load()) peak=now-last;
            last=now;
        }
    } packets, surfaces;
    uint32_t selected{};
    GQuark sequence=g_quark_from_static_string("xs-sample-sequence");
    std::atomic_uint decoded{};
    uint64_t next{}, previousPts{};
    // Select the 30 Hz phase before the bounded sink queue. Dropping raw
    // 60 Hz samples in that queue first can change which duplicate wins.
    static GstPadProbeReturn sample(GstPad*,GstPadProbeInfo* info,gpointer opaque) {
        auto& feed=*static_cast<Feed*>(opaque);
        feed.surfaces.mark();
        ++feed.decoded;
        const auto pts=GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info));
        constexpr uint64_t period=GST_SECOND/sampleFps;
        if(feed.next && pts>=feed.previousPts && pts+period/4<feed.next) return GST_PAD_PROBE_DROP;
        if(!feed.next || pts<feed.previousPts || pts>feed.next+period*3/4) feed.next=pts;
        feed.previousPts=pts;
        feed.next+=period;
        gst_mini_object_set_qdata(GST_MINI_OBJECT(GST_PAD_PROBE_INFO_BUFFER(info)),feed.sequence,
                                  GUINT_TO_POINTER(++feed.selected),nullptr);
        return GST_PAD_PROBE_OK;
    }
    explicit Feed() {
        gst_init(nullptr,nullptr);
        GError* error=nullptr;
        pipe=gst_parse_launch("appsrc name=packets is-live=true format=time block=false max-bytes=2097152 "
            "caps=video/x-h264,stream-format=byte-stream,alignment=au ! h264parse ! "
            "vah264dec compliance=flexible ! video/x-raw(memory:VAMemory),format=NV12 ! "
            "appsink name=decoded sync=false max-buffers=2 drop=true enable-last-sample=false", &error);
        if (error) throw std::runtime_error(error->message);
        source=GST_APP_SRC(gst_bin_get_by_name(GST_BIN(pipe),"packets"));
        sink=GST_APP_SINK(gst_bin_get_by_name(GST_BIN(pipe),"decoded"));
        auto* pad=gst_element_get_static_pad(GST_ELEMENT(sink),"sink");
        gst_pad_add_probe(pad,GST_PAD_PROBE_TYPE_BUFFER,sample,this,nullptr);
        gst_object_unref(pad);
        require(gst_element_set_state(pipe,GST_STATE_PLAYING)!=GST_STATE_CHANGE_FAILURE,"VA startup");
    }
    void push(std::stop_token stop) {
        auto readAll = [&](void* data,size_t n) {
            auto* p=static_cast<uint8_t*>(data);
            while(n && !stop.stop_requested()) {
                pollfd fd{STDIN_FILENO,POLLIN,0};
                int status=poll(&fd,1,100);
                if(!status) continue;
                if(status<0) return false;
                auto got=read(fd.fd,p,n);
                if(got<=0) return false;
                n-=got;
                p+=got;
            }
            return n==0;
        };
        Header h{};
        uint32_t previous=0;
        uint64_t ticks=0;
        while (readAll(&h,sizeof(h)) && h.size && h.size<=4194304) {
            mask=h.mask;
            menu=h.menu;
            if (gst_app_src_get_current_level_bytes(source)>4194304) break;
            auto* packet=gst_buffer_new_allocate(nullptr,h.size,nullptr);
            GstMapInfo map{};
            if(!packet || !gst_buffer_map(packet,&map,GST_MAP_WRITE)) {
                if(packet) gst_buffer_unref(packet);
                break;
            }
            const bool complete=readAll(map.data,h.size);
            gst_buffer_unmap(packet,&map);
            if(!complete) { gst_buffer_unref(packet); break; }
            packets.mark();
            if (previous) ticks+=std::min(h.timestamp-previous,90000u);
            previous=h.timestamp;
            GST_BUFFER_PTS(packet)=gst_util_uint64_scale(ticks,GST_SECOND,90000);
            if (gst_app_src_push_buffer(source,packet)!=GST_FLOW_OK) break;
        }
        gst_app_src_end_of_stream(source);
    }
    ~Feed() {
        gst_element_set_state(pipe,GST_STATE_NULL);
        gst_object_unref(source);
        gst_object_unref(sink);
        gst_object_unref(pipe);
    }
};

struct Stats {
    double start=ms(), last=0;
    int decoded{}, input{}, generated{}, drawn{};
    double convert{}, work{};
    int late{}, gaps{};
    double waitMax{}, resizeMax{}, convertMax{}, workMax{}, presentMax{}, wakeMax{};
    std::vector<double> intervals;
    void present() {
        const double t=ms();
        if(last) {
            intervals.push_back(t-last);
            if(t-last>25) ++late;
        }
        last=t;
        ++drawn;
    }
    void report(Feed& feed, VkExtent2D size, uint32_t dropped) {
        const double elapsed=ms()-start;
        if(elapsed<1000) return;
        if(intervals.empty()) intervals.push_back(0);
        std::sort(intervals.begin(),intervals.end());
        auto rate=[&](int count){return count*1000.0/elapsed;};
        std::printf(R"({"decode":%.2f,"input":%.2f,"output":%.2f,"display":%.2f,"convert":%.3f,"work":%.3f,"p50":%.2f,"p95":%.2f,"max":%.2f,"late":%d,"gaps":%d,"width":%u,"height":%u,"dropped":%u,"pipeGap":%.2f,"vaGap":%.2f,"waitMax":%.2f,"resizeMax":%.2f,"convertMax":%.2f,"workMax":%.2f,"presentMax":%.2f,"wakeMax":%.2f})" "\n",
            rate(decoded),rate(input),rate(input+generated),rate(drawn),convert/input,work/input,
            intervals[intervals.size()/2],intervals[intervals.size()*95/100],intervals.back(),late,gaps,
            size.width,size.height,dropped,feed.packets.peak.exchange(0),feed.surfaces.peak.exchange(0),
            waitMax,resizeMax,convertMax,workMax,presentMax,wakeMax);
        fflush(stdout);
        double end=last;
        *this=Stats{};
        last=end;
    }
};
} // namespace

void directStream(Vulkan& vk,VkInstance instance,uint32_t parent,const XS::Kernels* kernels) {
    Feed feed;
    std::jthread reader([&](std::stop_token stop){feed.push(stop);});
    Presenter screen(instance,vk,parent);
    Convert convert(vk.device.handle());
    std::unique_ptr<XS::Frames> ctx;
    VkExtent2D size{};
    uint64_t last=0;
    bool warm=false,visible=false,confirmed=false;
    auto due=Clock::now();
    const auto intermediates=static_cast<unsigned>(vk.generationCount);
    const auto interval=std::chrono::nanoseconds(1'000'000'000 / (sampleFps * (intermediates+1)));
    Stats stats;
    uint32_t sequence=0,dropped=0;
    while (true) {
        const auto pull=ms();
        auto* sample=gst_app_sink_try_pull_sample(feed.sink,3*GST_SECOND);
        if(!sample) {
            auto* bus=gst_element_get_bus(feed.pipe);
            auto* msg=gst_bus_pop_filtered(bus,GST_MESSAGE_ERROR);
            if(msg) {
                GError* e=nullptr;
                gst_message_parse_error(msg,&e,nullptr);
                std::fprintf(stderr,"decoder: %s\n",e->message);
            }
            throw std::runtime_error("No VA frame");
        }
        std::unique_ptr<GstSample,decltype(&gst_sample_unref)> held(sample,gst_sample_unref);
        auto* buffer=gst_sample_get_buffer(sample);
        const auto index=GPOINTER_TO_UINT(gst_mini_object_get_qdata(GST_MINI_OBJECT(buffer),feed.sequence));
        const uint32_t missed=index-sequence-1;
        dropped+=missed;
        sequence=index;
        stats.waitMax=std::max(stats.waitMax,ms()-pull);
        stats.decoded+=feed.decoded.exchange(0);
        const uint64_t pts=GST_BUFFER_PTS(buffer);
        GstVideoInfo info{};
        require(gst_video_info_from_caps(&info,gst_sample_get_caps(sample)),"video caps");
        if(ctx && (unsigned(info.width)!=size.width || unsigned(info.height)!=size.height)) {
            // The Xbox can renegotiate during startup before the first pair.
            // Modern frames own their descriptors and surfaces and all their
            // submissions have completed. Never interpolate across a resize.
            // The classic pool is device-scoped, so retain its restart path.
            require(kernels != nullptr,"resolution changed");
            std::fprintf(stderr,"VA resize %ux%u -> %dx%d\n",size.width,size.height,info.width,info.height);
            ctx.reset();
            warm=false;
            stats.last=0;
            due=Clock::now();
        }
        if(!ctx) {
            require(info.width>=128 && info.width<=4096 && info.height>=128 && info.height<=4096,"dimensions");
            size={uint32_t(info.width),uint32_t(info.height)};
            ctx=std::make_unique<XS::Frames>(vk,size,kernels);
            std::fprintf(stderr,"VA NV12 %ux%u -> DMA-BUF -> Vulkan\n",size.width,size.height);
        }
        auto menu=feed.menu.load();
        if(menu==UINT32_MAX) {
            if(visible){xcb_unmap_window(screen.x,screen.window);xcb_flush(screen.x);}
            visible=false;
            stats.last=0;
        }
        const auto resize=ms();
        screen.resize(size,feed.mask.load(),menu==UINT32_MAX ? 0 : menu);
        stats.resizeMax=std::max(stats.resizeMax,ms()-resize);
        auto& input=ctx->input();
        const double before=ms();
        convert.run(vk,buffer,input,info.colorimetry);
        held.reset();
        const double converted=ms();
        stats.convertMax=std::max(stats.convertMax,converted-before);
        stats.convert+=converted-before;
        // Always advance LSFG history so the next pair starts at this source.
        const bool pair=warm && continuousPair(last,pts,missed);
        if (kernels) {
            Core::CommandBuffer compute(vk.device,vk.commandPool);
            compute.begin();
            ctx->record(compute.handle(),pair);
            compute.end();
            Core::Fence done(vk.device);
            compute.submit(vk.device.getComputeQueue(),done);
            require(done.wait(vk.device),"generation timeout");
        } else {
            ctx->submitClassic(vk);
            check(vkQueueWaitIdle(vk.device.getComputeQueue()),"generation");
        }
        stats.workMax=std::max(stats.workMax,ms()-converted);
        stats.work+=ms()-converted;
        ++stats.input;
        if(warm && !pair) {
            ++stats.gaps;
            due=Clock::now();
        }
        last=pts;
        warm=true;
        if(!visible && menu!=UINT32_MAX) {
            xcb_map_window(screen.x,screen.window);
            xcb_flush(screen.x);
            visible=true;
        }
        if(pair) stats.generated+=intermediates;
        if(visible) {
            auto show=[&](Core::Image& image){
                auto now=Clock::now();
                if(now>due+20ms || due>now+24ms) due=now;
                std::this_thread::sleep_until(due);
                stats.wakeMax=std::max(stats.wakeMax,std::chrono::duration<double,std::milli>(Clock::now()-due).count());
                const double submit=ms();
                screen.show(image);
                stats.presentMax=std::max(stats.presentMax,ms()-submit);
                stats.present();
                due+=interval;
            };
            if(pair) {
                for(unsigned i=0;i<intermediates;++i) show(ctx->output(i));
            }
            show(input);
            // Only take over after real VA decode, DMA import, interpolation
            // and presentation of all phases succeeded on this device.
            if(pair && !confirmed) {
                std::puts(R"({"presented":true})");
                std::fflush(stdout);
                confirmed=true;
            }
        }
        stats.report(feed,size,dropped);
    }
}
