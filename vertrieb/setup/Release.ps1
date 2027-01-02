<#
  Hausverwaltung mit Wissen – Freigabe bauen (auf dem Rechner des Herstellers)
  Baut aus dem Repository das Update-Paket (zip + signiertes Manifest je Kanal) und das Setup-Paket.
  Die Dateien aus -Ziel werden dann auf die Update-Adresse hochgeladen (einfacher Webspace reicht).

  Aufruf: Release.ps1 -Schluessel C:\sicher\hv-schluessel\privat.xml [-Kanal stabil|test] [-Version 2026.12.18.1]
          [-Node C:\pfad\node.exe] (Laufzeit: die node.exe aus dem Download von nodejs.org; kommt ins Setup-Paket und
          als node-<Version>.exe mit eigener Signatur ins Manifest, damit Kunden Sicherheitsupdates von Node bekommen)
          [-Ziel <Ordner>] [-Hinweise "Was ist neu"]
#>
param([string]$Version = '', [string]$Kanal = 'stabil', [string]$Ziel = '', [string]$Schluessel = '', [string]$Node = '', [string]$Hinweise = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Hier = Split-Path -Parent $MyInvocation.MyCommand.Path
$Repo = (Resolve-Path (Join-Path $Hier '..\..')).Path
if (-not $Ziel) { $Ziel = Join-Path (Split-Path -Parent $Repo) 'hausverwaltung-freigaben' }
New-Item -ItemType Directory -Force $Ziel | Out-Null
if (-not $Version) { $tag = Get-Date -Format 'yyyy.MM.dd'; $n = (Get-ChildItem $Ziel -Filter "hausverwaltung-$tag.*.zip" -ErrorAction SilentlyContinue | Measure-Object).Count + 1; $Version = "$tag.$n" }
$null = [version]$Version
Write-Host "Freigabe $Version ($Kanal) aus $Repo nach $Ziel" -ForegroundColor Cyan

# ---- Software zusammenstellen ----
$tmp = Join-Path $env:TEMP ('hv-release-' + [guid]::NewGuid().ToString('N').Substring(0, 8)); $app = Join-Path $tmp 'app'
New-Item -ItemType Directory -Force (Join-Path $app 'server'), (Join-Path $app 'extension') | Out-Null
foreach ($f in 'index.html', 'wbs-admin.html', 'wbs-regeln.json', 'README.md') { if (Test-Path (Join-Path $Repo $f)) { Copy-Item (Join-Path $Repo $f) $app } }
Get-ChildItem (Join-Path $Repo 'server') -File | Where-Object { $_.Name -ne 'config.json' } | Copy-Item -Destination (Join-Path $app 'server')
Copy-Item (Join-Path $Repo 'extension\*') (Join-Path $app 'extension') -Recurse
# Das Update-Skript reist mit und ersetzt nach einem erfolgreichen Update das Skript beim Kunden
New-Item -ItemType Directory -Force (Join-Path $app 'werkzeug') | Out-Null; Copy-Item (Join-Path $Hier 'Update.ps1') (Join-Path $app 'werkzeug')
[ordered]@{ version = $Version; datum = (Get-Date -Format 'yyyy-MM-dd'); kanal = $Kanal } | ConvertTo-Json | ForEach-Object { [IO.File]::WriteAllText((Join-Path $app "version.json"), $_, (New-Object Text.UTF8Encoding $false)) }

# ---- Update-Paket ----
$zipName = "hausverwaltung-$Version.zip"; $zip = Join-Path $Ziel $zipName
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $app '*') -DestinationPath $zip
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
$rsa = $null
if ($Schluessel) {
  $csp = New-Object Security.Cryptography.CspParameters(24)
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider($csp)
  $rsa.FromXmlString((Get-Content $Schluessel -Raw))
} else { Write-Host "Ohne -Schluessel: Manifest unsigniert, Kundenrechner nehmen es nur mit -OhneSignatur an." -ForegroundColor Yellow }
function Signiere($text) { if (-not $rsa) { return '' }; return [Convert]::ToBase64String($rsa.SignData([Text.Encoding]::UTF8.GetBytes($text), 'SHA256')) }
$sig = Signiere ($Version + "`n" + $sha)
# ---- Laufzeit: eigene Datei neben dem Paket, eigene Signatur (ältere Update-Skripte prüfen nur die Paketsignatur) ----
$lz = $null; $lzSig = ''
if ($Node) {
  $nv = ([string](& $Node --version)).Trim()
  if ($nv -notmatch '^v\d+\.\d+\.\d+$') { throw "node.exe meldet keine Version ($nv)." }
  $lzName = "node-$nv.exe"; $lzZiel = Join-Path $Ziel $lzName
  if (-not (Test-Path $lzZiel)) { Copy-Item $Node $lzZiel }
  $lzSha = (Get-FileHash $lzZiel -Algorithm SHA256).Hash.ToLower()
  $lz = [ordered]@{ version = $nv; datei = $lzName; groesse = (Get-Item $lzZiel).Length; sha256 = $lzSha }
  $lzSig = Signiere ('laufzeit' + "`n" + $nv + "`n" + $lzSha)
  Write-Host "Laufzeit: $lzName (Node $nv)" -ForegroundColor Green
} else { Write-Host "Ohne -Node: Manifest ohne Laufzeit; Kunden behalten ihre node.exe." -ForegroundColor Yellow }
$manifest = [ordered]@{ version = $Version; datum = (Get-Date -Format 'yyyy-MM-dd'); kanal = $Kanal; datei = $zipName; groesse = (Get-Item $zip).Length; sha256 = $sha; hinweise = $Hinweise; signatur = $sig }
if ($lz) { $manifest.laufzeit = $lz; $manifest.laufzeitSignatur = $lzSig }
$json = $manifest | ConvertTo-Json; $ohneBom = New-Object Text.UTF8Encoding $false
[IO.File]::WriteAllText((Join-Path $Ziel "$Kanal.json"), $json, $ohneBom); [IO.File]::WriteAllText((Join-Path $Ziel "hausverwaltung-$Version.json"), $json, $ohneBom)
Write-Host "Update-Paket: $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB), Manifest $Kanal.json" -ForegroundColor Green

# ---- Setup-Paket ----
$setup = Join-Path $tmp "setup-$Version"
New-Item -ItemType Directory -Force (Join-Path $setup 'paket\runtime') | Out-Null
Copy-Item $app (Join-Path $setup 'paket\app') -Recurse
foreach ($f in 'Setup.cmd', 'Setup.ps1', 'Update.ps1', 'HvDienst.cs', 'LIESMICH.md') { if (Test-Path (Join-Path $Hier $f)) { Copy-Item (Join-Path $Hier $f) $setup } }
if ($Schluessel) { $pub = Join-Path (Split-Path -Parent $Schluessel) 'oeffentlich.xml'; if (Test-Path $pub) { Copy-Item $pub $setup } else { Write-Host "oeffentlich.xml neben dem geheimen Schlüssel fehlt – Setup-Paket ohne Schlüssel." -ForegroundColor Yellow } }
if ($Node) { Copy-Item $Node (Join-Path $setup 'paket\runtime\node.exe') } else { Write-Host "Ohne -Node: Setup-Paket ohne Laufzeit; node.exe muss vor dem Setup nach paket\runtime kopiert werden." -ForegroundColor Yellow }
$setupZip = Join-Path $Ziel "setup-$Version.zip"
if (Test-Path $setupZip) { Remove-Item $setupZip -Force }
Compress-Archive -Path $setup -DestinationPath $setupZip
Write-Host "Setup-Paket: $setupZip" -ForegroundColor Green
Remove-Item $tmp -Recurse -Force
Write-Host ("Hochladen auf den Update-Server: .\vertrieb\setup\Hochladen.ps1 -Version $Version -Kanal $Kanal  (lädt $zipName, hausverwaltung-$Version.json" + $(if ($lz) { ", $($lz.datei)" } else { '' }) + ", setup-$Version.zip und zuletzt $Kanal.json in den Ordner hausverwaltung; -Ziel <Ordner> für den Reserve-Server).")
