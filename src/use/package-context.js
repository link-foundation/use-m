// A group of exact pins is installed as one project so a renderer and its
// caller can see the same peer. Ordinary versioned aliases stay independent.
const createPackageContext = (packages) => {
  if (!packages || typeof packages !== 'object' || Array.isArray(packages) || !Object.keys(packages).length) {
    throw new TypeError('packages must map package names to exact versions.')
  }
  const pins = new Map()
  for (const name of Object.keys(packages).sort()) {
    const version = packages[name]
    if (!/^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i.test(name) ||
        typeof version !== 'string' || npmSemver.valid(version) !== version) {
      throw new TypeError(`Invalid package pin for '${name}'. Use a package name and an exact version.`)
    }
    pins.set(name, version)
  }
  return pins
}

const getContextSpecifier = (pins, moduleSpecifier) => {
  const { packageName, version, modulePath } = parseModuleSpecifier(moduleSpecifier)
  if (!pins.has(packageName)) return
  if (modulePath.split(/[\\/]/).includes('..')) {
    throw new Error(`Package subpath '${modulePath}' cannot leave '${packageName}'.`)
  }
  if (moduleSpecifier !== packageName + modulePath && version !== pins.get(packageName)) {
    throw new Error(`'${moduleSpecifier}' conflicts with the package context pin ${packageName}@${pins.get(packageName)}.`)
  }

  return `${packageName}@${pins.get(packageName)}${modulePath}`
}

const installPackageContext = async (pins, manager, options) => {
  const path = await import('node:path')
  const { homedir } = await import('node:os')
  const { createHash } = await import('node:crypto')
  const { mkdir, mkdtemp, readFile, rename, rm, writeFile } = await import('node:fs/promises')
  const { exec } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const env = { ...(options.env || process.env) }
  const registry = options.registry ?? options.npmRegistry
  if (registry) env.npm_config_registry = String(registry)
  const debug = createResolverDebug(options, env)
  const home = env.HOME || env.USERPROFILE || homedir()
  const cache = path.resolve(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'use-m', 'contexts')
  const manifest = JSON.stringify({ private: true, dependencies: Object.fromEntries(pins) })
  const key = createHash('sha256').update(JSON.stringify([
    manifest, manager, process.platform, process.arch, process.versions.modules,
    env.npm_config_registry || env.NPM_CONFIG_REGISTRY, env.npm_config_userconfig || env.NPM_CONFIG_USERCONFIG,
  ])).digest('hex')
  const root = path.join(cache, key)
  const isInstalled = async () => {
    try {
      return await readFile(path.join(root, 'package.json'), 'utf8') === manifest
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  }

  // Build outside the final path. Concurrent processes may race to publish
  // the same tree, but readers never see a partially extracted installation.
  await dedupeNpmInstall(root, root, async () => {
    if (await isInstalled()) {
      debug(2, `reusing ${manager} package context ${key}`)
      return
    }
    debug(1, `installing ${manager} package context for ${[...pins.keys()].join(', ')}`)
    await mkdir(cache, { recursive: true })
    const staging = await mkdtemp(path.join(cache, '.install-'))
    try {
      await writeFile(path.join(staging, 'package.json'), manifest)
      const command = manager === 'bun'
        ? 'bun install --no-save'
        : 'npm install --global=false --no-audit --no-fund --package-lock=false'
      await promisify(exec)(command, { cwd: staging, env })
      // Do not publish a successful no-op (for example npm's dry-run mode).
      for (const [name, version] of pins) {
        const file = path.join(staging, 'node_modules', name, 'package.json')
        if (JSON.parse(await readFile(file, 'utf8')).version !== version) {
          throw new Error(`Expected ${name}@${version} in the installed package context.`)
        }
      }
      try {
        await rename(staging, root)
      } catch (error) {
        if (!await isInstalled()) throw error
      }
    } catch (error) {
      throw new Error(`Failed to install package context with ${manager} (${[...pins.keys()].join(', ')}).`, { cause: error })
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  })
  return path.join(root, 'node_modules')
}
