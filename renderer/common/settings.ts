
import { supportsHevc } from '../lib/videoCodec'

const getSettingsMetas = (t) => {
  const settings = {
    language: [
      {
        name: 'use_msal',
        type: 'radio',
        title: t('MSAL'),
        description: t('MSALDesc'),
        needRestart: true,
        needclearAll: true,
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      {
        name: 'locale',
        type: 'select',
        title: t('App language'),
        description: t('Set language of XStreaming'),
        needRestart: true,
        data: [
          { value: 'en', label: 'English' },
          { value: 'pt', label: 'Português do Brasil' },
          { value: 'zh', label: '简体中文' },
          { value: 'zht', label: '繁體中文' },
        ],
      },

      {
        name: 'theme',
        type: 'radio',
        title: t('Theme'),
        needRestart: true,
        description: t('Set the app theme'),
        data: [
          { value: 'xbox-dark', label: t('Dark') },
          { value: 'xbox-light', label: t('Light') },
        ],
      },
      {
        name: 'fullscreen',
        type: 'radio',
        title: t('Fullscreen'),
        description: t('Whether open application with fullscreen'),
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      {
        name: 'fontSize',
        type: 'radio',
        title: t('Font Size'),
        needRestart: true,
        description: t('Set the app font size'),
        data: [
          { value: '14', label: t('Small') },
          { value: '16', label: t('Normal') },
          { value: '18', label: t('Big') },
          { value: '20', label: t('Super Big') },
        ],
      },
      {
        name: 'background_keepalive',
        type: 'radio',
        title: t('Background keepalive'),
        description: t('background_keepalive_desc'),
        needRestart: true,
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'use_vulkan',
        type: 'radio',
        title: t('value_vulkan_title'),
        description: t('value_vulkan_desc'),
        needRestart: true,
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'fsr',
        type: 'radio',
        title: t('FSR'),
        description: t('FSR_desc'),
        needRestart: false,
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'discord_rpc',
        type: 'radio',
        title: t('discord_rpc_title'),
        description: t('discord_rpc_desc'),
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      // {
      //   name: 'fsr_sharpness',
      //   type: 'slider',
      //   min: 0,
      //   max: 10,
      //   step: 1,
      //   title: t('fsr_sharpness_title'),
      //   description: t('fsr_sharpness_desc'),
      //   data: [],
      // },
    ],
    streaming: [
      ...(typeof window !== 'undefined' && window.videoEffects ? [{
        name: 'frame_generation',
        type: 'select',
        title: t('fg_title'),
        description: t('fg_desc'),
        data: [
          { value: 'off', label: t('Disable') },
          { value: 'lsfg', label: 'Lossless Scaling · LSFG 2×' },
          { value: 'intel2', label: 'Intel XeFG 2×' },
          { value: 'xe2', label: 'CUDA XeMFG 2×' },
          { value: 'xe4', label: 'CUDA XeMFG 4×' },
          { value: 'xe6', label: 'CUDA XeMFG 6×' },
        ],
      }, {
        name: 'frame_generation_fps',
        type: 'radio',
        title: t('fg_rate'),
        description: t('fg_rate_desc'),
        data: [
          { value: '30', label: '30 FPS' },
          { value: '60', label: '60 FPS' },
        ],
      }] : []),
      {
        name: 'resolution',
        type: 'radio',
        title: t('Resolution'),
        description: t('resolution_hint'),
        data: [
          { value: 720, label: '720P' },
          { value: 1080, label: '1080P' },
          { value: 1081, label: '1080P(HQ)' },
          { value: 1440, label: '1440p (β)' },
        ],
      },
      {
        name: 'video_format',
        type: 'select',
        title: t('Video stream format'),
        description: t(
          'Select video stream format, if you want video fullscreen, please select Stretch or Zoom',
        ),
        data: [
          { value: '', label: t('Aspect ratio') },
          { value: 'Stretch', label: t('Stretch') },
          { value: 'Zoom', label: t('Zoom') },
          { value: '16:10', label: '16:10' },
          { value: '18:9', label: '18:9' },
          { value: '21:9', label: '21:9' },
          { value: '4:3', label: '4:3' },
        ],
      },
      {
        name: 'codec',
        type: 'radio',
        title: t('Codec'),
        description: t('codec_hint'),
        data: [
          { value: '', label: 'Auto' },
          ...(supportsHevc() ? [{ value: 'video/H265', label: 'H.265 / HEVC (β)' }] : []),
          ...(typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities('video')?.codecs.some(
            codec => codec.mimeType.toLowerCase() === 'video/h264' && /profile-level-id=64/i.test(codec.sdpFmtpLine || '')
          ) ? [{ value: 'video/H264-64', label: 'H.264 High' }] : []),
          { value: 'video/H264-4d', label: 'H.264 Main' },
          { value: 'video/H264-42e', label: 'H.264 Constrained Baseline' },
          { value: 'video/H264-420', label: 'H.264 Baseline' },
          // {value: 'video/flexfec-03', label: 'flexfec-03'},
          // {value: 'video/ulpfec', label: 'ulpfec'},
          // {value: 'video/rtx', label: 'rtx'},
          // {value: 'video/red', label: 'red'},
        ],
      },
      {
        name: 'xhome_bitrate',
        type: 'bitrate',
        title: t('Host stream bitrate'),
        description: t(
          'Set the host streaming bitrate (Note: Higher bitrate is not always better; the final bitrate will be determined by streaming negotiation)',
        )
      },
      {
        name: 'xcloud_bitrate',
        type: 'bitrate',
        title: t('Cloud stream bitrate'),
        description: t(
          'Set the cloud streaming bitrate (Note: Higher bitrate is not always better; the final bitrate will be determined by streaming negotiation)',
        )
      },
      {
        name: 'audio_bitrate',
        type: 'bitrate',
        title: t('Audio bitrate'),
        description: t(
          'Set the streaming audio bitrate',
        )
      },
      {
        name: 'performance_style',
        type: 'radio',
        title: t('Performance show style'),
        description: t('Setting performance show style'),
        data: [
          { value: false, label: t('Vertical') },
          { value: true, label: t('Horizon') },
        ],
      },
      {
        name: 'enable_native_mouse_keyboard',
        type: 'radio',
        title: t('native_mouse_keyboard_title'),
        description: t('native_mouse_keyboard_desc'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'mouse_sensitive',
        type: 'slider',
        min: 0.1,
        max: 5,
        step: 0.1,
        title: t('mouse_sensitive_title'),
        description: t('mouse_sensitive_desc'),
        data: [],
      },
    ],
    gamepad: [
      {
        name: 'gamepad_kernel',
        type: 'radio',
        title: t('Gamepad kernel'),
        description: t('Gamepad kernel description'),
        data: [
          { value: 'Web', label: 'Web' },
          { value: 'Native', label: 'Native' },
        ],
      },
      {
        name: 'dead_zone',
        type: 'slider',
        min: 0.1,
        max: 0.9,
        step: 0.01,
        title: t('Joystick dead zone'),
        description: t('Config joystick dead zone'),
        data: [],
      },
      {
        name: 'edge_compensation',
        type: 'slider',
        min: 0,
        max: 0.2,
        step: 0.01,
        title: t('Joystick edge compensation'),
        description: t("If your joystick's maximum value doesn't reach the expected level, you can set maximum value compensation"),
        data: [],
      },
      {
        name: 'vibration',
        type: 'radio',
        title: t('Vibration'),
        description: t(
          'If your controller supports vibration, you can set whether it vibrates during the game',
        ),
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      {
        name: 'force_trigger_rumble',
        type: 'radio',
        title: t('Trigger rumble'),
        description: t(
          'trigger_rumble_description',
        ),
        data: [
          { value: '', label: t('Disable') },
          { value: 'all', label: t('All') },
          { value: 'left', label: t('Left trigger') },
          { value: 'right', label: t('Right trigger') },
        ],
      },
      {
        name: 'swap_trigger_rumble',
        type: 'radio',
        title: t('Swap trigger rumble'),
        description: t('swap_trigger_rumble_description'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'gamepad_mix',
        type: 'radio',
        title: t('Gamepad_mix_title'),
        description: t('Gamepad_mix_desc'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'gamepad_index',
        type: 'radio',
        title: t('Select gamepad'),
        description: t('Select specified controller'),
        data: [
          { value: -1, label: t('Auto') },
          { value: 0, label: '1' },
          { value: 1, label: '2' },
          { value: 2, label: '3' },
          { value: 3, label: '4' },
        ],
      },
      {
        name: 'polling_rate',
        type: 'radio',
        title: t('Polling rate'),
        description: t('Modify controller response rate'),
        data: [
          { value: 250, label: '250HZ' },
          { value: 83.33, label: '83.33HZ' },
          { value: 62.5, label: '62.5HZ' },
          { value: 50, label: '50HZ' },
          { value: 41.67, label: '41.67HZ' },
          { value: 35.71, label: '35.71HZ' },
          { value: 31.25, label: '31.25HZ' },
          { value: 27.78, label: '27.78HZ' },
          { value: 25, label: '25HZ' },
          { value: 22.73, label: '22.73HZ' },
          { value: 20.83, label: '20.83HZ' },
          { value: 19.23, label: '19.23HZ' },
          { value: 17.86, label: '17.86HZ' },
          { value: 16.67, label: '16.67HZ' },
        ],
      },
      {
        name: 'coop',
        type: 'radio',
        title: t('coop_title'),
        description: t('coop_desc'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
    ],
    audio: [
      {
        name: 'enable_audio_control',
        type: 'radio',
        title: t('Audio_volume_title'),
        description: t('Audio_volume_desc'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'enable_audio_rumble',
        type: 'radio',
        title: t('Audio_rumble_title'),
        description: t('Audio_rumble_desc'),
        data: [
          { value: false, label: t('Disable') },
          { value: true, label: t('Enable') },
        ],
      },
      {
        name: 'audio_rumble_threshold',
        type: 'slider',
        min: 0.01,
        max: 0.5,
        step: 0.01,
        title: t('Audio_rumble_threshold_title'),
        description: t('Audio_rumble_threshold_desc'),
        data: [],
      },
    ],
    xhome: [
      {
        name: 'power_on',
        type: 'radio',
        title: t('Power on when streaming'),
        description: t('power_on_description'),
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      {
        name: 'ipv6',
        type: 'radio',
        title: t('Ipv6'),
        description: t('Prioritize using IPv6 connection'),
        data: [
          { value: true, label: t('Enable') },
          { value: false, label: t('Disable') },
        ],
      },
      {
        name: 'signaling_home',
        type: 'select',
        title: t('Signal server') + ' (xHome)',
        description: t(
          'The signaling server is a server for stream negotiation. If the host cannot connect, please try modifying this option',
        ),
        data: [],
      },
    ],
    xcloud: [
      {
        name: 'preferred_game_language',
        type: 'select',
        title: t('Preferred language of game'),
        description: t('Set language of cloud game'),
        needClearCache: true,
        data: [
          { value: '', label: 'Default' },
          { value: 'ar-SA', label: 'Arabic (Saudi Arabia)' },
          { value: 'cs-CZ', label: 'Czech' },
          { value: 'da-DK', label: 'Danish' },
          { value: 'de-DE', label: 'German' },
          { value: 'el-GR', label: 'Greek' },
          { value: 'en-GB', label: 'English (United Kingdom)' },
          { value: 'en-US', label: 'English (United States)' },
          { value: 'es-ES', label: 'Spanish (Spain)' },
          { value: 'es-MX', label: 'Spanish (Mexico)' },
          { value: 'fi-FI', label: 'Swedish' },
          { value: 'fr-FR', label: 'French' },
          { value: 'he-IL', label: 'Hebrew' },
          { value: 'hu-HU', label: 'Hungarian' },
          { value: 'it-IT', label: 'Italian' },
          { value: 'ja-JP', label: '日本語' },
          { value: 'ko-KR', label: 'Korean' },
          { value: 'nb-NO', label: 'Norwegian' },
          { value: 'nl-NL', label: 'Dutch' },
          { value: 'pl-PL', label: 'Polish' },
          { value: 'pt-BR', label: 'Portuguese (Brazil)' },
          { value: 'pt-PT', label: 'Portuguese (Portugal)' },
          { value: 'ru-RU', label: 'Russian' },
          { value: 'sk-SK', label: 'Slovak' },
          { value: 'sv-SE', label: 'Swedish' },
          { value: 'tr-TR', label: 'Turkish' },
          { value: 'zh-CN', label: '简体中文' },
          { value: 'zh-TW', label: '繁體中文' },
        ],
      },
      {
        name: 'force_region_ip',
        type: 'select',
        title: t('Set region'),
        needRestart: true,
        needClearCache: true,
        description: t(
          'Changing the region allows you to use XGPU services without a proxy',
        ),
        data: [
          { value: '', label: t('Default') },
          { value: '203.41.44.20', label: t('Australia') },
          { value: '200.221.11.101', label: t('Brazil') },
          { value: '194.25.0.68', label: t('Europe') },
          { value: '210.131.113.123', label: t('Japan') },
          { value: '168.126.63.1', label: t('Korea') },
          { value: '4.2.2.2', label: t('United States') },
          { value: '104.211.224.146', label: t('South India') },
          { value: '104.211.96.159', label: t('Central India') },
        ],
      },
      {
        name: 'signaling_cloud',
        type: 'select',
        title: t('Signal server') + ' (xCloud)',
        description: t(
          'The signaling server is a server for stream negotiation. If the host cannot connect, please try modifying this option',
        ),
        data: [],
      },
    ],
  }

  return settings;
}

export default getSettingsMetas;
