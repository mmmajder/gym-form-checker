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
module.exports = config;
