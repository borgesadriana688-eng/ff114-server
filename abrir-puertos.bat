@echo off
title Abrir Puertos - Free Fire Server
color 0B
cls

echo.
echo  ============================================
echo       ABRIR PUERTOS - FIREWALL WINDOWS
echo       (Ejecutar como Administrador)
echo  ============================================
echo.

:: Verificar que se ejecuta como administrador
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [!] ERROR: Ejecuta este archivo como ADMINISTRADOR
    echo     Click derecho - Ejecutar como administrador
    echo.
    pause
    exit /b 1
)

echo [1/8] TCP 3000 - Live Server...
netsh advfirewall firewall add rule name="FF-3000-Live" dir=in action=allow protocol=TCP localport=3000 >nul 2>&1

echo [2/8] TCP 3001 - Login Server...
netsh advfirewall firewall add rule name="FF-3001-Login" dir=in action=allow protocol=TCP localport=3001 >nul 2>&1

echo [3/8] TCP 3002 - Main Server...
netsh advfirewall firewall add rule name="FF-3002-Main" dir=in action=allow protocol=TCP localport=3002 >nul 2>&1

echo [4/8] TCP 8099 - CDN Server...
netsh advfirewall firewall add rule name="FF-8099-CDN" dir=in action=allow protocol=TCP localport=8099 >nul 2>&1

echo [5/8] TCP 10200 - Chat Server...
netsh advfirewall firewall add rule name="FF-10200-Chat" dir=in action=allow protocol=TCP localport=10200 >nul 2>&1

echo [6/8] TCP 10300 - TCP Gateway...
netsh advfirewall firewall add rule name="FF-10300-Gateway" dir=in action=allow protocol=TCP localport=10300 >nul 2>&1

echo [7/8] UDP 10100 - Match Server (combate)...
netsh advfirewall firewall add rule name="FF-10100-MatchUDP" dir=in action=allow protocol=UDP localport=10100 >nul 2>&1

echo [8/8] TCP 5000 + 25565 - Auth Server...
netsh advfirewall firewall add rule name="FF-5000-Auth" dir=in action=allow protocol=TCP localport=5000 >nul 2>&1
netsh advfirewall firewall add rule name="FF-25565-AuthLogin" dir=in action=allow protocol=TCP localport=25565 >nul 2>&1

echo.
echo  ============================================
echo       PUERTOS ABIERTOS CORRECTAMENTE
echo  ============================================
echo.
echo   TCP: 3000, 3001, 3002, 8099, 10200, 10300, 5000, 25565
echo   UDP: 10100
echo.
pause
