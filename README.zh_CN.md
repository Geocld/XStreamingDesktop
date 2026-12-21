<p align="center">
  <a href="https://github.com/Geocld/XStreaming">
    <img src="https://raw.githubusercontent.com/Geocld/XStreaming/main/images/logo.png" width="546">
  </a>
</p>

<p align="center">
  开源 Xbox/云游戏串流应用.
</p>

## 简介

XStreaming 是一款开源的 Xbox/云游戏串流移动端客户端，借鉴了 [Greenlight](https://github.com/unknownskl/greenlight) 提供的 API 接口和相关实现。

> 声明：XStreaming 与 Microsoft、Xbox 没有关联。所有权和商标属于其各自所有者。

## Android

在 Android 平台你可以使用 [XStreaming](https://github.com/Geocld/XStreaming)。

## 功能

- 跨平台，支持 Windows、macOS、Linux
- 串流 Xbox One、Xbox Series X|S 的音视频
- 支持 1080P 分辨率
- AMD FidelityFX super resolution v1 [FSR 1]
- 基于lsfg的帧生成，实现30fps -> 60fps, 60fps -> 120fps
- 支持外接、蓝牙手柄，支持手柄振动
- 支持手柄按键映射
- 免代理云游戏
- IPv6 优先连接支持
- 扳机振动

<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/console.jpg" /> 
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/xcloud.jpg" />
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/xcloud2.jpg" />
<img src="https://raw.githubusercontent.com/Geocld/XStreaming-desktop/main/images/settings.jpg" />

## Apple Silicon 插帧

在搭载 Apple 芯片的 Mac 上（macOS 15 及以上），打开「设置 → 画质增强 → 导入并开启」，选择 Steam 正版 Lossless Scaling 里的 `Lossless.dll`。应用会在本机保存副本，自动转换并开启 LSFG，默认自动识别游戏帧率和选择插帧倍数。无需安装 Xcode、Homebrew 或其他工具，之后可以移走原文件。

自动模式根据串流开始时所在屏幕的刷新率和当前游戏帧率选择倍数。以 30 FPS 游戏为例，60 Hz 屏幕用 2×，90 Hz 用 3×，120 Hz 及以上用 4×。也可以手动选 2×、3× 或 4×。倍数越高，GPU 负载越大，实际绘制帧数可能低于生成帧数。

Mac 版内置 [lsfg-metal](https://github.com/MaximKotliar/lsfg-metal) 和 [SPIRV-Cross](https://github.com/KhronosGroup/SPIRV-Cross)。DLL 和转换后的着色器只保存在本机。Intel Mac 保留原有播放与 FSR 功能。详见[构建和测试说明](native/video/README.md)。

## Linux（实验性）

AppImage、deb 和本仓库的 Flatpak 版使用 [LSFG4-VK](https://github.com/AreChen/LSFG4-VK) 和 [lsfg-vk 的 MIT 版本](https://github.com/PancakeTAS/lsfg-vk/tree/ff1a0f72a7d6d08b84d58b7b4dc5f05c9f904f98/framegen) 在独立进程中插帧。打开「画质增强 → 导入并开启」，选择正版 `Lossless.dll` 或 `lsfg-vk.dll`，应用会在本机保存副本。支持自动、2×、3× 和 4×。旧版需要支持 Vulkan 1.3 和 robustness2 空描述符的显卡与驱动，无需安装 Vulkan 层或开启 Electron 的 Vulkan 选项。高分辨率下，进程间传输画面可能影响性能。

## Windows 帧生成与超分辨率

在「设置 → 画质增强」选择帧生成方式和游戏原始帧率。帧生成默认关闭。自动模式根据画面变化估算 30 或 60 FPS，静止时沿用上次结果。若 30 帧游戏通过 60 FPS 视频流传输且识别不准，可手动选择 30 FPS。

展开「帧生成运行库」可查看文件状态、选择 DLL 或文件夹、重新检测或恢复自动查找。修改后重新连接串流。

| 方式 | 依赖 | 默认读取位置 |
| --- | --- | --- |
| LSFG 4.0 / 3.1 | 正版 Lossless Scaling，4.0 使用 Vulkan 1.2 及以上，经典 3.1 可回退到 Direct3D 11 | `%ProgramFiles(x86)%\Steam\steamapps\common\Lossless Scaling\Lossless.dll` 或同目录的 `lsfg-vk.dll` |
| Intel XeFG 2× | 兼容 Direct3D 12 的显卡，原版 `libxess_fg.dll` 1.3.1.78 和 `libxell.dll` 1.3.2.10 | Windows x64 包已内置 Intel 原版，可用 `XSTREAMING_INTEL_XEFG_DIR` 指定其他目录 |
| CUDA XeMFG 2×、4×、6× | NVIDIA 显卡、Direct3D 12 和 [OpenPlayer 支持的 CUDA 运行库](https://github.com/AreChen/OpenPlayer/blob/main/docs/plugins/native-sdk.md#cuda-xemfg-frame-generation-on-windows-x64) | `%APPDATA%\dev.openplayer.app\storage\video-runtimes\xefg` 下的 `libxess_fg.dll` 和 `libxell.dll` |

可用环境变量 `XSTREAMING_LSFG_DLL` 指定 DLL 完整路径，或用 `XSTREAMING_XEFG_DIR` 指定 XeMFG 目录。LSFG 和 CUDA 版运行库需自行提供。无需同时开启外部插帧。文件缺失或初始化失败时会提示并保留原始画面。

在「画质增强」可单独开启 FSR 超分辨率，并调节与游戏内菜单共用的锐度值。支持最高 2560 × 1440 的 SDR 输入。在「串流」选择「1440p (β)」后，客户端会向 Xbox 请求更高的分辨率。最终画质取决于主机或云服务，性能面板会在收到统计数据后显示实际分辨率和协商编码。

性能面板分别显示 WebRTC 串流帧率、插帧引擎每秒接受的原始采样数、插帧后每秒总输出数（含原帧）和画布每秒实际绘制数。例如，60 FPS 串流承载 30 FPS 游戏时，4× 在 60 Hz 屏幕上可能显示约 30 → 120 → 60。客户端按设置采样，无法直接测量游戏内部帧率。系统合成器和显示器还可能丢弃部分绘制帧。插帧会增加显示延迟，快速转动镜头时可能出现伪影。

主机串流时，先在 Xbox Series X|S 的「设置 → 常规 → 电视和显示选项」中选择 1440p 或 4K UHD，再重新连接。若面板同时显示「请求 1440p」和「分辨率 1920 × 1080」，说明当前收到的是 1080p，开启 FSR 不会改变接收分辨率。

**LSFG 4.0** 支持 Windows x64 和 Linux。在 Steam 中打开 Lossless Scaling 的本地文件，选择 `Lossless.dll`（已验证构建 **27515791**）。应用根据 SHA-256 区分同名版本，需要 Vulkan 1.2 及以上、健壮缓冲区访问、Vulkan 内存模型和存储图像支持。Linux 已导入旧版的用户需要重新导入。重连后可在性能面板确认 **LSFG 4.0**。应用不附带 DLL 或模型资源。

**LSFG 3.1** 可继续使用经典版 `Lossless.dll` 或 Steam 构建 24979361 的 `lsfg-vk.dll`。后者需要 Vulkan 1.2 及以上、扩展存储图像格式和足够的图像描述符。4.0 与 `lsfg-vk.dll` 只走 Vulkan，失败后恢复普通串流。macOS Metal 仍需经典 3.1 版。

旧版 LSFG 后端默认优先使用 Vulkan（`lsfg-worker.exe`），不可用时回退到 Direct3D 11（`video-worker.exe`，仅 2×）。Vulkan 支持 2×、3×、4×，也可以根据游戏帧率和显示器刷新率自动选择倍数。无需开启 Electron 的 Vulkan 选项。性能面板显示实际使用的后端、倍数、采样、生成和绘制帧率。

游戏加载时若视频中断，播放器会暂时显示原视频，有新画面时自动恢复插帧。进程异常退出或超时会触发重试，短时间内反复失败则保留原视频。可在应用数据目录的 `video-errors.log` 中查看记录。

两种 XeFG 模式都只加载经过哈希校验的指定版本。

Windows x64 本地开发需要 Visual Studio C++ 构建工具、Windows SDK 和 Python。启动开发服务器前执行 `npm run build:video`，正式构建会自动执行。详见[视频测试说明](native/video/README.md)。

## Steam Deck

### 从Flathub安装
`XStreaming`已经上架Flathub，你可以直接在SteamDeck的桌面模式，使用应用商店（Discover）直接搜索XStreaming即可下载安装和后续的更新。

[![Build/release](https://flathub.org/assets/badges/flathub-badge-en.svg)](https://flathub.org/apps/io.github.Geocld.XStreamingDesktop)


### 手动安装
手动安装请参阅 [XStreaming Steam Deck 指南](./wiki/steam-deck/README.zh_CN.md)

如果串流每隔几分钟就短暂停顿，可参阅 [Linux 掌机和桌面端 Wi-Fi 周期性卡顿排查](./wiki/linux-wifi/README.zh_CN.md)。

## 本地开发

### 环境要求
- [NodeJs](https://nodejs.org/) >= 18
- [Yarn](https://yarnpkg.com/) >= 1.22

### 共建计划

欢迎加入[共建计划](https://github.com/Geocld/XStreaming/issues/45)

### 运行项目

克隆本项目到本地:

```
git clone https://github.com/Geocld/XStreaming-desktop
cd XStreaming-desktop
```
安装依赖:

```
yarn
```

Windows x64 下开发帧生成功能需要 Python 和 Visual Studio C++ 桌面开发工具。首次开发前执行 `npm run build:video`。Windows 正式构建会自动编译原生模块。可运行 `node native/video/test.cjs` 检查运动位置，或追加 `lsfg`、`xe` 单独测试一个后端。构建 preload 后，使用 `npx electron native/video/smoke.cjs` 检查模拟串流。

启动开发模式:

```
npm run dev
```

## 开发者

XStreaming 的发展离不开这些 Hacker 们，他们贡献了大量能力，也欢迎关注他们 ❤️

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

### 开源协议

XStreaming 遵循 [MIT 协议](./LICENSE).
