@echo off
rem Offline launcher for Langye Studio public build.
rem Prepare folders with the trusted powershell first (unknown .NET exe may be
rem blocked from creating folders in the install tree on this machine), then start.
cd /d "%~dp0"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0prep.ps1"
start "" "%~dp0LangyeOffline.exe"
