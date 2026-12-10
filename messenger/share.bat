@echo off
chcp 65001 >nul
title Волна — публичная ссылка
cd /d "%~dp0"
powershell -ExecutionPolicy Bypass -NoProfile -File "%~dp0share.ps1"
pause