@echo off
cd /d %~dp0
echo ============================================
echo   Installing dependencies (Python 3.11+ required)
echo ============================================
if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment .venv ...
  python -m venv .venv
  if errorlevel 1 (
    echo [ERROR] Python not found. Install Python 3.11+ and check "Add to PATH".
    pause
    exit /b 1
  )
)
set "PYTHON=.venv\Scripts\python.exe"
echo Using Python: %PYTHON%
"%PYTHON%" -m pip install -q --upgrade pip
echo Installing packages via Tsinghua mirror - please wait...
"%PYTHON%" -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
if errorlevel 1 (
  echo Mirror failed, trying default PyPI...
  "%PYTHON%" -m pip install -r requirements.txt
)
"%PYTHON%" -c "import fastapi, dotenv, google.genai, uvicorn" >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Install failed. Check your network and Python 3.11+ installation.
) else (
  echo.
  echo [OK] Done. Now double-click start.bat to run the server.
)
pause
