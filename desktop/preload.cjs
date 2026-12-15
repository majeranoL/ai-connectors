// Gives the app window one thing from the desktop: a native folder picker.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aic", {
  desktop: true,
  pickFolder: () => ipcRenderer.invoke("aic:pick-folder"),
});
