@echo off
title Free Fire Server 1.49.0 [FAST]
color 0A
setlocal EnableDelayedExpansion


:: Config
set "ROOT=%~dp0"
set "REDIS_PATH=C:\Program Files\Redis\redis-server.exe"
set "REDIS_PORT=6379"
set "SERVER_IP=127.0.0.1"
set "MATCH_EXE=%ROOT%match-server\match-server.exe"
set "REDIS_URL=redis://127.0.0.1:%REDIS_PORT%"
set "MATCH_JWT_SECRET=dev-match-secret-change-me"
set "UDP_PORT=10100"
set "AUTH_DIR=%ROOT%auth"
set "NODE_FLAGS=--max-old-space-size=512 --expose-gc"


echo.
echo  ============================================
echo     Free Fire Server 1.49.0 [FAST]
echo     IP: %SERVER_IP%
echo  ============================================
echo.


:: [1/4] Limpiar + Redis + Firewall
echo [1/4] Limpiando + Redis + Firewall...
taskkill /F /IM node.exe >nul 2>&1
taskkill /F /IM match-server.exe >nul 2>&1

:: Redis
netstat -ano | findstr ":%REDIS_PORT% " | findstr "LISTENING" >nul 2>&1
if !ERRORLEVEL! neq 0 (
    if exist "%REDIS_PATH%" (
        start "Redis Server" /B "%REDIS_PATH%" --port %REDIS_PORT%
    )
)

:: Firewall TCP
for %%P in (3000 3001 3002 8099 10300 10200 5000 5006 5007 5008 5009) do (
    netsh advfirewall firewall show rule name="FF-1500-TCP-%%P" >nul 2>&1
    if !ERRORLEVEL! neq 0 (
        netsh advfirewall firewall add rule name="FF-1500-TCP-%%P" dir=in action=allow protocol=TCP localport=%%P >nul 2>&1
    )
)
:: Firewall UDP
netsh advfirewall firewall show rule name="FF-1500-UDP-10100" >nul 2>&1
if !ERRORLEVEL! neq 0 (
    netsh advfirewall firewall add rule name="FF-1500-UDP-10100" dir=in action=allow protocol=UDP localport=10100 >nul 2>&1
)

timeout /t 2 /nobreak >nul
echo    Redis + Firewall OK.
echo.


:: [2/4] Lanzar servidores
echo [2/4] Lanzando servidores...
cd /d "%ROOT%"
set "LOG_LEVEL=info"
set "REDIS_URL=%REDIS_URL%"
set "MATCH_JWT_SECRET=%MATCH_JWT_SECRET%"

:: Match Server (UDP)
if exist "%MATCH_EXE%" (
    start "Match Server" /B "%MATCH_EXE%" -addr :%UDP_PORT%
)

:: CDN Server (port 8099) — DESHABILITADO
:: start "CDN Server" /B node %NODE_FLAGS% cdn_server.js

:: Game Server (node: live+login+main+tcp+matchmaker)
start "Game Server" /B node %NODE_FLAGS% src/server.js

:: Auth Connect Server (Python Panel)
cd /d "%AUTH_DIR%\server"
start "Chaves" /min python keys_server.py
start "Painel" /min python panel_server.py
start "Chaves gratuitas" /min python free_keys_server.py
start "Servidor" /min python server.py

cd /d "%ROOT%"
echo    Esperando arranque...
timeout /t 8 /nobreak >nul
echo    Servidores lanzados.
echo.


:: [3/4] Verificar puertos
echo [3/4] Verificando puertos...
set "ALL_OK=1"

for /L %%R in (1,1,3) do (
    set "ALL_OK=1"
for %%P in (3000 3001 3002 8099 10200 10300 5000 5006 5007 5008 5009) do (
        netstat -ano | findstr ":%%P " | findstr "LISTENING" >nul 2>&1
        if !ERRORLEVEL! neq 0 set "ALL_OK=0"
    )
    netstat -ano | findstr ":%UDP_PORT% " >nul 2>&1
    if !ERRORLEVEL! neq 0 set "ALL_OK=0"
    netstat -ano | findstr ":%REDIS_PORT% " | findstr "LISTENING" >nul 2>&1
    if !ERRORLEVEL! neq 0 set "ALL_OK=0"
    if "!ALL_OK!"=="1" goto :ports_ok
    echo    Reintento %%R/3...
    timeout /t 3 /nobreak >nul
)

:ports_ok
for %%P in (3000 3001 3002 8099 10200 10300 5000 5006 5007 5008 5009) do (
    netstat -ano | findstr ":%%P " | findstr "LISTENING" >nul 2>&1
    if !ERRORLEVEL! equ 0 (echo    [OK]  %%P) else (echo    [ERR] %%P & set "ALL_OK=0")
)
netstat -ano | findstr ":%UDP_PORT% " >nul 2>&1
if !ERRORLEVEL! equ 0 (echo    [OK]  %UDP_PORT% UDP) else (echo    [ERR] %UDP_PORT% UDP & set "ALL_OK=0")
netstat -ano | findstr ":%REDIS_PORT% " | findstr "LISTENING" >nul 2>&1
if !ERRORLEVEL! equ 0 (echo    [OK]  %REDIS_PORT% Redis) else (echo    [ERR] %REDIS_PORT% Redis & set "ALL_OK=0")
echo.

if "%ALL_OK%"=="1" (
    echo  ============================================
    echo     Todos los servicios activos
    echo  ============================================
) else (
    echo  ============================================
    echo     ALGUNOS SERVICIOS CAIDOS
    echo  ============================================
)
echo.
echo    Live:      http://%SERVER_IP%:3000
echo    Login:     http://%SERVER_IP%:3001
echo    Main:      http://%SERVER_IP%:3002
echo    CDN:       http://%SERVER_IP%:8099
echo    Chat:      %SERVER_IP%:10200
echo    TCP:       %SERVER_IP%:10300
echo    Match UDP: %SERVER_IP%:%UDP_PORT%
echo    Auth:      %SERVER_IP%:5000
echo    Keys:      %SERVER_IP%:5007
echo    Panel:     %SERVER_IP%:5008
echo    FreeKeys:  %SERVER_IP%:5009
echo.
echo    Ctrl+C para detener todo.
echo.


:: Monitor (5s) - reinicia si se cae
:monitor
timeout /t 5 /nobreak >nul

tasklist /FI "IMAGENAME eq node.exe" 2>NUL | find /I "node.exe" >NUL
if !ERRORLEVEL! neq 0 (
    echo [%time%] Node.js caido, reiniciando...
    cd /d "%ROOT%"
    start "Game Server" /B node %NODE_FLAGS% src/server.js
    cd /d "%AUTH_DIR%\server"
    start "Chaves" /min python keys_server.py
    start "Painel" /min python panel_server.py
    start "Chaves gratuitas" /min python free_keys_server.py
    start "Servidor" /min python server.py
    cd /d "%ROOT%"
)

tasklist /FI "IMAGENAME eq match-server.exe" 2>NUL | find /I "match-server.exe" >NUL
if !ERRORLEVEL! neq 0 (
    if exist "%MATCH_EXE%" (
        echo [%time%] Match Server caido, reiniciando...
        start "Match Server" /B "%MATCH_EXE%" -addr :%UDP_PORT%
    )
)

:: CDN monitor — DESHABILITADO
:: netstat -ano | findstr ":8099 " | findstr "LISTENING" >nul 2>&1
:: if !ERRORLEVEL! neq 0 (
::     echo [%time%] CDN Server caido, reiniciando...
::     cd /d "%ROOT%"
::     start "CDN Server" /B node %NODE_FLAGS% cdn_server.js
:: )

goto monitor
