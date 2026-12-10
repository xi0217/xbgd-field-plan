import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

/* ----------------------------------------------------------------------------
 * 白名单桥接：渲染进程能做的事，只有这里列出来的这几件。
 *  - 不暴露 ipcRenderer 本体（否则等于把任意通道都交出去）
 *  - 不暴露 fs / path / process / dialog
 *  - 不做「导出图」：M6-3 已决定不生成图片（见 docs 决策记录）
 *  - 快捷键只以「事件名」转发，不给渲染层任何注册全局钩子的能力
 * 渲染侧的类型声明在 src/env.d.ts，两边要一起改
 * --------------------------------------------------------------------------*/
const api = {
  layout: {
    save: (snapshot: unknown) => ipcRenderer.invoke('layout:save', snapshot),
    open: () => ipcRenderer.invoke('layout:open'),
    list: () => ipcRenderer.invoke('layout:list'),
    /** M6-1 另存为（系统对话框），返回 path / name / recent */
    saveAs: (snapshot: unknown) => ipcRenderer.invoke('layout:saveAs', snapshot),
    /** M6-1 打开；传 path 时直接读（最近列表用），不传则弹对话框 */
    openFrom: (path?: string) => ipcRenderer.invoke('layout:openFrom', path),
    /** M6-2 最近打开列表 */
    recent: () => ipcRenderer.invoke('layout:recent'),
    clearRecent: () => ipcRenderer.invoke('layout:clearRecent'),
  },
  /** 外置作物数据：只开放「读两层」与「打开用户文件」两件事，不给任意路径读写 */
  crops: {
    open: () => ipcRenderer.invoke('crops:open'),
    reveal: () => ipcRenderer.invoke('crops:reveal'),
  },
  window: {
    /** M6-4 切换置顶，返回切换后的状态 */
    toggleTop: () => ipcRenderer.invoke('window:toggleTop'),
    topState: () => ipcRenderer.invoke('window:topState'),
  },
  /** M6-5 窗口失焦时主进程转发过来的快捷键动作。返回取消订阅函数。 */
  onShortcut: (cb: (action: string) => void) => {
    const listener = (_e: IpcRendererEvent, action: string) => cb(action)
    ipcRenderer.on('shortcut:fire', listener)
    return () => ipcRenderer.removeListener('shortcut:fire', listener)
  },
  appInfo: () => ipcRenderer.invoke('app:info'),
}

contextBridge.exposeInMainWorld('api', api)
