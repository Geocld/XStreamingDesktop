# Windows video verification

Build on Windows x64 with Node 22.18, Python, Visual Studio C++ build tools and the Windows SDK. Run the commands from the repository root after installing dependencies. The native tests require a GPU and locally installed runtime files listed in the project README.

- `npm run build:video` builds the N-API bridge and its separate worker. Use `npm run build -- --no-pack` to build the Electron preload and renderer as well.
- `node tests/streamDimensions.cjs` runs the real player handshake against an in-memory channel. It checks that 1440p is requested once and that 1080p and HQ retain their existing requests.
- `node native/video/test.cjs lsfg` verifies midpoint positions and resets at 720p and 1080p.
- `node native/video/test.cjs xe` checks intermediate positions for the three CUDA multipliers. Use `node native/video/test.cjs intel` with `XSTREAMING_INTEL_XEFG_DIR` set to test Intel 2× separately.

## Electron loopback

The following PowerShell example sends a moving block at 30 FPS inside a 60 FPS WebRTC stream. It checks visible light and dark pixels, generated frames and changes to the position of the block on the output canvas. It does not contact Xbox.

```powershell
$env:MODES = 'intel2'
$env:HEIGHT = '1440'
$env:LOOPBACK = '1'
$env:MOTION = '1'
node node_modules/electron/cli.js native/video/smoke.cjs
```

Set `MODES` to a comma-separated list from `lsfg,intel2,xe2,xe4,xe6`. Set `PAUSE=1` to simulate a loading screen. The loopback uses H.264 if available. Set `VULKAN=1` to test the Vulkan path.

## Automatic cadence

Run `node tests/cadence.cjs` for the detector tests. Set `AUTO=1` in the loopback to detect 30 or 60 FPS from asynchronous luma samples (20,736 bytes per decoded frame). Use `CHANGE=1` with automatic detection to check 30 → 60 → 30, or use `SOURCE=60` alone with automatic detection for a constant 60 FPS source. Static scenes hold the last estimate. Before the first estimate the sampler runs at 30 FPS.

Set `FSR=1` to include FSR in all modes. To compare against a previous build, set `BASELINE` to the path of its extracted preload.js and select a mode supported by that build. The motion test estimates frame age from block position at canvas capture. The result includes local encoding, transport, decoding and capture time. It cannot measure controller latency or physical display refresh.

The XeFG integration uses video frames, flat depth and zero game motion vectors. Motion quality depends on the runtime and scene. A successful local loopback does not establish which codecs a remote Xbox will send.
