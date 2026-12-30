@echo off
rem ps.66ai.biz static site (port 6006) idempotent starter for WatchAll
rem 2026-10-31: site service guarded by WatchAll, auto restart when down
rem NOTE: keep this file pure ASCII (cmd.exe parses UTF-8 comments as garbage)
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 6006 -State Listen -ErrorAction SilentlyContinue; if (-not $c) { Start-Process -FilePath 'C:\Users\seedance2\.workbuddy\binaries\python\versions\3.13.12\pythonw.exe' -ArgumentList '-m','http.server','6006','--bind','127.0.0.1','--directory','E:\photo\freetour-ai-plugin\download-site' -WindowStyle Hidden }"
exit /b 0
