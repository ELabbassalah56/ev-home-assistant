@echo off
rem Double-click this file to start the assistant. Keep this window open while you use the assistant.
rem Close this window to stop the assistant.
title Rafiq - Home Assistant
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
