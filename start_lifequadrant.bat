@echo off
REM 检测是否已经带参数运行，如果没有，则以最小化模式重新启动自己
if "%1" == "min" goto :run
start "" /min cmd /c "%~dpnx0" min
exit

:run
REM 
REM 确保 Node.js 和 npm 已安装，并且在项目目录下运行过 npm install
REM 

REM 切换到批处理文件所在的目录，确保 npm start 在项目根目录运行
cd /d "%~dp0"

echo ------------------------------------------
echo 正在启动 LifeQuadrant Electron 应用...
echo ------------------------------------------

REM 执行 package.json 中的 start 脚本
npm start

REM 检查上一个命令的返回码。如果非零，则表示启动失败。
if %errorlevel% neq 0 (
    echo.
    echo =================================================================
    echo 启动失败！请检查以下事项：
    echo 1. 确保您已安装 Node.js 和 npm。
    echo 2. 确保您已在当前目录运行过一次 "npm install" 来安装依赖。
    echo 3. 查看上方错误信息以获取更多详情。
    echo =================================================================
)

pause