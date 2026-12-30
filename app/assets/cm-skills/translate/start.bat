@echo off
cd /d %~dp0
echo ============================================
echo   Real-time Live Translate - starting server...
echo ============================================

rem --- Ensure project venv with dependencies (portable: recreate if missing/broken) ---
set "VENV=.venv\Scripts\python.exe"
set "NEED_INSTALL=0"
if not exist "%VENV%" (
  echo [Setup] .venv not found, creating virtual environment...
  set "NEED_INSTALL=1"
  python -m venv .venv 2>nul
  if errorlevel 1 (
    echo [ERROR] Python not found. Install Python 3.11+ and check "Add to PATH".
    pause
    exit /b 1
  )
)
rem Check dependencies exist; if venv is broken or deps missing, reinstall
"%VENV%" -c "import fastapi, dotenv, google.genai, uvicorn" >nul 2>nul
if errorlevel 1 set "NEED_INSTALL=1"
if "%NEED_INSTALL%"=="1" (
  echo [Setup] Installing dependencies - please wait a few minutes...
  "%VENV%" -m pip install -q --upgrade pip
  "%VENV%" -m pip install -q -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
  if errorlevel 1 (
    echo [Setup] Mirror failed, trying default PyPI...
    "%VENV%" -m pip install -q -r requirements.txt
  )
  "%VENV%" -c "import fastapi, dotenv, google.genai, uvicorn" >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Dependency install failed. Check your network, then re-run start.bat
    pause
    exit /b 1
  )
  echo [OK] Dependencies ready.
)

echo   Host console:  http://localhost:8000
echo   Admin panel:   http://localhost:8000/admin
echo   Viewer (phone): https://YOUR-LAN-IP:8443/viewer
echo ============================================
"%VENV%" server.py
pause
