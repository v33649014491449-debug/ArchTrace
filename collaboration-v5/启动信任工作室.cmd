@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title ArchTrace V5 - Local Trust Studio
where node >nul 2>nul
if errorlevel 1 goto missing_node
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if errorlevel 1 goto missing_node
where npm.cmd >nul 2>nul
if errorlevel 1 goto missing_node
if not exist "node_modules\ethers\package.json" (
  echo Installing locked dependencies for the first launch...
  call npm.cmd ci --ignore-scripts
  if errorlevel 1 goto failed
)
call npm.cmd run build
if errorlevel 1 goto failed
if not exist "..\monad-kit\package.json" goto start_studio
if not exist "..\monad-kit\node_modules\vite\package.json" (
  echo Preparing the network workspace dependencies...
  call npm.cmd --prefix "..\monad-kit" ci
  if errorlevel 1 goto wallet_build_failed
)
call npm.cmd --prefix "..\monad-kit" run build
if errorlevel 1 goto wallet_build_failed
goto start_studio
:wallet_build_failed
echo 网络工作台构建失败。可在 monad-kit 中运行 npm ci 和 npm run build 后刷新。 
:start_studio
echo.
echo 等待下方出现 ready 后，在浏览器打开终端显示的地址。
echo 玻璃工作室：http://127.0.0.1:8877/?view=journal
echo 登录入口：http://127.0.0.1:8877/
echo 请保留此窗口。按 Ctrl+C 停止服务。不会自动部署或发送链上交易。
echo.
call npm.cmd start
if errorlevel 1 goto failed
goto end
:missing_node
echo 请先安装 Node.js 24，然后重新打开此启动文件。
echo 官方下载：https://nodejs.org/en/download
pause
exit /b 1
:failed
echo.
echo 启动未完成，请保留上面的错误信息。若端口占用，请先检查是否已启动另一份工作台。
pause
exit /b 1
:end
endlocal
