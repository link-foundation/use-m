// Deno prefetches literal dynamic imports even inside skipped browser
// suites. Resolve browser-only dependencies when Node or Bun requests them.
export const browserDependency = (name) => import(name)
