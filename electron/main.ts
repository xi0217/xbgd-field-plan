import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'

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

async function ensureDataDir(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true })
}

/* ---- IPC：只做文件 I/O，不含任何判定逻辑（规则全部留在 src/core） ---- */
function registerIpc(): void {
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
      return (await readdir(DATA_DIR)).filter((f) => f.endsWith('.json'))
    } catch {
      return []
    }
  })

  ipcMain.handle('app:info', async () => ({
    appId: APP_ID,
    userData: app.getPath('userData'),
    version: app.getVersion(),
  }))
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

  win.once('ready-to-show', () => win.show())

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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
