const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("triomeshDesktop", Object.freeze({
  platform: process.platform,
  isDesktop: true
}));
