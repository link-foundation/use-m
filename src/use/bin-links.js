// Source fragment: the global executables npm links for use-m's npm aliases.
// Generated bundles concatenate this file; do not import it directly.
//
// `npm install -g <alias>@npm:<package>@<version>` links every executable the
// package declares into the one directory that all global packages share. Every
// versioned alias of a package therefore competes for the same names (issue
// #73), and an alias that use-m deletes after a failed install used to leave
// its links pointing at nothing. npm refuses to replace a link that points
// outside the package it installs (EEXIST), so one dangling link blocked every
// later install of that package until someone deleted it by hand (issue #78).
//
// use-m keeps linking executables on the first attempt. `--no-bin-links` also
// skips the `node_modules/.bin` links of dependencies, and install scripts such
// as `prebuild-install || node-gyp rebuild` run those (see
// experiments/issue-78/no-bin-links-dependency-scripts.sh).

// read-cmd-shim's patterns for the shims npm writes for each executable on
// Windows: `<name>.cmd`, `<name>.ps1` and the extensionless `<name>` (sh).
const binShimTargetPatterns = {
  '.cmd': /"%(?:~dp0|dp0%)\\([^"]+?)"\s+%[*]/,
  '.ps1': /"[$]basedir[/]([^"]+?)"\s+[$]args/,
  '': /"[$]basedir[/]([^"]+?)"\s+"[$]@"/,
};
// npm's shims are a few hundred bytes. Larger files are never read.
const binShimMaxBytes = 64 * 1024;

const createAliasBinLinks = ({ path, readdir, readFile, readlink, stat, unlink, debug }) => {
  // npm links global executables into <prefix>/bin, next to
  // <prefix>/lib/node_modules, on POSIX, and into <prefix> itself, next to
  // <prefix>/node_modules, on Windows.
  const getBinDirectory = (globalModulesPath) => {
    const parent = path.dirname(globalModulesPath);
    return path.basename(parent) === 'lib' ? path.join(path.dirname(parent), 'bin') : parent;
  };

  // Shims exist only on Windows or in a Windows-style prefix. POSIX bin
  // directories such as /usr/bin are full of unrelated binaries that must not
  // be read.
  const readsShims = (globalModulesPath) =>
    process.platform === 'win32' || getBinDirectory(globalModulesPath) === path.dirname(globalModulesPath);

  // The absolute path an executable link or shim points at, or null when the
  // entry is neither.
  const readBinTarget = async (binPath, shims) => {
    try {
      return path.resolve(path.dirname(binPath), await readlink(binPath));
    } catch {
      if (!shims) {
        return null;
      }
    }
    try {
      const stats = await stat(binPath);
      if (!stats.isFile() || stats.size > binShimMaxBytes) {
        return null;
      }
      const extension = path.extname(binPath).toLowerCase();
      const pattern = binShimTargetPatterns[extension] ?? binShimTargetPatterns[''];
      const match = (await readFile(binPath, 'utf8')).match(pattern);
      return match ? path.resolve(path.dirname(binPath), match[1].replace(/\\/g, '/')) : null;
    } catch {
      return null;
    }
  };

  // The top-level directory of the global root that contains `target`, or null
  // when `target` lies outside the global root.
  const getOwnerAlias = (globalModulesPath, target) => {
    const relativeTarget = path.relative(globalModulesPath, target);
    if (!relativeTarget
      || path.isAbsolute(relativeTarget)
      || relativeTarget === '..'
      || relativeTarget.startsWith(`..${path.sep}`)) {
      return null;
    }
    return relativeTarget.split(path.sep)[0];
  };

  // Any error other than "does not exist" counts as existing, so a link is
  // never removed because of a permission problem or a transient failure.
  const targetExists = async (target) => {
    try {
      await stat(target);
      return true;
    } catch (error) {
      return error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR';
    }
  };

  // Ownership is decided from where the link points. A dangling link carries no
  // package.json to read, and nothing else tells who created it.
  const getAliasBinLink = async (binPath, globalModulesPath, shims = readsShims(globalModulesPath)) => {
    const target = await readBinTarget(binPath, shims);
    const ownerAlias = target && getOwnerAlias(globalModulesPath, target);
    return ownerAlias ? { binPath, target, ownerAlias } : null;
  };

  const unlinkBin = async ({ binPath, target }, reason, shims) => {
    // Other aliases use independent locks and can replace the executable
    // while we check its owner. Recheck the link just before unlinking it.
    if (await readBinTarget(binPath, shims) !== target) {
      return false;
    }
    try {
      await unlink(binPath);
      debug(1, `removed ${reason} executable link ${binPath}`);
      return true;
    } catch (error) {
      debug(1, `could not remove ${reason} executable link ${binPath}: ${error?.code ?? error}`);
      return false;
    }
  };

  // Best effort: unlink every global executable that points into the global
  // root and that `owned(link)` accepts. Returns the removed paths.
  const removeBinLinks = async (globalModulesPath, reason, owned) => {
    const binDirectory = getBinDirectory(globalModulesPath);
    const shims = readsShims(globalModulesPath);
    let entries;
    try {
      entries = await readdir(binDirectory, { withFileTypes: true });
    } catch (error) {
      debug(2, `could not list executable directory ${binDirectory}: ${error?.code ?? error}`);
      return [];
    }
    const removed = [];
    for (const entry of entries) {
      if (!entry.isSymbolicLink() && !(shims && entry.isFile())) {
        continue;
      }
      const link = await getAliasBinLink(path.join(binDirectory, entry.name), globalModulesPath, shims);
      if (link && await owned(link) && await unlinkBin(link, reason, shims)) {
        removed.push(link.binPath);
      }
    }
    return removed;
  };

  // Called whenever use-m deletes an alias directory, so the executables npm
  // linked into it do not outlive it.
  const removeAliasBinLinks = (packagePath) => {
    const alias = path.basename(packagePath);
    return removeBinLinks(path.dirname(packagePath), 'orphaned', async link => link.ownerAlias === alias);
  };

  // Flattened scoped names and packages containing "-v-" can share an
  // alias prefix. A manifest, when present, must confirm ownership even
  // for a broken executable. Only a missing manifest permits path-only
  // recovery, and only when the executable target is also missing.
  const classifyAliasBin = async (link, { globalModulesPath, aliasPrefix, packageName, alias }) => {
    if (!link || link.ownerAlias === alias || !link.ownerAlias.startsWith(aliasPrefix)
      || link.ownerAlias === aliasPrefix) {
      return null;
    }
    const stale = !await targetExists(link.target);
    try {
      const manifest = JSON.parse(
        await readFile(path.join(globalModulesPath, link.ownerAlias, 'package.json'), 'utf8')
      );
      if (manifest.name !== packageName) {
        return null;
      }
    } catch (error) {
      if (!stale || error?.code !== 'ENOENT') {
        return null;
      }
    }
    return { ...link, stale };
  };

  // Multiple bins can each block the retry. Apply the same ownership
  // checks to every candidate as to the one npm reported.
  const removeStaleAliasBinLinks = (context) => removeBinLinks(
    context.globalModulesPath,
    'stale',
    async link => (await classifyAliasBin(link, context))?.stale
  );

  const findAliasBinConflict = async (errorText, context) => {
    const pathMatch = errorText.match(/(?:^|\n)npm (?:error|ERR!) path ([^\r\n]+)/);
    if (!/\bEEXIST\b/.test(errorText) || !pathMatch) {
      return null;
    }
    // npm can report EEXIST for other files too. Never authorize cleanup
    // or a forced retry based on a path outside the global bin directory.
    const binPath = pathMatch[1].trim();
    const { globalModulesPath } = context;
    if (!path.isAbsolute(binPath) || path.relative(getBinDirectory(globalModulesPath), path.dirname(binPath))) {
      return null;
    }
    return classifyAliasBin(await getAliasBinLink(binPath, globalModulesPath), context);
  };

  return { findAliasBinConflict, removeAliasBinLinks, removeStaleAliasBinLinks };
};
