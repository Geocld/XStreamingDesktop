# LSFG 4.0 on Linux and Windows x64

Both Vulkan workers build [LSFG4-VK a99dd2f](https://github.com/AreChen/LSFG4-VK/tree/a99dd2faa08751df7bf56b4657cbdeedb8dfc9ef) from a checksum-pinned archive. The GPL-3.0-only runtime and DXBC translator share the worker's Volk dispatch table. The 3.1 MIT revision is unchanged. See the [desktop import guide](../../wiki/lsfg/README.md) for Steam branches and filenames. The picker and Vulkan workers authenticate the model resources independently. Changes to unrelated PE data do not require a new build allowlist. No device-wide layer is required.

Run `node tests/lsfgFile.cjs` with optional local paths to the 4.0 and 3.1 Vulkan files to check packaging changes and corrupted payload rejection. Set `XSTREAMING_LSFG_DLL` to the file. Run `node tests/vulkan.cjs` on Linux with and without `XS_LSFG_PIPE=1`, or `node native/video/test.cjs vulkan` on Windows. In the Electron loopback below use `MODES=lsfg`, `LSFG_FACTOR=2`, `EXPECT_FACTOR=2` and `EXPECT_BACKEND=Vulkan`. For VA-API use the Linux direct route with FSR off. Compare the input, generated and drawn rates separately. The Electron canvas loopback does not exercise DMA-BUF.

The session uses FP16 weight dot products when supported. Set `XS_LSFG_FP32=1` for comparison. A single result bank is safe because the worker finishes each submission before reusing the images. Discontinuities re-seed bank zero without interpolating across the gap. Optional Android tiled preprocessing and edge protection are disabled.

# Windows video verification

Build on Windows x64 with Node 22.18, Python, Visual Studio C++ build tools and the Windows SDK. Run the commands from the repository root after installing dependencies. The native tests require a GPU and locally installed runtime files listed in the project README.

- `npm run build:video` builds the N-API bridge and both Windows workers. Install CMake and Git alongside the C++20 toolchain. The build uses Windows curl and tar to fetch SHA-256-pinned Vulkan-Headers and the same MIT lsfg-vk source as Linux. No Vulkan SDK is needed. Set `XSTREAMING_SKIP_VULKAN=1` for a Direct3D-only build. Use `npm run build -- --no-pack` to build the Electron preload and renderer as well.
- `node native/video/test.cjs vulkan` compares D3D11 2× and Vulkan 2×/3×/4× at 720p, 1080p and 1440p. It checks resets, motion, phase order and output counts, then reports the Vulkan adapter and warm request timings including shared-memory copies.
- `node tests/streamDimensions.cjs` runs the real player handshake against an in-memory channel. It checks that 1440p is requested once and that 1080p and HQ retain their existing requests.
- `node native/video/test.cjs lsfg` verifies midpoint positions and resets at 720p and 1080p.
- `node native/video/test.cjs xe` checks intermediate positions for the three CUDA multipliers. Use `node native/video/test.cjs intel` with `XSTREAMING_INTEL_XEFG_DIR` set to test Intel 2× separately.

## Choosing a Vulkan runtime

On Windows x64 and Linux, set `XSTREAMING_LSFG_DLL` to one local file per test.

| File | Requirements and behavior |
| --- | --- |
| 4.0 `Lossless.dll` | Default Steam branch, Vulkan 1.2+, memory model, robust buffer access, extended storage image formats and formatless storage image writes. |
| Classic 3.1 `Lossless.dll` | Original MIT backend, Vulkan 1.3 and robustness2 null descriptors. Windows Auto can retry with D3D11. This is also the file used by macOS Metal. |
| `lsfg-vk.dll` | `lsfg-vk` Steam branch. Vulkan 1.2+, extended storage image formats, at least 111 sampled images and 111 storage images per stage and descriptor set, and 226 resources per stage. |

The “Vulkan 2.0” overlay identifies `lsfg-vk.dll`, which uses the same LSFG 3.1 model as the classic DLL. The desktop implementation in `linux/vulkan_dll.cpp` uses the interface and pass ordering documented by [AreChen's Android implementation](https://github.com/AreChen/XStreaming/commit/6eeea79ca24c70651915f05cb8f2e94f76736841). The Vulkan workers use `model_resources.hpp` for both modern formats. `model.patch` applies the same reader to LSFG4-VK. The SHA-256 input consists of each byte length (uint32 little endian) followed by its RCDATA bytes, in order. For 4.0 these are IDs 401–432. For 3.1 Vulkan they are the named “0”, ID 1, IDs 3–26 and 51–74 (both precisions). An unsupported 4.0 payload fails even if it also carries classic shaders. Never package the DLL or exported shaders.

Windows keeps the selected path. If both files are found in the same Steam directory, automatic discovery prefers the classic file. Linux imports each file under its original name. Selecting the new file forces Vulkan even when a prior Windows setting selected D3D11. If the worker cannot start, the app keeps normal video. Select the classic file to switch back. No changes to Steam branches are required.

The 3.1 `lsfg-vk.dll` path stores two source frames on the GPU and extracts features once per input. It writes each intermediate directly to a separate result texture. The first frame and resets update history without interpolation. Linux shared-memory request 2 indicates a reset. The new optional `--framed` pipe mode uses the same request byte before the source pixels and preserves the original raw pipe mode for legacy clients. Direct VA-API playback supports 2×, 3× and 4× with the same 50 ms gap guard. Set `XS_LSFG_FP32=1` for an FP32 test.

For Windows, `node native/video/test.cjs vulkan` skips D3D11 performance tests for both Vulkan-only files and checks rejection by the D3D11 worker. For loopback, set `EXPECT_BACKEND` to `Vulkan 2.0` for `lsfg-vk.dll` or `Vulkan` for either `Lossless.dll`. For Linux run `node tests/vulkan.cjs` with each file and repeat with `XS_LSFG_PIPE=1`.

### Linux multi-frame pacing checks

On the VA-API direct path, LSFG 4.0 at 3× and 4× stages the remaining outputs in swapchain images. A dedicated compute queue is used when available so presentation and desktop compositing can progress during the next interpolation. The presenter prefers mailbox with software pacing and falls back to FIFO. Hardware without a second queue family keeps the original compute queue.

Check 1080p Remote Play in the actual Gamescope session after the stream has settled. With 30 FPS input compare LSFG 3.1 at 100% flow and LSFG 4.0 at both 75% and 100%. Switch 2× → 3× → 4× → 2× without reconnecting. Record input, output, display, changes in the cumulative drop count and frame intervals for each mode. Check X11 Present completion times for the video child window independently of the Vulkan submit counter. In particular, repeated 11/22/0 ms completion intervals at 3× mean frames are arriving in bursts even if the application reports 90 FPS. Confirm the active display refresh rate separately from the Xwayland mode. A 90 Hz panel cannot show 120 distinct frames per second.

## Electron loopback

The following PowerShell example sends a moving block at 30 FPS inside a 60 FPS WebRTC stream. It checks visible light and dark pixels, generated frames and changes to the position of the block on the output canvas. It does not contact Xbox.

```powershell
$env:MODES = 'intel2'
$env:HEIGHT = '1440'
$env:LOOPBACK = '1'
$env:MOTION = '1'
node node_modules/electron/cli.js native/video/smoke.cjs
```

Set `MODES` to a comma-separated list from `lsfg,intel2,xe2,xe4,xe6`. Set `PAUSE=1` to simulate a loading screen. The loopback uses H.264 if available. `VULKAN=1` changes Chromium rendering only.

For Windows LSFG, set `MODES=lsfg`, `LSFG_BACKEND=auto|vulkan|d3d11` and `LSFG_FACTOR=0|2|3|4`. Use `EXPECT_BACKEND=Vulkan` or `D3D11` together with `EXPECT_FACTOR` to assert the active backend. With 30 FPS input, `REFRESH_HZ=90` and automatic selection, expect Vulkan 3×. With the classic file, Auto retries an active worker once and switches to D3D11 2× if Vulkan initialization or repeated processing fails. Explicit Vulkan mode retains original playback on repeated failure.

The Windows Vulkan worker shares the Linux compute code. It uses the Windows shared-memory channel and retains intermediate frames that would be skipped by the display on the GPU. For example, 30 FPS at 4× on a 60 Hz screen generates three intermediates but only reads back the midpoint. This is not a zero-copy path. The display counter measures canvas draws.

## Automatic cadence

Run `node tests/cadence.cjs` for the detector tests. Set `AUTO=1` in the loopback to detect 30 or 60 FPS from asynchronous luma samples (20,736 bytes per decoded frame). Use `CHANGE=1` with automatic detection to check 30 → 60 → 30, or use `SOURCE=60` alone with automatic detection for a constant 60 FPS source. Static scenes hold the last estimate. Before the first estimate the sampler runs at 30 FPS.

Set `FSR=1` to include FSR in all modes. To compare against a previous build, set `BASELINE` to the path of its extracted preload.js and select a mode supported by that build. The motion test estimates frame age from block position at canvas capture. The result includes local encoding, transport, decoding and capture time. It cannot measure controller latency or physical display refresh.

Set `DURATION=15100` for a longer sample. The smoke test reports playback averages over roughly one-second intervals, the lowest interval draw rate, and WebRTC encoder/decoder statistics. It freezes these metrics before the optional two-second `MOTION=1` capture. Capture adds GPU work and reports its own `motionStats.captureRates`. The motion check reads the luma plane directly when available.

For troubleshooting, set `XS_PROFILE=1` before launching Electron. The preload logs per-interval P50/P95 milliseconds for cadence/texture submission, RGBA readback, the worker round trip, canvas draw submission and the interval between draws. Submission timings measure renderer wall time and do not measure GPU execution. The last three values are accepted, produced and drawn frame counts for that interval.

The XeFG integration uses video frames, flat depth and zero game motion vectors. Motion quality depends on the runtime and scene. A successful local loopback does not establish which codecs a remote Xbox will send.

## Apple Silicon (macOS 15+)

Use Xcode 16 or later, Swift 6 and a Node distribution with headers under `include/node`. The macOS prebuild fetches a pinned MIT-licensed [lsfg-metal](https://github.com/MaximKotliar/lsfg-metal/tree/80499f96bf27e9a34e0a29ae20217a4e14c6178d) revision and compiles the arm64 bridge and conversion tools. The Universal app loads them only in a native arm64 process. Windows and Linux do not run this step. For development, run `npm run build:metal` before starting Nextron.

1. The build links [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross/tree/f11ba9f0b21ba8fc15153d50a2a1ae31ab1cf8f7) into the importer. Select **Import and enable** and choose your own Lossless.dll. The importer compiles only the required FP16 shaders with the system Metal API. A private copy in the app's user data folder allows automatic recovery if the cache in `~/Library/Caches/lsfg-metal/<hash>` is cleared. Do not distribute either file.
2. Run `yarn build --mac --publish never`. Confirm the DMG contains the arm64 helpers under `Contents/Resources/video/build/metal`, but no DLL or translated shader library.
3. Set `XSTREAMING_LSFG_DLL` to your own file and run `node tests/metal.cjs` to test import, replacement and the ordering of all intermediate frames at 2×, 3× and 4×. Run `node tests/metalFrames.cjs` to test automatic selection without a GPU. After import, run the H.264 loopback with the same DLL. Check the decoded height as well as the detected rate and the motion steps.

```sh
XSTREAMING_LSFG_DLL="/path/to/Lossless.dll" HEIGHT=1440 LOOPBACK=1 AUTO=1 MOTION=1 \
  node node_modules/electron/cli.js native/video/smoke.cjs
```

Use `FSR=0` to test without upscaling. Set `METAL_FACTOR=4 EXPECT_FACTOR=4` to check manual 4×, or `REFRESH_HZ=90 EXPECT_FACTOR=3` to simulate automatic selection on a 90 Hz screen with 30 FPS input. This changes the test input only. Physical refresh still limits presentation.

The macOS adapter waits for Metal to finish each frame in the renderer. GPU readback and processing time can affect responsiveness. Test in-game on the target Mac.

## Linux Vulkan worker (experimental)

Install a C++20 compiler, CMake, Make, curl, patch and Vulkan development headers (Debian/Ubuntu: `build-essential cmake curl patch libvulkan-dev`). Run `npm run build:vulkan` before development. The Linux prebuild also runs it for AppImage and deb. A build without the binary hides the new controls.

The source archive is pinned by commit and SHA-256 to [ff1a0f7](https://github.com/PancakeTAS/lsfg-vk/tree/ff1a0f72a7d6d08b84d58b7b4dc5f05c9f904f98). Only the MIT framegen 3.1 core, DLL resource reader and volk are used. The patch replaces external swapchain images with local transfer images, exposes staging memory and fixes handle cleanup in per-frame allocations. The worker performs Vulkan compute and returns the intermediate frames in order. The original frame stays in the preload. No system-wide layer is installed.

Linux shares a private, immediately unlinked `/dev/shm` file with the worker on fd 3. One request byte starts processing and the response byte gives the number of completed images. The worker reuses the input area for the results. This still copies pixels between the preload, tmpfs and Vulkan staging memory. If tmpfs is unavailable or too small, the preload uses the original stdin/stdout pixel transport. Use `XS_LSFG_PIPE=1` to test that path.

On a GPU with limited compute throughput, try `XS_LSFG_FLOW=75` or `XS_LSFG_FLOW=50` to reduce the width and height of the motion estimation grid. The default is full scale except for the AMD handheld case below. Source and generated frames keep their original dimensions. Check moving edges for artifacts before choosing a lower setting. The fixed 30 FPS Linux sampler uses media time and allows up to one previous set of phases to remain queued when a new set arrives.

- Run `node tests/vulkan.cjs` on Node 22.18+ to check worker failure handling. Set `XSTREAMING_LSFG_DLL` to either supported DLL to also test import rollback, motion at 2×/3×/4× and reset. Never commit or upload the DLL or extracted shaders.
- For headless correctness tests only, set `XS_TEST_SOFTWARE_VK=1` to allow Mesa lavapipe. Software rendering cannot verify real-time throughput. Normal builds reject CPU devices.
- On a Vulkan 1.3 GPU, after building the preload, run `HEIGHT=720 LOOPBACK=1 AUTO=1 MOTION=1 LSFG_FACTOR=2 EXPECT_FACTOR=2 node node_modules/electron/cli.js native/video/smoke.cjs` with the same DLL environment variable. Repeat with 3 and 4 and check actual display rate separately from output rate.

### Flatpak

From a Linux checkout with Git, GNU tar, Flatpak, flatpak-builder, elfutils, flatpak-node-generator and a user Flathub remote, run:

```sh
bash flatpak/build_bundle_manually.sh
flatpak install --user ./dist/flatpak/XStreamingDesktop.flatpak
flatpak run io.github.Geocld.XStreamingDesktop
```

The script stages tracked files and their current edits. To reuse a generated dependency manifest matching `yarn.lock`, set `YARN_SOURCES` to its path. The builder fetches sources before the offline build. The manifest pins the MIT lsfg-vk archive and requires both the regular Vulkan worker and the DMA-BUF presenter, plus their license files. When updating the separate Flathub manifest, keep its release tag and commit source, update them to a release containing this code and carry over the archive source and build commands.

Import your own `Lossless.dll` with the app's file picker. No host Steam directory access is required. Check the decoder **inside** the installed sandbox:

```sh
flatpak run --command=sh io.github.Geocld.XStreamingDesktop -c \
  'gst-inspect-1.0 h264parse >/dev/null && gst-inspect-1.0 vah264dec >/dev/null'
```

This checks plugin availability only. Confirm actual presentation with the overlay described below. To compare against Chromium decoding, launch once with `flatpak run --env=XS_DMABUF=0 io.github.Geocld.XStreamingDesktop`.

In Steam Gaming Mode, launch the Steam shortcut and open the performance panel while direct playback is active. Repeatedly open and close the right drawer, then reconnect. Check the final Gamescope output as well as the X11 window. The presenter disables the Gamescope WSI layer only for its child process so X11 can composite the cutouts over live video. The HUD should continue reporting VA-API during this test.

### Automatic VA-API and DMA-BUF presentation

Linux release builds include the VA presenter alongside the normal worker. Local builds detect glslangValidator, pkg-config and development packages for GStreamer VA 1.24+, GStreamer app and video, libva, libdrm, XCB and XCB Shape. When dependencies are missing, only the normal worker is built. Set `XS_DMABUF=ON` at build time to require the presenter or `XS_DMABUF=OFF` to omit it. At runtime check that `gst-inspect-1.0 vah264dec` and `gst-inspect-1.0 h264parse` work on the target.

Importing the DLL preserves the source FPS setting. With LSFG enabled, the app automatically tries native VA-API decoding for H.264 under X11 or XWayland with the default aspect ratio, automatic or fixed 30/60 FPS input, Auto or a fixed multiplier (2×, 3× or 4×), FSR off and forced software decoding off. Auto tries direct 2× even on high-refresh displays. If the probe fails, Chromium resumes decoding and Auto selects the multiplier from the refresh rate. At 30 FPS, manual 3× and 4× request 90 and 120 presentations per second. The GPU, compositor and display can each limit the result. Set `XS_DMABUF=0` at launch to opt out.

During LSFG playback the right-hand menu can change the model and source FPS for the current connection. Linux also offers Auto, 75% and 100% optical flow resolution. Import each model once. Linux keeps 4.0 in a separate folder so its Lossless.dll can coexist with 3.1. Switching restarts the effect and requests a keyframe on the existing connection.

Auto analyzes adjacent decoded pictures on the GPU before selecting a phase. A 128×80 luma grid stays in a Vulkan storage buffer. Only the summed change is read by the CPU. It starts at 30 FPS, retains the previous decision during static scenes and resets history when switching cadence. At 60 FPS with the modern kernels, a queued newer sample takes priority over late interpolation. The skipped counter records these advances without synthesis. A requested 2× therefore need not reach 120 FPS.

For 4.0 at 2×, the direct presenter stages the original into a swapchain slot before the next conversion and presents it on schedule while the next compute submission runs. The wait for the next sample ends at the presentation deadline. On integrated AMD GPUs with a 2560×1440 stream and a viewport up to 1920 pixels wide at initialization, it selects a 1920×1080 optical flow grid. Decoding and synthesis stay at 2560×1440. The HUD shows the reduced percentage. Set `XS_LSFG_FLOW=100` for full flow or `XS_LSFG_FLOW=75` to force the smaller grid. For local diagnostics only, `XS_DMABUF_STATS=1` duplicates the JSON counters in an anonymous temporary file held open by the worker until exit.

The hardware must support VA NV12 export as separate DRM PRIME layers and Vulkan import with the same format modifier, foreign queue ownership and XCB presentation. This path has been tested on a single AMD GPU. Native Wayland and multi-GPU selection are unsupported.

The native probe receives the complete stream from the first keyframe. Chromium also receives each keyframe to maintain WebRTC decode feedback, but skips the intervening delta frames. On the Ally, withholding all frames caused recurring H.264 reference gaps during camera pans. Forwarding just the first keyframe and then starving Chromium could stall reception. The app reports the native path as active only after the worker presents a real interpolated frame and an original frame. Audio and data channels stay connected. The VA decoder exports its surfaces directly to Vulkan. The compute shader converts NV12 into the LSFG input image and the presenter blits generated and original frames to an input-transparent child window. Decoded pixels never travel through a CPU buffer on this path. Compressed packets still cross the preload and process boundary. GPU conversion and presentation still write images.

Check for `VA-API · Vulkan` followed by the optional DLL version and the active multiplier in the overlay. The stream rate comes from VA output and dropped frames count samples lost from the bounded queue, including unselected duplicates in Auto. If a sampled frame is lost, timestamps fail to advance, or the interval exceeds 50 ms at 30 FPS or 25 ms at 60 FPS, the presenter displays only the latest original and restarts its display clock. The GPU still advances LSFG history. The `gaps` count records these skipped intermediate frames. Decode time is unavailable. Display counts successful Vulkan presentation requests and cannot measure physical scanout. Chromium decoded-frame counters should increase only at the keyframe rate during native playback. The performance panel is rasterized in the preload when its text or size changes. Vulkan blends just that rectangle into each output after interpolation. An opaque panel is used for letterboxed output or when blending is unavailable. Notifications have a separate clickable area outside the drawer. The right-hand menu uses a cut-out so video continues updating behind the controls. Other modal dialogs temporarily hide the child window.

Stop just the `lsfg-dmabuf` child to test recovery. After confirmed presentation, the app tries one restart from a fresh keyframe on the same connection. If the initial probe fails or the replacement exits, Chromium resumes full decoding at a keyframe and requests one if needed. A short blank interval is possible during startup or recovery. The normal Vulkan worker handles interpolation if available. With no compatible Vulkan device the original stream keeps playing.

For stalls, inspect the `direct` object in the performance marker's `data-rates` JSON. Each report spans roughly one second. Compare the longest compressed delivery, worker input and VA output intervals (`arrivalMax`, `pipeGap`, `vaGap`) with the longest sink wait, window update, conversion, generation and presentation calls (`waitMax`, `resizeMax`, `convertMax`, `workMax`, `presentMax`). All are in milliseconds. These maxima can belong to different frames. The `late` count covers presentation intervals above 25 ms.

Run `node tests/videoPlatforms.cjs` after building the preload to check platform gating with simulated platform values and stub native addons. Run `node tests/metalFrames.cjs` for multiplier and phase selection. The macOS integration suite in `tests/metal.cjs` requires Apple Silicon and the real Metal runtime.
