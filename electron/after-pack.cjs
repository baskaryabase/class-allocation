/**
 * electron-builder afterPack: the bundled server carries Prisma's query engine
 * for every platform (see next.config.ts). Keep only the one this build runs on.
 */
const fs = require('node:fs');
const path = require('node:path');

const KEEP = {
  // electron-builder arch enum: 0 ia32, 1 x64, 2 armv7l, 3 arm64, 4 universal
  darwin: { 1: 'darwin', 3: 'darwin-arm64' },
  win32: { 1: 'windows' },
};

function walk(dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else visit(full);
  }
}

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName;
  const target = KEEP[platform]?.[context.arch];
  if (!target) throw new Error(`No Prisma engine mapping for ${platform}/${context.arch}`);

  const resources =
    platform === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources');
  const server = path.join(resources, 'server');

  // electron-builder's extraResources skips node_modules and dot-folders, which
  // is most of a standalone server, so the hook copies the tree itself.
  const standalone = path.join(context.packager.projectDir, '.next', 'standalone');
  const statics = path.join(context.packager.projectDir, '.next', 'static');
  if (!fs.existsSync(path.join(standalone, 'server.js'))) {
    throw new Error('.next/standalone is missing: run `npm run desktop:build` first.');
  }
  fs.rmSync(server, { recursive: true, force: true });
  fs.cpSync(standalone, server, { recursive: true, dereference: true });
  fs.cpSync(statics, path.join(server, '.next', 'static'), { recursive: true });
  // The migration runner needs the server's node_modules (@prisma/client) beside it.
  fs.copyFileSync(path.join(context.packager.projectDir, 'electron', 'migrate.cjs'), path.join(server, 'migrate.cjs'));

  let kept = 0;
  walk(server, (file) => {
    const name = path.basename(file);
    const isEngine = /^(libquery_engine|query_engine)-/.test(name) && /\.(node|dylib\.node|dll\.node)$/.test(name);
    if (!isEngine) return;
    if (name.includes(`-${target}.`)) kept++;
    else fs.rmSync(file);
  });
  if (kept === 0) throw new Error(`Prisma engine for ${target} not found under ${server}`);

  // Next copies the project's .env into the standalone bundle. It holds
  // development credentials and must never ship; the shell passes every
  // setting the server needs through its environment instead.
  for (const name of fs.readdirSync(server)) if (name.startsWith('.env')) fs.rmSync(path.join(server, name));

  // Build-time only: the Prisma CLI's engines and the TypeScript compiler, and sharp (the app never uses next/image's optimiser).
  for (const rel of ['node_modules/@prisma/engines', 'node_modules/prisma', 'node_modules/typescript', 'node_modules/@img']) {
    fs.rmSync(path.join(server, rel), { recursive: true, force: true });
  }
};
