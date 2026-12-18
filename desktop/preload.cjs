// Gives the app window two things from the desktop: a native folder picker, and a taskbar flash
// when something waits on you.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aic", {
  desktop: true,
  pickFolder: () => ipcRenderer.invoke("aic:pick-folder"),
  attention: () => ipcRenderer.invoke("aic:attention"),
});
