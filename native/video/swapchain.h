#pragma once
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <atomic>
#include <functional>

// XeFG owns presentation. Forward DXGI queries to the offscreen swap
// chain and copy each presented surface back for Electron's compositor.
class VideoSwapChain final : public IDXGISwapChain4 {
    std::atomic<ULONG> refs{1};
    Microsoft::WRL::ComPtr<IDXGISwapChain4> chain;
    std::function<void(IDXGISwapChain4*)> capture;
    volatile LONG* produced;
public:
    VideoSwapChain(IDXGISwapChain4* c, std::function<void(IDXGISwapChain4*)> fn, volatile LONG* count)
        : chain(c), capture(std::move(fn)), produced(count) {}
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
            id != __uuidof(IDXGIDeviceSubObject) && id != __uuidof(IDXGISwapChain) &&
            id != __uuidof(IDXGISwapChain1) && id != __uuidof(IDXGISwapChain2) &&
            id != __uuidof(IDXGISwapChain3) && id != __uuidof(IDXGISwapChain4))
            return E_NOINTERFACE;
        AddRef();
        *out = static_cast<IDXGISwapChain4*>(this);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Present(UINT sync, UINT flags) override {
        if (!(flags & DXGI_PRESENT_TEST)) {
            try { capture(chain.Get()); }
            catch (...) { return E_FAIL; }
        }
        const auto result = chain->Present(sync, flags);
        if (!(flags & DXGI_PRESENT_TEST) && result == S_OK) InterlockedIncrement(produced);
        return result;
    }
    HRESULT STDMETHODCALLTYPE Present1(UINT sync, UINT flags, const DXGI_PRESENT_PARAMETERS*) override {
        return Present(sync, flags);
    }

#define FORWARD(ret, method, params, args) \
    ret STDMETHODCALLTYPE method params override { return chain->method args; }
    FORWARD(HRESULT, SetPrivateData, (REFGUID a,UINT b,const void* c), (a,b,c))
    FORWARD(HRESULT, SetPrivateDataInterface, (REFGUID a,const IUnknown* b), (a,b))
    FORWARD(HRESULT, GetPrivateData, (REFGUID a,UINT* b,void* c), (a,b,c))
    FORWARD(HRESULT, GetParent, (REFIID a,void** b), (a,b))
    FORWARD(HRESULT, GetDevice, (REFIID a,void** b), (a,b))
    FORWARD(HRESULT, GetBuffer, (UINT a,REFIID b,void** c), (a,b,c))
    FORWARD(HRESULT, SetFullscreenState, (BOOL a,IDXGIOutput* b), (a,b))
    FORWARD(HRESULT, GetFullscreenState, (BOOL* a,IDXGIOutput** b), (a,b))
    FORWARD(HRESULT, GetDesc, (DXGI_SWAP_CHAIN_DESC* a), (a))
    FORWARD(HRESULT, ResizeBuffers, (UINT a,UINT b,UINT c,DXGI_FORMAT d,UINT e), (a,b,c,d,e))
    FORWARD(HRESULT, ResizeTarget, (const DXGI_MODE_DESC* a), (a))
    FORWARD(HRESULT, GetContainingOutput, (IDXGIOutput** a), (a))
    FORWARD(HRESULT, GetFrameStatistics, (DXGI_FRAME_STATISTICS* a), (a))
    FORWARD(HRESULT, GetLastPresentCount, (UINT* a), (a))
    FORWARD(HRESULT, GetDesc1, (DXGI_SWAP_CHAIN_DESC1* a), (a))
    FORWARD(HRESULT, GetFullscreenDesc, (DXGI_SWAP_CHAIN_FULLSCREEN_DESC* a), (a))
    FORWARD(HRESULT, GetHwnd, (HWND* a), (a))
    FORWARD(HRESULT, GetCoreWindow, (REFIID a,void** b), (a,b))
    FORWARD(BOOL, IsTemporaryMonoSupported, (), ())
    FORWARD(HRESULT, GetRestrictToOutput, (IDXGIOutput** a), (a))
    FORWARD(HRESULT, SetBackgroundColor, (const DXGI_RGBA* a), (a))
    FORWARD(HRESULT, GetBackgroundColor, (DXGI_RGBA* a), (a))
    FORWARD(HRESULT, SetRotation, (DXGI_MODE_ROTATION a), (a))
    FORWARD(HRESULT, GetRotation, (DXGI_MODE_ROTATION* a), (a))
    FORWARD(HRESULT, SetSourceSize, (UINT a,UINT b), (a,b))
    FORWARD(HRESULT, GetSourceSize, (UINT* a,UINT* b), (a,b))
    FORWARD(HRESULT, SetMaximumFrameLatency, (UINT a), (a))
    FORWARD(HRESULT, GetMaximumFrameLatency, (UINT* a), (a))
    FORWARD(HANDLE, GetFrameLatencyWaitableObject, (), ())
    FORWARD(HRESULT, SetMatrixTransform, (const DXGI_MATRIX_3X2_F* a), (a))
    FORWARD(HRESULT, GetMatrixTransform, (DXGI_MATRIX_3X2_F* a), (a))
    FORWARD(UINT, GetCurrentBackBufferIndex, (), ())
    FORWARD(HRESULT, CheckColorSpaceSupport, (DXGI_COLOR_SPACE_TYPE a,UINT* b), (a,b))
    FORWARD(HRESULT, SetColorSpace1, (DXGI_COLOR_SPACE_TYPE a), (a))
    FORWARD(HRESULT, ResizeBuffers1, (UINT a,UINT b,UINT c,DXGI_FORMAT d,UINT e,const UINT* f,IUnknown*const* g), (a,b,c,d,e,f,g))
    FORWARD(HRESULT, SetHDRMetaData, (DXGI_HDR_METADATA_TYPE a,UINT b,void* c), (a,b,c))
#undef FORWARD
};
