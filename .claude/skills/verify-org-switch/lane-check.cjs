// RENDER_FIRST の根拠を、apps/web に入っている react-dom で確かめる。
// イベントの外の setState（DefaultLane）が保留中のとき、useSyncExternalStore の更新や transition が、
// その setState を含まない描画を起こさないことを見る。
// 使い方: node .claude/skills/verify-org-switch/lane-check.cjs apps/web
//         NODE_ENV=production を付けると本番版の react-dom で確かめる
const { createRequire } = require('node:module')
const { resolve } = require('node:path')

const req = createRequire(resolve(process.argv[2] ?? 'apps/web', 'package.json'))
const { JSDOM } = req('jsdom')
const dom = new JSDOM('<!doctype html><div id="root"></div>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = false
const React = req('react')
const { createRoot } = req('react-dom/client')
const h = React.createElement

let value = 0
const listeners = new Set()
const store = {
  subscribe: (l) => { listeners.add(l); return () => listeners.delete(l) },
  get: () => value,
  set: (v) => { value = v; for (const l of listeners) l() },
}
const log = []
let setSwitching, setSelected, setChildTransition
// TasksRoute とダッシュボードの相当。store は query の observer と router の store の相当
function Child({ selected }) {
  const v = React.useSyncExternalStore(store.subscribe, store.get)
  const [t, setT] = React.useState(0)
  setChildTransition = setT
  log.push(`child selected=${selected} store=${v} t=${t}`)
  return null
}
// OrganizationWorkspace の相当。switching の間は WorkspaceContent と同じく子を外す
function Parent() {
  const [switching, s1] = React.useState(false)
  const [selected, s2] = React.useState('A')
  setSwitching = s1
  setSelected = s2
  log.push(`parent switching=${switching} selected=${selected}`)
  return switching ? null : h(Child, { selected })
}
const tick = () => new Promise((r) => setTimeout(r, 20))

// 子が、保留中の setSwitching(true) を含まない描画で、新しい store の値か transition の値を見たら stale とする
async function scenario(name, trigger, expectStale = false) {
  value = 0
  const root = createRoot(document.getElementById('root'))
  root.render(h(Parent))
  await tick()
  log.length = 0
  // 通信の完了の相当。イベントの外の macrotask から呼ぶ
  setTimeout(trigger, 0)
  await tick()
  await tick()
  const stale = log.some((l) => l.startsWith('child') && (!l.includes('store=0') || l.includes('t=1')))
  const ok = stale === expectStale
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${log.join(' / ')}`)
  root.unmount()
  return ok
}

;(async () => {
  console.log(`react-dom ${req('react-dom/package.json').version} (${process.env.NODE_ENV ?? 'development'})`)
  const results = [
    // 通知・router の描画の相当: state を更新した同じ task の中で store を更新する
    await scenario('store update in the same task', () => { setSwitching(true); setSelected('B'); store.set(1) }),
    // notifyManager の setTimeout(0) の相当
    await scenario('store update in the next macrotask', () => { setSwitching(true); setSelected('B'); setTimeout(() => store.set(1), 0) }),
    // router の startTransition の中の store 更新の相当
    await scenario('store update in startTransition', () => { setSwitching(true); setSelected('B'); React.startTransition(() => store.set(1)) }),
    await scenario('state update in startTransition', () => { setSwitching(true); setSelected('B'); React.startTransition(() => setChildTransition(1)) }),
    // 保留中の state が無ければ、子は store の更新で描画される。検査が stale を検出できることの確認
    await scenario('control: store update only', () => { store.set(1) }, true),
  ]
  process.exit(results.every(Boolean) ? 0 : 1)
})()
