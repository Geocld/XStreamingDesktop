// XeSS-FG 1.3 / XeLL 1.3 x64 ABI and video guide setup adapted from
// OpenPlayer's player/video/xefg (see LICENSE-OpenPlayer).
#include "effects.h"
#include <d3d12.h>
#include "video_factory.h"
#include <cstdio>
#include <exception>
#include <bcrypt.h>
#include <stdexcept>
#include <string>
#include <thread>
#include <chrono>
#include <vector>
#include <mutex>

namespace {
using Microsoft::WRL::ComPtr;
using Resource = ComPtr<ID3D12Resource>;

void check(HRESULT result) {
    if (FAILED(result)) throw std::runtime_error("D3D12 error " + std::to_string(result));
}

struct Library {
    char* stage = nullptr;
    HANDLE file = INVALID_HANDLE_VALUE;
    HMODULE module = nullptr;

    ~Library() {
        if (module) FreeLibrary(module);
        if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
    }

    void load(const std::wstring& path, DWORD bytes, const std::string& expected) {
        file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
                           OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
        if (file == INVALID_HANDLE_VALUE || GetFileSize(file, nullptr) != bytes)
            throw std::runtime_error("Missing or unsupported XeFG library");
        std::vector<BYTE> data(bytes);
        DWORD read;
        BYTE digest[32];
        if (!ReadFile(file, data.data(), bytes, &read, nullptr) || read != bytes ||
            BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, data.data(), bytes, digest, 32) != 0)
            throw std::runtime_error("Cannot verify XeFG library");
        std::string hex;
        constexpr char digits[] = "0123456789abcdef";
        for (BYTE b : digest) {
            hex += digits[b >> 4];
            hex += digits[b & 15];
        }
        if (hex != expected) throw std::runtime_error("XeFG library hash mismatch");
        module = LoadLibraryExW(path.c_str(), nullptr,
                                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!module) throw std::runtime_error("Cannot load XeFG runtime");
    }

    template<class... Args> void call(const char* name, Args... args) {
        if (stage && !std::uncaught_exceptions()) strcpy_s(stage, 80, name);
        auto fn = reinterpret_cast<int(*)(Args...)>(GetProcAddress(module, name));
        if (!fn) throw std::runtime_error(name);
        int result = fn(args...);
        if (result < 0) {
            if (stage) sprintf_s(stage, 80, "%s (%d)", name, result);
            throw std::runtime_error(std::string(name) + ": " + std::to_string(result));
        }
    }
};

struct Init {
    IDXGISwapChain* chain;
    UINT flags, maxFrames, creationMask, visibleMask;
    UINT64 heapsAndLibrary[5];
    int ui;
};
struct Properties { UINT descriptors; UINT64 heapSizes[3]; UINT maxFrames; };
struct Guide {
    int kind, validity;
    UINT base[2];
    Size size;
    ID3D12Resource* resource;
    D3D12_RESOURCE_STATES state;
};
struct Constants {
    float view[16], projection[16], jitter[2], scale[2];
    UINT reset;
    float ms;
};
struct Status { UINT count; int result; UINT enabled; };
static_assert(sizeof(Init) == 72 && sizeof(Properties) == 40 &&
              sizeof(Guide) == 40 && sizeof(Constants) == 152);

struct Runtime {
    Library ll, fg;
    void *latency = nullptr, *engine = nullptr;
    ~Runtime() {
        try {
            if (engine) fg.call("xefgSwapChainDestroy", engine);
            if (latency) ll.call("xellDestroyContext", latency);
        } catch (...) {
            // A failed destroy may leave callbacks in flight.
            ll.module = fg.module = nullptr;
        }
    }
};

constexpr auto copy = D3D12_COMMAND_LIST_TYPE_DIRECT;
constexpr auto common = D3D12_RESOURCE_STATE_COMMON;
constexpr auto shader = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
constexpr auto format = DXGI_FORMAT_R8G8B8A8_UNORM;

struct Commands {
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    UINT64 id = 0;
    HANDLE event = nullptr;
    ~Commands() { if (event) CloseHandle(event); }

    void init(ID3D12Device* device) {
        event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!event) throw std::runtime_error("Cannot create GPU event");
        check(device->CreateCommandAllocator(copy, IID_PPV_ARGS(&allocator)));
        check(device->CreateCommandList(0, copy, allocator.Get(), nullptr, IID_PPV_ARGS(&list)));
        check(list->Close());
        check(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
    }
    void begin() {
        check(allocator->Reset());
        check(list->Reset(allocator.Get(), nullptr));
    }
    void barrier(ID3D12Resource* texture, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to) {
        D3D12_RESOURCE_BARRIER b{};
        b.Transition = {texture, 0, from, to};
        list->ResourceBarrier(1, &b);
    }
    void submit(ID3D12CommandQueue* queue) {
        check(list->Close());
        ID3D12CommandList* commands[] = {list.Get()};
        queue->ExecuteCommandLists(1, commands);
        check(queue->Signal(fence.Get(), ++id));
        check(fence->SetEventOnCompletion(id, event));
        if (WaitForSingleObject(event, 1500) != WAIT_OBJECT_0 || fence->GetCompletedValue() == UINT64_MAX)
            throw std::runtime_error("XeFG GPU queue stalled");
    }
};

struct HiddenWindow {
    HWND handle = nullptr;
    ~HiddenWindow() { if (handle) DestroyWindow(handle); }
};

class XeFg final : public Effect {
    HiddenWindow window;
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    Commands upload, download;
    Resource input, output, depth, motion;
    Frames* frames;
    // Presentation callbacks may outlive the proxy during shutdown.
    UINT pitch, frame = 0;
    UINT submitted = 0;
    std::mutex captureMutex;
    ComPtr<IDXGISwapChain4> target;
    ComPtr<IDXGIFactory2> presentationFactory;
    Runtime runtime;
    ComPtr<IDXGISwapChain4> proxy;

    Resource buffer(D3D12_HEAP_TYPE type) {
        D3D12_HEAP_PROPERTIES heap{type};
        D3D12_RESOURCE_DESC d{};
        d.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
        d.Width = UINT64(pitch) * size.h;
        d.Height = d.DepthOrArraySize = d.MipLevels = d.SampleDesc.Count = 1;
        d.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        Resource r;
        auto state = type == D3D12_HEAP_TYPE_UPLOAD ? D3D12_RESOURCE_STATE_GENERIC_READ : D3D12_RESOURCE_STATE_COPY_DEST;
        check(device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &d, state, nullptr, IID_PPV_ARGS(&r)));
        return r;
    }

    D3D12_TEXTURE_COPY_LOCATION location(ID3D12Resource* r, DXGI_FORMAT fmt = format) {
        D3D12_TEXTURE_COPY_LOCATION loc{r, D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT};
        loc.PlacedFootprint.Footprint = {fmt, size.w, size.h, 1, pitch};
        return loc;
    }

    void guide(Resource& r, DXGI_FORMAT fmt, float value) {
        D3D12_HEAP_PROPERTIES heap{D3D12_HEAP_TYPE_DEFAULT};
        D3D12_RESOURCE_DESC d{};
        d.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        d.Width = size.w;
        d.Height = size.h;
        d.DepthOrArraySize = d.MipLevels = d.SampleDesc.Count = 1;
        d.Format = fmt;
        check(device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &d,
              D3D12_RESOURCE_STATE_COPY_DEST, nullptr, IID_PPV_ARGS(&r)));
        float* data;
        check(input->Map(0, nullptr, reinterpret_cast<void**>(&data)));
        std::fill_n(data, pitch / 4 * size.h, value);
        input->Unmap(0, nullptr);
        upload.begin();
        auto src = location(input.Get(), fmt);
        D3D12_TEXTURE_COPY_LOCATION dst{r.Get()};
        upload.list->CopyTextureRegion(&dst, 0, 0, 0, &src, nullptr);
        upload.barrier(r.Get(), D3D12_RESOURCE_STATE_COPY_DEST, shader);
        upload.submit(queue.Get());
    }

    void capture(IDXGISwapChain4* chain, ID3D12CommandQueue* presentQueue) {
        std::lock_guard<std::mutex> lock(captureMutex);
        const LONG written = frames->written;
        // Still present and count every XeFG output, but don't read back
        // surfaces the display has no capacity to consume.
        if (written - InterlockedCompareExchange(&frames->read, 0, 0) >= 2) return;
        Resource back;
        check(chain->GetBuffer(chain->GetCurrentBackBufferIndex(), IID_PPV_ARGS(&back)));
        download.begin();
        auto dst = location(output.Get());
        D3D12_TEXTURE_COPY_LOCATION src{back.Get()};
        download.barrier(back.Get(), common, D3D12_RESOURCE_STATE_COPY_SOURCE);
        download.list->CopyTextureRegion(&dst, 0, 0, 0, &src, nullptr);
        download.barrier(back.Get(), D3D12_RESOURCE_STATE_COPY_SOURCE, common);
        // Intel queues its interpolated frames on a separate command queue.
        // Reading on the upload queue can return a previous back buffer.
        download.submit(presentQueue);
        BYTE* data;
        check(output->Map(0, nullptr, reinterpret_cast<void**>(&data)));
        auto pixels = frames->slots[written % 2];
        for (UINT y = 0; y < size.h; ++y)
            memcpy(pixels + y * size.w * 4, data + y * pitch, size.w * 4);
        output->Unmap(0, nullptr);
        frames->sequence[written % 2] = frames->produced + 1;
        InterlockedIncrement(&frames->written);
    }

public:
    XeFg(std::wstring directory, Size s, UINT factor, Frames* f)
        : Effect(s), frames(f), pitch((s.w * 4 + 255) & ~255u) {
        auto& ll = runtime.ll;
        auto& fg = runtime.fg;
        ll.stage = fg.stage = frames->stage;
        ll.load(directory + L"\\libxell.dll", 415368,
            "d2030dcd694fda8f2ec7e044b13e6db8f0b56d4ba9113a5efad334e3f3ded8c7");
        if (f->intel) {
            if (factor != 2) throw std::runtime_error("Intel XeFG supports 2x in this player");
            fg.load(directory + L"\\libxess_fg.dll", 22957432,
                "ec5e0c65e075570c6ede72618bb666d0be0c2e10b2ea9762c0fe8cb8e375ab27");
        } else {
            fg.load(directory + L"\\libxess_fg.dll", 6684160,
                "2ae29529f926036708e5908dc5a902f4db05578ae860c4958e39600659a8e415");
        }

        ComPtr<IDXGIFactory6> factory;
        check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
        ComPtr<IDXGIAdapter1> adapter;
        for (UINT i = 0; SUCCEEDED(factory->EnumAdapterByGpuPreference(i,
                DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(&adapter))); ++i) {
            DXGI_ADAPTER_DESC1 desc{};
            check(adapter->GetDesc1(&desc));
            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
            if ((f->intel || desc.VendorId == 0x10de) && SUCCEEDED(D3D12CreateDevice(adapter.Get(),
                    D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)))) break;
        }
        if (!device) throw std::runtime_error(f->intel ? "XeFG needs a compatible D3D12 adapter"
                                                      : "CUDA XeMFG needs an NVIDIA adapter");
        D3D12_COMMAND_QUEUE_DESC q{};
        check(device->CreateCommandQueue(&q, IID_PPV_ARGS(&queue)));
        upload.init(device.Get());
        download.init(device.Get());
        input = buffer(D3D12_HEAP_TYPE_UPLOAD);
        output = buffer(D3D12_HEAP_TYPE_READBACK);
        // Video-only input. Flat depth and zero motion let XeFG estimate image motion.
        guide(depth, DXGI_FORMAT_R32_FLOAT, 0.5f);
        guide(motion, DXGI_FORMAT_R16G16_FLOAT, 0.f);

        DXGI_SWAP_CHAIN_DESC1 desc{};
        desc.Width = s.w;
        desc.Height = s.h;
        desc.Format = format;
        desc.SampleDesc.Count = 1;
        desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        desc.BufferCount = 3;
        desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
        desc.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
        ComPtr<IDXGISwapChain1> chain;
        ComPtr<IDXGISwapChain4> native;
        if (f->intel) {
            // The Intel runtime queries the swap chain HWND during initialization.
            window.handle = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"STATIC", L"",
                WS_POPUP, 0, 0, s.w, s.h, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
            if (!window.handle) throw std::runtime_error("Cannot create XeFG presentation window");
            desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
            presentationFactory.Attach(new VideoFactory(factory.Get(), [this](auto* c, auto* q) { capture(c, q); }, &frames->produced));
        } else {
            check(factory->CreateSwapChainForComposition(queue.Get(), &desc, nullptr, &chain));
            check(chain.As(&native));
            target.Attach(new VideoSwapChain(native.Get(), [this](auto* c) { capture(c, queue.Get()); }, &frames->produced));
        }

        ll.call("xellD3D12CreateContext", device.Get(), &runtime.latency);
        fg.call("xefgSwapChainD3D12CreateContext", device.Get(), &runtime.engine);
        auto ctx = runtime.engine;
        fg.call("xefgSwapChainSetLatencyReduction", ctx, runtime.latency);
        Properties props{};
        fg.call("xefgSwapChainGetProperties", ctx, &props);
        if (props.maxFrames < factor - 1) throw std::runtime_error("Unsupported XeMFG multiplier");
        Init init{target.Get(), 0, factor - 1};
        if (f->intel) {
            init.ui = 1;
            fg.call("xefgSwapChainD3D12InitFromSwapChainDesc", ctx, window.handle, &desc, nullptr,
                    queue.Get(), presentationFactory.Get(), &init);
        } else {
            fg.call("xefgSwapChainD3D12InitFromSwapChain", ctx, queue.Get(), &init);
        }
        UINT sleep[] = {0, 1};
        ll.call("xellSetSleepMode", runtime.latency, sleep);
        fg.call("xefgSwapChainD3D12GetSwapChainPtr", ctx, &__uuidof(IDXGISwapChain4), proxy.GetAddressOf());
        fg.call("xefgSwapChainSetNumInterpolatedFrames", ctx, factor - 1);
        fg.call("xefgSwapChainSetEnabled", ctx, 1u);
    }

    ~XeFg() override {
        // Present returns before CUDA has submitted the final intermediate
        // surfaces. Retain the swap chain, command lists and runtime until then.
        for (int i = 0; UINT(frames->produced) < submitted && i < 100; ++i)
            std::this_thread::sleep_for(std::chrono::milliseconds(2));
        try {
            runtime.fg.call("xefgSwapChainSetEnabled", runtime.engine, 0u);
            upload.begin();
            upload.submit(queue.Get());
        } catch (...) { /* device removed */ }
    }

    bool process(void* src, void*, bool reset, UINT fps) override {
        ++frame;
        auto& fg = runtime.fg;
        auto ctx = runtime.engine;
        auto marker = [&](int id) { runtime.ll.call("xellAddMarkerData", runtime.latency, frame, id); };
        runtime.ll.call("xellSleep", runtime.latency, frame);
        marker(0);
        marker(1);
        marker(2);
        Resource back;
        check(proxy->GetBuffer(proxy->GetCurrentBackBufferIndex(), IID_PPV_ARGS(&back)));
        BYTE* data;
        check(input->Map(0, nullptr, reinterpret_cast<void**>(&data)));
        for (UINT y = 0; y < size.h; ++y)
            memcpy(data + y * pitch, static_cast<BYTE*>(src) + y * size.w * 4, size.w * 4);
        input->Unmap(0, nullptr);
        upload.begin();
        auto from = location(input.Get());
        D3D12_TEXTURE_COPY_LOCATION dst{back.Get()};
        upload.barrier(back.Get(), common, D3D12_RESOURCE_STATE_COPY_DEST);
        upload.list->CopyTextureRegion(&dst, 0, 0, 0, &from, nullptr);
        upload.barrier(back.Get(), D3D12_RESOURCE_STATE_COPY_DEST, common);
        for (int kind : {2, 1}) {
            Guide tag{kind, 1, {}, size, kind == 1 ? depth.Get() : motion.Get(), shader};
            fg.call("xefgSwapChainD3D12TagFrameResource", ctx, upload.list.Get(), frame, &tag);
        }
        Constants c{};
        for (int i : {0, 5, 10, 15}) c.view[i] = c.projection[i] = 1;
        c.scale[0] = c.scale[1] = 1;
        c.reset = reset;
        c.ms = 1000.f / fps;
        fg.call("xefgSwapChainTagFrameConstants", ctx, frame, &c);
        upload.submit(queue.Get());
        marker(3);
        fg.call("xefgSwapChainSetPresentId", ctx, frame);
        marker(4);
        strcpy_s(frames->stage, "Present");
        check(proxy->Present(0, 0));
        marker(5);
        Status status{};
        fg.call("xefgSwapChainGetLastPresentStatus", ctx, &status);
        submitted += std::max(1u, status.count);
        if (status.result < 0) throw std::runtime_error("XeMFG interpolation failed " + std::to_string(status.result));
        return status.enabled && status.count > 1;
    }
};
} // namespace

std::unique_ptr<Effect> createXefg(const wchar_t* path, Size s, UINT factor, Frames* frames) {
    return std::make_unique<XeFg>(path, s, factor, frames);
}
