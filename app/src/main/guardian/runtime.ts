/** Lazily created singletons so the Electron data dir is only touched at runtime. */
import { join } from 'node:path'
import { state } from '../state'
import { dataDir } from '../data-dir'
import { createGuardianMonitor, type GuardianMonitor } from './monitor'
import { createGuardianNotifier, type GuardianNotice, type GuardianNotifier } from './notify'
import { demoSeed } from './seed'
import { createGuardianStore, type GuardianStore } from './store'
import { createGuardianRuntime, type GuardianRuntime } from './tools'

let cachedStore: GuardianStore | null = null
let cachedRuntime: GuardianRuntime | null = null
let cachedNotifier: GuardianNotifier | null = null
let cachedMonitor: GuardianMonitor | null = null

export function getGuardianStore(): GuardianStore {
  if (!cachedStore) {
    cachedStore = createGuardianStore(join(dataDir(), 'guardian'))
    cachedStore.seedIfEmpty(demoSeed())
  }
  return cachedStore
}

export function getGuardianRuntime(): GuardianRuntime {
  if (!cachedRuntime) cachedRuntime = createGuardianRuntime(getGuardianStore())
  return cachedRuntime
}

export function getGuardianNotifier(): GuardianNotifier {
  if (!cachedNotifier) cachedNotifier = createGuardianNotifier({ store: getGuardianStore() })
  return cachedNotifier
}

function sendNotice(notice: GuardianNotice): void {
  const win = state.mainWindow
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send('guardian:notice', notice)
}

export function getGuardianMonitor(): GuardianMonitor {
  if (!cachedMonitor) {
    cachedMonitor = createGuardianMonitor({
      store: getGuardianStore(),
      notifier: getGuardianNotifier(),
      send: sendNotice
    })
  }
  return cachedMonitor
}

/** 启动后台超时轮询。只扫描超时，不会凭空产生事件。 */
export function startGuardianMonitor(): void {
  getGuardianMonitor().start()
}

/** 只给测试或演示重置使用。 */
export function resetGuardianRuntime(): void {
  cachedMonitor?.stop()
  cachedMonitor = null
  cachedNotifier = null
  cachedStore = null
  cachedRuntime = null
}