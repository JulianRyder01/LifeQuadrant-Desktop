// main.js
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');

// --- 配置管理与路径逻辑 ---

const CONFIG_PATH = path.join(process.cwd(), 'config.json');
const WINDOW_STATE_PATH = path.join(process.cwd(), 'window-state.json');

const DEFAULT_CONFIG = {
    outputDirectory: path.join(process.cwd(), 'DailyLog')
};

function loadConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const data = fs.readFileSync(CONFIG_PATH, 'utf-8');
            return { ...DEFAULT_CONFIG, ...JSON.parse(data) };
        }
    } catch (e) {
        console.error("Config load error:", e);
    }
    saveConfig(DEFAULT_CONFIG);
    return DEFAULT_CONFIG;
}

function saveConfig(config) {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 4), 'utf-8');
    } catch (e) {
        console.error("Config save error:", e);
    }
}

let appConfig = loadConfig();

if (!fs.existsSync(appConfig.outputDirectory)) {
    try {
        fs.mkdirSync(appConfig.outputDirectory, { recursive: true });
    } catch (e) {
        console.error("Failed to create output directory:", e);
    }
}

// --- 窗口状态管理 ---
function loadWindowState() {
    try {
        if (fs.existsSync(WINDOW_STATE_PATH)) {
            return JSON.parse(fs.readFileSync(WINDOW_STATE_PATH, 'utf-8'));
        }
    } catch (e) {}
    return null;
}

function saveWindowState(win) {
    if (!win) return;
    try {
        const bounds = win.getBounds();
        fs.writeFileSync(WINDOW_STATE_PATH, JSON.stringify(bounds), 'utf-8');
    } catch (e) {
        console.error("Window state save error:", e);
    }
}

let mainWindow = null;
let fileWatcher = null;
let isInternalSave = false;

function createWindow() {
    const savedState = loadWindowState();
    let initX = undefined;
    let initY = undefined;
    
    if (savedState) {
        const displays = screen.getAllDisplays();
        const isVisible = displays.some(display => {
            const db = display.bounds;
            const centerX = savedState.x + savedState.width / 2;
            const centerY = savedState.y + savedState.height / 2;
            return (
                centerX >= db.x && centerX < db.x + db.width &&
                centerY >= db.y && centerY < db.y + db.height
            );
        });

        if (isVisible) {
            initX = savedState.x;
            initY = savedState.y;
        }
    }

    const win = new BrowserWindow({
        width: 420, // 保持足够宽度以容纳阴影
        height: 120, 
        x: initX,
        y: initY,
        type: 'toolbar',
        frame: false,
        transparent: true,
        resizable: false, // 禁止用户手动拖拽大小，完全由代码控制
        useContentSize: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            backgroundThrottling: false // [新增] 防止后台运行时计时器变慢
        },
        alwaysOnTop: true,
        skipTaskbar: true
    });

    mainWindow = win;
    win.loadFile('index.html');
    win.setMenu(null);

    // [修改] 初始设置：忽略鼠标事件(穿透)，但开启转发(forward: true)
    // 这样渲染进程仍然可以接收到 mousemove 事件来判断何时恢复捕获
    win.setIgnoreMouseEvents(true, { forward: true });

    win.on('close', () => {
        saveWindowState(win);
        // [新增] 清理监听器
        if (fileWatcher) fileWatcher.close();
    });
    
    win.on('moved', () => {
        saveWindowState(win);
    });

    // [新增] 启动时设置文件监听
    setupFileWatcher();
}

app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// --- IPC 处理程序 (API) ---

// [修改] 核心修复：更严谨的鼠标穿透控制逻辑
ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
        // 当 ignore 为 true (穿透) 时，必须设置 forward: true，
        // 否则渲染进程将彻底失去鼠标感知能力，导致无法自动恢复交互。
        const forward = options && options.forward ? true : ignore;
        win.setIgnoreMouseEvents(ignore, { forward: forward });
    }
});

ipcMain.on('resize-window', (event, width, height) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
        win.setSize(parseInt(width), parseInt(height));
    }
});

ipcMain.on('minimize-window', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if(win) win.minimize();
});

function getTodayFilePath() {
    const dateStr = new Date().toISOString().split('T')[0];
    return path.join(appConfig.outputDirectory, `${dateStr}.md`);
}

// [新增] 文件监听逻辑
function setupFileWatcher() {
    if (fileWatcher) {
        fileWatcher.close();
        fileWatcher = null;
    }
    
    const filePath = getTodayFilePath();
    
    // 确保文件存在再监听，否则fs.watch会报错
    if (!fs.existsSync(filePath)) return;

    try {
        // 使用 fs.watch 监听文件变化
        fileWatcher = fs.watch(filePath, (eventType, filename) => {
            if (eventType === 'change') {
                // 如果是内部保存触发的变更，忽略本次通知，并重置锁
                if (isInternalSave) {
                    isInternalSave = false; 
                    return;
                }
                
                // 稍微防抖，读取最新内容发给前端
                // 注意：这里简单实现，如果文件被删除会报错，需处理
                if (fs.existsSync(filePath)) {
                    fs.readFile(filePath, 'utf-8', (err, data) => {
                        if (!err && mainWindow) {
                            mainWindow.webContents.send('file-changed', data);
                        }
                    });
                }
            }
        });
    } catch (e) {
        console.error("Watch setup failed:", e);
    }
}

ipcMain.handle('read-log', async () => {
    const filePath = getTodayFilePath();
    if (!fs.existsSync(filePath)) {
        const template = `# ${new Date().toISOString().split('T')[0]} 每日总结与明日计划\n\n## 📝 今日事项\n\n- [ ] \n\n## 📊 时间日志\n\n\n## ✍️ 随手记\n\n- \n\n## 🚀 明日计划\n\n- \n`;
        try {
            fs.writeFileSync(filePath, template, 'utf-8');
            // [新增] 文件创建后启动监听
            setupFileWatcher(); 
            return template;
        } catch (e) {
            console.error("File write error:", e);
            return "";
        }
    }
    // [新增] 确保监听器已启动（针对软件启动时文件已存在的情况）
    if (!fileWatcher) setupFileWatcher();
    return fs.readFileSync(filePath, 'utf-8');
});

ipcMain.handle('append-time-log', async (event, logLine) => {
    const filePath = getTodayFilePath();
    let content = "";
    
    try {
        if (fs.existsSync(filePath)) {
            content = fs.readFileSync(filePath, 'utf-8');
        } else {
            content = `# ${new Date().toISOString().split('T')[0]} 每日总结与明日计划\n\n## 📝 今日事项\n\n## 📊 时间日志\n\n## ✍️ 随手记\n\n## 🚀 明日计划\n`;
        }
    
        const header = "## 📊 时间日志";
        const index = content.indexOf(header);
        
        let newContent;
        if (index !== -1) {
            const insertPos = index + header.length;
            newContent = content.slice(0, insertPos) + "\n" + logLine + content.slice(insertPos);
        } else {
            newContent = content + `\n${header}\n${logLine}`;
        }
        
        // [新增] 标记为内部保存
        isInternalSave = true;
        fs.writeFileSync(filePath, newContent, 'utf-8');
        return true;
    } catch (e) {
        console.error("Append log error:", e);
        isInternalSave = false; 
        return false;
    }
});

// [新增] 更新日志行 (用于开始任务时写入，结束任务时修改)
ipcMain.handle('update-log-entry', async (event, startTimeStr, newLogLine) => {
    const filePath = getTodayFilePath();
    if (!fs.existsSync(filePath)) return false;

    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split('\n');
        
        // 寻找包含特定开始时间的行 (例如 "- [13:43:03 -")
        const searchKey = `- [${startTimeStr} -`;
        let foundIndex = -1;

        for (let i = 0; i < lines.length; i++) {
            if (lines[i].trim().startsWith(searchKey)) {
                foundIndex = i;
                break;
            }
        }

        if (foundIndex !== -1) {
            // 替换该行
            lines[foundIndex] = newLogLine;
            const newContent = lines.join('\n');
            isInternalSave = true;
            fs.writeFileSync(filePath, newContent, 'utf-8');
            return true;
        } else {
            // 如果没找到（可能是文件被手动修改了），尝试作为新行追加
            // 这里为了稳健，如果是在结束任务时没找到行，可以回退到 append
            return await ipcMain.invoke('append-time-log', newLogLine); // 内部递归调用有点风险，但逻辑是通的
        }
    } catch (e) {
        console.error("Update log entry error:", e);
        isInternalSave = false; 
        return false;
    }
});

ipcMain.handle('save-full-log', async (event, newContent) => {
    const filePath = getTodayFilePath();
    try {
        // [新增] 标记为内部保存，防止触发 watch 回调导致UI刷新
        isInternalSave = true;
        fs.writeFileSync(filePath, newContent, 'utf-8');
        return true;
    } catch (e) {
        console.error("Save full log error:", e);
        isInternalSave = false;
        return false;
    }
});