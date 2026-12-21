# Set up LSFG on desktop

[简体中文](README.zh_CN.md) · [Back to the README](../../README.md)

**Start with LSFG 4.0.** Update [Lossless Scaling](https://store.steampowered.com/app/993090/) to the latest default release on Steam. Right-click it in your library, choose **Manage → Browse local files** and select `Lossless.dll`. You can leave Lossless Scaling closed.

## Choose the file

| Model | Steam branch | File | Platform |
| --- | --- | --- | --- |
| LSFG 4.0 | Latest default release | `Lossless.dll` | Windows x64, Linux |
| LSFG 3.1 Vulkan | `lsfg-vk` | `lsfg-vk.dll` | Windows x64, Linux |
| Classic LSFG 3.1 | Previously saved classic release | Older `Lossless.dll` | Windows x64, Linux, Apple silicon |

If you previously switched branches, open **Properties → Game Versions & Betas**, select the default release and let Steam finish updating. For 3.1 Vulkan, choose `lsfg-vk`. The similarly named `legacy_3.1` branch refers to an older app version.

To keep both models, copy the first DLL to a separate folder before changing branches. Steam can replace installed files. Keep the original filenames. Avoid `LosslessScaling.dll`, which is a different file. Supply the DLLs from your own purchase.

## Enable frame generation

- **Windows x64** Open **Settings → Video enhancements**, select LSFG and expand **Frame generation runtimes**. Check the detected version or click **Choose file**. Keep the DLL at the selected path. Both 4.0 and `lsfg-vk.dll` use Vulkan automatically.
- **Linux / Steam Deck** In desktop mode, open **Settings → Video enhancements → Import and enable**. Select a local file or copy it from Windows first. XStreaming saves a private copy after validation. Use **Replace file** to refresh it after a Steam update. No extra Vulkan layer is needed.
- **macOS** On Apple silicon with macOS 15 or later, choose **Import and enable** with the classic 3.1 `Lossless.dll`. Metal does not yet support 4.0.

Reconnect after importing. For a 30 FPS game, start with **30 FPS input and 2×**. A 60 FPS stream can carry a 30 FPS game. Check the sampled, output and drawn rates in the performance overlay during gameplay. On Windows and Linux, use the in-stream video menu to switch available models, input rates and multipliers.

## Troubleshooting

**Why does 3× output 90 FPS but draw about 60 FPS?**

Output includes original frames. Drawing follows the display refresh and compositor timing. For 30 FPS games on a 60 Hz display, start with 2×. For 3× or 4×, check that the system is running the display at 90 Hz or 120 Hz respectively, or higher.

**Import failed or the wrong version appeared?**

Wait for Steam to finish updating and browse local files again. An older `Lossless.dll` may contain only 3.1. XStreaming checks the required model resources and accepts changes to unrelated file data. A new model payload may require a client update.

**Imported successfully but no generated frames?**

Check the overlay for an LSFG version and multiplier. Both 4.0 and `lsfg-vk.dll` require Vulkan 1.2 and additional GPU features. Update your graphics driver and try 1080p at 2×. Playback continues if initialization fails. Windows can fall back to Direct3D 11 at 2× with classic 3.1. See [GPU requirements and tests](../../native/video/README.md).
