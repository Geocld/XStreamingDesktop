# Brief Wi-Fi freezes every few minutes on Linux

**English** | [中文](./README.zh_CN.md)

If streaming is usually smooth but audio and video occasionally pause together and recover immediately, check whether the Wi-Fi adapter is scanning for nearby access points. Leave a stable connection alone. For sustained low frame rates or slowdowns in demanding scenes, check decoding and rendering load first.

## Check whether scans coincide with freezes

1. If possible, compare Ethernet and Wi-Fi with the same scene, resolution and bitrate. If Ethernet stutters too, investigate other causes first.
2. On a NetworkManager system, run these commands in a **Bash** terminal on the host. Replace `wlp6s0` with the connected Wi-Fi device. Avoid opening the list of nearby networks during the test as this may trigger a scan.

```bash
nmcli device status
dev=wlp6s0
path=$(nmcli -g GENERAL.DBUS-PATH device show "$dev")
watch -n 1 busctl get-property org.freedesktop.NetworkManager "$path" org.freedesktop.NetworkManager.Device.Wireless LastScan
```

3. Compare several freezes with changes in [LastScan](https://networkmanager.dev/docs/api/latest/gdbus-org.freedesktop.NetworkManager.Device.Wireless.html), the time the last scan finished. Press Ctrl+C to stop watching. If the timing does not consistently match, keep the current settings.

On one ROG Ally running Bazzite, two freezes coincided with scans. The longest gap between incoming video frames was about 250 ms. With background scans paused, the scan timestamp stayed unchanged and the longest gap was about 80 ms over 309 seconds. These observations cover one device. Steam Deck hardware and stock SteamOS remain untested.

## Handhelds with Decky

If scans repeatedly coincide with freezes, [WiFi Guard](https://github.com/AreChen/decky-wifi-guard) is an optional third-party plugin. The ZIP below has not been reviewed by the Decky Plugin Store. Review the source and [Decky's plugin safety guide](https://github.com/SteamDeckHomebrew/wiki/blob/main/user-guide/plugin-safety.md) before granting root access.

The plugin requires systemd, NetworkManager, wpa_supplicant with D-Bus, Python 3 and dbus-python. It supports existing `simple` scan policies and does not support iwd.

1. Download `decky-wifi-guard.zip` from the [WiFi Guard v0.2.0 release](https://github.com/AreChen/decky-wifi-guard/releases/tag/v0.2.0) and use Decky's **Install Plugin from ZIP File** in developer settings.
2. Open **Decky → WiFi Guard**, select **XStreaming** under **During streaming**, and enable **Pause background Wi-Fi scans**. New installs preselect XStreaming and leave the master switch off.
3. After connecting to Xbox, check for **Background scans paused** and XStreaming in the panel. After disconnecting, scanning resumes and the panel shows **Waiting for selected apps** if no other app is active.

Starting with v0.2.0, WiFi Guard can protect multiple apps at once. You can select **Moonlight** independently. WiFi Guard infers streaming from each client's UDP sockets, so a frozen stream can still appear active. Under **Custom · While running**, pick other running apps or enter up to 32 executable names. Custom apps also trigger protection in menus and in the background.

If scanning stays paused after disconnecting, check the apps listed in the panel. Scanning resumes when the last match disconnects, exits or is removed. Turn the master switch off to restore scanning immediately or before uninstalling.

Pausing scans can delay roaming. Explicit scans by the system or user may still occur.

## Linux desktops and handhelds without Decky

Ethernet is the simplest option. For a stationary Wi-Fi device, you can lock a **temporary copy** of the NetworkManager connection to the current access point. This leaves the original profile unchanged. According to [NetworkManager](https://networkmanager.dev/docs/api/latest/settings-802-11-wireless.html), a BSSID lock prevents roaming and disables background scanning. Driver support varies. Avoid this if you move between access points.

**Switching profiles briefly disconnects Wi-Fi.** End the stream first. Use Bash locally on the device, outside SSH. Use this independently of the plugin. You will need to switch back manually.

1. Use the same terminal throughout. Replace the device name below. Check for exactly one connection UUID and one BSSID in the form `AA:BB:CC:DD:EE:FF`. Stop if either is missing or malformed.

```bash
dev=wlp6s0
original=$(nmcli -g GENERAL.CON-UUID device show "$dev")
ap=$(LC_ALL=C nmcli -t -e no -f IN-USE,BSSID device wifi list ifname "$dev" --rescan no | sed -n 's/^\*://p')
printf 'UUID=%s\nBSSID=%s\n' "$original" "$ap"
```

2. Create and activate a [temporary profile](https://networkmanager.dev/docs/api/latest/nmcli.html). You may need to re-enter your Wi-Fi password. Start a new stream and compare the same scene.

```bash
name="XStreaming-test-$(cat /proc/sys/kernel/random/uuid)"
sudo nmcli connection clone --temporary uuid "$original" "$name" &&
test_profile=$(nmcli -g connection.uuid connection show id "$name") &&
sudo nmcli connection modify --temporary uuid "$test_profile" connection.autoconnect no 802-11-wireless.bssid "$ap" &&
sudo nmcli connection up uuid "$test_profile" ifname "$dev"
```

3. After testing, switch back to the original connection and remove the temporary copy in the same terminal.

```bash
sudo nmcli connection up uuid "$original" ifname "$dev" &&
test -n "$test_profile" && test "$original" != "$test_profile" &&
sudo nmcli connection delete uuid "$test_profile"
```

If switching fails or the terminal closes, reselect the original connection in system network settings. Remove only the `XStreaming-test-…` copy created for this test. Temporary profiles also disappear when NetworkManager restarts.
