import { makeUse } from '../../use.mjs'

const use = await makeUse({ packages: { react: '18.3.1', ink: '5.2.1' } })
const [React, { render, Text, Box }] = await Promise.all([use('react'), use('ink')])

function App() {
  const [message] = React.useState('Hello from Ink with use-m!')
  return React.createElement(Box, null, React.createElement(Text, { color: 'green' }, message))
}

const app = render(React.createElement(App))
app.unmount()
