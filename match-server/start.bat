@echo off
chcp 65001 >nul
title Free Fire Match Server
cd /d "%~dp0"

echo ========================================
echo       FREE FIRE MATCH SERVER
echo ========================================
echo.

REM Configure server environment
set "MATCH_UDP_SECRET_HEX=00112233445566778899aabbccddeeff"
set "REDIS_URL=redis://127.0.0.1:6379"

REM Check executable
if not exist "match-server.exe" (
    echo [ERROR] match-server.exe not found!
    echo Put this file beside start.bat.
    echo.
    pause
    exit /b 1
)

REM Check Redis command availability
where redis-cli >nul 2>&1
if errorlevel 1 (
    echo [WARNING] redis-cli was not found in PATH.
    echo Make sure Redis is installed and running.
    echo.
) else (
    redis-cli ping
)

echo.
echo Starting Match Server...
echo.

match-server.exe

echo.
echo Match Server stopped.
pause
