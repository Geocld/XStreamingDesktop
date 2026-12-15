{
  "target_defaults": {
    "defines": ["NOMINMAX"]
  },
  "targets": [{
    "target_name": "effects",
    "sources": ["addon.cpp"],
    "libraries": ["ole32.lib"],
    "msvs_settings": { "VCCLCompilerTool": { "ExceptionHandling": 1 } },
    "defines": ["NAPI_VERSION=8"]
  }, {
    "target_name": "video-worker",
    "type": "executable",
    "msvs_settings": { "VCCLCompilerTool": { "ExceptionHandling": 1 } },
    "sources": ["worker.cpp", "lsfg.cpp", "xefg.cpp"],
    "libraries": ["d3d11.lib", "d3d12.lib", "dxgi.lib", "bcrypt.lib", "user32.lib"],
    "win_delay_load_hook": "false"
  }]
}
