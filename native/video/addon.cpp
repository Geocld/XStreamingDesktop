#include <node_api.h>
#include <string>
#include "effects.h"

extern "C" IMAGE_DOS_HEADER __ImageBase;

namespace {
struct Worker : Channel {
    UINT completed = 0;
    Worker(const wchar_t* runtime, Size size, UINT factor, UINT fps, bool intel, UINT vulkanOutputs, UINT readbackMask) {
        GUID guid{};
        wchar_t uuid[40], dll[MAX_PATH];
        if (FAILED(CoCreateGuid(&guid)) || !StringFromGUID2(guid, uuid, 40))
            throw std::runtime_error("Cannot name video channel");
        std::wstring name = std::wstring(L"Local\\Video-") + uuid;
        open(name, true);
        frames->size = size;
        frames->factor = factor;
        frames->fps = fps;
        frames->intel = intel;
        frames->vulkanOutputs = vulkanOutputs;
        frames->readbackMask = readbackMask;
        wcscpy_s(frames->path, runtime);

        DWORD length = GetModuleFileNameW(reinterpret_cast<HMODULE>(&__ImageBase), dll, MAX_PATH);
        if (!length || length >= MAX_PATH) throw std::runtime_error("Invalid addon path");
        std::wstring exe(dll);
        exe.resize(exe.find_last_of(L'\\') + 1);
        exe += vulkanOutputs ? L"lsfg-worker.exe" : L"video-worker.exe";
        std::wstring command = L"\"" + exe + L"\" " + name + L" " + std::to_wstring(GetCurrentProcessId());
        STARTUPINFOW startup{sizeof(startup)};
        PROCESS_INFORMATION pi{};
        if (!CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                            nullptr, nullptr, &startup, &pi))
            throw std::runtime_error("Cannot start video worker");
        CloseHandle(pi.hThread);
        process = pi.hProcess;
    }

    ~Worker() {
        InterlockedExchange(&frames->stop, 1);
        SetEvent(request);
    }

    bool run(void* input, void** output, bool reset) {
        memcpy(frames->input, input, frames->size.bytes());
        frames->reset = reset;
        SetEvent(request);
        HANDLE handles[] = {done, process};
        auto result = WaitForMultipleObjects(2, handles, FALSE, 12000);
        if (result == WAIT_TIMEOUT) {
            TerminateProcess(process, ERROR_TIMEOUT);
            throw std::runtime_error("Video worker timeout");
        }
        if (result != WAIT_OBJECT_0) {
            DWORD code = 0;
            GetExitCodeProcess(process, &code);
            throw std::runtime_error("Video worker exited " + std::to_string(code) + " at " + frames->stage);
        }
        if (*frames->error) throw std::runtime_error(frames->error);
        if (!frames->factor && frames->valid) {
            for (UINT i = 0; i < (frames->vulkanOutputs ? frames->vulkanOutputs : 1); ++i)
                if (output[i]) memcpy(output[i], frames->slots[i], frames->size.bytes());
        }
        return frames->valid;
    }
};

struct Session {
    std::shared_ptr<Worker> worker;
    unsigned generation = 0;
    bool busy = false;
};

struct Job {
    bool intel = false;
    UINT factor = 0, fps = 30, vulkanOutputs = 0, readbackMask = 0;
    bool valid = false;
    Session* owner;
    unsigned generation;
    std::shared_ptr<Worker> worker;
    std::u16string path;
    Size size;
    bool reset;
    std::string error;
    void *input, *output[3]{};
    napi_ref src, dst[3]{};
    napi_deferred promise;
    napi_async_work work;
};

void execute(napi_env, void* data) {
    auto& job = *static_cast<Job*>(data);
    try {
        if (!job.worker) {
            job.worker = std::make_shared<Worker>(reinterpret_cast<const wchar_t*>(job.path.c_str()),
                                                  job.size, job.factor, job.fps, job.intel,
                                                  job.vulkanOutputs, job.readbackMask);
            job.reset = true;
        }
        job.valid = job.worker->run(job.input, job.output, job.reset);
    } catch (const std::exception& e) {
        job.error = e.what();
    }
}

void complete(napi_env env, napi_status status, void* data) {
    std::unique_ptr<Job> job(static_cast<Job*>(data));
    auto& session = *job->owner;
    if (session.generation == job->generation) {
        session.busy = false;
        session.worker = std::move(job->worker);
        // Publish synchronous LSFG counts with the resolved frame so the
        // renderer cannot count a pending GPU result in the previous interval.
        if (session.worker && !job->factor)
            session.worker->completed = InterlockedCompareExchange(&session.worker->frames->produced, 0, 0);
    }
    napi_delete_reference(env, job->src);
    for (auto ref : job->dst) if (ref) napi_delete_reference(env, ref);
    napi_delete_async_work(env, job->work);
    napi_value result;
    if (status == napi_ok && job->error.empty()) {
        napi_get_boolean(env, job->valid, &result);
        napi_resolve_deferred(env, job->promise, result);
    } else {
        napi_create_string_utf8(env, job->error.c_str(), NAPI_AUTO_LENGTH, &result);
        napi_reject_deferred(env, job->promise, result);
    }
}

napi_value processFrame(napi_env env, napi_callback_info info) {
    size_t argc = 9, inSize, outSize, length;
    napi_value args[9], result, name;
    void* data;
    napi_get_cb_info(env, info, &argc, args, nullptr, &data);
    auto& session = *static_cast<Session*>(data);
    if (!argc) {
        ++session.generation;
        session.busy = false;
        session.worker.reset();
        napi_get_undefined(env, &result);
        return result;
    }
    if (argc == 1) {
        void* dst;
        UINT count = 0;
        if (session.worker) {
            auto& f = *session.worker->frames;
            const LONG read = f.read;
            if (f.factor && read != InterlockedCompareExchange(&f.written, 0, 0) &&
                napi_get_arraybuffer_info(env, args[0], &dst, &outSize) == napi_ok &&
                dst && outSize == f.size.bytes()) {
                memcpy(dst, f.slots[read % 2], outSize);
                count = f.sequence[read % 2];
                InterlockedIncrement(&f.read);
            }
        }
        napi_create_uint32(env, count, &result);
        return result;
    }
    auto job = std::make_unique<Job>();
    if (session.busy || (argc != 8 && argc != 9) ||
        (argc == 9 && napi_get_value_bool(env, args[8], &job->intel) != napi_ok) ||
        napi_get_value_uint32(env, args[7], &job->fps) != napi_ok || (job->fps != 30 && job->fps != 60) ||
        napi_get_value_uint32(env, args[6], &job->factor) != napi_ok ||
        (job->intel && job->factor != 2) ||
        (job->factor != 0 && job->factor != 2 && job->factor != 4 && job->factor != 6) ||
        napi_get_value_string_utf16(env, args[0], nullptr, 0, &length) != napi_ok || !length || length >= 1024 ||
        napi_get_value_uint32(env, args[1], &job->size.w) != napi_ok ||
        napi_get_value_uint32(env, args[2], &job->size.h) != napi_ok ||
        job->size.w < 128 || job->size.w > 2560 || job->size.h < 128 || job->size.h > 1440 ||
        napi_get_arraybuffer_info(env, args[3], &job->input, &inSize) != napi_ok ||
        !job->input || inSize != job->size.bytes() ||
        napi_get_value_bool(env, args[5], &job->reset) != napi_ok) {
        napi_throw_type_error(env, nullptr, "Invalid or overlapping video frame");
        return nullptr;
    }
    // An array requests one to three ordered Vulkan phases. Keep the single
    // ArrayBuffer ABI for D3D11 and the asynchronous XeFG ring.
    bool array = false;
    napi_value targets[3] = {args[4]};
    if (napi_is_array(env, args[4], &array) != napi_ok ||
        (array && (job->factor || napi_get_array_length(env, args[4], &job->vulkanOutputs) != napi_ok ||
                   !job->vulkanOutputs || job->vulkanOutputs > 3))) {
        napi_throw_type_error(env, nullptr, "Invalid Vulkan outputs");
        return nullptr;
    }
    for (UINT i = 0; i < (array ? job->vulkanOutputs : 1); ++i) {
        if (array) {
            napi_valuetype type;
            if (napi_get_element(env, args[4], i, &targets[i]) != napi_ok ||
                napi_typeof(env, targets[i], &type) != napi_ok) return nullptr;
            // null keeps this phase on the GPU when the display cannot use it.
            if (type == napi_null) continue;
            job->readbackMask |= 1u << i;
        }
        if (napi_get_arraybuffer_info(env, targets[i], &job->output[i], &outSize) != napi_ok ||
            !job->output[i] || outSize != inSize) {
            napi_throw_type_error(env, nullptr, "Invalid output buffer");
            return nullptr;
        }
    }
    job->path.resize(length);
    napi_get_value_string_utf16(env, args[0], job->path.data(), length + 1, &length);
    job->owner = &session;
    if (session.worker) {
        const auto& f = *session.worker->frames;
        if (f.size.w != job->size.w || f.size.h != job->size.h ||
            f.factor != job->factor || (!array && f.fps != job->fps) ||
            f.vulkanOutputs != job->vulkanOutputs || f.readbackMask != job->readbackMask ||
            (f.intel != FALSE) != job->intel ||
            job->path != reinterpret_cast<const char16_t*>(f.path)) session.worker.reset();
    }
    job->generation = session.generation;
    napi_create_string_utf8(env, "VideoEffects", NAPI_AUTO_LENGTH, &name);
    if (napi_create_async_work(env, nullptr, name, execute, complete, job.get(), &job->work) != napi_ok) {
        napi_throw_error(env, nullptr, "Cannot create video task");
        return nullptr;
    }
    napi_create_reference(env, args[3], 1, &job->src);
    for (UINT i = 0; i < (array ? job->vulkanOutputs : 1); ++i)
        if (job->output[i]) napi_create_reference(env, targets[i], 1, &job->dst[i]);
    napi_create_promise(env, &job->promise, &result);
    session.busy = true;
    job->worker = session.worker;
    auto task = job.release();
    if (napi_queue_async_work(env, task->work) != napi_ok)
        complete(env, napi_cancelled, task);
    return result;
}
napi_value adapter(napi_env env, napi_callback_info info) {
    void* data;
    napi_value result;
    napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &data);
    const auto& worker = static_cast<Session*>(data)->worker;
    napi_create_string_utf8(env, worker ? worker->frames->adapter : "", NAPI_AUTO_LENGTH, &result);
    return result;
}
napi_value produced(napi_env env, napi_callback_info info) {
    void* data;
    napi_value result;
    napi_get_cb_info(env, info, nullptr, nullptr, nullptr, &data);
    const auto& worker = static_cast<Session*>(data)->worker;
    UINT count = 0;
    if (worker) count = worker->frames->factor
        ? InterlockedCompareExchange(&worker->frames->produced, 0, 0) : worker->completed;
    napi_create_uint32(env, count, &result);
    return result;
}
} // namespace

NAPI_MODULE_INIT() {
    auto session = new Session;
    napi_add_env_cleanup_hook(env, [](void* p) { delete static_cast<Session*>(p); }, session);
    napi_value fn;
    napi_create_function(env, "processFrame", NAPI_AUTO_LENGTH, processFrame, session, &fn);
    napi_value counter;
    napi_create_function(env, "produced", NAPI_AUTO_LENGTH, produced, session, &counter);
    napi_set_named_property(env, fn, "produced", counter);
    napi_create_function(env, "adapter", NAPI_AUTO_LENGTH, adapter, session, &counter);
    napi_set_named_property(env, fn, "adapter", counter);
    return fn;
}
