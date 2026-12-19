# Linux 串流每隔几分钟卡一下

[English](./README.md) | **中文**

如果 Wi-Fi 串流平时流畅，偶尔画面和声音一起停顿，随后马上恢复，可以检查无线网卡是否在扫描附近的接入点。串流正常时无需调整。持续低帧率、只在复杂场景掉帧等情况，应先检查解码和渲染负载。

## 先判断是不是扫描导致的

1. 保持游戏场景、分辨率和码率不变，有条件时改用网线对比。若有线也卡，先排查其他原因。
2. 使用 NetworkManager 的设备可在 Linux 本机的 **Bash** 终端运行以下命令。用已连接的 Wi-Fi 设备名替换 `wlp6s0`。运行期间不要打开附近 Wi-Fi 列表，以免主动触发扫描。

```bash
nmcli device status
dev=wlp6s0
path=$(nmcli -g GENERAL.DBUS-PATH device show "$dev")
watch -n 1 busctl get-property org.freedesktop.NetworkManager "$path" org.freedesktop.NetworkManager.Device.Wireless LastScan
```

3. 对比几次卡顿和 [LastScan](https://networkmanager.dev/docs/api/latest/gdbus-org.freedesktop.NetworkManager.Device.Wireless.html) 数值变化的时间。它记录最近一次扫描结束时刻。按 Ctrl+C 停止观察。若没有反复对应，保留原设置。

在一台运行 Bazzite 的 ROG Ally 上，两次卡顿与扫描时间重合，视频输入间隔峰值约 250 毫秒。暂停扫描后观察约 309 秒，扫描时间未变，最大输入间隔约 80 毫秒。这是单台设备的观察结果，尚未在 Steam Deck 真机或原生 SteamOS 上验证。

## 已安装 Decky 的掌机

如果卡顿与扫描反复重合，可选用第三方插件 [WiFi Guard](https://github.com/AreChen/decky-wifi-guard)。下方的 ZIP 未经 Decky 商店审核，插件需要 root 权限。安装前请审阅源码和 [Decky 插件安全说明](https://github.com/SteamDeckHomebrew/wiki/blob/main/user-guide/plugin-safety.md)。

插件需要 systemd、NetworkManager、支持 D-Bus 的 wpa_supplicant、Python 3 和 dbus-python。仅支持已有的 `simple` 扫描策略，不支持 iwd。

1. 从 [WiFi Guard v0.2.0 发布页](https://github.com/AreChen/decky-wifi-guard/releases/tag/v0.2.0)下载 `decky-wifi-guard.zip`，在 Decky 开发者选项中选择从 ZIP 安装。
2. 打开 **Decky → WiFi Guard**，在「仅串流期间」勾选 **XStreaming**，开启「自动暂停 Wi-Fi 后台扫描」。首次安装时已预选 XStreaming，总开关默认关闭。
3. 连接 Xbox 后，确认面板显示「已暂停后台扫描」和 XStreaming。断开后，如果没有其他应用触发保护，面板会显示「等待所选应用」，扫描恢复。

从 v0.2.0 起，WiFi Guard 可以同时保护多个应用。**Moonlight** 可单独勾选。两款客户端都通过 UDP 套接字推断串流状态，画面冻结时仍可能被判定为串流中。其他应用可在「自定义 · 运行期间」从运行列表选择，或手动输入可执行文件名（最多 32 个）。自定义应用停留在菜单或后台也会触发保护。

若断开后仍未恢复扫描，请检查面板列出的应用。最后一个匹配项断开、退出或被移除后才会自动恢复。关闭总开关可立即恢复，卸载前也请先关闭。

暂停扫描可能延迟漫游。系统或用户主动触发的扫描仍可能发生。

## 无需 Decky 的 Linux 桌面或掌机

最简单的办法是使用有线连接。若只能用 Wi-Fi 且设备位置固定，可以通过 NetworkManager 的**临时连接副本**锁定当前接入点。原连接保持不变。根据 [NetworkManager 文档](https://networkmanager.dev/docs/api/latest/settings-802-11-wireless.html)，锁定 BSSID 会阻止漫游并禁用后台扫描，实际支持取决于驱动。经常在多个接入点之间移动时不建议使用。

**切换连接会短暂断网。** 请先结束串流，在设备本机的 Bash 终端操作，勿通过 SSH 执行。不要和插件同时使用。以下方法需要手动切回原连接。

1. 在同一个终端中执行，替换无线设备名。确认只输出一个连接 UUID 和一个形如 `AA:BB:CC:DD:EE:FF` 的 BSSID。若任一项为空或不符合格式，请停止。

```bash
dev=wlp6s0
original=$(nmcli -g GENERAL.CON-UUID device show "$dev")
ap=$(LC_ALL=C nmcli -t -e no -f IN-USE,BSSID device wifi list ifname "$dev" --rescan no | sed -n 's/^\*://p')
printf 'UUID=%s\nBSSID=%s\n' "$original" "$ap"
```

2. 创建并启用[临时副本](https://networkmanager.dev/docs/api/latest/nmcli.html)。系统可能要求重新输入 Wi-Fi 密码。连上后重新串流，比较相同场景。

```bash
name="XStreaming-test-$(cat /proc/sys/kernel/random/uuid)"
sudo nmcli connection clone --temporary uuid "$original" "$name" &&
test_profile=$(nmcli -g connection.uuid connection show id "$name") &&
sudo nmcli connection modify --temporary uuid "$test_profile" connection.autoconnect no 802-11-wireless.bssid "$ap" &&
sudo nmcli connection up uuid "$test_profile" ifname "$dev"
```

3. 测试结束后，在同一终端切回原连接并删除临时副本。

```bash
sudo nmcli connection up uuid "$original" ifname "$dev" &&
test -n "$test_profile" && test "$original" != "$test_profile" &&
sudo nmcli connection delete uuid "$test_profile"
```

若切换失败或终端已关闭，在系统网络设置中重新选择原连接。只删除本次创建的 `XStreaming-test-…` 副本。临时副本也会在 NetworkManager 重启时消失。
