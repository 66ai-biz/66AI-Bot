// electron-builder's beforePack hook. The native modules go into the package as npm installed them
// (npmRebuild: false), so they fit only the architecture of the Node that ran npm. An app built for
// another architecture would carry them and not start, so such a build stops here.
import { Arch } from 'electron-builder'
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { patchRuntimeUi } from './patch-runtime-ui.mjs'
import { preparePrimaryRuntime, runtimeTarget } from './prepare-runtime.mjs'

// Every release used a fresh `-c.directories.output=dist-packN` (SAFE_DELETE blocks
// removing the previous one by hand), so the app dir collected a pile of old installers.
// A build now drops its predecessors as it starts, keeping only the directory it writes.
const PACK_DIR = /^dist-pack\d*$/

/**
 * Remove stale `dist-pack*` output siblings of the directory this build writes into.
 * A build with no such outDir (a test mock, a CI mac build using another layout) is a no-op.
 * @returns {string[]} the names that were removed
 */
export function cleanOldPacks(appDir, outDir) {
  const current = outDir === undefined || outDir === null ? '' : basename(resolve(outDir))
  if (!PACK_DIR.test(current)) return []
  const removed = []
  for (const entry of readdirSync(appDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !PACK_DIR.test(entry.name) || entry.name === current) continue
    try {
      rmSync(join(appDir, entry.name), { recursive: true, force: true })
      removed.push(entry.name)
    } catch { /* a locked old dir (a running app) must never stop this build */ }
  }
  return removed
}

const WHERE = {
  darwin: { x64: 'on an Intel Mac, or under Rosetta with an x64 Node', arm64: 'on a Mac with Apple silicon' },
}

/** @returns {string | undefined} why this Node cannot build an app for `target` */
export function archProblem({ target, platform, host = process.arch, targets = [] }) {
  // electron-builder packs a universal app one architecture at a time: the hook only sees the
  // inner x64/arm64 builds, so a universal request is known from the requested targets.
  if (target === 'universal' || targets.includes('universal')) return 'A universal app would need the native modules of both architectures. Build one app per architecture.'
  if (target === host) return undefined
  const where = WHERE[platform]?.[target] ?? `with an ${target} Node`
  return `This Node runs on ${host}, so npm installed ${host} native modules, and an ${target} app with them would not start. Install the dependencies and build ${where}.`
}

/**
 * The Office payload the package ships next to the asar through extraResources; it must
 * match the package's own platform and architecture, which the arch check guarantees.
 * @param {*} context - electron-builder's beforePack context.
 * @returns {{ target: string, output: string, cache: string, version: string }}
 */
export function officeRuntimeRequest(context) {
  const target = runtimeTarget(context.electronPlatformName, Arch[context.arch])
  if (target === undefined) throw new Error(`No Office runtime payload for ${context.electronPlatformName} ${Arch[context.arch]}.`)
  // The context's packager is the PlatformPackager; the app directory lives on its Packager
  // (.info), exposed directly as projectDir. For this one-package app they are the same.
  const appDir = context.packager.appDir ?? context.packager.projectDir
  return {
    target,
    output: join(appDir, 'build', 'runtime'),
    cache: process.env.AIBOT_RUNTIME_CACHE ?? join(appDir, 'build', 'runtime-cache'),
    version: context.packager?.appInfo?.version
      ?? JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  }
}

// npm's `file:../66ai-bot` dependency is copied into node_modules at install time and is not
// refreshed when the plugin source changes locally. Electron-builder packs that stale copy,
// so the installer can carry an old plugin even though app/package.json has a new version.
// Sync the source tree into the installed copy on every build and verify the two agree.
const PLUGIN_SKIP = new Set([
  'node_modules', 'test', 'dev', 'scripts', 'dist', '.git',
  '.gitignore', '.gitattributes', '.npmrc', '.oxlintrc.json', 'package-lock.json',
])

export function syncPluginSource(appDir, sourceDir = resolve(appDir, '..', '66ai-bot')) {
  const target = join(appDir, 'node_modules', '66ai-bot')
  const appPkg = join(appDir, 'package.json')
  const sourcePkg = join(sourceDir, 'package.json')
  if (!existsSync(sourcePkg) || !existsSync(appPkg)) return false
  const sourceVersion = JSON.parse(readFileSync(sourcePkg, 'utf8')).version
  const appVersion = JSON.parse(readFileSync(appPkg, 'utf8')).version
  if (sourceVersion !== appVersion) {
    throw new Error(`Plugin version ${sourceVersion} does not match app version ${appVersion}; sync them before packing.`)
  }
  cpSync(sourceDir, target, {
    recursive: true,
    force: true,
    filter: (path) => {
      const rel = relative(sourceDir, path)
      return rel === '' || !PLUGIN_SKIP.has(rel.split(sep)[0])
    },
  })
  const installedVersion = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).version
  if (installedVersion !== appVersion) {
    throw new Error(`Installed plugin ${installedVersion} still does not match app ${appVersion}.`)
  }
  return true
}

export async function beforePack(context, prepare = preparePrimaryRuntime) {
  // Drop earlier releases' output before this one is staged; keep only context.outDir.
  if (context.outDir) {
    const removed = cleanOldPacks(dirname(resolve(context.outDir)), context.outDir)
    if (removed.length) console.log(`[before-pack] removed old installers: ${removed.join(', ')}`)
  }
  const targets = []
  for (const archToNames of context.packager?.packagerOptions?.targets?.values() ?? [])
    for (const arch of archToNames.keys()) targets.push(Arch[arch])
  const problem = archProblem({ target: Arch[context.arch], platform: context.electronPlatformName, targets })
  if (problem !== undefined) throw new Error(problem)
  // Refresh the local `file:` dependency so the asar carries the current plugin source,
  // then restore the patched upstream bundles the app ships.
  const appDir = context.packager?.appDir ?? context.packager?.projectDir
  if (appDir) syncPluginSource(appDir)
  await patchRuntimeUi()
  await prepare(officeRuntimeRequest(context))
}
