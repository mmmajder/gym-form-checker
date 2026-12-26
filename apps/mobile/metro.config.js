const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
// Bundle the pinned MediaPipe pose model so it can be passed to the native module as a local file.
if (!config.resolver.assetExts.includes('task')) {
  config.resolver.assetExts.push('task');
}
// Expo SQLite's web worker loads WebAssembly and uses SharedArrayBuffer.
if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}
const visionRoot = path.dirname(require.resolve('@mediapipe/tasks-vision'));
const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const handle = enhanceMiddleware?.(middleware, server) ?? middleware;
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    // MediaPipe loads its own worker assets by URL in the local web build.
    const asset = req.url?.match(/^\/pose-wasm\/(vision_wasm_(?:nosimd_)?internal\.(js|wasm))$/);
    if (asset) {
      res.setHeader(
        'Content-Type',
        asset[2] === 'wasm' ? 'application/wasm' : 'application/javascript',
      );
      return require('node:fs')
        .createReadStream(path.join(visionRoot, 'wasm', asset[1]))
        .on('error', next)
        .pipe(res);
    }
    return handle(req, res, next);
  };
};
module.exports = config;
