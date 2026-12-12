module.exports = {
    // // specify an alternate main src directory, defaults to 'main'
    // mainSrcDir: 'main',
    // // specify an alternate renderer src directory, defaults to 'renderer'
    // rendererSrcDir: 'renderer',
  
    // main process' webpack config
    webpack: (config, env) => {
        // Use the same EASU and RCAS shaders as the standalone FSR player.
        // Its VideoTexture cannot consume interpolated RGBA buffers.
        const source = require('fs').readFileSync(
            require.resolve('xstreaming-player/src/Component/Video.ts'), 'utf8')
        const shader = name => {
            const match = source.match(new RegExp('const ' + name + 'FragmentShader = `([^`]+)`'))
            if (!match) throw new Error('Missing FSR shader ' + name)
            return JSON.stringify(match[1])
        }
        config.plugins.push(new (require('webpack').DefinePlugin)({
            __FSR_EASU__: shader('easu'),
            __FSR_RCAS__: shader('rcas'),
        }))
        config.entry.background = './main/application.ts'
        config.entry.preload = './main/preload.ts'
        config.module.rules.push({
            test: /\.node$/,
            loader: "node-loader",
        })
        return config;
    },

    // webpack: (defaultConfig, env) => Object.assign(defaultConfig, {
    //     entry: {
    //       background: './main/application.ts',
    //     },
    //     module: {
    //         rules: [...(defaultConfig.module.rules ? defaultConfig.module.rules : []), {
    //             test: /\.node$/,
    //             loader: "node-loader",
    //         }]
    //     }
    //   }),
  };
