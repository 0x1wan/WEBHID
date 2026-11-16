@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0unattended.ps1" %*
