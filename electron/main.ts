import { app, BrowserWindow, ipcMain, shell, dialog, globalShortcut } from 'electron'
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { join, basename } from 'node:path'

/* ----------------------------------------------------------------------------
 * 发布后不能再改的两项（M0-8 已定死）
 *  - appId    ：Windows 任务栏分组、开始菜单、快捷方式身份
 *  - USER_DIR ：%APPDATA%\<USER_DIR>\data\ 存档根目录。改了老用户数据就找不到
 * 目录名用 ASCII，产品名用中文：中文路径在打包脚本、命令行、部分杀软里容易出岔子
 * --------------------------------------------------------------------------*/
const APP_ID = 'com.xingbugudi.fieldplan'
const USER_DIR = 'XbgdFieldPlan'

app.setPath('userData', join(app.getPath('appData'), USER_DIR))
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)

const DATA_DIR = join(app.getPath('userData'), 'data')
const LAYOUT_FILE = join(DATA_DIR, 'layout.json')
const RECENT_FILE = join(DATA_DIR, 'recent.json')
const CROPS_FILE_NAME = 'crops.json'
const USER_CROPS_FILE = join(DATA_DIR, CROPS_FILE_NAME)
const RECENT_LIMIT = 10

interface RecentEntry {
  path: string
  name: string
  at: number
}

/** 当前主窗口。IPC 回调里拿焦点窗口可能为空（比如从托盘触发），用这份兜底。 */
let mainWindow: BrowserWindow | null = null

async function ensureDataDir(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true })
}

/* ----------------------------------------------------------------------------
 * 外置作物数据（M2-3 三层合并的 fs 侧）
 *
 * 主进程只负责「读字节」，按 id 合并与校验全在渲染层的 cropsLoader，保持
 * 「main 不做判定」这条边界。两层来源：
 *   · 程序目录 resources/data/crops.json —— 随包外置的完整副本（remote 层）
 *   · 用户目录 %APPDATA%/XbgdFieldPlan/data/crops.json —— 玩家自己的补丁（user 层）
 * 开发态 resourcesPath 指向 Electron 自带目录，回退到项目根的 data/。
 * --------------------------------------------------------------------------*/

interface CropLayerDto {
  label: string
  path: string
  data: unknown
  error?: string
}

interface CropFilesDto {
  ok: boolean
  app: CropLayerDto | null
  user: CropLayerDto | null
  /** 本次是否刚创建了用户模板（用于给玩家指一次路径） */
  created: boolean
  userPath: string
}

function appCropsPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'data', CROPS_FILE_NAME)
    : join(app.getAppPath(), 'data', CROPS_FILE_NAME)
}

/** 文件不存在返回 null（正常情况）；读失败或 JSON 坏了返回带 error 的层，让上层能提示 */
async function readCropLayer(path: string, label: string): Promise<CropLayerDto | null> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    return { label, path, data: null, error: (err as Error).message }
  }
  try {
    return { label, path, data: JSON.parse(raw) as unknown }
  } catch (err) {
    return { label, path, data: null, error: `JSON 解析失败：${(err as Error).message}` }
  }
}

/**
 * 首次启动放一份**空补丁**模板，绝不复制内置 13 条：
 * 用户层按 id 与内置合并，整份旧副本会在内置更新后把新作物盖回旧值（方案 11.5）。
 */
async function ensureUserCropsFile(dataVersion: string): Promise<boolean> {
  try {
    await stat(USER_CROPS_FILE)
    return false
  } catch {
    /* 不存在才创建 */
  }
  await ensureDataDir()
  const template = {
    _note:
      '只写要新增 / 覆盖的作物：在 crops 数组里放完整条目（字段照程序目录的 data/crops.json）；要删内置作物，把 id 写进 removed。保存后点「重新载入作物数据」或重启软件生效。内置作物不必复制进来。',
    schemaVersion: 1,
    dataVersion,
    crops: [],
    removed: [],
  }
  await writeFile(USER_CROPS_FILE, `${JSON.stringify(template, null, 2)}\n`, 'utf8')
  return true
}

async function readCropFiles(): Promise<CropFilesDto> {
  const appLayer = await readCropLayer(appCropsPath(), '程序目录 crops.json')
  const rawVersion = (appLayer?.data as { dataVersion?: unknown } | null)?.dataVersion
  const version = typeof rawVersion === 'string' && rawVersion.trim() !== '' ? rawVersion : '2026-12-10.1'
  const created = await ensureUserCropsFile(version)
  const userLayer = await readCropLayer(USER_CROPS_FILE, '用户目录 crops.json')
  return { ok: true, app: appLayer, user: userLayer, created, userPath: USER_CROPS_FILE }
}

async function readRecent(): Promise<RecentEntry[]> {
  try {
    const raw = JSON.parse(await readFile(RECENT_FILE, 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (e): e is RecentEntry =>
        !!e && typeof e === 'object' && typeof (e as RecentEntry).path === 'string',
    )
  } catch {
    return []
  }
}

/**
 * M6-2 最近打开列表：最多 10 条、去重、路径失效时优雅降级（直接过滤掉，不报错）。
 * 每次读列表都顺手清一遍不存在的路径，避免菜单里堆一堆点不开的死条目。
 */
async function pushRecent(filePath: string): Promise<RecentEntry[]> {
  await ensureDataDir()
  const kept: RecentEntry[] = []
  for (const e of await readRecent()) {
    if (e.path === filePath) continue
    try {
      await stat(e.path)
      kept.push(e)
    } catch {
      /* 文件被删/移动过 → 静默丢掉 */
    }
  }
  const next: RecentEntry[] = [
    { path: filePath, name: basename(filePath), at: Date.now() },
    ...kept,
  ].slice(0, RECENT_LIMIT)
  await writeFile(RECENT_FILE, JSON.stringify(next, null, 2), 'utf8')
  return next
}

/* ---- IPC：只做文件 I/O 与窗口控制，不含任何判定逻辑（规则全部留在 src/core） ---- */
function registerIpc(): void {
  /* M4-10 自动保存：通道名与载荷格式属「不可改五项」，原样保留 */
  ipcMain.handle('layout:save', async (_e, snapshot: unknown) => {
    try {
      await ensureDataDir()
      await writeFile(LAYOUT_FILE, JSON.stringify(snapshot), 'utf8')
      return { ok: true, path: LAYOUT_FILE }
    } catch (err) {
      return { ok: false, reason: (err as Error).message }
    }
  })

  ipcMain.handle('layout:open', async () => {
    try {
      const raw = await readFile(LAYOUT_FILE, 'utf8')
      return { ok: true, data: JSON.parse(raw) }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      return { ok: false, reason: code === 'ENOENT' ? '尚无存档' : (err as Error).message }
    }
  })

  ipcMain.handle('layout:list', async () => {
    try {
      await ensureDataDir()
      /* crops.json 是作物数据补丁，不是布局存档，不能混进「最近打开」 */
      return (await readdir(DATA_DIR)).filter(
        (f) => f.endsWith('.json') && f !== 'recent.json' && f !== CROPS_FILE_NAME,
      )
    } catch {
      return []
    }
  })

  /* ---- M6-1 另存为 / 打开（走系统对话框） ---- */
  ipcMain.handle('layout:saveAs', async (_e, snapshot: unknown) => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    if (!win) return { ok: false, reason: '没有可用窗口' }
    try {
      const r = await dialog.showSaveDialog(win, {
        title: '保存布局',
        defaultPath: join(app.getPath('documents'), '星布谷地布局.json'),
        filters: [{ name: '布局文件', extensions: ['json'] }],
      })
      if (r.canceled || !r.filePath) return { ok: false, reason: '已取消' }
      await writeFile(r.filePath, JSON.stringify(snapshot, null, 2), 'utf8')
      const recent = await pushRecent(r.filePath)
      return { ok: true, path: r.filePath, name: basename(r.filePath), recent }
    } catch (err) {
      return { ok: false, reason: (err as Error).message }
    }
  })

  ipcMain.handle('layout:openFrom', async (_e, filePath?: string) => {
    let target = filePath
    if (!target) {
      const win = BrowserWindow.getFocusedWindow() ?? mainWindow
      if (!win) return { ok: false, reason: '没有可用窗口' }
      const r = await dialog.showOpenDialog(win, {
        title: '打开布局',
        properties: ['openFile'],
        filters: [{ name: '布局文件', extensions: ['json'] }],
      })
      if (r.canceled || !r.filePaths[0]) return { ok: false, reason: '已取消' }
      target = r.filePaths[0]
    }
    try {
      const data: unknown = JSON.parse(await readFile(target, 'utf8'))
      const recent = await pushRecent(target)
      return { ok: true, data, path: target, name: basename(target), recent }
    } catch (err) {
      return { ok: false, reason: (err as Error).message }
    }
  })

  /* ---- M6-2 最近打开列表 ---- */
  ipcMain.handle('layout:recent', async () => {
    const list: RecentEntry[] = []
    for (const e of await readRecent()) {
      try {
        await stat(e.path)
        list.push(e)
      } catch {
        /* 失效路径不出现在菜单里 */
      }
    }
    return list
  })

  ipcMain.handle('layout:clearRecent', async () => {
    await ensureDataDir()
    await writeFile(RECENT_FILE, '[]', 'utf8')
    return []
  })

  /* ---- M6-4 窗口置顶 ---- */
  ipcMain.handle('window:toggleTop', () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    if (!win) return false
    const next = !win.isAlwaysOnTop()
    win.setAlwaysOnTop(next)
    return next
  })
  ipcMain.handle('window:topState', () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow
    return win ? win.isAlwaysOnTop() : false
  })

  /* ---- 外置作物数据：读两层 / 用系统默认编辑器打开用户补丁 ---- */
  ipcMain.handle('crops:open', async () => readCropFiles())
  ipcMain.handle('crops:reveal', async () => {
    /* 顺手确保模板存在，否则首次点击会打开一个不存在的文件 */
    await readCropFiles()
    const err = await shell.openPath(USER_CROPS_FILE)
    return err ? { ok: false, reason: err } : { ok: true }
  })

  ipcMain.handle('app:info', async () => ({
    appId: APP_ID,
    userData: app.getPath('userData'),
    version: app.getVersion(),
  }))
}

/* ----------------------------------------------------------------------------
 * M6-5 全局快捷键
 *
 * 只在**窗口失焦**时注册：窗口聚焦时渲染层自己的 keydown 已经处理了 Ctrl+Z/Y、
 * Ctrl+S 与数字键，若此时再挂一套全局钩子会双触发（一次按键撤销两步）。
 * 数字键 1–4 **不注册全局**：单字符全局钩子会抢走其它软件里的数字输入，
 * 代价远大于收益；窗口内的数字键切工具照常可用。
 * --------------------------------------------------------------------------*/
const GLOBAL_SHORTCUTS: Array<[string, string]> = [
  ['CommandOrControl+Z', 'undo'],
  ['CommandOrControl+Shift+Z', 'redo'],
  ['CommandOrControl+Y', 'redo'],
  ['CommandOrControl+S', 'savePlan'],
]

function unregisterGlobal(): void {
  for (const [accel] of GLOBAL_SHORTCUTS) {
    try {
      globalShortcut.unregister(accel)
    } catch {
      /* 未注册时 unregister 无副作用，忽略 */
    }
  }
}

function registerGlobal(win: BrowserWindow): void {
  for (const [accel, action] of GLOBAL_SHORTCUTS) {
    try {
      globalShortcut.register(accel, () => {
        /* 焦点回到本窗口时不转发，交给渲染层 keydown */
        if (BrowserWindow.getFocusedWindow() === win) return
        if (!win.isVisible() || win.isDestroyed()) return
        win.webContents.send('shortcut:fire', action)
      })
    } catch {
      /* 该组合被系统/其它应用占用时跳过，不影响其余快捷键 */
    }
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    /* 让 width/height/min* 指的是内容区，而不是含标题栏的整窗：
       否则「1024×680 能排多少格」这句话在每台机器上都不一样 */
    useContentSize: true,
    show: false,
    backgroundColor: '#f4f2ec',
    title: '星布谷地 · 布局规划器',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  mainWindow = win

  win.once('ready-to-show', () => win.show())
  win.on('focus', () => unregisterGlobal())
  win.on('blur', () => registerGlobal(win))
  win.on('closed', () => {
    unregisterGlobal()
    if (mainWindow === win) mainWindow = null
  })

  /* 外链一律走系统浏览器，不在应用内开新窗口 */
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
