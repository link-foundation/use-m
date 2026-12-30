import { makeUse } from '../../use.mjs'

const use = await makeUse({ packages: { react: '18.3.1', ink: '5.2.1' } })
const [React, { render, Text, useApp, useInput }] = await Promise.all([use('react'), use('ink')])

function Counter() {
  const { exit } = useApp()
  const [count, setCount] = React.useState(0)
  useInput(key => {
    if (key === '+') setCount(value => value + 1)
    if (key === '-') setCount(value => value - 1)
    if (key === 'q') exit()
  })
  return React.createElement(Text, null, `Counter: ${count}   (+/- to change, q to quit)`)
}

await render(React.createElement(Counter)).waitUntilExit()
