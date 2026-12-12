#pragma once
#include <d3d12.h>
#include "swapchain.h"

// Intel creates its own window swap chain. Supply an application factory so
// these presents enter the same bounded readback queue as the CUDA backend.
class VideoFactory final : public IDXGIFactory6 {
    std::atomic<ULONG> refs{1};
    Microsoft::WRL::ComPtr<IDXGIFactory6> factory;
    std::function<void(IDXGISwapChain4*, ID3D12CommandQueue*)> capture;
    volatile LONG* produced;
public:
    VideoFactory(IDXGIFactory6* f, std::function<void(IDXGISwapChain4*, ID3D12CommandQueue*)> fn, volatile LONG* count)
        : factory(f), capture(std::move(fn)), produced(count) {}
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG n = --refs;
        if (!n) delete this;
        return n;
    }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (id != __uuidof(IUnknown) && id != __uuidof(IDXGIObject) &&
            id != __uuidof(IDXGIFactory) && id != __uuidof(IDXGIFactory1) &&
            id != __uuidof(IDXGIFactory2) && id != __uuidof(IDXGIFactory3) &&
            id != __uuidof(IDXGIFactory4) && id != __uuidof(IDXGIFactory5) &&
            id != __uuidof(IDXGIFactory6)) return E_NOINTERFACE;
        AddRef();
        *out = static_cast<IDXGIFactory6*>(this);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE CreateSwapChainForHwnd(IUnknown* device, HWND window,
            const DXGI_SWAP_CHAIN_DESC1* desc, const DXGI_SWAP_CHAIN_FULLSCREEN_DESC* full,
            IDXGIOutput* restrictTo, IDXGISwapChain1** out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        Microsoft::WRL::ComPtr<IDXGISwapChain1> chain;
        auto hr = factory->CreateSwapChainForHwnd(device, window, desc, full, restrictTo, &chain);
        if (FAILED(hr)) return hr;
        Microsoft::WRL::ComPtr<IDXGISwapChain4> native;
        hr = chain.As(&native);
        if (FAILED(hr)) return hr;
        Microsoft::WRL::ComPtr<ID3D12CommandQueue> presentQueue;
        hr = device->QueryInterface(IID_PPV_ARGS(&presentQueue));
        if (FAILED(hr)) return hr;
        try {
            *out = new VideoSwapChain(native.Get(), [fn = capture, presentQueue](auto* chain) {
                fn(chain, presentQueue.Get());
            }, produced);
        }
        catch (...) { return E_OUTOFMEMORY; }
        return S_OK;
    }
#define FORWARD(ret, method, params, args) \
    ret STDMETHODCALLTYPE method params override { return factory->method args; }
    FORWARD(HRESULT, SetPrivateData, (REFGUID a,UINT b,const void* c), (a,b,c))
    FORWARD(HRESULT, SetPrivateDataInterface, (REFGUID a,const IUnknown* b), (a,b))
    FORWARD(HRESULT, GetPrivateData, (REFGUID a,UINT* b,void* c), (a,b,c))
    FORWARD(HRESULT, GetParent, (REFIID a,void** b), (a,b))
    FORWARD(HRESULT, EnumAdapters, (UINT a, IDXGIAdapter** b), (a,b))
    FORWARD(HRESULT, MakeWindowAssociation, (HWND a,UINT b), (a,b))
    FORWARD(HRESULT, GetWindowAssociation, (HWND* a), (a))
    FORWARD(HRESULT, CreateSwapChain, (IUnknown* a,DXGI_SWAP_CHAIN_DESC* b,IDXGISwapChain** c), (a,b,c))
    FORWARD(HRESULT, CreateSoftwareAdapter, (HMODULE a,IDXGIAdapter** b), (a,b))
    FORWARD(HRESULT, EnumAdapters1, (UINT a,IDXGIAdapter1** b), (a,b))
    FORWARD(BOOL, IsCurrent, (), ())
    FORWARD(BOOL, IsWindowedStereoEnabled, (), ())
    FORWARD(HRESULT, CreateSwapChainForCoreWindow, (IUnknown* a,IUnknown* b,const DXGI_SWAP_CHAIN_DESC1* c,IDXGIOutput* d,IDXGISwapChain1** e), (a,b,c,d,e))
    FORWARD(HRESULT, GetSharedResourceAdapterLuid, (HANDLE a,LUID* b), (a,b))
    FORWARD(HRESULT, RegisterStereoStatusWindow, (HWND a,UINT b,DWORD* c), (a,b,c))
    FORWARD(HRESULT, RegisterStereoStatusEvent, (HANDLE a,DWORD* b), (a,b))
    FORWARD(void, UnregisterStereoStatus, (DWORD a), (a))
    FORWARD(HRESULT, RegisterOcclusionStatusWindow, (HWND a,UINT b,DWORD* c), (a,b,c))
    FORWARD(HRESULT, RegisterOcclusionStatusEvent, (HANDLE a,DWORD* b), (a,b))
    FORWARD(void, UnregisterOcclusionStatus, (DWORD a), (a))
    FORWARD(HRESULT, CreateSwapChainForComposition, (IUnknown* a,const DXGI_SWAP_CHAIN_DESC1* b,IDXGIOutput* c,IDXGISwapChain1** d), (a,b,c,d))
    FORWARD(UINT, GetCreationFlags, (), ())
    FORWARD(HRESULT, EnumAdapterByLuid, (LUID a,REFIID b,void** c), (a,b,c))
    FORWARD(HRESULT, EnumWarpAdapter, (REFIID a,void** b), (a,b))
    FORWARD(HRESULT, CheckFeatureSupport, (DXGI_FEATURE a,void* b,UINT c), (a,b,c))
    FORWARD(HRESULT, EnumAdapterByGpuPreference, (UINT a,DXGI_GPU_PREFERENCE b,REFIID c,void** d), (a,b,c,d))
#undef FORWARD
};
