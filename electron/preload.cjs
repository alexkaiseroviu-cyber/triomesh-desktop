const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("triomeshDesktop", Object.freeze({
  platform: process.platform,
  isDesktop: true,
  saveProject: text => ipcRenderer.invoke("project:save", text),
  openProject: () => ipcRenderer.invoke("project:open"),
  importTexture: () => ipcRenderer.invoke("texture:import"),
  resolveTexture: uri => ipcRenderer.invoke("texture:resolve", uri)
}));
