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

Set `MODES` to a comma-separated list from `lsfg,intel2,xe2,xe4,xe6`. Set `PAUSE=1` to simulate a loading screen. Set `CODEC=H265` to test HEVC with a capable sender and receiver. The default loopback uses H.264 if available. Set `VULKAN=1` to test the Vulkan path. Renderer codec capabilities can differ between backends.

The XeFG integration uses video frames, flat depth and zero game motion vectors. Motion quality depends on the runtime and scene. A successful local loopback does not establish which codecs a remote Xbox will send.
