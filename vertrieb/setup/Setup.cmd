@echo off
rem Hausverwaltung mit Wissen - Setup. Fragt nach Adminrechten und richtet den Dienst ein.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File ""%~dp0Setup.ps1"" %*')"
