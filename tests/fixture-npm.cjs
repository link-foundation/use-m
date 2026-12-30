const { execFileSync } = require('node:child_process')
const path = require('node:path')

// Windows ships npm.cmd beside node.exe. When Bun or Deno launches the
// test outside npm, locate Node's npm CLI and keep each path a single arg.
module.exports = function npm(args, cwd) {
  const options = { cwd, encoding: 'utf8', timeout: 20000 }
  if (process.platform !== 'win32') return execFileSync('npm', args, options)

  const node = execFileSync('node', ['-p', 'process.execPath'], options).trim()
  const cli = process.env.npm_execpath?.endsWith('npm-cli.js')
    ? process.env.npm_execpath
    : path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  return execFileSync(node, [cli, ...args], options)
}
