import { contextBridge, ipcRenderer } from 'electron'

/* ----------------------------------------------------------------------------
 * 白名单桥接：渲染进程能做的事，只有这里列出来的这几件。
 *  - 不暴露 ipcRenderer 本体（否则等于把任意通道都交出去）
 *  - 不暴露 fs / path / process
 *  - 不做「导出图」：M6-3 已决定不生成图片（见 docs 决策记录）
 * 渲染侧的类型声明在 src/env.d.ts，两边要一起改
 * --------------------------------------------------------------------------*/
const api = {
  layout: {
    save: (snapshot: unknown) => ipcRenderer.invoke('layout:save', snapshot),
    open: () => ipcRenderer.invoke('layout:open'),
    list: () => ipcRenderer.invoke('layout:list'),
  },
  appInfo: () => ipcRenderer.invoke('app:info'),
}

contextBridge.exposeInMainWorld('api', api)
