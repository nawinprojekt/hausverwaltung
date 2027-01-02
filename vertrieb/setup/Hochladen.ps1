<#
  Hausverwaltung mit Wissen – Freigabe auf den Update-Server laden

  Lädt, was Release.ps1 gebaut hat, auf den Update-Server der Software-Reihe (Ordner hausverwaltung) oder in den
  Datenordner des Reserve-Servers auf dem Laptop. Der Server liefert nur feste Dateinamen aus; Reihenfolge wie
  hochladen.sh der Software-Reihe: erst das Paket, die Laufzeit, das Manifest unter Versionsnamen und das Setup-Paket,
  zuletzt <Kanal>.json – so sieht kein Kunde eine Version, deren Paket noch fehlt.
  Bricht ab, wenn im Freigabeordner ein geheimer Schlüssel liegt oder das Manifest nicht signiert ist. Sieht vorher nach, was
  schon auf dem Server liegt: gleiche Datei wird übersprungen, gleicher Name mit anderer Größe bricht ab (der Server liefert
  ZIP, Laufzeit und Versions-Manifest ein Jahr lang als unveränderlich aus – dann eine neue Versionsnummer bauen).

  Aufruf (PowerShell im Repository):
    .\vertrieb\setup\Hochladen.ps1                               Version aus stabil.json, auf den Update-Server
    .\vertrieb\setup\Hochladen.ps1 -Version 2027.01.02.1 -Kanal test
    .\vertrieb\setup\Hochladen.ps1 -Ziel D:\Update-Server-Daten  Reserve-Server auf dem Laptop (Ordner statt scp)
    .\vertrieb\setup\Hochladen.ps1 -OhneSetup                    ohne setup-<Version>.zip (etwa 100 MB)
    .\vertrieb\setup\Hochladen.ps1 -NurAnzeigen                  zeigt nur, was passieren würde
  Schalter: -Quelle <Freigabeordner> (sonst hausverwaltung-freigaben neben dem Repository)
            -Ziel benutzer@rechner (scp, Standard: Benutzer updates auf dem Update-Server) oder ein Ordner
            -Pfad /srv/updates (Basisordner auf dem Server)   -Schluessel <SSH-Schlüssel> (sonst ~\.ssh\update-server)
            -Adresse https://…/hausverwaltung/ (Prüfung nach dem Hochladen; sonst aus dem Rechnernamen des Ziels)
            -Unsigniert (Manifest ohne Signatur trotzdem laden, nur zum Testen)   -OhnePruefung (nichts nachlesen)
#>
param([string]$Version = '', [string]$Kanal = 'stabil', [string]$Quelle = '', [string]$Ziel = 'updates@updates.0dm3eyy9p69jd7w2.myfritz.net', [string]$Pfad = '/srv/updates', [string]$Schluessel = '', [string]$Adresse = '', [switch]$OhneSetup, [switch]$NurAnzeigen, [switch]$Unsigniert, [switch]$OhnePruefung)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$Hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = (Resolve-Path (Join-Path $Hier '..\..')).Path
if (-not $Quelle) { $Quelle = Join-Path (Split-Path -Parent $Repo) 'hausverwaltung-freigaben' }
if (-not $Schluessel) { $Schluessel = Join-Path $HOME '.ssh\update-server' }
if ($Kanal -notmatch '^(stabil|test)$') { Write-Host "Kanal muss stabil oder test sein." -ForegroundColor Red; exit 1 }
if (-not (Test-Path $Quelle)) { Write-Host "Freigabeordner fehlt: $Quelle (erst Release.ps1 laufen lassen)." -ForegroundColor Red; exit 1 }
function Sag($t, $f = 'White') { Write-Host $t -ForegroundColor $f }

# ---- Kein geheimer Schlüssel im Freigabeordner (privat.xml von Schluessel.ps1, PEM-Schlüssel) ----
$verdaechtig = Get-ChildItem $Quelle -Recurse -File | Where-Object { $_.Length -lt 2MB -and ('.xml', '.pem', '.key', '.txt', '.json', '.ps1', '') -contains $_.Extension.ToLower() } |
  Where-Object { $_.Name -ieq 'privat.xml' -or $_.Extension -ieq '.pem' -or (Select-String -Path $_.FullName -Pattern 'PRIVATE KEY|<InverseQ>|<D>[A-Za-z0-9+/=\s]+</D>' -Quiet) }
if ($verdaechtig) { Sag ("Im Freigabeordner liegt ein geheimer Schlüssel: " + (($verdaechtig | ForEach-Object { $_.Name }) -join ', ') + ". Abbruch – nichts hochgeladen.") Red; exit 1 }

# ---- Manifest und Version ----
$kanalDatei = Join-Path $Quelle "$Kanal.json"
if (-not (Test-Path $kanalDatei)) { Sag "Manifest fehlt: $kanalDatei (Release.ps1 -Kanal $Kanal)." Red; exit 1 }
$m = Get-Content $kanalDatei -Raw | ConvertFrom-Json
if (-not $Version) { $Version = [string]$m.version }
if ([string]$m.version -ne $Version) { Sag ("$Kanal.json nennt Version " + $m.version + ", verlangt ist $Version. Erst Release.ps1 -Version $Version -Kanal $Kanal laufen lassen.") Red; exit 1 }
if (-not $m.datei -or -not $m.sha256) { Sag "Manifest unvollständig (datei, sha256)." Red; exit 1 }
if (-not $m.signatur) { if ($Unsigniert) { Sag "Manifest ohne Signatur – Kunden nehmen es nur mit Update.ps1 -OhneSignatur an (nur zum Testen)." Yellow } else { Sag "Manifest ohne Signatur. Release.ps1 mit -Schluessel laufen lassen; zum Testen -Unsigniert." Red; exit 1 } }

# ---- Dateien in der richtigen Reihenfolge, Prüfsummen gegen das Manifest ----
$zip = Join-Path $Quelle ([string]$m.datei)
if (-not (Test-Path $zip)) { Sag "Paket fehlt: $zip" Red; exit 1 }
if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne ([string]$m.sha256).ToLower()) { Sag "SHA-256 von $($m.datei) passt nicht zum Manifest. Abbruch." Red; exit 1 }
$dateien = @($zip)
if ($m.laufzeit -and $m.laufzeit.datei) {
  $lz = Join-Path $Quelle ([string]$m.laufzeit.datei)
  if (-not (Test-Path $lz)) { Sag "Laufzeit fehlt: $lz" Red; exit 1 }
  if ((Get-FileHash $lz -Algorithm SHA256).Hash.ToLower() -ne ([string]$m.laufzeit.sha256).ToLower()) { Sag "SHA-256 der Laufzeit passt nicht zum Manifest. Abbruch." Red; exit 1 }
  $dateien += $lz
}
$vm = Join-Path $Quelle "hausverwaltung-$Version.json"
if (Test-Path $vm) { $dateien += $vm } else { Sag "hausverwaltung-$Version.json fehlt – wird ausgelassen." Yellow }
$setup = Join-Path $Quelle "setup-$Version.zip"
if (-not $OhneSetup) { if (Test-Path $setup) { $dateien += $setup } else { Sag "setup-$Version.zip fehlt – wird ausgelassen." Yellow } }
$dateien += $kanalDatei

# ---- Ziel: scp oder Ordner; Adresse zum Nachsehen ----
$fern = $Ziel -match '@'
$ordner = "hausverwaltung"
if (-not $Adresse -and $fern) { $Adresse = 'https://' + ($Ziel -replace '^.*@', '') + "/$ordner/" }
if ($Adresse) { $Adresse = $Adresse.TrimEnd('/') + '/' }
$kopf = @{ 'User-Agent' = 'HV-Hochladen' }

# ---- Was liegt schon dort? ZIP, Laufzeit, Versions-Manifest und Setup liefert der Server ein Jahr lang als unveränderlich aus:
#      gleicher Name mit anderem Inhalt darf nicht noch einmal hochgeladen werden, dafür gibt es eine neue Versionsnummer. ----
$uebertragen = @()
foreach ($d in $dateien) {
  $n = Split-Path -Leaf $d
  if ($d -eq $kanalDatei -or -not $Adresse -or $OhnePruefung) { $uebertragen += $d; continue }
  $dort = -1; try { $h = Invoke-WebRequest -Uri ($Adresse + $n) -Method Head -UseBasicParsing -TimeoutSec 30 -Headers $kopf; $dort = [long]$h.Headers['Content-Length'] } catch { $dort = -1 }
  if ($dort -lt 0) { $uebertragen += $d; continue }
  if ($dort -eq (Get-Item $d).Length) { Sag "  $n liegt schon auf dem Server (gleiche Größe) – wird nicht erneut übertragen." Gray }
  else { Sag ("$n liegt schon auf dem Server mit anderer Größe ($dort statt " + (Get-Item $d).Length + " Bytes). Einmal veröffentlichte Dateien bleiben ein Jahr lang als unveränderlich im Zwischenspeicher der Kunden – bitte eine neue Versionsnummer bauen (Release.ps1 -Version …). Abbruch, nichts übertragen.") Red; exit 1 }
}
if ($fern) {
  $ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'; $scp = Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe'
  if (-not (Test-Path $ssh)) { $ssh = 'ssh'; $scp = 'scp' }
  if (-not (Test-Path $Schluessel)) { Sag "SSH-Schlüssel fehlt: $Schluessel (ssh-keygen -t ed25519 -f ~/.ssh/update-server -N `"`", öffentlichen Teil auf dem Server eintragen)." Red; exit 1 }
  $zielOrdner = $Pfad.TrimEnd('/') + '/' + $ordner
  Sag "Hochladen nach ${Ziel}:$zielOrdner/ (Version $Version, Kanal $Kanal):" Cyan
  $opt = @('-i', $Schluessel, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20')
  if ($NurAnzeigen) { Sag ("  ssh " + ($opt -join ' ') + " $Ziel ""mkdir -p '$zielOrdner'""") }
  else { & $ssh @opt $Ziel "mkdir -p '$zielOrdner'"; if ($LASTEXITCODE -ne 0) { Sag "Verbindung zum Server fehlgeschlagen (ssh, Code $LASTEXITCODE)." Red; exit 1 } }
  foreach ($d in $uebertragen) {
    $n = Split-Path -Leaf $d
    if ($NurAnzeigen) { Sag "  scp $n  →  ${Ziel}:$zielOrdner/"; continue }
    & $scp -q @opt $d "${Ziel}:$zielOrdner/"
    if ($LASTEXITCODE -ne 0) { Sag "Hochladen von $n fehlgeschlagen (scp, Code $LASTEXITCODE). Abbruch – $Kanal.json wurde nicht erneuert." Red; exit 1 }
    Sag ("  " + $n + ("  ({0:N0} Bytes)" -f (Get-Item $d).Length))
  }
} else {
  $zielOrdner = Join-Path $Ziel $ordner
  Sag "Kopieren nach $zielOrdner\ (Version $Version, Kanal $Kanal):" Cyan
  if (-not $NurAnzeigen) { New-Item -ItemType Directory -Force $zielOrdner | Out-Null }
  foreach ($d in $uebertragen) {
    $n = Split-Path -Leaf $d
    if ($NurAnzeigen) { Sag "  $n  →  $zielOrdner\"; continue }
    Copy-Item $d (Join-Path $zielOrdner $n) -Force
    Sag ("  " + $n + ("  ({0:N0} Bytes)" -f (Get-Item $d).Length))
  }
}
if ($NurAnzeigen) { Sag "Nur angezeigt, nichts übertragen."; exit 0 }
Sag ("Version $Version ($Kanal) liegt bereit" + $(if ($m.laufzeit) { ", mit Laufzeit " + $m.laufzeit.version } else { '' }) + ".") Green

# ---- Nachlesen, was der Server wirklich ausliefert ----
if ($OhnePruefung -or -not $Adresse) { exit 0 }
try {
  $s = Invoke-RestMethod -Uri ($Adresse + "$Kanal.json") -TimeoutSec 30 -Headers $kopf
  $h = Invoke-WebRequest -Uri ($Adresse + [string]$m.datei) -Method Head -UseBasicParsing -TimeoutSec 60 -Headers $kopf
  $laenge = [long]$h.Headers['Content-Length']
  if ([string]$s.version -eq $Version -and $laenge -eq (Get-Item $zip).Length) { Sag "Der Server liefert $Kanal.json mit Version $Version und das Paket mit $laenge Bytes aus – passt." Green }
  else { Sag ("Der Server liefert Version " + $s.version + " und ein Paket mit $laenge Bytes – erwartet $Version und " + (Get-Item $zip).Length + " Bytes.") Red; exit 1 }
} catch { Sag ("Nachlesen unter $Adresse fehlgeschlagen: " + $_.Exception.Message + " (der Server kennt den Ordner hausverwaltung noch nicht, oder er ist von hier nicht erreichbar)") Yellow; exit 1 }
