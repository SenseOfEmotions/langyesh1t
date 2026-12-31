@echo off
chcp 65001 >nul
setlocal
"%~dp0app\runtime\python\python.exe" -X utf8 "%~dp0app\studio\launch.py" %*
if errorlevel 1 pause
