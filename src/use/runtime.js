// Source fragment: fallback loading and the public use()/makeUse() runtime.
// Generated bundles concatenate this file; do not import it directly.

// Generic, mechanism-agnostic "try sources in order until one works" engine.
// Tries each `source` in order (optionally retrying each `maxAttemptsPerSource`
// times with linear backoff) and returns the first successful `load(source,
// attempt)` result. If every attempt fails it throws ONE clear, aggregated error
// listing every attempt — never just the cryptic last failure (issue #58).
//
// The aggregated error is an `AggregateError` whose `errors` holds every
// attempt's original error, so callers can inspect each failure as data. Each
// attempt's line in the message also names the chain of causes behind it
// (`baseUse` wraps import failures as "Failed to import module from '...'"
// with the real error as `cause`), so the message alone tells why each source
// failed, not only that it did (issue #81).
//
// This is the shared core reused by both resilient per-package CDN imports (see
// `makeUse` below) and the use-m bootstrap loader (`loadUseM` in load.mjs /
// load.cjs), so retry/fallback behaves identically everywhere it is used.
//
// @param {Array<unknown>} sources - ordered list of things to try (URLs, resolver keys, ...)
// @param {(source: unknown, attempt: number) => Promise<any>} load - loads one source; throws on failure
// @param {object} [options]
// @param {number} [options.maxAttemptsPerSource] - attempts per source (default 1)
// @param {number} [options.retryDelayMs] - base delay between retries, linear backoff (default 0)
// @param {(source: unknown) => string} [options.describeSource] - human label for a source in errors
// @param {string} [options.label] - what we were trying to do (used in the error message)
// @param {string} [options.hint] - extra guidance appended to the aggregated error
// @param {AbortSignal} [options.signal] - stops further attempts and retry delays once aborted
// @param {(text: string, prefix?: string) => string} [options.redact] - rewrites each attempt's line and the stop
//   reason before they join the message. Only attempts have a source and attempt prefix.
//
// Once `options.signal` aborts, no further attempt starts and a pending retry
// delay ends at once. The engine does not interrupt an attempt already in
// progress: `load` should watch the same signal itself, as `loadUseM` does. The
// thrown error then says how many of the planned attempts ran and why loading
// stopped, keeps the per-attempt lines and `errors`, and carries the abort
// reason as `cause` (issue #80).
const loadWithFallback = async (sources, load, options = {}) => {
  const {
    maxAttemptsPerSource = 1,
    retryDelayMs = 0,
    describeSource = (source) => String(source),
    label = 'load from any source',
    hint = '',
    signal,
    redact = (text) => text,
  } = options
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new Error(`Failed to ${label}: no sources were provided.`)
  }
  if (typeof load !== 'function') {
    throw new Error(`Failed to ${label}: a load function is required.`)
  }
  const failures = []
  const errors = []
  const isStopped = () => Boolean(signal && signal.aborted)
  attempts: for (const source of sources) {
    for (let attempt = 1; attempt <= maxAttemptsPerSource; attempt++) {
      if (isStopped()) break attempts
      try {
        return await load(source, attempt)
      } catch (error) {
        errors.push(error)
        const prefix = `${describeSource(source)} (attempt ${attempt}/${maxAttemptsPerSource}): `
        failures.push(redact(prefix + describeFailure(error), prefix))
        if (attempt < maxAttemptsPerSource && retryDelayMs > 0 && !isStopped()) {
          await abortableDelay(retryDelayMs * attempt, signal)
        }
      }
    }
  }
  const attemptList = failures.length > 0 ? 'Attempts:\n  - ' + failures.join('\n  - ') : 'Attempts: none'
  if (isStopped()) {
    const reason = abortReason(signal)
    const planned = sources.length * maxAttemptsPerSource
    throw aggregateErrors(
      errors,
      `Failed to ${label}: stopped after ${failures.length} of ${planned} planned attempts because ${redact(describeError(reason))}\n${attemptList}`,
      reason
    )
  }
  throw aggregateErrors(errors, `Failed to ${label}.${hint ? ' ' + hint : ''}\n${attemptList}`)
}

// `signal.reason`, or an `AbortError` on runtimes whose signals carry none.
const abortReason = (signal) => {
  if (signal.reason !== undefined) return signal.reason
  const error = new Error('This operation was aborted')
  error.name = 'AbortError'
  return error
}

// Wait `ms` milliseconds, or less when `signal` aborts first. The timer is
// cleared on abort so no runtime is left waiting on it.
const abortableDelay = (ms, signal) => new Promise((resolve) => {
  if (!signal || typeof signal.addEventListener !== 'function') {
    setTimeout(resolve, ms)
    return
  }
  const onAbort = () => {
    clearTimeout(timer)
    resolve()
  }
  const timer = setTimeout(() => {
    signal.removeEventListener('abort', onAbort)
    resolve()
  }, ms)
  signal.addEventListener('abort', onAbort, { once: true })
})

// At most this many causes are listed per attempt, so a cyclic or runaway
// `cause` chain cannot grow the aggregated message without bound.
const MAX_LISTED_CAUSES = 8

// `TypeError [ERR_INVALID_ARG_VALUE]: message`, the way Node.js names errors.
const describeError = (error) => {
  if (error === null || (typeof error !== 'object' && typeof error !== 'function')) {
    return String(error)
  }
  const name = error.name || 'Error'
  const code = error.code !== undefined && error.code !== null && error.code !== '' ? ` [${error.code}]` : ''
  return `${name}${code}: ${error.message ?? ''}`
}

// One attempt's reason: the error's own message, then one `caused by:` line
// per error in its `cause` chain. Continuation lines are indented so that a
// multi-line cause stays inside its attempt in the aggregated list.
const describeFailure = (error) => {
  const lines = [error && error.message ? error.message : String(error)]
  const seen = new Set([error])
  let cause = error !== null && error !== undefined ? error.cause : undefined
  while (cause !== undefined && cause !== null && !seen.has(cause) && seen.size <= MAX_LISTED_CAUSES) {
    seen.add(cause)
    lines.push(`caused by: ${describeError(cause)}`)
    cause = typeof cause === 'object' || typeof cause === 'function' ? cause.cause : undefined
  }
  return lines.join('\n').split('\n').join('\n      ')
}

// `AggregateError` keeps every attempt's error as data (`error.errors`).
// Runtimes that predate it get a plain `Error` with the same `errors` property.
// A `cause`, when given, is set even where the constructors ignore the option.
const aggregateErrors = (errors, message, cause) => {
  const error = typeof AggregateError === 'function'
    ? new AggregateError(errors, message)
    : new Error(message)
  if (!('errors' in error)) {
    Object.defineProperty(error, 'errors', { value: errors, enumerable: false, configurable: true, writable: true })
  }
  if (cause !== undefined) {
    Object.defineProperty(error, 'cause', { value: cause, enumerable: false, configurable: true, writable: true })
  }
  return error
}

// `use()` unwraps a namespace whose only meaningful export is `default`, so
// `const yargs = await use('yargs')` gets the function itself. Callers written
// for the namespace shape destructure `default` instead, which an unwrapped
// value lacks. A non-enumerable `default` self-reference keeps both forms
// working: `const { default: yargs } = await use('yargs')` too (issue #83).
// Primitives, frozen or sealed values, and values that already provide a
// `default` (own or inherited) are returned untouched.
const withDefaultAlias = (value) => {
  if ((typeof value === 'function' || (value !== null && typeof value === 'object'))
      && Object.isExtensible(value)
      && !('default' in value)) {
    try {
      Object.defineProperty(value, 'default', {
        value,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    } catch {
      // Proxies and exotic objects may refuse the property; return them as is.
    }
  }
  return value;
};

const importModuleNamespace = (modulePath, isJsonModule) => {
  const load = () => isJsonModule
    ? import(modulePath, { with: { type: 'json' } })
    : import(modulePath);
  if (typeof modulePath !== 'string') return load();

  const key = `${isJsonModule ? 'json' : 'import'}\0${modulePath}`;
  return reuseModuleLoad(key, load);
};

const callableNamespaces = new WeakMap()

const withCallableDefault = (namespace) => {
  if (callableNamespaces.has(namespace)) return callableNamespaces.get(namespace)

  // A bound function can be called and constructed without introducing its own
  // `prototype` property. Mirror the namespace's own properties so the proxy
  // can report their original descriptors and export order, even when sealed.
  const target = (function () {}).bind(null)
  delete target.name
  delete target.length
  Object.setPrototypeOf(target, Object.getPrototypeOf(namespace))
  Object.defineProperties(target, Object.getOwnPropertyDescriptors(namespace))
  Object.preventExtensions(target)

  const forwardsToDefault = (key) => key !== 'then' && typeof namespace.default === 'function'
  const callable = new Proxy(target, {
    apply: (_, receiver, args) => Reflect.apply(namespace.default, receiver, args),
    construct: (_, args, newTarget) => {
      const value = namespace.default
      return Reflect.construct(value, args, newTarget === callable ? value : newTarget)
    },
    // Read named exports live, giving them precedence over properties on the
    // function. An attached `then` is available through `.default` only, so
    // returning the view from an async loader cannot introduce a new thenable.
    get: (_, key) => {
      if (key in namespace) return namespace[key]
      return forwardsToDefault(key) ? namespace.default[key] : undefined
    },
    has: (_, key) => key in namespace || (forwardsToDefault(key) && key in namespace.default),
    ownKeys: () => Reflect.ownKeys(namespace),
    getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(namespace, key),
    defineProperty: (_, key, descriptor) => Reflect.defineProperty(namespace, key, descriptor),
    set: () => false,
  })
  callableNamespaces.set(namespace, callable)
  return callable
}

const baseUse = async (modulePath) => {
  // Dynamically import the module
  try {
    const importSpecifier = nativeWindowsPathToFileUrl(modulePath);
    const isJsonModule = /\.json(?:[?#].*)?$/i.test(modulePath);
    // Cache the namespace so subsequent reads still see live ESM bindings.
    const module = await importModuleNamespace(importSpecifier, isJsonModule);

    const value = module.default
    if (value === undefined) return module

    const metadataKeys = new Set(['default', '__esModule'])
    if (value === module['module.exports']) metadataKeys.add('module.exports')
    const keys = Object.keys(module)

    if (typeof value === 'function') {
      return keys.some(key => !metadataKeys.has(key))
        ? withCallableDefault(module)
        : withDefaultAlias(value)
    }

    // Preserve the legacy unwrapping rules for non-callable defaults.
    for (const key of [
      'Symbol(Symbol.toStringTag)', 'length', 'name', 'prototype', 'constructor',
      'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable',
    ]) metadataKeys.add(key)
    return keys.some(key => !metadataKeys.has(key)) ? module : withDefaultAlias(value)
  } catch (error) {
    // Deno's npm ESM imports require file extensions for legacy subpaths that
    // Node resolves automatically. Honor its explicit .js suggestion while
    // leaving package export maps and unrelated import errors unchanged.
    if (typeof Deno !== 'undefined' && modulePath.startsWith('npm:') && !modulePath.endsWith('.js') &&
        error.code === 'ERR_MODULE_NOT_FOUND' &&
        error.message.includes('Did you mean to import with the ".js" extension?') &&
        parseModuleSpecifier(modulePath.slice(4)).modulePath) {
      return baseUse(`${modulePath}.js`);
    }
    throw new Error(`Failed to import module from '${modulePath}'.`, { cause: error });
  }
}

const makeUse = async (options) => {
  let scriptPath = options?.scriptPath;
  const hasBrowserGlobals = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (!scriptPath && !hasBrowserGlobals && typeof global !== 'undefined' && typeof global['__filename'] !== 'undefined') {
    scriptPath = global['__filename'];
  }
  const metaUrl = options?.meta?.url;
  if (!scriptPath && metaUrl) {
    scriptPath = metaUrl;
  }
  // @use-m-default-script-path
  scriptPath = nativeWindowsPathToFileUrl(scriptPath);
  let protocol;
  if (scriptPath) {
    try {
      protocol = new URL(scriptPath).protocol;
    } catch {
      // If scriptPath is a local file path, convert it to file:// URL
      if (scriptPath.startsWith('/') || scriptPath.includes('\\')) {
        protocol = 'file:';
      }
    }
  }
  // Build the ordered chain of specifier resolvers to try. A single-entry chain
  // means "no fallback": an explicit user choice (function or name) and the local
  // npm/bun runtimes import exactly as before. The browser/HTTP and Deno network
  // defaults use a multi-host chain so a CDN outage falls back instead of failing.
  // `import` is an injectable low-level importer (defaults to baseUse) used for
  // dependency injection in tests and advanced setups.
  const importModule = typeof options?.import === 'function' ? options.import : baseUse;
  let resolverChain;
  if (Array.isArray(options?.specifierResolvers) && options.specifierResolvers.length > 0) {
    resolverChain = options.specifierResolvers;
  } else if (typeof options?.specifierResolver === 'function' || options?.specifierResolver) {
    resolverChain = [options.specifierResolver];
  } else {
    const isDenoRuntime = typeof Deno !== 'undefined';
    const isBunRuntime = typeof Bun !== 'undefined';
    const isBrowserRuntime = !isDenoRuntime && !isBunRuntime && hasBrowserGlobals;
    const isNodeRuntime = !isDenoRuntime && !isBunRuntime && !isBrowserRuntime && typeof process !== 'undefined' && Boolean(process.versions?.node);
    if (isBrowserRuntime || (protocol && (protocol === 'http:' || protocol === 'https:'))) {
      resolverChain = networkResolverChain;
    } else if (isDenoRuntime) {
      resolverChain = options?.packages === undefined ? denoResolverChain : ['denoNpm'];
    } else if (isBunRuntime) {
      resolverChain = ['bun'];
    } else {
      resolverChain = ['npm'];
    }
  }
  const packageContext = options?.packages === undefined ? undefined : createPackageContext(options.packages)
  if (packageContext && (resolverChain.length !== 1 || !['npm', 'bun', 'denoNpm'].includes(resolverChain[0]))) {
    throw new Error('A shared package context requires the npm, bun or denoNpm resolver.')
  }
  let pathResolver = options?.pathResolver;
  if (!pathResolver) {
    const isCJS = typeof module !== "undefined" && !!module.exports;
    const hasRequire = typeof require !== 'undefined';
    const hasScriptPath = scriptPath && (!protocol || protocol === 'file:');
    if (hasRequire && hasScriptPath) {
      if (isCJS) {
        pathResolver = require.resolve;
      } else {
        pathResolver = await import('node:module')
        .then(module => module.createRequire(scriptPath))
        .then(require => require.resolve);
      }
    } else if (hasRequire) {
      pathResolver = require.resolve;
    } else if (hasScriptPath) {
      pathResolver = await import('node:module')
        .then(module => module.createRequire(scriptPath))
        .then(require => require.resolve);
    } else {
      pathResolver = (path) => path;
    }
  }
  const loaderId = ++moduleLoaderId;
  return async (moduleSpecifier, providedCallerContext) => {
    const stack = new Error().stack;
    const hasCallOptions = providedCallerContext && typeof providedCallerContext === 'object';
    const resolverOptions = hasCallOptions
      ? { ...(options || {}), ...providedCallerContext } : options;

    // Use provided caller context or try to capture it from stack trace
    const callerContext = (typeof providedCallerContext === 'string' ? providedCallerContext : null) || extractCallerContext(stack);

    // Always try built-in resolver first
    const builtinModule = await resolvers.builtin(moduleSpecifier, pathResolver);
    if (builtinModule) {
      return builtinModule;
    }

    // Try relative path resolver second (for ./, ../, ../../, etc.)
    const relativeModule = await resolvers.relative(moduleSpecifier, pathResolver, callerContext);
    if (relativeModule) {
      return relativeModule;
    }

    // Reuse a previously imported package's path before checking the install
    // tree or retrying failed mirrors. Custom hooks and resolver settings can
    // change results per call, so let those requests resolve directly.
    const cacheKey = !hasCallOptions && importModule === baseUse &&
      (!options || (Object.getPrototypeOf(options) === Object.prototype &&
        Object.getOwnPropertyNames(options).every(key => packageCacheOptions.has(key)))) &&
      resolverChain.every(resolver => typeof resolver === 'string')
      ? getPackageCacheKey(loaderId, moduleSpecifier, resolverChain)
      : undefined;
    if (cacheKey !== undefined) {
      const entry = getModuleCacheEntry(cacheKey);
      if (entry) {
        try {
          return await baseUse(entry.value);
        } catch {
          if (moduleCache.get(cacheKey) === entry) moduleCache.delete(cacheKey);
        }
      }
    }
    const loadResolvedModule = async (modulePath) => {
      const loaded = await importModule(modulePath);
      if (cacheKey !== undefined) cacheModule(cacheKey, modulePath);
      return loaded;
    };

    // If not a built-in or relative module, resolve + import via the configured
    // resolver chain. A single-entry chain imports directly (preserving the
    // original behavior and error); a multi-entry chain falls back across CDN
    // mirrors via the shared loadWithFallback engine.
    if (resolverChain.length === 1) {
      const resolver = resolverChain[0];
      const resolverFunction = toResolverFunction(resolver);
      const pinned = packageContext && getContextSpecifier(packageContext, moduleSpecifier)
      if (pinned) {
        // Deno manages its own npm graph. Local managers need a single
        // node_modules tree instead of independent global aliases.
        const settings = resolver === 'denoNpm' ? resolverOptions : {
          ...resolverOptions,
          [contextModules]: await installPackageContext(packageContext, resolver, resolverOptions),
        }
        return loadResolvedModule(await resolverFunction(pinned, pathResolver, settings))
      }
      const modulePath = await resolverFunction(moduleSpecifier, pathResolver, resolverOptions);
      try {
        return await loadResolvedModule(modulePath);
      } catch (error) {
        if (resolver !== 'npm' || !isRecoverableNpmImportError(error, modulePath)) {
          throw error;
        }
        const repairedModulePath = await resolverFunction(
          moduleSpecifier,
          pathResolver,
          { ...(resolverOptions || {}), repair: true }
        );
        return loadResolvedModule(await cacheBustNpmModulePath(repairedModulePath));
      }
    }
    return loadWithFallback(
      resolverChain,
      async (resolver) => {
        const modulePath = await toResolverFunction(resolver)(moduleSpecifier, pathResolver);
        return loadResolvedModule(modulePath);
      },
      {
        label: `import '${moduleSpecifier}' from any CDN mirror`,
        describeSource: (resolver) => (typeof resolver === 'function' ? 'custom resolver' : String(resolver)),
      }
    );
  };
}

let __usePromise = null;
const use = async (moduleSpecifier, options) => {
  const stack = new Error().stack;

  // For Bun, we need to capture the stack trace before any other calls
  let bunCallerContext = null;
  if (typeof Bun !== 'undefined') {
    if (stack) {
      const lines = stack.split('\n');
      // Look for any .mjs file that's not use.mjs. Bun stack traces can use
      // either POSIX paths or native Windows drive-letter/UNC paths.
      for (const line of lines) {
        const match = line.match(/[(]?((?:\/|[A-Za-z]:[\\/]|\\\\)[^)\n]+?\.m?js)(?::\d+:\d+)?\)?/);
        if (match && !match[1].replaceAll('\\', '/').endsWith('/use.mjs')) {
          bunCallerContext = absolutePathToFileUrl(match[1]);
          break;
        }
      }
    }
  }

  // Capture the caller context here, before entering makeUse
  const callerContext = bunCallerContext || extractCallerContext(stack);

  if (options && typeof options === 'object') {
    const useInstance = await makeUse(options);
    return useInstance(moduleSpecifier, callerContext);
  }
  if (!__usePromise) {
    __usePromise = makeUse();
  }
  const useInstance = await __usePromise;
  return useInstance(moduleSpecifier, callerContext);
}
use.all = async (...moduleSpecifiers) => {
  if (!__usePromise) {
    __usePromise = makeUse();
  }
  const useInstance = await __usePromise;
  return Promise.all(moduleSpecifiers.map(useInstance));
}
