// D3D11 implementation of the LSFG 3.1 pass graph described by lsfg-vk
// (see LICENSE-lsfg-vk.md). The DLL is mapped as data only.
#include "effects.h"
#include <d3d11.h>
#include <wrl/client.h>
#include <array>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using Microsoft::WRL::ComPtr;
constexpr auto rgba = DXGI_FORMAT_R8G8B8A8_UNORM;
constexpr auto flow = DXGI_FORMAT_R16G16B16A16_FLOAT;

void check(HRESULT hr) {
    if (FAILED(hr)) throw std::runtime_error("D3D11 error " + std::to_string(hr));
}

struct Texture {
    Size size;
    ComPtr<ID3D11Texture2D> image;
    ComPtr<ID3D11ShaderResourceView> read;
    ComPtr<ID3D11UnorderedAccessView> write;
};
using Group = std::vector<Texture>;

struct Level {
    Group mip, halfA, halfB, a, b;
    std::array<Group, 3> features;
    Group motion, detail, mask;
};

// Layout of the LSFG 3.1 SDR constant buffer. Time 0.5 generates one midpoint.
struct Constants {
    UINT offset[2] = {};
    UINT first = 0, firstDetail = 0, color = 0, hdr = 0;
    float scale = 1, time = 0.5f, uiThreshold = 0.5f;
    UINT padding[3] = {};
};
static_assert(sizeof(Constants) == 48);

class Pipeline final : public Effect {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    std::array<ComPtr<ID3D11ComputeShader>, 25> shaders;
    std::array<ComPtr<ID3D11Buffer>, 3> constants;
    ComPtr<ID3D11SamplerState> black, white, edge;
    std::array<Level, 7> levels;
    Group mips, ui, previous, current, output;
    ComPtr<ID3D11Texture2D> staging;
    unsigned index = 0;

    void loadShaders(const wchar_t* path) {
        // Only map PE resources as data. Never run DLL initialization code.
        std::unique_ptr<HINSTANCE__, decltype(&FreeLibrary)> file(
            LoadLibraryExW(path, nullptr, LOAD_LIBRARY_AS_DATAFILE_EXCLUSIVE), FreeLibrary);
        if (!file) throw std::runtime_error("Cannot read Lossless.dll");
        for (int id = 255; id <= 279; ++id) {
            auto res = FindResourceW(file.get(), MAKEINTRESOURCEW(id), MAKEINTRESOURCEW(10));
            auto data = res ? LockResource(LoadResource(file.get(), res)) : nullptr;
            auto size = res ? SizeofResource(file.get(), res) : 0;
            if (!data || size < 32 || memcmp(data, "DXBC", 4) ||
                FAILED(device->CreateComputeShader(data, size, nullptr, &shaders[id - 255])))
                throw std::runtime_error("Unsupported Lossless.dll shader " + std::to_string(id));
        }
    }

    Group textures(Size size, unsigned count = 1, DXGI_FORMAT format = rgba) {
        Group group(count);
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = size.w;
        desc.Height = size.h;
        desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.Format = format;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS;
        for (auto& t : group) {
            t.size = size;
            check(device->CreateTexture2D(&desc, nullptr, &t.image));
            check(device->CreateShaderResourceView(t.image.Get(), nullptr, &t.read));
            check(device->CreateUnorderedAccessView(t.image.Get(), nullptr, &t.write));
        }
        return group;
    }

    // Bind contiguous t/u slots. An empty group denotes one optional, unbound SRV.
    void run(int id, std::initializer_list<Group> inputs, const Group& outputs,
             int mode = 0, UINT block = 8) {
        ID3D11ShaderResourceView* reads[12]{};
        ID3D11UnorderedAccessView* writes[7]{};
        UINT n = 0;
        for (const auto& group : inputs) {
            if (group.empty()) ++n;
            for (const auto& t : group) reads[n++] = t.read.Get();
        }
        for (size_t i = 0; i < outputs.size(); ++i) writes[i] = outputs[i].write.Get();
        bool border = id == 257 || id == 258 || id == 275;
        ID3D11SamplerState* samplers[] = {border ? white.Get() : black.Get(), edge.Get()};
        context->CSSetShader(shaders[id - 255].Get(), nullptr, 0);
        context->CSSetSamplers(0, 2, samplers);
        context->CSSetConstantBuffers(0, 1, constants[mode].GetAddressOf());
        context->CSSetShaderResources(0, n, reads);
        context->CSSetUnorderedAccessViews(0, UINT(outputs.size()), writes, nullptr);
        const auto size = outputs.front().size;
        context->Dispatch((size.w + block - 1) / block, (size.h + block - 1) / block, 1);
        // The next pass may swap read and write roles.
        ID3D11ShaderResourceView* noReads[12]{};
        ID3D11UnorderedAccessView* noWrites[7]{};
        context->CSSetShaderResources(0, n, noReads);
        context->CSSetUnorderedAccessViews(0, UINT(outputs.size()), noWrites, nullptr);
    }

    void extract() {
        run(255, {current}, mips, 0, 64);
        for (auto& l : levels) {
            run(267, {l.mip}, l.halfA);
            run(268, {l.halfA}, l.halfB);
            run(269, {l.halfB}, l.a);
            run(270, {l.a}, l.features[index]);
        }
    }

    void interpolate() {
        // Detect static UI using three frames of full-resolution features.
        auto& top = levels[0];
        const auto prev = (index + 2) % 3;
        const auto older = (index + 1) % 3;
        Group a{top.a[0], top.a[1]}, b{top.b[0], top.b[1]};
        run(275, {top.features[older], top.features[prev], top.features[index]}, a);
        run(276, {a}, b);
        run(277, {b}, a);
        run(278, {a}, b);
        run(279, {b}, ui, 0, 32);

        // Refine motion coarse-to-fine. The finest three levels have an
        // additional detail branch and an occlusion mask.
        for (int i = 6; i >= 0; --i) {
            auto& l = levels[i];
            const auto& old = l.features[prev];
            const auto& now = l.features[index];
            const Group coarse = i == 6 ? Group{} : levels[i + 1].motion;
            const Group overlay{ui[std::min(i, 5)]};
            Group first{l.a[0], l.a[1], l.a[2]};
            int mode = i == 6 ? 1 : 0;
            run(257, {old, now, coarse}, first, mode);
            run(259, {first}, l.b);
            run(260, {l.b}, l.a);
            run(261, {l.a}, l.b);
            run(262, {l.b, coarse, overlay}, l.motion, mode);
            if (i > 2) continue;

            mode = i == 2 ? 2 : 0;
            const Group parent = i == 2 ? Group{} : coarse;
            const auto& detail = levels[i + 1].detail;
            const auto& mask = levels[i + 1].mask;
            run(257, {old, now, parent}, first, mode);
            run(263, {first}, l.b);
            run(264, {l.b}, l.a);
            run(265, {l.a}, l.b);
            run(266, {l.b, parent, overlay}, l.detail, mode);
            Group x{l.a[0], l.a[1]}, y{l.b[0], l.b[1]};
            run(258, {old, now, parent, detail}, y, mode);
            run(271, {y}, x);
            run(272, {x}, y);
            run(273, {y}, x);
            run(274, {x, mask}, l.mask, mode);
        }
        run(256, {previous, current, top.motion, top.detail, top.mask}, output, 0, 16);
    }

public:


    Pipeline(const wchar_t* path, Size s) : Effect(s) {
        D3D_FEATURE_LEVEL feature = D3D_FEATURE_LEVEL_11_0;
        check(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, &feature,
                                1, D3D11_SDK_VERSION, &device, nullptr, &context));
        loadShaders(path);
        for (int i = 0; i < 3; ++i) {
            Constants data;
            data.first = i == 1;
            data.firstDetail = i == 2;
            D3D11_BUFFER_DESC desc{sizeof(data), D3D11_USAGE_IMMUTABLE, D3D11_BIND_CONSTANT_BUFFER};
            D3D11_SUBRESOURCE_DATA init{&data};
            check(device->CreateBuffer(&desc, &init, &constants[i]));
        }
        D3D11_SAMPLER_DESC sampler{};
        sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        sampler.ComparisonFunc = D3D11_COMPARISON_NEVER;
        sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_BORDER;
        check(device->CreateSamplerState(&sampler, &black));
        for (auto& c : sampler.BorderColor) c = 1;
        check(device->CreateSamplerState(&sampler, &white));
        sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        check(device->CreateSamplerState(&sampler, &edge));

        for (int i = 0; i < 7; ++i) {
            auto& l = levels[i];
            Size half = size.mip(i).half(), quarter = half.half();
            l.mip = textures(size.mip(i), 1, DXGI_FORMAT_R8_UNORM);
            mips.push_back(l.mip.front());
            l.halfA = textures(half, 2);
            l.halfB = textures(half, 2);
            l.a = textures(quarter, 4);
            l.b = textures(quarter, 4);
            for (auto& f : l.features) f = textures(quarter, 4);
            l.motion = textures(quarter, 1, flow);
            if (i < 3) {
                l.detail = textures(quarter, 1, flow);
                l.mask = textures(quarter, 1, flow);
            }
            if (i < 6) ui.push_back(textures(size.half().half().mip(i), 1, DXGI_FORMAT_R8_UNORM).front());
        }
        current = textures(size);
        previous = textures(size);
        output = textures(size);
        D3D11_TEXTURE2D_DESC desc;
        output.front().image->GetDesc(&desc);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        desc.BindFlags = 0;
        check(device->CreateTexture2D(&desc, nullptr, &staging));
    }

    bool process(void* src, void* dst, bool reset, UINT fps) override {
        UINT stride = size.w * 4;
        context->UpdateSubresource(current.front().image.Get(), 0, nullptr, src, stride, 0);
        extract();
        if (reset) {
            // Seed history with a real frame, including after packet stalls.
            auto& f = levels[0].features;
            for (size_t j = 0; j < 4; ++j)
                context->CopyResource(f[(index + 2) % 3][j].image.Get(), f[index][j].image.Get());
        } else {
            interpolate();
            context->CopyResource(staging.Get(), output.front().image.Get());
            D3D11_MAPPED_SUBRESOURCE mapped{};
            check(context->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped));
            for (UINT y = 0; y < size.h; ++y)
                memcpy(static_cast<char*>(dst) + stride * y,
                       static_cast<char*>(mapped.pData) + mapped.RowPitch * y, stride);
            context->Unmap(staging.Get(), 0);
        }
        previous.swap(current);
        index = (index + 1) % 3;
        return !reset;
    }
};
} // namespace

std::unique_ptr<Effect> createLsfg(const wchar_t* path, Size s) {
    const auto* name = wcsrchr(path, L'\\');
    if (!name) name = wcsrchr(path, L'/');
    WIN32_FILE_ATTRIBUTE_DATA file{};
    if (_wcsicmp(name ? name + 1 : path, L"Lossless.dll") ||
        (GetFileAttributesExW(path, GetFileExInfoStandard, &file) && !file.nFileSizeHigh && file.nFileSizeLow == 6267904))
        throw std::runtime_error("D3D11 requires classic Lossless.dll");
    return std::make_unique<Pipeline>(path, s);
}
