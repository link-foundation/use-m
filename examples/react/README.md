# React with use-m

Run `node examples/react/node-example.mjs` from the repository root. It loads the JSX runtime, React and React DOM's server renderer from [one package context](../../README.md#sharing-peer-dependencies). The rendered heading gets its text from a context provider.

For the browser example, serve the repository root with `python3 -m http.server 8000 --bind 127.0.0.1` and open [the counter](http://127.0.0.1:8000/examples/react/browser-example.html). The page imports the local use-m bundle and downloads React and React DOM from esm.sh. Click the button to exercise the state hook. The renderer URL pins React with esm.sh's `deps` parameter. The `%40` in the query encodes the dependency version separator.
