import { makeUse } from '../../use.mjs'

const use = await makeUse({ packages: { react: '18.3.1', 'react-dom': '18.3.1' } })
const [React, { jsx }, { renderToString }] = await Promise.all([
  use('react'), use('react/jsx-runtime'), use('react-dom/server'),
])

const Greeting = React.createContext('missing')
function App() {
  const greeting = React.useContext(Greeting)
  return jsx('h1', { children: greeting })
}

console.log(renderToString(jsx(Greeting.Provider, {
  value: 'Hello from React with use-m!',
  children: jsx(App, {}),
})))
