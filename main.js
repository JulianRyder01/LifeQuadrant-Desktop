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

// 确保输出目录存在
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
    // [新增] 启动时自动归档旧文件到 History
    archiveOldFiles();
    
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// --- 核心逻辑升级：路径解析与归档 ---

// [新增] 自动将非今日的文件移动到 History 文件夹
function archiveOldFiles() {
    const outputDir = appConfig.outputDirectory;
    const historyDir = path.join(outputDir, 'History');
    const todayStr = new Date().toISOString().split('T')[0];

    try {
        if (!fs.existsSync(outputDir)) return;
        
        // 确保 History 目录存在
        if (!fs.existsSync(historyDir)) {
            fs.mkdirSync(historyDir, { recursive: true });
        }

        const files = fs.readdirSync(outputDir);
        files.forEach(file => {
            // 简单判断是否是 YYYY-MM-DD.md 格式
            if (/^\d{4}-\d{2}-\d{2}\.md$/.test(file)) {
                const fileDateStr = file.replace('.md', '');
                // 如果文件名日期不是今天，移入 History
                if (fileDateStr !== todayStr) {
                    const srcPath = path.join(outputDir, file);
                    const destPath = path.join(historyDir, file);
                    
                    // 防止覆盖 History 里已有的同名文件 (理论上不应发生，除非手动干扰)
                    if (!fs.existsSync(destPath)) {
                        fs.renameSync(srcPath, destPath);
                        console.log(`Archived old log: ${file} -> History/`);
                    }
                }
            }
        });
    } catch (e) {
        console.error("Auto archive failed:", e);
    }
}

// [修改] 智能获取文件路径
// 逻辑：如果是今天 -> 根目录
//       如果是过去 -> 优先 History，其次根目录(防漏)，最后默认 History
function getLogFilePath(targetDateStr = null) {
    const todayStr = new Date().toISOString().split('T')[0];
    const dateStr = targetDateStr || todayStr;
    const filename = `${dateStr}.md`;

    // 1. 如果是今天，始终操作根目录
    if (dateStr === todayStr) {
        return path.join(appConfig.outputDirectory, filename);
    }

    // 2. 如果是过去（例如处理过夜任务写入昨日文件）
    const historyDir = path.join(appConfig.outputDirectory, 'History');
    const historyPath = path.join(historyDir, filename);
    const rootPath = path.join(appConfig.outputDirectory, filename);

    // 策略 A: 优先去 History 找
    if (fs.existsSync(historyPath)) {
        return historyPath;
    }

    // 策略 B: 如果 History 没有，去 Root 找 (可能归档还没跑，或者文件刚生成)
    if (fs.existsSync(rootPath)) {
        return rootPath;
    }

    // 策略 C: 都不存在（需要新建），且是非今天 -> 默认创建在 History
    // 确保 History 文件夹存在
    if (!fs.existsSync(historyDir)) {
        try { fs.mkdirSync(historyDir, { recursive: true }); } catch(e){}
    }
    return historyPath;
}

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

function setupFileWatcher() {
    if (fileWatcher) {
        fileWatcher.close();
        fileWatcher = null;
    }
    
    // 监听只针对“今天”的文件 (Root 下)
    // 历史文件一般不会变动，无需实时监听
    const filePath = getLogFilePath(); 
    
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
    const filePath = getLogFilePath(); // 默认读今日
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

// [修改] 支持写入指定日期文件
ipcMain.handle('append-time-log', async (event, logLine, targetDateStr = null) => {
    const filePath = getLogFilePath(targetDateStr);
    let content = "";
    
    try {
        if (fs.existsSync(filePath)) {
            content = fs.readFileSync(filePath, 'utf-8');
        } else {
            const titleDate = targetDateStr || new Date().toISOString().split('T')[0];
            content = `# ${titleDate} 每日总结与明日计划\n\n## 📝 今日事项\n\n## 📊 时间日志\n\n## ✍️ 随手记\n\n## 🚀 明日计划\n`;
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
        
        // 只有在写今日文件时才需要重置监听
        if (!targetDateStr || targetDateStr === new Date().toISOString().split('T')[0]) {
             if (!fileWatcher) setupFileWatcher();
        }
        
        return true;
    } catch (e) {
        console.error("Append log error:", e);
        isInternalSave = false; 
        return false;
    }
});

// [修改] 支持在指定日期文件中更新日志
ipcMain.handle('update-log-entry', async (event, startTimeStr, newLogLine, targetDateStr = null) => {
    const filePath = getLogFilePath(targetDateStr);
    
    if (!fs.existsSync(filePath)) {
        // 如果文件都没了，肯定没法更新
        return false;
    }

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
            // 没找到行，尝试追加
            return await ipcMain.invoke('append-time-log', newLogLine, targetDateStr);
        }
    } catch (e) {
        console.error("Update log entry error:", e);
        isInternalSave = false; 
        return false;
    }
});

ipcMain.handle('save-full-log', async (event, newContent) => {
    const filePath = getLogFilePath(); // 全量保存只针对今日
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