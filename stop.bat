@echo off
title Free Fire Server - Detener
color 0C
cls
echo.
echo Deteniendo servicios de Free Fire Server...
echo.

echo Deteniendo Match Server (Go)...
taskkill /FI "WINDOWTITLE eq FF-MatchServer*" /F >nul 2>&1

echo Deteniendo Node.js Server...
taskkill /FI "WINDOWTITLE eq FF-NodeServer*" /F >nul 2>&1

echo Deteniendo procesos node sueltos...
for /f "tokens=2" %%a in ('tasklist /FI "IMAGENAME eq node.exe" ^| findstr node') do (
    taskkill /PID %%a /F >nul 2>&1
)

echo.
echo Todos los servicios detenidos.
echo.
pause
