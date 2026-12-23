// Copyright (C) 2017-2023 Smart code 203358507

const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { promisify } = require('util');
const { execSync } = require('child_process');
const webpack = require('webpack');
const threadLoader = require('thread-loader');
const HtmlWebPackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const WorkboxPlugin = require('workbox-webpack-plugin');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const TerserPlugin = require('terser-webpack-plugin');
const packageJson = require('./package.json');

const COMMIT_HASH = 'linux-' + Date.now();
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const precompressAssets = {
    apply(compiler) {
        compiler.hooks.thisCompilation.tap('PrecompressAssets', (compilation) => {
            compilation.hooks.processAssets.tapPromise({
                name: 'PrecompressAssets',
                stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER,
            }, async () => {
                for (const { name, source } of compilation.getAssets()) {
                    if (!/\.(js|css|wasm)$/.test(name) || source.size() < 65536) continue;
                    const input = source.buffer();
                    const compressed = await brotli(input, {
                        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
                    });
                    if (compressed.length < input.length) {
                        compilation.emitAsset(`${name}.br`, new webpack.sources.RawSource(compressed));
                    }
                    const fallback = await gzip(input);
                    if (fallback.length < input.length) {
                        compilation.emitAsset(`${name}.gz`, new webpack.sources.RawSource(fallback));
                    }
                }
            });
        });
    },
};

const THREAD_LOADER = {
    loader: 'thread-loader',
    options: {
        name: 'shared-pool',
        workers: os.cpus().length,
    },
};

threadLoader.warmup(
    THREAD_LOADER.options,
    [
        'babel-loader',
        'ts-loader',
        'css-loader',
        'postcss-loader',
        'less-loader',
    ],
);

module.exports = (env, argv) => ({
    mode: argv.mode,
    devtool: argv.mode === 'production' ? 'source-map' : 'eval-source-map',
    entry: {
        main: './src/index.js',
        worker: './src/core/workerEntry.js'
    },
    output: {
        path: path.join(__dirname, 'build'),
        filename: `${COMMIT_HASH}/scripts/[name].js`,
        chunkFilename: `${COMMIT_HASH}/scripts/[name].[contenthash:8].js`,
        clean: true,
    },
    module: {
        rules: [
            {test: /stremio-video.*[/]src[/]mediaCapabilities[.]js$/, use: path.resolve(__dirname,'tools/linuxCapabilities.cjs')},
            {test: /withStreamingServer[.]js$/, use: path.resolve(__dirname,'tools/linuxDirect.cjs')},
            {test: /HTMLVideo[.]js$/, use: path.resolve(__dirname,'tools/linux.cjs')},
            {
                test: /[\\/]withHTMLSubtitles[\\/]withHTMLSubtitles\.js$/,
                use: path.resolve(__dirname, 'tools/videoSubtitleLoader.cjs')
            },
            {
                test: /[\\/]ShellVideo[\\/]ShellVideo\.js$/,
                use: path.resolve(__dirname, 'tools/nativePlaybackLoader.cjs')
            },
            {
                test: /\.js$/,
                exclude: /node_modules/,
                use: [
                    THREAD_LOADER,
                    {
                        loader: 'babel-loader',
                        options: {
                            presets: [
                                '@babel/preset-env',
                                '@babel/preset-react'
                            ],
                        }
                    }
                ]
            },
            {
                test: /\.(ts|tsx)$/,
                exclude: /node_modules/,
                use: [
                    THREAD_LOADER,
                    {
                        loader: 'ts-loader',
                        options: {
                            happyPackMode: true,
                        }
                    }
                ]
            },
            {
                test: /\.less$/,
                exclude: /node_modules/,
                use: [
                    {
                        loader: MiniCssExtractPlugin.loader,
                        options: {
                            esModule: false
                        }
                    },
                    THREAD_LOADER,
                    {
                        loader: 'css-loader',
                        options: {
                            esModule: false,
                            importLoaders: 2,
                            modules: {
                                namedExport: false,
                                localIdentName: '[local]-[hash:base64:5]'
                            }
                        }
                    },
                    {
                        loader: 'postcss-loader',
                        options: {
                            postcssOptions: {
                                plugins: [
                                    ['cssnano', {
                                        preset: [
                                            'advanced',
                                            {
                                                autoprefixer: {
                                                    add: true,
                                                    remove: true,
                                                    flexbox: false,
                                                    grid: false
                                                },
                                                cssDeclarationSorter: true,
                                                calc: false,
                                                colormin: false,
                                                convertValues: false,
                                                discardComments: {
                                                    removeAll: true,
                                                },
                                                discardOverridden: false,
                                                discardUnused: false,
                                                mergeIdents: false,
                                                normalizeDisplayValues: false,
                                                normalizePositions: false,
                                                normalizeRepeatStyle: false,
                                                normalizeUnicode: false,
                                                normalizeUrl: false,
                                                reduceIdents: false,
                                                reduceInitial: false,
                                                zindex: false
                                            }
                                        ]
                                    }]
                                ]
                            }
                        }
                    },
                    {
                        loader: 'less-loader',
                        options: {
                            lessOptions: {
                                strictMath: true,
                                ieCompat: false
                            }
                        }
                    }
                ]
            },
            {
                test: /\.(ttf|woff2)$/,
                exclude: /node_modules/,
                type: 'asset/resource',
                generator: {
                    filename: 'fonts/[name][ext][query]'
                }
            },
            {
                test: /\.(png|jpe?g|svg)$/,
                exclude: /node_modules/,
                resourceQuery: /inline/,
                type: 'asset/inline'
            },
            {
                test: /\.(png|jpe?g|svg)$/,
                exclude: /node_modules/,
                resourceQuery: { not: [/inline/] },
                type: 'asset/resource',
                generator: {
                    filename: 'images/[name][ext][query]'
                }
            },
            {
                test: /\.wasm$/,
                type: 'asset/resource',
                generator: {
                    filename: `${COMMIT_HASH}/binaries/[name][ext][query]`
                }
            }
        ]
    },
    resolve: {
        extensions: ['.tsx', '.ts', '.js', '.json', '.less', '.wasm'],
        alias: {
            'stremio': path.resolve(__dirname, 'src'),
            'stremio-router': path.resolve(__dirname, 'src', 'router')
        }
    },
    devServer: {
        host: '0.0.0.0',
        static: false,
        hot: false,
        server: 'https',
        liveReload: false
    },
    optimization: {
        minimize: true,
        minimizer: [
            new TerserPlugin({
                test: /\.js$/,
                extractComments: false,
                terserOptions: {
                    ecma: 2020,
                    mangle: true,
                    warnings: false,
                    output: {
                        comments: false,
                        beautify: false,
                        wrap_iife: true
                    }
                }
            })
        ]
    },
    plugins: [
        new webpack.NormalModuleReplacementPlugin(/^\.\/createTorrent$/, (resource) => {
            if (path.basename(resource.context) === 'withStreamingServer') {
                resource.request = path.resolve(__dirname, 'src/enhancements/bingeSync/createEpisodeTorrent.js');
            }
        }),
        new webpack.ProgressPlugin(),
        new webpack.EnvironmentPlugin({
            SENTRY_DSN: null,
            ...env,
            SERVICE_WORKER_DISABLED: false,
            DEBUG: argv.mode !== 'production',
            VERSION: packageJson.version,
            COMMIT_HASH
        }),
        new webpack.ProvidePlugin({
            Buffer: ['buffer', 'Buffer']
        }),
        argv.mode === 'production' &&
            new WorkboxPlugin.GenerateSW({
                exclude: [/\.map$/, /^manifest.*\.js$/, /\.(br|gz)$/, /i18n-/],
                maximumFileSizeToCacheInBytes: 20000000,
                clientsClaim: true,
                skipWaiting: false,
                runtimeCaching: [{
                    urlPattern: /^https:\/\/(?:www\.)?gravatar\.com\/avatar\//,
                    handler: 'StaleWhileRevalidate',
                    options: {
                        cacheName: 'gravatar-images',
                        cacheableResponse: {
                            statuses: [0, 200],
                        },
                        expiration: {
                            maxEntries: 20,
                            maxAgeSeconds: 30 * 24 * 60 * 60,
                            purgeOnQuotaError: true,
                        },
                    },
                }],
            }),
        argv.mode === 'production' && precompressAssets,
        new CopyWebpackPlugin({
            patterns: [
                { from: 'assets/favicons', to: 'favicons' },
                { from: 'assets/images', to: 'images' },
                { from: 'assets/screenshots/*.webp', to: 'screenshots/[name][ext]' },
                { from: '.well-known', to: '.well-known' },
                { from: 'manifest.json', to: 'manifest.json' },
            ]
        }),
        new MiniCssExtractPlugin({
            filename: `${COMMIT_HASH}/styles/[name].css`
        }),
        new HtmlWebPackPlugin({
            template: './src/index.html',
            inject: false,
            excludeChunks: ['worker'],
            scriptLoading: 'defer',
            faviconsPath: 'favicons',
            imagesPath: 'images',
            commitHash: COMMIT_HASH,
        }),
    ].filter(Boolean)
});
