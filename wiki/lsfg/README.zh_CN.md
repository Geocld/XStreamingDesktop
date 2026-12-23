# 在桌面版开启 LSFG 插帧

[English](README.md) · [返回首页](../../README.zh_CN.md)

**第一次使用建议选 4.0。** 把 Steam 里的 [Lossless Scaling](https://store.steampowered.com/app/993090/) 更新到最新默认分支，右键 **管理 → 浏览本地文件**，选择 `Lossless.dll`。不需要查构建号，也不用同时运行小黄鸭。

## 选对文件

| 想用的模型 | Steam 分支 | 选择的文件 | 支持平台 |
| --- | --- | --- | --- |
| LSFG 4.0 | 最新默认分支 | `Lossless.dll` | Windows x64、Linux |
| LSFG 3.1 Vulkan | `lsfg-vk` | `lsfg-vk.dll` | Windows x64、Linux |
| 经典 LSFG 3.1 | 以前保存的经典版 | 旧版 `Lossless.dll` | Windows x64、Linux、Apple 芯片 Mac |

如果之前切换过分支，在 Steam 库右键 **Lossless Scaling → 属性 → 游戏版本和测试版**，选回默认分支，等更新完成再找文件。需要 3.1 Vulkan 时选 `lsfg-vk`，注意区分名称相近的 `legacy_3.1`。

想保留两个模型，切换分支前先把第一份 DLL 复制到单独的文件夹，保留原名。Steam 切换分支可能替换安装目录中的文件。不要选 `LosslessScaling.dll`。应用不附带 DLL，请使用自己购买的副本。

## 在 XStreaming 中启用

- **Windows x64** 打开 **设置 → 画质增强**，选择 LSFG。展开 **帧生成运行库** 查看识别出的版本。如果没有自动找到，点 **选择文件**。Windows 会记住路径，请保留该文件。4.0 和 `lsfg-vk.dll` 会自动使用 Vulkan。
- **Linux / Steam Deck** 在桌面模式下打开 **设置 → 画质增强 → 导入并开启**。选择本机文件，或从 Windows 复制到掌机再导入。应用检查通过后保存副本。Steam 更新后，可用 **更换文件** 更新这份副本。无需额外安装 Vulkan 层。
- **macOS** 在 macOS 15 或更高版本的 Apple 芯片 Mac 上使用 **导入并开启**，选择经典 3.1 的 `Lossless.dll`。Metal 暂不支持 4.0。

导入后重新连接串流。30 帧游戏先试 **30 FPS 输入、2×**。如果性能面板显示串流 60 FPS，游戏仍可能只有 30 FPS。进游戏后看 **原始采样、插帧后、实际绘制** 三项。Windows 和 Linux 可在串流的画面菜单切换可用模型、输入帧率和倍数。

## 常见问题

**为什么 3× 输出 90 FPS，实际绘制只有约 60 FPS？**

插帧后计数包含原帧。绘制还受显示刷新率和合成节奏限制。在 60 Hz 屏幕上，30 FPS 游戏通常选 2× 即可。若要体验 3× 或 4×，先确认系统启用了 90 Hz 或 120 Hz 以上的刷新率。

**导入失败或显示了其他版本？**

确认 Steam 已更新完毕，重新浏览本地文件并核对文件名。旧版同名文件可能只含 3.1。应用检查所需模型资源，允许其他文件内容变化。如果模型资源已变更，可能需要更新 XStreaming。

**导入成功却没有插帧？**

查看性能面板是否出现 LSFG 版本和倍数。4.0 与 `lsfg-vk.dll` 需要 Vulkan 1.2 及相应 GPU 功能。请更新显卡驱动，先尝试 1080p、2×。初始化失败时保留普通串流。Windows 的经典 3.1 可回退到 Direct3D 11 2×。详见[显卡要求与测试](../../native/video/README.md)。
