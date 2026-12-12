#include "effects.h"
#include <cstdio>

int wmain(int argc, wchar_t** argv) {
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    if (argc != 3) return 1;
    Channel channel;
    try {
        channel.open(argv[1], false);
        channel.process = OpenProcess(SYNCHRONIZE, FALSE, wcstoul(argv[2], nullptr, 10));
        if (!channel.process) return 2;
        HANDLE handles[] = {channel.process, channel.request};
        auto& frames = *channel.frames;
        std::unique_ptr<Effect> effect;
        for (;;) {
            // The Intel swap chain owns a hidden window on this thread.
            const DWORD event = MsgWaitForMultipleObjects(2, handles, FALSE, INFINITE, QS_ALLINPUT);
            if (event == WAIT_OBJECT_0 + 2) {
                MSG msg;
                while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
                    if (msg.message == WM_QUIT) return 0;
                    DispatchMessageW(&msg);
                }
                continue;
            }
            if (event != WAIT_OBJECT_0 + 1) break;
            if (frames.stop) break;
            if (!effect) {
                if (frames.size.w < 128 || frames.size.h < 128 ||
                    frames.size.w > 2560 || frames.size.h > 1440) return 3;
                effect = frames.factor
                    ? createXefg(frames.path, frames.size, frames.factor, &frames)
                    : createLsfg(frames.path, frames.size);
            }
            frames.valid = effect->process(frames.input, frames.slots[0], frames.reset, frames.fps);
            if (!frames.factor) {
                // One accepted original plus one successfully read back midpoint.
                InterlockedExchangeAdd(&frames.produced, frames.valid ? 2 : 1);
            }
            SetEvent(channel.done);
        }
    } catch (const std::exception& e) {
        if (channel.frames && channel.done) {
            snprintf(channel.frames->error, sizeof(channel.frames->error), "%s", e.what());
            SetEvent(channel.done);
        }
        return 4;
    }
    return 0;
}
