/* 渲染进程可见的 window.api 形状 —— 与 electron/preload/index.ts 一一对应 */

export interface IpcResult<T = unknown> {
  ok: boolean
  reason?: string
  data?: T
  path?: string
}

export interface LayoutApi {
  /** 整幅 Project 快照写入 userData/data/layout.json */
  save: (snapshot: unknown) => Promise<IpcResult>
  /** 读回快照；无存档时 ok:false, reason:'尚无存档' */
  open: () => Promise<IpcResult>
  /** 数据目录下的 .json 文件列表 */
  list: () => Promise<string[]>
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
      appInfo: () => Promise<AppInfo>
    }
  }
}
