/* 渲染进程可见的 window.api 形状 —— 与 electron/preload/index.ts 一一对应 */

export interface IpcResult<T = unknown> {
  ok: boolean
  reason?: string
  data?: T
  path?: string
  name?: string
  recent?: RecentEntry[]
}

export interface RecentEntry {
  path: string
  name: string
  at: number
}

export interface LayoutApi {
  /** 整幅 Project 快照写入 userData/data/layout.json */
  save: (snapshot: unknown) => Promise<IpcResult>
  /** 读回快照；无存档时 ok:false, reason:'尚无存档' */
  open: () => Promise<IpcResult>
  /** 数据目录下的 .json 文件列表 */
  list: () => Promise<string[]>
  /** M6-1 另存为：写用户选的 .json，顺手更新最近列表 */
  saveAs: (snapshot: unknown) => Promise<IpcResult>
  /** M6-1 打开：传路径直接读（最近列表），不传弹对话框 */
  openFrom: (path?: string) => Promise<IpcResult>
  /** M6-2 最近打开列表（已过滤失效路径） */
  recent: () => Promise<RecentEntry[]>
  clearRecent: () => Promise<RecentEntry[]>
}

export interface WindowApi {
  toggleTop: () => Promise<boolean>
  topState: () => Promise<boolean>
}

/** 主进程读回来的一层作物数据；data 是尚未校验的 JSON，校验合并交给 cropsLoader */
export interface CropLayerDto {
  label: string
  path: string
  data: unknown
  error?: string
}

export interface CropFilesResult {
  ok: boolean
  /** 程序目录 resources/data/crops.json，作为 remote 层 */
  app: CropLayerDto | null
  /** 用户目录 data/crops.json，作为 user 层（优先级最高） */
  user: CropLayerDto | null
  /** 本次是否刚生成用户模板 */
  created: boolean
  userPath: string
}

export interface CropsApi {
  open: () => Promise<CropFilesResult>
  reveal: () => Promise<{ ok: boolean; reason?: string }>
}

export interface AppInfo {
  appId: string
  userData: string
  version: string
}

declare global {
  interface Window {
    api: {
      layout: LayoutApi
      crops: CropsApi
      window: WindowApi
      /** 注册快捷键转发监听，返回取消订阅函数 */
      onShortcut: (cb: (action: string) => void) => () => void
      appInfo: () => Promise<AppInfo>
    }
  }
}
