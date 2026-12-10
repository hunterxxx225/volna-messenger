@echo off
chcp 65001 >nul
title Волна — мессенджер
cd /d "%~dp0"
echo Запуск мессенджера «Волна»...
py -3 server.py
pause