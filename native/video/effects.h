#pragma once
#include <windows.h>
#include <memory>
#include <string>
#include <stdexcept>

struct Size {
    UINT w, h;
    Size half() const { return {(w + 1) / 2, (h + 1) / 2}; }
    Size mip(int i) const { return {w >> i, h >> i}; }
    size_t bytes() const { return size_t(w) * h * 4; }
};

// A private, fixed-size mapping per stream. Only the helper loads GPU runtimes.
// Request/done events protect the input. A single producer and consumer own
// separate output slots until publication/release via Interlocked operations.
struct Frames {
    static constexpr UINT maxBytes = 2560 * 1440 * 4;
    Size size;
    UINT factor, fps, vulkanOutputs, readbackMask;
    BOOL reset, valid, intel;
    volatile LONG stop, produced, written, read;
    LONG sequence[2];
    wchar_t path[1024];
    char error[256];
    char stage[80];
    char adapter[256];
    BYTE input[maxBytes], slots[3][maxBytes];
};

struct Channel {
    HANDLE mapping = nullptr, request = nullptr, done = nullptr, process = nullptr;
    Frames* frames = nullptr;

    void open(const std::wstring& name, bool owner) {
        mapping = owner
            ? CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(Frames), name.c_str())
            : OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, name.c_str());
        if (!mapping || (owner && GetLastError() == ERROR_ALREADY_EXISTS))
            throw std::runtime_error("Cannot open video mapping");
        frames = static_cast<Frames*>(MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(Frames)));
        auto event = [&](std::wstring suffix) {
            auto key = name + suffix;
            return owner ? CreateEventW(nullptr, FALSE, FALSE, key.c_str())
                         : OpenEventW(SYNCHRONIZE | EVENT_MODIFY_STATE, FALSE, key.c_str());
        };
        request = event(L"-input");
        done = event(L"-done");
        if (!frames || !request || !done) throw std::runtime_error("Cannot open video channel");
    }

    ~Channel() {
        if (frames) UnmapViewOfFile(frames);
        for (HANDLE h : {mapping, request, done, process}) if (h) CloseHandle(h);
    }
};

struct Effect {
    const Size size;
    explicit Effect(Size s) : size(s) {}
    virtual ~Effect() = default;
    virtual bool process(void* src, void* dst, bool reset, UINT fps) = 0;
};

std::unique_ptr<Effect> createLsfg(const wchar_t*, Size);
std::unique_ptr<Effect> createXefg(const wchar_t*, Size, UINT, Frames*);
