@echo off
rem Hausverwaltung mit Wissen - Pruefung des Rechners und des Netzes.
rem Doppelklick genuegt. Es wird nichts installiert und nichts veraendert.
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Pruefung.ps1"
