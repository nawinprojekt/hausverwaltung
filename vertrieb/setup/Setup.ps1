<#
  Hausverwaltung mit Wissen – Setup
  Richtet die Software als Windows-Dienst ein: Dateien, Laufzeit, Konfiguration, Dienst, Firewall,
  Dauerbetrieb, nächtliches Update. Alle Daten bleiben auf diesem Rechner.

  Aufruf: Doppelklick auf Setup.cmd (fragt nach Adminrechten)
  Schalter: -Ziel C:\Hausverwaltung  -Port 8080  -Zentrale <Adresse der Zentrale>  -Quelle <Update-Adresse; ohne Angabe der Update-Server der Software-Reihe, Ordner hausverwaltung>  -Stumm (keine Rückfragen)
            -Node <node.exe> (statt paket\runtime\node.exe)  -NurDateien (ohne Dienst, Firewall, Aufgabe – zum Testen)
            -Entfernen (Dienst, Aufgabe und Firewall-Regel entfernen; Daten bleiben)
            -Spracherkennung (whisper.cpp und Sprachmodell für die Tonaufnahme der Versammlung laden und eintragen; -WhisperZip / -WhisperModell: schon vorhandene Dateien)
            -Texterkennung (Tesseract und deutsche Sprachdatei für Scans in der Objektablage laden und eintragen; -TesseractSetup / -TesseractDeu: schon vorhandene Dateien)
#>
param([string]$Ziel = 'C:\Hausverwaltung', [int]$Port = 8080, [string]$Quelle = '', [string]$Zentrale = '', [string]$Node = '', [switch]$Stumm, [switch]$NurDateien, [switch]$Entfernen, [switch]$Spracherkennung, [string]$WhisperZip = '', [string]$WhisperModell = '', [switch]$Texterkennung, [string]$TesseractSetup = '', [string]$TesseractDeu = '')

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
# Update-Adresse ohne Angabe: der Update-Server der Software-Reihe (seit 02.01.2027; Linux Mint auf dem iMac, nur über IPv6 erreichbar),
# Ordner hausverwaltung. Die Zentrale liefert Updates nur noch, wenn sie mit -Quelle <Zentrale>/updates ausdrücklich gewählt wird.
$QuelleStandard = 'https://updates.0dm3eyy9p69jd7w2.myfritz.net/hausverwaltung/'
$QuelleAngegeben = [bool]$Quelle
$DienstName = 'HausverwaltungMitWissen'
$Anzeige = 'Hausverwaltung mit Wissen'
$Aufgabe = 'Hausverwaltung mit Wissen - Update'
$AufgabeW = 'Hausverwaltung mit Wissen - Wartung'
$Hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$Paket = Join-Path $Hier 'paket'
$Admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Sag($t, $f = 'White') { Write-Host $t -ForegroundColor $f }
function Schritt($t) { Write-Host ''; Write-Host ('== ' + $t) -ForegroundColor Cyan }
function Ende($code) { if (-not $Stumm) { Write-Host ''; Read-Host 'Eingabetaste schließt das Fenster' | Out-Null }; exit $code }
function SchreibJson($pfad, $text) { [IO.File]::WriteAllText($pfad, $text, (New-Object Text.UTF8Encoding $false)) }
if ($Zentrale) { $Zentrale = $Zentrale.TrimEnd('/') }
if (-not $Quelle) { $Quelle = $QuelleStandard }

Sag "Hausverwaltung mit Wissen – Setup" Cyan
if (-not $Admin -and -not $NurDateien) { Sag "Bitte als Administrator starten (Setup.cmd fragt danach)." Red; Ende 1 }

# ---------------- Entfernen ----------------
if ($Entfernen) {
  Schritt "Dienst und Aufgabe entfernen"
  $d = Get-Service -Name $DienstName -ErrorAction SilentlyContinue
  if ($d) { if ($d.Status -ne 'Stopped') { Stop-Service $DienstName -Force; Sag "Dienst gestoppt." }; & sc.exe delete $DienstName | Out-Null; Sag "Dienst entfernt." } else { Sag "Kein Dienst vorhanden." }
  Unregister-ScheduledTask -TaskName $Aufgabe -Confirm:$false -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $AufgabeW -Confirm:$false -ErrorAction SilentlyContinue
  & netsh advfirewall firewall delete rule name="$Anzeige" | Out-Null
  Sag "Aufgabe und Firewall-Regel entfernt. Die Daten unter $Ziel\daten bleiben erhalten." Green
  Ende 0
}

# ---------------- Prüfen ----------------
Schritt "Paket prüfen"
if (-not (Test-Path (Join-Path $Paket 'app\server\server.js'))) { Sag "Im Ordner paket\app fehlt die Software (server\server.js). Setup bitte aus dem entpackten Setup-Paket starten." Red; Ende 1 }
$NodeQuelle = if ($Node) { $Node } else { Join-Path $Paket 'runtime\node.exe' }
if (-not (Test-Path $NodeQuelle)) { Sag "Laufzeit fehlt: $NodeQuelle. Das Setup-Paket braucht paket\runtime\node.exe (Release.ps1 mit -Node)." Red; Ende 1 }
$NeuVersion = ''
try { $NeuVersion = (Get-Content (Join-Path $Paket 'app\version.json') -Raw | ConvertFrom-Json).version } catch {}
Sag ("Version im Paket: " + $(if ($NeuVersion) { $NeuVersion } else { 'unbekannt' }))
$Vorhanden = Test-Path (Join-Path $Ziel 'app\server\server.js')
if ($Vorhanden) { Sag "Unter $Ziel ist die Software schon eingerichtet – sie wird auf die Paketversion gebracht, Daten und Konfiguration bleiben." Yellow }

# ---------------- Dateien ----------------
Schritt "Dateien anlegen unter $Ziel"
foreach ($o in 'app', 'runtime', 'daten', 'dienst', 'protokoll', 'sicherung', 'werkzeug') { New-Item -ItemType Directory -Force (Join-Path $Ziel $o) | Out-Null }
$dienst = Get-Service -Name $DienstName -ErrorAction SilentlyContinue
if ($dienst -and $dienst.Status -ne 'Stopped') { Stop-Service $DienstName -Force; Sag "Dienst für die Übernahme gestoppt." }
if ($Vorhanden) {
  $alt = ''; try { $alt = (Get-Content (Join-Path $Ziel 'app\version.json') -Raw | ConvertFrom-Json).version } catch {}
  $sich = Join-Path $Ziel ('sicherung\app-' + $(if ($alt) { $alt } else { Get-Date -Format 'yyyyMMdd-HHmm' }))
  if (Test-Path $sich) { Remove-Item $sich -Recurse -Force }
  Copy-Item (Join-Path $Ziel 'app') $sich -Recurse -Force
  Remove-Item (Join-Path $Ziel 'app\*') -Recurse -Force
  Sag "Bisherige Version gesichert nach $sich"
}
Copy-Item (Join-Path $Paket 'app\*') (Join-Path $Ziel 'app') -Recurse -Force
if (-not $Node) { Copy-Item $NodeQuelle (Join-Path $Ziel 'runtime\node.exe') -Force }
foreach ($f in 'Update.ps1', 'Setup.ps1', 'Setup.cmd', 'HvDienst.cs', 'LIESMICH.md', 'oeffentlich.xml') { if (Test-Path (Join-Path $Hier $f)) { Copy-Item (Join-Path $Hier $f) (Join-Path $Ziel 'werkzeug') -Force } }
Sag "Software kopiert."

# ---------------- Konfiguration ----------------
Schritt "Konfiguration"
$cfgPfad = Join-Path $Ziel 'daten\config.json'
if (-not (Test-Path $cfgPfad)) {
  $netze = @()
  try {
    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object {
      $b = ([IPAddress]$_.IPAddress).GetAddressBytes(); [Array]::Reverse($b); $ip = [BitConverter]::ToUInt32($b, 0)
      $m = [uint32]0; if ($_.PrefixLength -gt 0) { $m = [uint32]((([uint64]4294967295) -shl (32 - $_.PrefixLength)) -band ([uint64]4294967295)) }
      $n = $ip -band $m; $netze += ((($n -shr 24) -band 255), (($n -shr 16) -band 255), (($n -shr 8) -band 255), ($n -band 255) -join '.') + '/' + $_.PrefixLength
    }
  } catch {}
  $netze = @($netze | Select-Object -Unique)
  $cfg = [ordered]@{
    name = 'Hausverwaltung'; port = $Port; host = '0.0.0.0'; dataDir = (Join-Path $Ziel 'daten'); appFile = '../index.html'
    publicUrl = ''; trustProxy = $false; totpAussen = $true; innenNetze = $netze
    nightly = '03:00'; backupsKeep = 30
    update = [ordered]@{ quelle = $Quelle; kanal = 'stabil' }; zentrale = $Zentrale
    mail = @{ type = 'aus' }; inbox = @{ type = 'aus' }; calendar = @{ graph = $false }
  }
  SchreibJson $cfgPfad ($cfg | ConvertTo-Json -Depth 5)
  Sag "config.json angelegt (Port $Port, Netze innen: $($netze -join ', '))."
} else {
  Sag "config.json vorhanden, bleibt unverändert."
  if ($QuelleAngegeben) { try { $c = Get-Content $cfgPfad -Raw | ConvertFrom-Json; if (-not $c.update) { $c | Add-Member -NotePropertyName update -NotePropertyValue ([pscustomobject]@{ quelle = ''; kanal = 'stabil' }) }; $c.update.quelle = $Quelle; SchreibJson $cfgPfad ($c | ConvertTo-Json -Depth 6); Sag "Update-Adresse eingetragen." } catch { Sag "Update-Adresse konnte nicht eingetragen werden: $_" Yellow } }
  if ($Zentrale) { try { $c = Get-Content $cfgPfad -Raw | ConvertFrom-Json; $c | Add-Member -NotePropertyName zentrale -NotePropertyValue $Zentrale -Force; SchreibJson $cfgPfad ($c | ConvertTo-Json -Depth 6); Sag "Adresse der Zentrale eingetragen." } catch { Sag "Adresse der Zentrale konnte nicht eingetragen werden: $_" Yellow } }
  try { $Port = [int](Get-Content $cfgPfad -Raw | ConvertFrom-Json).port } catch {}
}

# ---------------- Download mit Prüfsumme (Spracherkennung und Texterkennung) ----------------
function Hole($url, $ziel, $sha, $bytes, $was) {
  if (Test-Path $ziel) { $h = (Get-FileHash $ziel -Algorithm SHA256).Hash; if ($h -eq $sha) { Sag "$was ist schon da und geprüft." Green; return $true } else { Sag "$was liegt vor, aber die Prüfsumme stimmt nicht – wird neu geladen." Yellow; Remove-Item $ziel -Force } }
  Sag ("Download: " + $was); Sag ("  Quelle: " + $url); Sag ("  Größe: {0:N0} Bytes" -f $bytes)
  if (-not $Stumm) { $a = Read-Host 'Jetzt herunterladen? (j/n)'; if ($a -notmatch '^[jJyY]') { Sag "Übersprungen." Yellow; return $false } }
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri $url -OutFile $ziel -UseBasicParsing -MaximumRedirection 5 } catch { Sag "Download fehlgeschlagen: $($_.Exception.Message)" Red; return $false }
  $h = (Get-FileHash $ziel -Algorithm SHA256).Hash
  if ($h -ne $sha) { Sag "Prüfsumme stimmt nicht ($h) – die Datei wird gelöscht." Red; Remove-Item $ziel -Force; return $false }
  Sag ("{0} geladen und geprüft ({1:N0} Bytes, SHA-256 {2})." -f $was, (Get-Item $ziel).Length, $sha) Green; return $true
}

# ---------------- Spracherkennung (whisper.cpp) für die Tonaufnahme der Versammlung ----------------
if ($Spracherkennung) {
  Schritt "Spracherkennung (whisper.cpp) für die Tonaufnahme der Versammlung"
  $sprache = Join-Path $Ziel 'sprache'; $modelle = Join-Path $sprache 'modelle'
  New-Item -ItemType Directory -Force $sprache | Out-Null; New-Item -ItemType Directory -Force $modelle | Out-Null
  $zipUrl = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip'; $zipSha = 'ECCA07B277D943E9B9F4712856A144B857271A6B333104E511E1988E80DB582B'; $zipBytes = 9168428
  $modUrl = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin'; $modSha = '1FC70F774D38EB169993AC391EEA357EF47C88757EF72EE5943879B7E8E2BC69'; $modBytes = 1624555275
  $exe = Join-Path $sprache 'whisper-server.exe'; $mod = Join-Path $modelle 'ggml-large-v3-turbo.bin'
  $zipPfad = if ($WhisperZip) { $WhisperZip } else { Join-Path $sprache 'whisper-bin-x64.zip' }
  $okZip = Hole $zipUrl $zipPfad $zipSha $zipBytes 'whisper.cpp Programmpaket (Windows 64 Bit, Stand b5907)'
  if ($okZip -and -not (Test-Path $exe)) {
    $tmp = Join-Path $sprache 'entpackt'; if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive -Path $zipPfad -DestinationPath $tmp -Force
    $rel = Get-ChildItem $tmp -Recurse -Filter 'whisper-server.exe' | Select-Object -First 1
    if ($rel) { Copy-Item (Join-Path $rel.DirectoryName '*') $sprache -Recurse -Force; Sag "whisper-server.exe und Bibliotheken liegen unter $sprache." Green } else { Sag "whisper-server.exe wurde im Paket nicht gefunden." Red }
    Remove-Item $tmp -Recurse -Force
  }
  if ($WhisperModell -and (Test-Path $WhisperModell) -and -not (Test-Path $mod)) { Copy-Item $WhisperModell $mod -Force }
  $okMod = Hole $modUrl $mod $modSha $modBytes 'Sprachmodell ggml-large-v3-turbo (Deutsch und weitere Sprachen, etwa 1,6 GB)'
  if ((Test-Path $exe) -and $okMod) {
    try {
      $c = Get-Content $cfgPfad -Raw | ConvertFrom-Json
      $ton = [pscustomobject]@{ typ = 'whisper'; url = 'http://127.0.0.1:8178'; exe = $exe; modellDatei = $mod; sprache = 'de'; start = $true; threads = 0 }
      $c | Add-Member -NotePropertyName ton -NotePropertyValue $ton -Force; SchreibJson $cfgPfad ($c | ConvertTo-Json -Depth 6)
      Sag "config.json: Spracherkennung eingetragen (ton.typ = whisper; der Dienst startet whisper-server selbst)." Green
    } catch { Sag "config.json konnte nicht ergänzt werden: $($_.Exception.Message)" Red }
  } else { Sag "Spracherkennung nicht vollständig – die Tonaufnahme in der Software bleibt aus. Setup später erneut mit -Spracherkennung ausführen." Yellow }
}

# ---------------- Texterkennung (Tesseract) für Scans in der Objektablage ----------------
if ($Texterkennung) {
  Schritt "Texterkennung (Tesseract) für Scans in der Objektablage"
  $ocr = Join-Path $Ziel 'ocr'; $tess = Join-Path $ocr 'tessdata'
  New-Item -ItemType Directory -Force $ocr | Out-Null
  $setupUrl = 'https://github.com/UB-Mannheim/tesseract/releases/download/v5.4.0.20240606/tesseract-ocr-w64-setup-5.4.0.20240606.exe'; $setupSha = 'C885FFF6998E0608BA4BB8AB51436E1C6775C2BAFC2559A19B423E18678B60C9'; $setupBytes = 50175248
  $deuUrl = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/deu.traineddata'; $deuSha = '8407331D6AA0229DC927685C01A7938FC5A641D1A9524F74838CDAC599F0D06E'; $deuBytes = 8628461
  $exe = Join-Path $ocr 'tesseract.exe'; $deu = Join-Path $tess 'deu.traineddata'
  $setupPfad = if ($TesseractSetup) { $TesseractSetup } else { Join-Path $ocr 'tesseract-ocr-w64-setup-5.4.0.20240606.exe' }
  $okSetup = Hole $setupUrl $setupPfad $setupSha $setupBytes 'Tesseract 5.4 Installationspaket (UB Mannheim, Windows 64 Bit, etwa 50 MB)'
  if ($okSetup -and -not (Test-Path $exe)) {
    Sag "Tesseract wird ohne Rückfragen nach $ocr installiert (nur dieser Ordner, kein Eintrag im Startmenü nötig) …"
    try { $p = Start-Process -FilePath $setupPfad -ArgumentList @('/S', "/D=$ocr") -Wait -PassThru; if (-not (Test-Path $exe)) { Sag "Installation fehlgeschlagen (Code $($p.ExitCode))." Red } } catch { Sag "Installation fehlgeschlagen: $($_.Exception.Message)" Red }
    if (-not (Test-Path $exe)) { $sz = Get-Command 7z.exe -ErrorAction SilentlyContinue; if ($sz) { Sag "Zweiter Weg: Paket mit 7-Zip entpacken …"; & $sz.Source x -y "-o$ocr" $setupPfad | Out-Null } }
    if (Test-Path $exe) { Sag "tesseract.exe liegt unter $ocr." Green } else { Sag "tesseract.exe fehlt – bitte das Paket von Hand nach $ocr installieren oder entpacken." Red }
  }
  New-Item -ItemType Directory -Force $tess | Out-Null
  if ($TesseractDeu -and (Test-Path $TesseractDeu) -and -not (Test-Path $deu)) { Copy-Item $TesseractDeu $deu -Force }
  $okDeu = Hole $deuUrl $deu $deuSha $deuBytes 'Deutsche Sprachdatei deu.traineddata (tessdata_best, etwa 8,6 MB)'
  if ((Test-Path $exe) -and $okDeu) {
    try {
      $c = Get-Content $cfgPfad -Raw | ConvertFrom-Json
      $o = [pscustomobject]@{ exe = $exe; tessdata = $tess; sprache = 'deu'; psm = 3; seiten = 5; zeitS = 120 }
      $c | Add-Member -NotePropertyName ocr -NotePropertyValue $o -Force; SchreibJson $cfgPfad ($c | ConvertTo-Json -Depth 6)
      Sag "config.json: Texterkennung eingetragen (ocr.exe, ocr.tessdata). Scans ohne Textebene liest der Server jetzt lokal." Green
      $v = & $exe --version 2>&1 | Select-Object -First 1; Sag ("Tesseract meldet: " + $v)
    } catch { Sag "config.json konnte nicht ergänzt werden: $($_.Exception.Message)" Red }
  } else { Sag "Texterkennung nicht vollständig – Scans ohne Textebene landen in der Ablage unter „Nicht zuordenbar“. Setup später erneut mit -Texterkennung ausführen." Yellow }
}

# ---------------- Dienst-Wächter übersetzen ----------------
Schritt "Dienst-Wächter übersetzen"
$exe = Join-Path $Ziel 'dienst\HvDienst.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$quelle = Join-Path $Hier 'HvDienst.cs'
$ErrorActionPreference = 'Continue'
& $csc /nologo /target:exe /codepage:65001 /optimize+ /out:"$exe" /reference:System.ServiceProcess.dll "$quelle" 2>&1 | ForEach-Object { if ("$_" -match 'error') { Sag "$_" Red } }
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $exe)) { Sag "HvDienst.exe konnte nicht übersetzt werden." Red; Ende 1 }
Sag "HvDienst.exe steht bereit."

if ($NurDateien) { Sag "Nur Dateien angelegt (ohne Dienst). Zum Ausprobieren: `"$exe`" `"$Ziel`" --konsole" Green; Ende 0 }

# ---------------- Rechte, Dienst, Firewall, Dauerbetrieb ----------------
Schritt "Ordnerrechte"
# Nur SYSTEM und Administratoren dürfen Software, Laufzeit, Wächter und Werkzeuge ändern. Das Dienstkonto (LocalService)
# liest dort nur und schreibt allein in daten und protokoll. Sonst könnte ein übernommener Serverprozess node.exe oder
# Update.ps1 austauschen, die als SYSTEM laufen. Andere Benutzer des Rechners haben keinen Zugriff. Konten über SIDs,
# damit es auf deutschem und englischem Windows gleich geht: S-1-5-18 SYSTEM, S-1-5-32-544 Administratoren, S-1-5-19 LocalService.
& icacls "$Ziel" /reset /T /C /Q | Out-Null
& icacls "$Ziel" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { Sag "Ordnerrechte für $Ziel ließen sich nicht setzen (icacls Code $LASTEXITCODE)." Red; Ende 1 }
foreach ($o in 'daten', 'protokoll') { & icacls (Join-Path $Ziel $o) /grant:r '*S-1-5-19:(OI)(CI)M' /C /Q | Out-Null; if ($LASTEXITCODE -ne 0) { Sag "Schreibrecht für den Dienst auf $o fehlt (icacls Code $LASTEXITCODE)." Red; Ende 1 } }
Sag "Rechte gesetzt: Software nur für SYSTEM und Administratoren änderbar, der Dienst schreibt nur in daten und protokoll."

Schritt "Dienst einrichten"
$bin = '"' + $exe + '" "' + $Ziel + '"'
if (Get-Service -Name $DienstName -ErrorAction SilentlyContinue) {
  & sc.exe config $DienstName binPath= "$bin" start= auto obj= "NT AUTHORITY\LocalService" | Out-Null
} else {
  & sc.exe create $DienstName binPath= "$bin" start= auto obj= "NT AUTHORITY\LocalService" DisplayName= "$Anzeige" | Out-Null
}
& sc.exe description $DienstName "Hausverwaltung mit Wissen – Server unter $Ziel. Protokoll in protokoll\dienst.log." | Out-Null
& sc.exe failure $DienstName reset= 86400 actions= restart/5000/restart/30000/restart/60000 | Out-Null
& sc.exe failureflag $DienstName 1 | Out-Null
Sag "Dienst '$Anzeige' eingetragen (Konto LocalService, Start automatisch, Neustart bei Absturz)."

& netsh advfirewall firewall delete rule name="$Anzeige" | Out-Null
& netsh advfirewall firewall add rule name="$Anzeige" dir=in action=allow protocol=TCP localport="$Port,80,443" profile=private,domain | Out-Null
Sag "Firewall: Port $Port (Büronetz) sowie 80 und 443 (Zugang von außen, nur wenn eingeschaltet) im privaten Netz und in der Domäne freigegeben."

& powercfg /change standby-timeout-ac 0 | Out-Null
& powercfg /change hibernate-timeout-ac 0 | Out-Null
Sag "Energie: kein Ruhezustand im Netzbetrieb."
# Virenschutz: ausgenommen wird nur der Dokumentordner (viele kleine JSON-Dateien, die der Server laufend schreibt).
# Hochgeladene Dateien (daten\files, auch von der öffentlichen Bewerbungsseite) prüft der Virenschutz weiter.
# Eine Ausnahme für den ganzen Ordner aus einem früheren Setup wird entfernt.
$docs = Join-Path $Ziel 'daten\docs'
try {
  $mp = Get-MpPreference -ErrorAction Stop
  @($mp.ExclusionPath) | Where-Object { $_ -and $_.TrimEnd('\') -eq $Ziel.TrimEnd('\') } | ForEach-Object { Remove-MpPreference -ExclusionPath $_ -ErrorAction Stop }
  Add-MpPreference -ExclusionPath $docs -ErrorAction Stop
  Sag "Virenschutz: nur $docs als Ausnahme (Windows Defender); Uploads werden weiter geprüft."
} catch { Sag "Virenschutz: Ausnahme nur für $docs bitte im eingesetzten Programm eintragen – nicht für den ganzen Ordner." Yellow }

# ---------------- Nächtliches Update ----------------
Schritt "Nächtliches Update"
$akt = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Ziel 'werkzeug\Update.ps1') + '"')
$zeit = '03:{0:00}' -f (30 + (Get-Random -Maximum 30))
$trg = New-ScheduledTaskTrigger -Daily -At $zeit
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName $Aufgabe -Action $akt -Trigger $trg -Settings $set -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
Sag ("Aufgabe '" + $Aufgabe + "' täglich um " + $zeit + " Uhr" + $(if ($Quelle) { " von $Quelle" } else { ' (Adresse fehlt noch: in config.json unter update.quelle eintragen)' }) + '.')

# Wartungsaufträge der Fernwartung (Update, Rückfall): alle 5 Minuten nachsehen, ob der Server einen abgelegt hat.
# cmd prüft nur, ob die Datei da ist – PowerShell startet nur dann.
$aktW = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c if exist "' + (Join-Path $Ziel 'protokoll\wartung-auftrag.json') + '" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $Ziel 'werkzeug\Update.ps1') + '" -Auftrag')
$trgW = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
$setW = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName $AufgabeW -Action $aktW -Trigger $trgW -Settings $setW -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
Sag ("Aufgabe '" + $AufgabeW + "' sieht alle 5 Minuten nach Wartungsaufträgen der Fernwartung.")

# ---------------- Start ----------------
Schritt "Start"
Start-Service $DienstName
$ok = $false
for ($i = 0; $i -lt 30; $i++) { Start-Sleep 1; try { $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {} }
$ip = ''; try { $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress } catch {}
[ordered]@{ version = $NeuVersion; datum = (Get-Date -Format 'yyyy-MM-dd HH:mm'); port = $Port; ziel = $Ziel; dienst = $DienstName } | ConvertTo-Json | Out-File (Join-Path $Ziel 'installation.json') -Encoding utf8
if ($ok) {
  Sag ""; Sag "Fertig. Die Hausverwaltung läuft:" Green
  Sag "  an diesem Rechner:  http://localhost:$Port/" Green
  if ($ip) { Sag "  im Netz:            http://${ip}:$Port/" Green }
  $code = ''; try { $code = ((Get-Content (Join-Path $Ziel 'protokoll\dienst.log') | Select-String 'Einrichtungscode: (\S+)' | Select-Object -Last 1).Matches[0].Groups[1].Value) } catch {}
  if ($code) { Sag "Ersteinrichtung: http://localhost:$Port/setup mit dem Einrichtungscode $code (legt den ersten Admin an)." Yellow; if (-not $Stumm) { Start-Process "http://localhost:$Port/setup" } }
  elseif (-not $Stumm) { Start-Process "http://localhost:$Port/" }
} else {
  Sag "Der Dienst läuft, antwortet aber noch nicht auf Port $Port. Bitte protokoll\dienst.log ansehen." Yellow
}
Ende 0
