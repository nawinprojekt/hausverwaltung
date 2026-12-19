<#
  Hausverwaltung mit Wissen – Update
  Holt nachts die freigegebene Version von der Update-Adresse (config.json: update.quelle, sonst <Zentrale>/updates;
  Kanal aus der Lizenz der Zentrale, sonst config.json: update.kanal),
  prüft Signatur und Prüfsumme, sichert Software und Daten, tauscht die Software, prüft, ob der Server
  wieder antwortet, und nimmt das Update sonst zurück. Läuft als Aufgabe (SYSTEM) oder von Hand als Admin.

  Aufruf von Hand (als Administrator):
    Update.ps1                 nachsehen und einspielen, wenn es eine neuere Version gibt
    Update.ps1 -Pruefen        nur nachsehen
    Update.ps1 -Paket x.zip    aus einer Datei einspielen (Manifest x.json daneben), z. B. ohne Internet
    Update.ps1 -Zurueck        auf die letzte gesicherte Version zurück
    Update.ps1 -Auftrag        Wartungsauftrag der Fernwartung ausführen (protokoll\wartung-auftrag.json, schreibt
                               das Ergebnis nach protokoll\wartung-ergebnis.json; ruft die Aufgabe „Wartung“ auf)
    -Erzwingen (auch gleiche oder ältere Version), -OhneSignatur (nur zum Testen ohne Schlüssel)
#>
param([string]$Paket = '', [switch]$Pruefen, [switch]$Zurueck, [switch]$Erzwingen, [switch]$OhneSignatur, [switch]$Auftrag)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$Werkzeug = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Werkzeug
$DienstName = 'HausverwaltungMitWissen'
$Log = Join-Path $Root 'protokoll\update.log'
$StatusDatei = Join-Path $Root 'protokoll\update-status.json'
$PauseDatei = Join-Path $Root 'protokoll\pause'
$App = Join-Path $Root 'app'; $Neu = Join-Path $Root 'app-neu'; $Alt = Join-Path $Root 'app-alt'; $Sich = Join-Path $Root 'sicherung'
New-Item -ItemType Directory -Force (Join-Path $Root 'protokoll'), $Sich | Out-Null
function Schreib($t, $f = 'White') { Write-Host $t -ForegroundColor $f; Add-Content -Path $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $t) -Encoding UTF8 }
function Status($erg, $von, $nach, $text) { [ordered]@{ datum = (Get-Date -Format 'yyyy-MM-dd HH:mm'); ergebnis = $erg; von = $von; nach = $nach; meldung = $text } | ConvertTo-Json | Out-File $StatusDatei -Encoding utf8 }
function VersionVon($ordner) { try { return [string](Get-Content (Join-Path $ordner 'version.json') -Raw | ConvertFrom-Json).version } catch { return '' } }
function Neuer($a, $b) { try { return ([version]$a) -gt ([version]$b) } catch { return $a -gt $b } }

$cfg = $null; try { $cfg = Get-Content (Join-Path $Root 'daten\config.json') -Raw | ConvertFrom-Json } catch {}
$Port = if ($cfg -and $cfg.port) { [int]$cfg.port } else { 8080 }
$Quelle = if ($cfg -and $cfg.update -and $cfg.update.quelle) { [string]$cfg.update.quelle } else { '' }
$Kanal = if ($cfg -and $cfg.update -and $cfg.update.kanal) { [string]$cfg.update.kanal } else { 'stabil' }
# Zentrale: Adresse und Kanal aus daten\zentrale.json (pflegt der Server; der Kanal steht in der Lizenz). Das Manifest ist ohnehin signiert.
$zen = $null; try { $zen = Get-Content (Join-Path $Root 'daten\zentrale.json') -Raw | ConvertFrom-Json } catch {}
if (-not $Quelle -and $zen -and $zen.url) { $Quelle = ([string]$zen.url).TrimEnd('/') + '/updates' }
if (-not $Quelle -and $cfg -and $cfg.zentrale) { $Quelle = ([string]$cfg.zentrale).TrimEnd('/') + '/updates' }
try {
  if ($zen -and $zen.stand -and $zen.stand.lizenz -and $zen.stand.lizenz.daten) {
    $b = ([string]$zen.stand.lizenz.daten).Replace('-', '+').Replace('_', '/'); while ($b.Length % 4) { $b += '=' }
    $lz = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) | ConvertFrom-Json
    if (@('stabil', 'test') -contains [string]$lz.kanal) { $Kanal = [string]$lz.kanal }
  }
} catch {}
$Installiert = VersionVon $App

# ---- Server anhalten und starten: über den Dienst, oder ohne Dienst über den Wächter (protokoll\dienst.pid) ----
$Dienst = Get-Service -Name $DienstName -ErrorAction SilentlyContinue
function Anhalten() {
  if ($Dienst) { Stop-Service $DienstName -Force -ErrorAction SilentlyContinue; Schreib "Dienst angehalten."; return }
  New-Item -ItemType File -Force $PauseDatei | Out-Null
  $pid1 = ''; try { $pid1 = (Get-Content (Join-Path $Root 'protokoll\dienst.pid') -Raw).Trim() } catch {}
  if ($pid1) { Stop-Process -Id ([int]$pid1) -Force -ErrorAction SilentlyContinue; for ($i = 0; $i -lt 15; $i++) { if (-not (Get-Process -Id ([int]$pid1) -ErrorAction SilentlyContinue)) { break }; Start-Sleep 1 }; Schreib "Server (PID $pid1) angehalten, Wächter pausiert." } else { Schreib "Kein Dienst und kein laufender Server." Yellow }
}
function Starten() {
  if ($Dienst) { Start-Service $DienstName; Schreib "Dienst gestartet."; return }
  Remove-Item $PauseDatei -Force -ErrorAction SilentlyContinue; if (Test-Path $PauseDatei) { Schreib "Pause-Datei lässt sich nicht löschen: $PauseDatei" Red }; Schreib "Wächter startet den Server mit der getauschten Software."
}
function Gesund($sek) {
  $uhr = [Diagnostics.Stopwatch]::StartNew(); while ($uhr.Elapsed.TotalSeconds -lt $sek) { Start-Sleep 1; try { $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { return $true } } catch {} }
  return $false
}
function Tauschen($vonOrdner) {
  if (Test-Path $Alt) { Remove-Item $Alt -Recurse -Force }
  Rename-Item $App $Alt
  Rename-Item $vonOrdner $App
}

# ---------------- Wartungsauftrag der Fernwartung ----------------
# Der Server (Dienstkonto ohne Adminrechte) legt den Auftrag als Datei ab; die Aufgabe „Wartung“ (SYSTEM) sieht alle
# fünf Minuten nach und ruft dieses Skript. Erlaubt sind nur Update und Rückfall; das Update prüft wie immer die Signatur.
if ($Auftrag) {
  $AuftragDatei = Join-Path $Root 'protokoll\wartung-auftrag.json'; $ErgebnisDatei = Join-Path $Root 'protokoll\wartung-ergebnis.json'
  if (-not (Test-Path $AuftragDatei)) { exit 0 }
  $a = $null; try { $a = Get-Content $AuftragDatei -Raw | ConvertFrom-Json } catch {}
  Remove-Item $AuftragDatei -Force -ErrorAction SilentlyContinue
  if (-not $a -or @('update', 'zurueck') -notcontains [string]$a.befehl -or [string]$a.id -notmatch '^[\w-]{4,40}$') { Schreib "Wartungsauftrag unlesbar oder nicht erlaubt – verworfen." Yellow; exit 1 }
  Schreib ("Wartungsauftrag " + $a.id + ": " + $a.befehl)
  $vorher = (Get-Date).AddSeconds(-2)
  $arg = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $MyInvocation.MyCommand.Path); if ($a.befehl -eq 'zurueck') { $arg += '-Zurueck' }
  & powershell.exe @arg | Out-Null; $code = $LASTEXITCODE
  $st = $null; try { if ((Get-Item $StatusDatei).LastWriteTime -ge $vorher) { $st = Get-Content $StatusDatei -Raw | ConvertFrom-Json } } catch {}
  $text = if ($st) { ([string]$st.ergebnis + ' ' + [string]$st.von + ' -> ' + [string]$st.nach + ' ' + [string]$st.meldung).Trim() } else { 'siehe protokoll\update.log' }
  [ordered]@{ id = [string]$a.id; ok = ($code -eq 0); text = ('Ergebnis: ' + $text + ' (Code ' + $code + ')'); ende = (Get-Date).ToString('o') } | ConvertTo-Json | Out-File $ErgebnisDatei -Encoding utf8
  Schreib ("Wartungsauftrag " + $a.id + " beendet (Code " + $code + ").")
  exit $code
}

# ---------------- Zurück ----------------
if ($Zurueck) {
  $s = Get-ChildItem $Sich -Directory -Filter 'app-*' | Where-Object { $_.Name -notlike 'app-fehler-*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $s) { Schreib "Keine gesicherte Version vorhanden." Red; exit 1 }
  Schreib ("Zurück auf " + $s.Name + " (bisher Version " + $Installiert + ")")
  if (Test-Path $Neu) { Remove-Item $Neu -Recurse -Force }
  Copy-Item $s.FullName $Neu -Recurse
  Anhalten; Tauschen $Neu; Starten
  if (Gesund 90) { Schreib ("Zurückgenommen, Version " + (VersionVon $App) + " läuft.") Green; Remove-Item $Alt -Recurse -Force; Status 'zurueck' $Installiert (VersionVon $App) 'von Hand zurückgenommen'; exit 0 }
  Schreib "Server antwortet nach dem Zurücksetzen nicht – bitte protokoll\dienst.log ansehen." Red; exit 1
}

# ---------------- Manifest holen ----------------
if ($Paket) {
  $manifestPfad = [IO.Path]::ChangeExtension($Paket, '.json')
  if (-not (Test-Path $Paket) -or -not (Test-Path $manifestPfad)) { Schreib "Paket oder Manifest fehlt: $Paket / $manifestPfad" Red; exit 1 }
  $m = Get-Content $manifestPfad -Raw | ConvertFrom-Json
  Schreib ("Paket aus Datei: " + $Paket)
} else {
  if (-not $Quelle) { Schreib "Keine Update-Adresse eingetragen (config.json: update.quelle). Nichts zu tun." Yellow; Status 'keine-adresse' $Installiert '' 'update.quelle fehlt'; exit 0 }
  $url = $Quelle.TrimEnd('/') + '/' + $Kanal + '.json'
  try { $m = Invoke-RestMethod -Uri $url -TimeoutSec 30 -Headers @{ 'User-Agent' = 'HV-Update/' + $Installiert } } catch { Schreib ("Update-Adresse nicht erreichbar: " + $url + " – " + $_.Exception.Message) Yellow; Status 'nicht-erreichbar' $Installiert '' $_.Exception.Message; exit 0 }
}
if (-not $m.version -or -not $m.sha256 -or -not $m.datei) { Schreib "Manifest unvollständig (version, datei, sha256 nötig)." Red; exit 1 }
Schreib ("Installiert: " + $(if ($Installiert) { $Installiert } else { 'unbekannt' }) + " · freigegeben (" + $Kanal + "): " + $m.version + " vom " + $m.datum)

# ---------------- Signatur ----------------
$pub = Join-Path $Werkzeug 'oeffentlich.xml'
if (Test-Path $pub) {
  if (-not $m.signatur) { Schreib "Manifest ist nicht signiert – abgelehnt." Red; Status 'abgelehnt' $Installiert $m.version 'keine Signatur'; exit 1 }
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider
  $rsa.FromXmlString((Get-Content $pub -Raw))
  $daten = [Text.Encoding]::UTF8.GetBytes([string]$m.version + "`n" + [string]$m.sha256)
  if (-not $rsa.VerifyData($daten, 'SHA256', [Convert]::FromBase64String($m.signatur))) { Schreib "Signatur des Manifests ist ungültig – abgelehnt." Red; Status 'abgelehnt' $Installiert $m.version 'Signatur ungültig'; exit 1 }
  Schreib "Signatur geprüft."
} elseif (-not $OhneSignatur) { Schreib "Kein öffentlicher Schlüssel (werkzeug\oeffentlich.xml) – ohne ihn wird nichts eingespielt (zum Testen: -OhneSignatur)." Red; exit 1 }
else { Schreib "Ohne Signaturprüfung (nur zum Testen)." Yellow }

if (-not $Erzwingen -and $Installiert -and -not (Neuer $m.version $Installiert)) { Schreib "Die installierte Version ist aktuell." Green; Status 'aktuell' $Installiert $m.version ''; exit 0 }
if ($Pruefen) { Schreib ("Neue Version verfügbar: " + $m.version + $(if ($m.hinweise) { ' – ' + $m.hinweise } else { '' })) Green; Status 'verfuegbar' $Installiert $m.version ''; exit 0 }

# ---------------- Laden und prüfen ----------------
$zip = Join-Path $Sich ('paket-' + $m.version + '.zip')
if ($Paket) { Copy-Item $Paket $zip -Force }
else {
  $dl = if ($m.datei -match '^https?://') { [string]$m.datei } else { $Quelle.TrimEnd('/') + '/' + $m.datei }
  Schreib ("Lade " + $dl)
  try { Invoke-WebRequest -Uri $dl -OutFile $zip -TimeoutSec 600 -Headers @{ 'User-Agent' = 'HV-Update/' + $Installiert } } catch { Schreib ("Laden fehlgeschlagen: " + $_.Exception.Message) Red; Status 'fehler' $Installiert $m.version 'Laden fehlgeschlagen'; exit 1 }
}
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($hash -ne ([string]$m.sha256).ToLower()) { Schreib "Prüfsumme stimmt nicht – Paket verworfen." Red; Remove-Item $zip -Force; Status 'abgelehnt' $Installiert $m.version 'Prüfsumme falsch'; exit 1 }
Schreib "Prüfsumme stimmt."
if (Test-Path $Neu) { Remove-Item $Neu -Recurse -Force }
Expand-Archive -Path $zip -DestinationPath $Neu -Force
if (-not (Test-Path (Join-Path $Neu 'server\server.js'))) { Schreib "Paket enthält keine Software (server\server.js fehlt)." Red; Remove-Item $Neu -Recurse -Force; exit 1 }
if ((VersionVon $Neu) -ne [string]$m.version) { Schreib ("Version im Paket (" + (VersionVon $Neu) + ") passt nicht zum Manifest (" + $m.version + ").") Red; Remove-Item $Neu -Recurse -Force; exit 1 }

# ---------------- Sichern ----------------
$sa = Join-Path $Sich ('app-' + $(if ($Installiert) { $Installiert } else { 'unbekannt' }))
if (Test-Path $sa) { Remove-Item $sa -Recurse -Force }
Copy-Item $App $sa -Recurse
$sd = Join-Path $Sich ('daten-vor-' + $m.version + '.zip')
try { $dateien = Get-ChildItem (Join-Path $Root 'daten') -File; if ($dateien) { Compress-Archive -Path $dateien.FullName -DestinationPath $sd -Force } } catch { Schreib ("Datensicherung übersprungen: " + $_.Exception.Message) Yellow }
Schreib ("Gesichert: Software nach " + $sa + ", Daten (Stammdateien) nach " + $sd)
foreach ($muster in 'app-*', 'daten-vor-*.zip', 'paket-*.zip') { Get-ChildItem $Sich -Filter $muster | Sort-Object LastWriteTime -Descending | Select-Object -Skip 5 | ForEach-Object { Remove-Item $_.FullName -Recurse -Force } }

# ---------------- Tauschen ----------------
Anhalten
try { Tauschen $Neu } catch { Schreib ("Tausch fehlgeschlagen: " + $_.Exception.Message) Red; if (-not (Test-Path $App) -and (Test-Path $Alt)) { Rename-Item $Alt $App }; Starten; Status 'fehler' $Installiert $m.version 'Tausch fehlgeschlagen'; exit 1 }
Starten
if (Gesund 90) {
  Remove-Item $Alt -Recurse -Force
  Schreib ("Update auf " + $m.version + " eingespielt, Server antwortet.") Green
  Status 'eingespielt' $Installiert $m.version ([string]$m.hinweise)
  exit 0
}
# ---------------- Zurücknehmen ----------------
Schreib "Server antwortet nach dem Update nicht – Update wird zurückgenommen." Red
Anhalten
$fehl = Join-Path $Sich ('app-fehler-' + $m.version); if (Test-Path $fehl) { Remove-Item $fehl -Recurse -Force }
Move-Item $App $fehl
Rename-Item $Alt $App
Starten
if (Gesund 90) { Schreib ("Zurückgenommen, Version " + $Installiert + " läuft wieder. Fehlgeschlagenes Paket liegt unter " + $fehl) Yellow; Status 'zurueckgenommen' $Installiert $m.version 'Server antwortete nicht' }
else { Schreib "Auch die bisherige Version antwortet nicht – bitte protokoll\dienst.log ansehen." Red; Status 'fehler' $Installiert $m.version 'Server antwortet nicht' }
exit 1
