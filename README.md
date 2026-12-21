<p align="center">
  <a href="https://github.com/Geocld/XStreaming">
    <img src="https://raw.githubusercontent.com/Geocld/XStreaming/main/images/logo.png" width="546">
  </a>
</p>

<p align="center">
  Open-source Xbox Remote Client.
</p>

**English** | [中文](./README.zh_CN.md)

## Intro

XStreaming is an open-source mobile client for xCloud and Xbox home streaming, great inspired by [Greenlight](https://github.com/unknownskl/greenlight).

> DISCLAIMER: XStreaming is not affiliated with Microsoft, Xbox. All rights and trademarks are property of their respective owners.

## Android

If you are looking for an Android Xbox streaming application, you can use [XStreaming](https://github.com/Geocld/XStreaming).

## Features

- Cross platform, support Windows/macOS/Linux
- Stream video and audio from Xbox One and Xbox Series X|S
- Support for 1080P resolution
- AMD FidelityFX super resolution v1 [FSR 1]
- LSFG-based frame generation, enabling a 30fps -> 60fps and 60fps -> 120fps
- Support for OTG/bluetooth gamepad controls
- Support gamepad vibration
- Supports rumble on xCloud without any proxy in some regions.
- IPv6
- Trigger rumble

<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/console.jpg" /> 
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/xcloud.jpg" />
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/xcloud2.jpg" />
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/settings.jpg" />

## Apple Silicon frame generation

On Apple Silicon with macOS 15 or later, open **Settings → Video enhancements → Import and enable**. Select `Lossless.dll` from your Steam copy of Lossless Scaling. XStreaming saves a private copy on this Mac, prepares the shaders and enables LSFG with automatic game FPS and multiplier selection. No Xcode, Homebrew or additional downloads are needed to import it.

Auto uses the display refresh rate at stream startup and the current game FPS. For a 30 FPS game it selects 2× at 60 Hz, 3× at 90 Hz and 4× at 120 Hz or above. You can also pick 2×, 3× or 4× manually. Higher multipliers increase GPU load. The display may show fewer frames than the engine generates.

The app includes [lsfg-metal](https://github.com/MaximKotliar/lsfg-metal) and [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross). The DLL and its shaders stay on your Mac.

See [build and test instructions](native/video/README.md). Intel Macs keep the original playback and FSR options.

## Vulkan DLL selection on Windows x64 and Linux

For **LSFG 4.0**, select `steamapps/common/Lossless Scaling/Lossless.dll` from your Steam installation (verified build **27515791**). The bundled [LSFG4-VK](https://github.com/AreChen/LSFG4-VK) runtime checks the file by SHA-256 and uses Vulkan 1.2+ with robust buffer access, the Vulkan memory model and storage image support. No DLL or model resources are bundled. Reconnect and check for **LSFG 4.0** in the performance panel. Reimport after replacing a Linux copy. macOS Metal continues to require the classic 3.1 DLL.

For **LSFG 3.1**, select your classic `Lossless.dll` or `lsfg-vk.dll` from Steam build 24979361. The latter requires Vulkan 1.2 or later, extended storage image formats and sufficient image descriptors. It always uses Vulkan, even if a previous setting selected Direct3D. If initialization fails, playback continues without generation. You can switch back by selecting the classic file. Reconnect after changing files.

## Linux (experimental)

The Linux AppImage and deb builds include a standalone Vulkan worker based on the [MIT version of lsfg-vk](https://github.com/PancakeTAS/lsfg-vk/tree/ff1a0f72a7d6d08b84d58b7b4dc5f05c9f904f98/framegen). Select **Video enhancements → Import and enable** and choose a supported DLL. A private copy stays on your machine. No system Vulkan layer or Electron Vulkan switch is needed. The classic file requires a Vulkan 1.3 GPU with robustness2 null descriptors and a working driver. Auto, 2×, 3× and 4× are available. Frame transfers can limit performance at high resolutions. The Flatpak build in this repository also includes the Vulkan workers.

## Windows video effects

Open **Settings → Video enhancements** to select a frame generator and the game's original frame rate. Frame generation defaults to off. Auto estimates 30 or 60 FPS from motion and holds the last estimate during still scenes. If a 30 FPS game arrives in a 60 FPS stream, you can select 30 FPS manually. FSR upscaling and sharpness are independent of frame generation. Sharpness is shared with the in-game menu.

Expand **Frame generation runtimes** to see detected files and locations. Choose a file for Lossless Scaling or a folder containing both DLLs for Intel or CUDA. The picker checks XeFG hashes before saving. Restore auto-detection to remove an override. Reconnect to apply changes.

- **LSFG 4.0 / 3.1** uses the selected Steam DLL or the file specified by `XSTREAMING_LSFG_DLL`. With the classic file, Auto tries Vulkan 1.3 with robustness2 null descriptors and falls back to Direct3D 11 (2×). Vulkan supports 2×, 3×, 4× and automatic selection based on the game rate and display refresh. The Electron Vulkan switch is independent.
- **Intel XeFG 2×** uses the original Intel `libxess_fg.dll` 1.3.1.78 and `libxell.dll` 1.3.2.10 with a compatible Direct3D 12 GPU. Set `XSTREAMING_INTEL_XEFG_DIR` to the folder containing the pair. The player also checks `%APPDATA%\xstreaming\video-runtimes\xefg` and the Win64 folder of ARC Raiders in Steam libraries. Only the tested binary pair is accepted.
- **CUDA XeMFG 2×, 4× and 6×** require an NVIDIA GPU, Direct3D 12 and the [OpenPlayer CUDA runtime pair](https://github.com/AreChen/OpenPlayer/blob/main/docs/plugins/native-sdk.md#cuda-xemfg-frame-generation-on-windows-x64) in `%APPDATA%\dev.openplayer.app\storage\video-runtimes\xefg`. Override the folder with `XSTREAMING_XEFG_DIR`.

Windows x64 packages include the original Intel pair from [XeSS 3.0.2](https://github.com/intel/xess/tree/v3.0.2), its [license](https://github.com/intel/xess/blob/v3.0.2/LICENSE.txt) and third-party notices under `resources/video/build/intel`. The packaging hook downloads and verifies the four files. Offline builders can prepopulate `native/video/build/intel` with these files after compiling the worker. FSR shaders are included. Supply your own CUDA or Lossless Scaling files for those modes.

A dedicated `lsfg-worker.exe` (Vulkan) or `video-worker.exe` (Direct3D) runs the selected engine. Generation resumes when video returns after a loading screen. The player retries a stalled or crashed worker, keeps the original video visible on repeated failures and records diagnostics in `video-errors.log` in the application data directory.

The overlay reports the incoming WebRTC frame rate, sampled input, completed output including originals, and canvas draws per second. A 60 FPS stream carrying a 30 FPS game can show roughly 30 → 120 → 60 at 4× on a 60 Hz display. Sampling follows your setting and cannot measure the game's internal render rate. Canvas draws are an application measurement. Display hardware and the compositor can drop additional frames. Interpolation can add latency and motion artifacts.

SDR inputs up to 2560 × 1440 are supported. The experimental 1440p setting requests a higher resolution from Xbox. For Remote Play on Series X|S, select 1440p or 4K UHD in the console's TV & display options and reconnect. The overlay shows the request separately from the received resolution and negotiated codec. The console or cloud service may supply a lower resolution.

For local Windows x64 development, install the Visual Studio C++ build tools, Windows SDK and Python, then run `npm run build:video` before starting the development server. Windows production builds run this automatically. See [video tests](native/video/README.md).

## Steam Deck

### Installing from Flathub
`XStreaming` is now available on Flathub. You can directly search for XStreaming in the application store (Discover) in desktop mode on your Steam Deck to install and receive future updates.

[![Build/release](https://flathub.org/assets/badges/flathub-badge-en.svg)](https://flathub.org/apps/io.github.Geocld.XStreamingDesktop)

### Manual Installation
For manual installation, please refer to the [XStreaming Steam Deck Guide](./wiki/steam-deck/README.md)

If streaming freezes briefly every few minutes, see [Troubleshoot periodic Wi-Fi stutter on Linux](./wiki/linux-wifi/README.md), with options for handhelds and desktops.

## Local Development

### Requirements
- [NodeJs](https://nodejs.org/) >= 18
- [Yarn](https://yarnpkg.com/) >= 1.22

### Steps to get up and running

Clone the repository:

```
git clone https://github.com/Geocld/XStreaming-desktop
cd XStreaming-desktop
```

Install dependencies:

```
yarn
```

For Windows x64 video effects, install Python and the Visual Studio C++ desktop workload and run `npm run build:video` before development. Windows production builds run this step automatically. Use `node native/video/test.cjs` for moving-edge tests (optionally pass `lsfg` or `xe`). After compiling the preload, run `npx electron native/video/smoke.cjs` for a synthetic stream test.

Run development build:

```
npm run dev
```

## Developers

XStreaming-desktop's development can not be without these Hackers. They contributed a lot of capabilities for XStreaming-desktop. Also, welcome to follow them! ❤️

<!-- readme: contributors -start -->
<table>
<tr>
    <td align="center">
        <a href="https://github.com/Geocld">
            <img src="https://avatars.githubusercontent.com/u/13679095?v=4" width="90;" alt="Geocld"/>
            <br />
            <sub><b>Geocld</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/TigerBeanst">
            <img src="https://avatars.githubusercontent.com/u/3889846?v=4" width="90;" alt="TigerBeanst"/>
            <br />
            <sub><b>TigerBeanst</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/Sirherobrine23">
            <img src="https://avatars.githubusercontent.com/u/50121801?v=4" width="90;" alt="Sirherobrine23"/>
            <br />
            <sub><b>Sirherobrine23</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/liamharper2453">
            <img src="https://avatars.githubusercontent.com/u/25060863?v=4" width="90;" alt="liamharper2453"/>
            <br />
            <sub><b>liamharper2453</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/xAbdoAT">
            <img src="https://avatars.githubusercontent.com/u/160148781?v=4" width="90;" alt="xAbdoAT"/>
            <br />
            <sub><b>xAbdoAT</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/AreChen">
            <img src="https://avatars.githubusercontent.com/u/20765464?v=4" width="90;" alt="AreChen"/>
            <br />
            <sub><b>AreChen</b></sub>
        </a>
    </td>
  </tr>
  <tr>
    <td align="center">
        <a href="https://github.com/ofri-peretz">
            <img src="https://avatars.githubusercontent.com/u/22051969?v=4" width="90;" alt="Ofri Peretz"/>
            <br />
            <sub><b>Ofri Peretz</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/493505110">
            <img src="https://avatars.githubusercontent.com/u/29498336?v=4" width="90;" alt="zhou2008"/>
            <br />
            <sub><b>zhou2008</b></sub>
        </a>
    </td>
    <td align="center">
        <a href="https://github.com/ivanant">
            <img src="https://avatars.githubusercontent.com/u/2087057?v=4" width="90;" alt="ivanant"/>
            <br />
            <sub><b>Ivan Lam</b></sub>
        </a>
    </td>
  </tr>
</table>
<!-- readme: contributors -end -->


### License

XStreaming is [MIT licensed](./LICENSE).
