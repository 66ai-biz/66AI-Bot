@echo off
rem ps.66ai.biz tunnel guard (idempotent): start connector when no cloudflared
rem with token-ps is running. WatchAll calls it every 180s via dead port 65997.
rem 2026-10-31: filter 'token-ps' is unique to the ps tunnel (no false-alive).
rem NOTE: keep this file pure ASCII (cmd.exe parses UTF-8 comments as garbage)
powershell -NoProfile -Command "$c = Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" | Where-Object { $_.CommandLine -like '*token-ps*' }; if (-not $c) { Start-Process -FilePath 'C:\Windows\System32\cloudflared.exe' -ArgumentList 'tunnel','--no-autoupdate','--protocol','http2','run','--token-file','C:\ProgramData\cloudflared\token-ps' -WindowStyle Hidden }"
exit /b 0
