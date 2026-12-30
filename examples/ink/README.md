# Ink with use-m

From the repository root, run `node examples/ink/cli-example.mjs` to render a line of text and exit. Run `node examples/ink/interactive-example.mjs` in a terminal with raw input support. Press `+` or `-` to change the counter and `q` to quit.

Both scripts use [one package context](../../README.md#sharing-peer-dependencies) for Ink 5 and React 18. The first run downloads the packages. Ink renders terminal output, so use the [React counter](../react/browser-example.html) for a web page.
