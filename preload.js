const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
    readLog: () => ipcRenderer.invoke('read-log'),
    appendTimeLog: (logLine) => ipcRenderer.invoke('append-time-log', logLine),
    // [新增] 更新特定行
    updateLogEntry: (startTimeStr, newLogLine) => ipcRenderer.invoke('update-log-entry', startTimeStr, newLogLine),
    saveFullLog: (content) => ipcRenderer.invoke('save-full-log', content),
    minimize: () => ipcRenderer.send('minimize-window'),
    resize: (w, h) => ipcRenderer.send('resize-window', w, h),
    // [新增] 暴露用于控制鼠标穿透的 API
    // ------------------- [修改开始] -------------------
    setIgnoreMouseEvents: (ignore) => ipcRenderer.send('set-ignore-mouse-events', ignore),
    // ------------------- [修改结束] -------------------
    // [新增] 监听文件外部变更
    onFileChanged: (callback) => ipcRenderer.on('file-changed', (_event, content) => callback(content))
});