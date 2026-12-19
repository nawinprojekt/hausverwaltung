<#
  Hausverwaltung mit Wissen – Prüfdatei
  Prüft vor dem Kauf, ob dieser Rechner und dieses Netz als Server der Hausverwaltung taugen,
  und welche Stufen (Zugang von außen, KI) möglich sind. Installiert nichts, ändert nichts.
  Ergebnis: Pruefbericht.html (wird geöffnet) und Pruefbericht.json (zum Senden an die Zentrale).

  Aufruf: Doppelklick auf Pruefung.cmd  –  oder:  powershell -ExecutionPolicy Bypass -File Pruefung.ps1
  Schalter: -Stumm (keine Rückfragen), -NichtOeffnen (Bericht nicht im Browser öffnen), -Senden (Bericht ohne Rückfrage an die Zentrale senden)
            -Zentrale <Adresse> (sonst aus zentrale.txt neben dieser Datei), -Firma <Name>, -Kontakt <Telefon oder E-Mail>
#>
param([switch]$Stumm, [switch]$NichtOeffnen, [switch]$Senden, [string]$Ausgabe = '', [string]$Zentrale = '', [string]$Firma = '', [string]$Kontakt = '')

$ErrorActionPreference = 'SilentlyContinue'
$Version = '1.0'
# Adresse der Zentrale (z. B. https://zentrale.beispiel.de): Schalter -Zentrale oder erste Zeile von zentrale.txt neben dieser Datei – leer: Bericht wird nur gespeichert
if (-not $Zentrale) { $zt = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'zentrale.txt'; if (Test-Path $zt) { $Zentrale = ([string](Get-Content $zt -TotalCount 1)).Trim() } }
$Ziel = if ($Ausgabe) { $Ausgabe } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Start = Get-Date
$UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) HV-Pruefung/' + $Version
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$Checks = New-Object System.Collections.ArrayList
$Daten = [ordered]@{}
function Add-Check($Bereich, $Punkt, $Wert, $Status, $Text) {
  [void]$Checks.Add([pscustomobject]@{ Bereich = $Bereich; Punkt = $Punkt; Wert = [string]$Wert; Status = $Status; Text = $Text })
  $farbe = switch ($Status) { 'ok' { 'Green' } 'hinweis' { 'Yellow' } 'problem' { 'Red' } default { 'Gray' } }
  Write-Host ("  [{0}] {1}: {2}" -f $Status.ToUpper().PadRight(7), $Punkt, $Wert) -ForegroundColor $farbe
}
function GB($b) { if ($b) { [math]::Round($b / 1GB, 1) } else { 0 } }
function Schritt($t) { Write-Host ""; Write-Host ("== " + $t) -ForegroundColor Cyan }

Write-Host "Hausverwaltung mit Wissen – Prüfung des Rechners und des Netzes (Version $Version)" -ForegroundColor Cyan
Write-Host "Es wird nichts installiert und nichts verändert. Dauer etwa eine Minute."

# ---------------- Rechner ----------------
Schritt "Rechner"
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$Daten.rechner = [ordered]@{ name = $env:COMPUTERNAME; os = $os.Caption; version = $os.Version; build = $os.BuildNumber; bit64 = ($os.OSArchitecture -like '64*'); installiert = $os.InstallDate; letzterStart = $os.LastBootUpTime; hersteller = $cs.Manufacturer; modell = $cs.Model; cpu = $cpu.Name; kerne = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors; takt = $cpu.MaxClockSpeed; ramGB = [math]::Round($cs.TotalPhysicalMemory / 1GB); ramFreiGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1) }
$istServerOs = $os.Caption -match 'Server'
$build = [int]$os.BuildNumber
if ($Daten.rechner.bit64 -and (($istServerOs -and $build -ge 17763) -or (-not $istServerOs -and $build -ge 19045))) { Add-Check 'Rechner' 'Windows' ("{0} (Build {1}, 64-Bit)" -f $os.Caption, $os.BuildNumber) 'ok' 'Windows 10 ab 22H2, Windows 11 oder Windows Server ab 2019 werden unterstützt.' }
elseif (-not $Daten.rechner.bit64) { Add-Check 'Rechner' 'Windows' $os.Caption 'problem' 'Die Software braucht ein 64-Bit-Windows.' }
else { Add-Check 'Rechner' 'Windows' ("{0} (Build {1})" -f $os.Caption, $os.BuildNumber) 'problem' 'Diese Windows-Version ist zu alt oder bekommt keine Sicherheitsupdates mehr. Vor dem Einsatz als Server aktualisieren.' }
Add-Check 'Rechner' 'Prozessor' ("{0} – {1} Kerne / {2} Threads" -f $cpu.Name.Trim(), $cpu.NumberOfCores, $cpu.NumberOfLogicalProcessors) $(if ($cpu.NumberOfCores -ge 4) { 'ok' } elseif ($cpu.NumberOfCores -ge 2) { 'hinweis' } else { 'problem' }) 'Für die Verwaltung reichen 2 Kerne; für die KI am Tag sind 4 Kerne, für das Nachtmodell 8 Kerne sinnvoll.'
$ram = $Daten.rechner.ramGB
Add-Check 'Rechner' 'Arbeitsspeicher' ("{0} GB (davon frei {1} GB)" -f $ram, $Daten.rechner.ramFreiGB) $(if ($ram -ge 16) { 'ok' } elseif ($ram -ge 8) { 'hinweis' } else { 'problem' }) 'Mindestens 8 GB für die Verwaltung; 16 GB für die KI-Stufe 1 (Tagmodell), 32 GB für Stufe 2 (Nachtmodell).'

# Platten
$Daten.platten = @()
$phys = @(Get-PhysicalDisk | Select-Object FriendlyName, MediaType, BusType, SpindleSpeed, Size, HealthStatus)
$ssd = @($phys | Where-Object { ([string]$_.MediaType) -eq 'SSD' -or ([string]$_.BusType) -eq 'NVMe' -or $_.SpindleSpeed -eq 0 -or $_.FriendlyName -match 'SSD|NVMe' }).Count -gt 0
foreach ($d in (Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 })) { $Daten.platten += [ordered]@{ laufwerk = $d.DeviceID; groesseGB = (GB $d.Size); freiGB = (GB $d.FreeSpace); dateisystem = $d.FileSystem } }
$Daten.physischePlatten = @($phys | ForEach-Object { [ordered]@{ name = $_.FriendlyName; typ = [string]$_.MediaType; groesseGB = (GB $_.Size); zustand = [string]$_.HealthStatus } })
$sys = $Daten.platten | Where-Object { $_.laufwerk -eq $env:SystemDrive } | Select-Object -First 1
$frei = if ($sys) { $sys.freiGB } else { 0 }
Add-Check 'Rechner' 'Systemlaufwerk' ("{0} {1} GB frei von {2} GB" -f $env:SystemDrive, $frei, $(if ($sys) { $sys.groesseGB } else { '?' })) $(if ($frei -ge 100) { 'ok' } elseif ($frei -ge 50) { 'hinweis' } else { 'problem' }) 'Die Software mit Daten, Dokumenten und täglichen Sicherungen braucht mindestens 50 GB frei, besser 100 GB oder mehr (Fotos, Videos, Scans).'
Add-Check 'Rechner' 'Plattentyp' $(if ($ssd) { 'SSD / NVMe vorhanden' } else { 'keine SSD erkannt' }) $(if ($ssd) { 'ok' } else { 'hinweis' }) 'Eine SSD hält die Software und die KI flüssig; eine Festplatte reicht nur für die Verwaltung ohne KI.'
$krank = $phys | Where-Object { $_.HealthStatus -and $_.HealthStatus -ne 'Healthy' }
if ($krank) { Add-Check 'Rechner' 'Plattenzustand' (($krank | ForEach-Object { $_.FriendlyName + ': ' + $_.HealthStatus }) -join ', ') 'problem' 'Windows meldet ein Problem an einer Platte. Vor dem Einsatz als Server tauschen.' }

# Grafikkarte (für die KI-Stufe)
$gpus = Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Remote|Basic|Microsoft' }
$Daten.grafik = @($gpus | ForEach-Object { [ordered]@{ name = $_.Name; vramGB = (GB $_.AdapterRAM); treiber = $_.DriverVersion } })
$vram = 0; $gpuName = 'keine eigene Grafikkarte'
foreach ($g in $gpus) { if ((GB $g.AdapterRAM) -gt $vram) { $vram = (GB $g.AdapterRAM); $gpuName = $g.Name } }
try { $nv = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>$null; if ($nv) { $teile = ($nv | Select-Object -First 1) -split ','; $gpuName = $teile[0].Trim(); $mb = [double](($teile[1] -replace '[^\d.]', '')); if ($mb -gt 0) { $vram = [math]::Round($mb / 1024, 1) }; $Daten.grafik += [ordered]@{ name = $gpuName; vramGB = $vram; quelle = 'nvidia-smi' } } } catch {}
$Daten.vramGB = $vram
Add-Check 'Rechner' 'Grafikkarte' ("{0}{1}" -f $gpuName, $(if ($vram) { " – $vram GB Grafikspeicher" } else { '' })) $(if ($vram -ge 8) { 'ok' } elseif ($vram -ge 4) { 'hinweis' } else { 'info' }) 'Nur für die KI wichtig: ab 8 GB Grafikspeicher läuft das Tagmodell schnell, ab 16 GB das Nachtmodell. Ohne Grafikkarte rechnet die KI auf dem Prozessor (langsamer) oder läuft als Dienst.'

# Dauerbetrieb
$akku = Get-CimInstance Win32_Battery
$Daten.laptop = [bool]$akku
$plan = (powercfg /getactivescheme 2>$null) -join ' '
$standby = $null; try { $q = powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 2>$null; $zeile = ($q | Where-Object { $_ -match 'Wechselstrom|Netzstrom|AC Power' } | Select-Object -First 1); if ($zeile -match '0x([0-9a-f]+)') { $standby = [convert]::ToInt32($matches[1], 16) } } catch {}
$Daten.standbyNetzSek = $standby
if ($akku) { Add-Check 'Rechner' 'Bauart' 'Notebook (Akku erkannt)' 'hinweis' 'Als Server sollte ein Gerät dauerhaft laufen – ein Notebook geht, wenn es am Strom bleibt und nicht in den Ruhezustand wechselt.' } else { Add-Check 'Rechner' 'Bauart' 'Stationärer Rechner' 'ok' 'Geeignet für Dauerbetrieb.' }
if ($standby -ne $null -and $standby -gt 0) { Add-Check 'Rechner' 'Energiesparen' ("Ruhezustand nach {0} Minuten (Netzbetrieb)" -f [math]::Round($standby / 60)) 'hinweis' 'Das Setup stellt den Energiesparplan auf Dauerbetrieb um (kein Ruhezustand), sonst sind Portal, Mail-Eingang und Nachtlauf nicht erreichbar.' } elseif ($standby -eq 0) { Add-Check 'Rechner' 'Energiesparen' 'Kein Ruhezustand im Netzbetrieb' 'ok' 'Der Rechner bleibt an.' } else { Add-Check 'Rechner' 'Energiesparen' 'nicht ermittelbar' 'info' 'Wird beim Setup geprüft.' }
$up = (Get-Date) - $os.LastBootUpTime
Add-Check 'Rechner' 'Letzter Neustart' ("vor {0} Tagen" -f [math]::Round($up.TotalDays, 1)) 'info' 'Nur zur Information.'

# Admin-Rechte, Virenschutz, Zeit
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$Daten.adminRechte = $admin
Add-Check 'Rechner' 'Administratorrechte' $(if ($admin) { 'vorhanden' } else { 'nicht vorhanden (normaler Benutzer)' }) 'info' 'Die Prüfung braucht keine Adminrechte; das Setup später schon (Dienst einrichten).'
$av = Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | Select-Object -ExpandProperty displayName
$Daten.virenschutz = @($av)
Add-Check 'Rechner' 'Virenschutz' $(if ($av) { $av -join ', ' } else { 'keiner gemeldet' }) $(if ($av) { 'ok' } else { 'hinweis' }) 'Der Datenordner der Software sollte beim Virenschutz als Ausnahme eingetragen werden (Geschwindigkeit, Sicherungen).'
$ts = (w32tm /query /status 2>$null) -join ' '; $zeitOk = $ts -match 'Quelle|Source'
$Daten.zeitQuelle = if ($ts -match '(Quelle|Source):\s*(.+?)(\s{2,}|$)') { $matches[2].Trim() } else { '' }
Add-Check 'Rechner' 'Uhrzeit' $(if ($zeitOk) { "Zeitabgleich aktiv ($($Daten.zeitQuelle))" } else { 'Zeitabgleich nicht ermittelbar' }) $(if ($zeitOk) { 'ok' } else { 'info' }) 'Eine richtige Uhr braucht die Zwei-Faktor-Anmeldung (Codes gelten 30 Sekunden).'

# Ports
$belegt = @()
foreach ($p in 80, 443, 8080) { if (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) { $belegt += $p } }
$Daten.portsBelegt = $belegt
Add-Check 'Rechner' 'Ports 80/443/8080' $(if ($belegt) { "belegt: " + ($belegt -join ', ') } else { 'frei' }) $(if ($belegt -contains 443) { 'hinweis' } else { 'ok' }) 'Die Software nutzt Port 443 (und 80 für die Umleitung). Ist er belegt (anderer Webserver, Fernwartungstool), weicht das Setup aus oder der andere Dienst wird umgestellt.'

# Browser
Schritt "Browser"
$Daten.browser = [ordered]@{}
$br = @(@('Microsoft Edge', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe'), @('Google Chrome', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe'), @('Firefox', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe'))
foreach ($b in $br) { $exe = $null; foreach ($k in $b[1], $b[2]) { $v = (Get-ItemProperty $k -ErrorAction SilentlyContinue).'(default)'; if ($v -and (Test-Path $v)) { $exe = $v; break } }; if ($exe) { $ver = (Get-Item $exe).VersionInfo.ProductVersion; $Daten.browser[$b[0]] = $ver; Add-Check 'Browser' $b[0] "Version $ver" $(if ($b[0] -eq 'Firefox') { 'hinweis' } else { 'ok' }) $(if ($b[0] -eq 'Firefox') { 'Die Software läuft in Firefox; die Spracherkennung für Versammlungen und die Browser-Erweiterung für Portale brauchen Chrome oder Edge.' } else { 'Geeignet, auch für Spracherkennung und die Portal-Erweiterung.' }) } }
if (-not $Daten.browser.Count) { Add-Check 'Browser' 'Browser' 'keiner gefunden' 'problem' 'Die Software läuft im Browser; Edge ist auf jedem Windows vorhanden – bitte prüfen.' }

# ---------------- Netz ----------------
Schritt "Netz vor Ort"
$Daten.netz = [ordered]@{ domaene = $cs.Domain; inDomaene = [bool]$cs.PartOfDomain; serverOs = $istServerOs }
Add-Check 'Netz' 'Domäne' $(if ($cs.PartOfDomain) { "Mitglied der Domäne $($cs.Domain)" } else { "Arbeitsgruppe $($cs.Domain)" }) 'info' 'Beides geht. In einer Domäne kann die Anmeldung später an die Windows-Konten gekoppelt werden.'
$ad = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Virtual -eq $false } | Select-Object Name, InterfaceDescription, LinkSpeed, MediaType
$Daten.netz.adapter = @($ad | ForEach-Object { [ordered]@{ name = $_.Name; typ = $_.InterfaceDescription; geschwindigkeit = $_.LinkSpeed } })
$wlan = ($ad | Where-Object { $_.InterfaceDescription -match 'Wi-?Fi|WLAN|Wireless|802\.11' }).Count -gt 0 -and ($ad | Where-Object { $_.InterfaceDescription -notmatch 'Wi-?Fi|WLAN|Wireless|802\.11' }).Count -eq 0
Add-Check 'Netz' 'Netzanschluss' (($ad | ForEach-Object { $_.Name + ' (' + $_.LinkSpeed + ')' }) -join ', ') $(if ($wlan) { 'hinweis' } else { 'ok' }) $(if ($wlan) { 'Nur WLAN: Als Server besser per Kabel anschließen (stabiler, schneller).' } else { 'Kabelanschluss vorhanden.' })
$ipc = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1
$gw = if ($ipc) { $ipc.IPv4DefaultGateway.NextHop } else { '' }
$Daten.netz.ipLokal = if ($ipc) { ($ipc.IPv4Address | Select-Object -First 1).IPAddress } else { '' }
$Daten.netz.gateway = $gw
$Daten.netz.dns = if ($ipc) { @($ipc.DNSServer.ServerAddresses) } else { @() }
$dhcp = $false; try { $dhcp = (Get-NetIPInterface -InterfaceIndex $ipc.InterfaceIndex -AddressFamily IPv4).Dhcp -eq 'Enabled' } catch {}
$Daten.netz.dhcp = $dhcp
Add-Check 'Netz' 'Adresse im Netz' ("{0}, Router {1}{2}" -f $Daten.netz.ipLokal, $gw, $(if ($dhcp) { ' (automatisch per DHCP)' } else { ' (fest eingetragen)' })) 'info' 'Das Setup richtet für den Server eine feste Adresse im Netz ein (oder eine Reservierung im Router), damit die Kollegen ihn immer finden.'
# Router-Typ
$router = ''
try { $r = Invoke-WebRequest -Uri ("http://" + $gw + "/") -UseBasicParsing -TimeoutSec 4; $m = [regex]::Match($r.Content, 'FRITZ!?Box|Speedport|Vodafone|Telekom|UniFi|Ubiquiti|Sophos|LANCOM|DrayTek|Netgear|TP-Link|ASUS|Zyxel|Cisco|MikroTik|pfSense|OPNsense|Securepoint|Bintec|Digitalisierungsbox|TG-?\d{3}|Connect Box|Technicolor|Huawei|Easybox|AVM', 'IgnoreCase'); if ($m.Success) { $router = $m.Value } else { $t = [regex]::Match($r.Content, '<title>(.*?)</title>', 'IgnoreCase').Groups[1].Value; $router = if ($t) { $t.Trim() } else { [string]$r.Headers['Server'] } } } catch { try { $router = [string]$_.Exception.Response.Headers['Server'] } catch {} }
if (-not $router) { try { $fb = (Resolve-DnsName 'fritz.box' -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | Select-Object -First 1).IPAddress; if ($fb -eq $gw) { $router = 'FRITZ!Box' } } catch {} }
$Daten.netz.router = $router
Add-Check 'Netz' 'Router' $(if ($router) { $router } else { 'Typ nicht erkannt' }) 'info' 'FRITZ!Box, Speedport und die meisten Business-Router erlauben die Freigabe von Port 443 auf den Server („Portfreigabe“). Bei einem Router des Anbieters ohne Zugriff hilft der Tunnel.'
# Geräte und Freigaben
$nachbarn = @(Get-NetNeighbor -AddressFamily IPv4 -State Reachable, Stale -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^(224\.|239\.|255\.)' -and $_.LinkLayerAddress -ne 'FF-FF-FF-FF-FF-FF' })
$Daten.netz.geraeteErreichbar = $nachbarn.Count
Add-Check 'Netz' 'Geräte im Netz' ("{0} Geräte zuletzt gesehen" -f $nachbarn.Count) 'info' 'Grobe Zahl (Rechner, Drucker, Telefone). Die Software hat keine Grenze bei den Arbeitsplätzen.'
$shares = @(Get-SmbShare -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '\$$' })
$netzlw = @(Get-SmbMapping -ErrorAction SilentlyContinue | Select-Object LocalPath, RemotePath)
$Daten.netz.freigaben = @($shares | ForEach-Object { $_.Name })
$Daten.netz.netzlaufwerke = @($netzlw | ForEach-Object { $_.LocalPath + ' = ' + $_.RemotePath })
$sich = if ($netzlw.Count) { "Netzlaufwerke: " + (($netzlw | ForEach-Object { $_.RemotePath }) -join ', ') } elseif ($shares.Count) { "Freigaben auf diesem Rechner: " + (($shares | ForEach-Object { $_.Name }) -join ', ') } else { 'kein Netzlaufwerk, keine Freigabe' }
Add-Check 'Netz' 'Sicherungsziel' $sich $(if ($netzlw.Count) { 'ok' } else { 'hinweis' }) 'Die tägliche Sicherung gehört auf ein anderes Gerät (NAS, zweiter Rechner, externe Platte oder Cloud-Speicher). Ein vorhandenes Netzlaufwerk eignet sich.'
if ($istServerOs) { Add-Check 'Netz' 'Vorhandener Server' $os.Caption 'ok' 'Ein Windows Server im Haus ist der beste Platz für die Software.' }

# ---------------- Internet ----------------
Schritt "Internet"
$Daten.internet = [ordered]@{}
$dnsOk = $false; try { $dnsOk = [bool](Resolve-DnsName 'www.bundesbank.de' -Type A -ErrorAction Stop) } catch {}
$Daten.internet.dns = $dnsOk
if (-not $dnsOk) { Add-Check 'Internet' 'Namensauflösung' 'fehlgeschlagen' 'problem' 'Ohne DNS geht nichts ins Internet. Netzverbindung prüfen.' } else { Add-Check 'Internet' 'Namensauflösung' 'funktioniert' 'ok' '' }
$ping = Test-Connection -ComputerName 1.1.1.1 -Count 3 -ErrorAction SilentlyContinue
$lat = if ($ping) { [math]::Round(($ping | Measure-Object -Property ResponseTime -Average).Average) } else { -1 }
$Daten.internet.latenzMs = $lat
Add-Check 'Internet' 'Antwortzeit' $(if ($lat -ge 0) { "$lat ms" } else { 'kein Ping möglich (vielleicht gesperrt)' }) $(if ($lat -ge 0 -and $lat -lt 60) { 'ok' } elseif ($lat -ge 0) { 'hinweis' } else { 'info' }) 'Unter 60 ms ist gut für Portal und Zugriff vom Handy.'
# Geschwindigkeit
function Mess-Download($url) { try { $req = [Net.HttpWebRequest]::Create($url); $req.UserAgent = $UA; $req.Timeout = 8000; $req.ReadWriteTimeout = 8000; $resp = $req.GetResponse(); $st = $resp.GetResponseStream(); $buf = New-Object byte[] 65536; $sw = [Diagnostics.Stopwatch]::StartNew(); $total = 0; while (($n = $st.Read($buf, 0, $buf.Length)) -gt 0 -and $sw.Elapsed.TotalSeconds -lt 5) { $total += $n }; $sw.Stop(); $st.Close(); $resp.Close(); if ($total -gt 500000 -and $sw.Elapsed.TotalSeconds -gt 0.2) { return [math]::Round($total * 8 / 1e6 / $sw.Elapsed.TotalSeconds) } } catch {}; return 0 }
$mbit = 0
foreach ($u in 'https://speed.cloudflare.com/__down?bytes=25000000', 'https://speed.hetzner.de/100MB.bin', 'https://proof.ovh.net/files/100Mb.dat') { $mbit = Mess-Download $u; if ($mbit) { break } }
$upMbit = 0
try { $sw = [Diagnostics.Stopwatch]::StartNew(); $wc2 = New-Object System.Net.WebClient; $puffer = New-Object byte[] 3000000; $wc2.Headers.Add("User-Agent", $UA); [void]$wc2.UploadData("https://speed.cloudflare.com/__up", "POST", $puffer); $sw.Stop(); if ($sw.Elapsed.TotalSeconds -gt 0) { $upMbit = [math]::Round($puffer.Length * 8 / 1e6 / $sw.Elapsed.TotalSeconds) } } catch {}
$Daten.internet.downloadMbit = $mbit; $Daten.internet.uploadMbit = $upMbit
Add-Check 'Internet' 'Geschwindigkeit' ($(if ($mbit) { "etwa $mbit Mbit/s herunter" } else { 'Download nicht messbar' }) + ', ' + $(if ($upMbit) { "$upMbit Mbit/s hinauf" } else { 'Upload nicht messbar' })) $(if ($upMbit -ge 10) { 'ok' } elseif ($upMbit -ge 3) { 'hinweis' } elseif ($mbit) { 'problem' } else { 'info' }) 'Für Zugriff von außen zählt der Upload: ab 10 Mbit/s flüssig, ab 3 Mbit/s nutzbar (Fotos dauern), darunter nur Tunnel mit kleinem Bild.'
# Öffentliche Adressen
$ip4 = ''; $ip6 = ''
try { $ip4 = (Invoke-RestMethod -Uri 'https://api4.ipify.org?format=json' -TimeoutSec 8).ip } catch {}
try { $ip6 = (Invoke-RestMethod -Uri 'https://api6.ipify.org?format=json' -TimeoutSec 8).ip } catch {}
$Daten.internet.ipv4 = $ip4; $Daten.internet.ipv6 = $ip6
$rdns = ''; if ($ip4) { try { $rdns = (Resolve-DnsName $ip4 -Type PTR -ErrorAction Stop | Select-Object -First 1).NameHost } catch {} }
$Daten.internet.rdns = $rdns
$dyn = $rdns -match 'dyn|dip|pool|dsl|dialin|ppp|cust|client|cable'
# CGNAT / DS-Lite: liegt der erste Sprung hinter dem Router in 100.64.0.0/10?
$cgnat = $false; $hops = @()
try { $tr = Test-NetConnection -ComputerName 1.1.1.1 -TraceRoute -Hops 4 -WarningAction SilentlyContinue -ErrorAction SilentlyContinue; $hops = @($tr.TraceRoute); foreach ($h in $hops) { if ($h -match '^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.') { $cgnat = $true } } } catch {}
$Daten.internet.spruenge = $hops; $Daten.internet.cgnat = $cgnat
$keinIp4 = -not $ip4
$Daten.internet.festeAdresse = $(if ($keinIp4) { 'nein' } elseif ($dyn) { 'wahrscheinlich wechselnd' } else { 'unklar' })
if ($keinIp4 -and $ip6) { Add-Check 'Internet' 'Öffentliche Adresse' ("nur IPv6: $ip6 (DS-Lite)") 'hinweis' 'Ohne eigene IPv4-Adresse ist der Server von außen nur über IPv6 oder den Tunnel erreichbar. Viele Anbieter schalten auf Wunsch eine IPv4-Adresse frei.' }
elseif ($keinIp4) { Add-Check 'Internet' 'Öffentliche Adresse' 'nicht ermittelbar' 'hinweis' 'Keine Verbindung zum Adressdienst. Zugang von außen wird beim Setup geprüft.' }
elseif ($cgnat) { Add-Check 'Internet' 'Öffentliche Adresse' ("$ip4 hinter Anbieter-NAT (CGNAT)") 'hinweis' 'Der Anbieter teilt die Adresse mit anderen Kunden; eine Portfreigabe funktioniert nicht. Zugang von außen über den Tunnel der Zentrale oder den Anbieter um eine echte Adresse bitten.' }
else { Add-Check 'Internet' 'Öffentliche Adresse' ("IPv4 $ip4" + $(if ($ip6) { ", IPv6 vorhanden" } else { '' }) + $(if ($dyn) { ' – wechselnd (DynDNS nötig)' } else { '' })) 'ok' 'Eigene Adresse möglich: Portfreigabe 443 im Router auf den Server, Zertifikat holt das Setup selbst. Bei wechselnder Adresse richtet das Setup DynDNS ein (FRITZ!Box: MyFRITZ!).' }
# Erreichbarkeit der Dienste
$Daten.internet.dienste = [ordered]@{}
$dienste = @(@('Zentrale (Updates, Lizenz)', $(if ($Zentrale) { $Zentrale } else { 'https://github.com' })), @('KI-Dienst (Anthropic)', 'https://api.anthropic.com'), @('Bank (finAPI)', 'https://live.finapi.io'), @('Statistik (VPI)', 'https://www-genesis.destatis.de'), @('ImmoScout24', 'https://rest.immobilienscout24.de'), @('Microsoft 365 (Mail)', 'https://login.microsoftonline.com'), @('Zertifikate (Let''s Encrypt)', 'https://acme-v02.api.letsencrypt.org/directory'))
$blockiert = @()
foreach ($d in $dienste) { $ok = $false; try { $r = Invoke-WebRequest -Uri $d[1] -UseBasicParsing -Method Head -TimeoutSec 8 -ErrorAction Stop; $ok = $true } catch { $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch {}; if ($code -gt 0) { $ok = $true } }; $Daten.internet.dienste[$d[0]] = $ok; if (-not $ok) { $blockiert += $d[0] } }
Add-Check 'Internet' 'Erreichbare Dienste' $(if ($blockiert.Count) { "gesperrt: " + ($blockiert -join ', ') } else { "alle $($dienste.Count) erreichbar" }) $(if ($blockiert.Count -gt 2) { 'problem' } elseif ($blockiert.Count) { 'hinweis' } else { 'ok' }) 'Eine Firewall oder ein Proxy muss diese Adressen ausgehend auf Port 443 zulassen (Updates, Lizenz, KI, Bank, Index, Portale, Mail, Zertifikate).'
# Mail-Ports ausgehend
$ports = [ordered]@{}
foreach ($p in @(@('SMTP 587', 'smtp.office365.com', 587), @('SMTP 465', 'smtp.gmail.com', 465), @('IMAP 993', 'outlook.office365.com', 993), @('FTP 21 (Immowelt)', 'import.immowelt.de', 21))) { $ok = $false; try { $c = New-Object Net.Sockets.TcpClient; $ar = $c.BeginConnect($p[1], $p[2], $null, $null); $ok = $ar.AsyncWaitHandle.WaitOne(4000) -and $c.Connected; $c.Close() } catch {}; $ports[$p[0]] = $ok }
$Daten.internet.ports = $ports
$zu = @($ports.Keys | Where-Object { -not $ports[$_] })
Add-Check 'Internet' 'Ausgehende Ports' $(if ($zu.Count) { "gesperrt: " + ($zu -join ', ') } else { 'Mail (587/465/993) und FTP (21) offen' }) $(if ($zu.Count) { 'hinweis' } else { 'ok' }) 'Mail-Eingang und Versand brauchen 993 und 587 (oder Microsoft 365 über Port 443); Immowelt-Übertragung braucht FTP 21.'

# ---------------- Einstufung ----------------
Schritt "Einstufung"
$probleme = @($Checks | Where-Object { $_.Status -eq 'problem' })
$hinweise = @($Checks | Where-Object { $_.Status -eq 'hinweis' })
$serverEignung = if ($probleme.Count) { 'nicht geeignet – siehe rote Punkte' } elseif ($hinweise.Count) { 'geeignet mit Auflagen – siehe gelbe Punkte' } else { 'geeignet' }
$zugang = if ($keinIp4 -and -not $ip6) { 'offen – beim Setup prüfen' } elseif ($cgnat -or $keinIp4) { 'Tunnel über die Zentrale nötig (oder Anbieter um IPv4-Adresse bitten)' } elseif ($upMbit -gt 0 -and $upMbit -lt 3) { 'eigene Adresse möglich, aber Upload sehr knapp' } else { 'eigene Adresse möglich (Portfreigabe 443 im Router' + $(if ($dyn) { ', DynDNS' } else { '' }) + ')' }
$ki = if ($ram -ge 32 -and ($vram -ge 16 -or $cpu.NumberOfCores -ge 12)) { 'Stufe 2: Tagmodell und Nachtmodell auf dem Server' } elseif ($ram -ge 16 -and ($vram -ge 6 -or $cpu.NumberOfCores -ge 6)) { 'Stufe 1: kleines Tagmodell auf dem Server, Nachtlauf als Dienst' } else { 'Stufe 0: KI als Dienst (nichts auf dem Server), bei Bedarf Hardware nachrüsten' }
$Daten.einstufung = [ordered]@{ server = $serverEignung; zugang = $zugang; ki = $ki; probleme = $probleme.Count; hinweise = $hinweise.Count }
Write-Host ("  Server:          " + $serverEignung) -ForegroundColor White
Write-Host ("  Zugang von außen: " + $zugang) -ForegroundColor White
Write-Host ("  KI:              " + $ki) -ForegroundColor White

# ---------------- Bericht ----------------
$Daten.pruefung = [ordered]@{ version = $Version; datum = $Start.ToString('yyyy-MM-dd HH:mm'); dauerSek = [math]::Round(((Get-Date) - $Start).TotalSeconds) }
$Daten.ergebnisse = @($Checks | ForEach-Object { [ordered]@{ bereich = $_.Bereich; punkt = $_.Punkt; wert = $_.Wert; status = $_.Status; text = $_.Text } })
$jsonPfad = Join-Path $Ziel 'Pruefbericht.json'
$Daten | ConvertTo-Json -Depth 6 | Out-File -FilePath $jsonPfad -Encoding utf8
function Enc($s) { ([string]$s) -replace "&","&amp;" -replace "<","&lt;" -replace ">","&gt;" -replace "'","&#39;" }
$farben = @{ ok = '#2f8f46'; hinweis = '#b7791f'; problem = '#b23a2f'; info = '#6b7787' }
$namen = @{ ok = 'in Ordnung'; hinweis = 'Hinweis'; problem = 'Problem'; info = 'Info' }
$zeilen = ''
$letzter = ''
foreach ($c in $Checks) {
  if ($c.Bereich -ne $letzter) { $zeilen += "<tr class='g'><td colspan='3'>" + (Enc $c.Bereich) + "</td></tr>"; $letzter = $c.Bereich }
  $zeilen += "<tr><td><span class='s' style='background:" + $farben[$c.Status] + "'>" + $namen[$c.Status] + "</span></td><td><b>" + (Enc $c.Punkt) + "</b><br>" + (Enc $c.Wert) + "</td><td class='t'>" + (Enc $c.Text) + "</td></tr>"
}
$ampel = if ($probleme.Count) { '#b23a2f' } elseif ($hinweise.Count) { '#b7791f' } else { '#2f8f46' }
$html = @"
<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Prüfbericht – Hausverwaltung mit Wissen</title>
<style>body{font:15px/1.5 Segoe UI,Arial,sans-serif;max-width:980px;margin:30px auto;padding:0 20px;color:#1b2430}h1{font-size:24px}h2{font-size:18px;margin-top:28px}
.k{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px}.k div{border:1px solid #d9e0ea;border-radius:10px;padding:12px 14px;background:#f6f8fb}.k b{display:block;color:#4a5668;font-size:13px;margin-bottom:4px}
table{width:100%;border-collapse:collapse;margin-top:10px}td{padding:8px 8px;vertical-align:top;border-bottom:1px solid #eef1f5}tr.g td{background:#eef2f8;font-weight:600;padding:6px 8px}
.s{display:inline-block;color:#fff;border-radius:12px;padding:2px 10px;font-size:12px;white-space:nowrap}.t{color:#4a5668;font-size:13px}.mu{color:#6b7787;font-size:13px}
.a{border-left:6px solid $ampel;padding:10px 14px;background:#fff;border:1px solid #d9e0ea;border-left-width:6px;border-radius:8px;margin:14px 0}</style></head><body>
<h1>Prüfbericht: Hausverwaltung mit Wissen</h1>
<p class="mu">Rechner $(Enc $env:COMPUTERNAME) · $(Enc $Daten.pruefung.datum) · Prüfdatei Version $Version · Dauer $($Daten.pruefung.dauerSek) s. Es wurde nichts installiert und nichts verändert.</p>
<div class="a"><b>Ergebnis:</b> $(Enc $serverEignung)<br><span class="mu">$($probleme.Count) Probleme, $($hinweise.Count) Hinweise</span></div>
<div class="k"><div><b>Als Server</b>$(Enc $serverEignung)</div><div><b>Zugang von außen</b>$(Enc $zugang)</div><div><b>KI-Stufe</b>$(Enc $ki)</div></div>
<h2>Einzelheiten</h2><table>$zeilen</table>
<h2>Wie es weitergeht</h2><p>Die Datei <b>Pruefbericht.json</b> neben dieser Seite enthält dieselben Angaben in Maschinenform. Sie geht an die Zentrale der Hausverwaltung mit Wissen (per Klick im Prüfprogramm oder als E-Mail-Anhang) und ist die Grundlage für Angebot und Setup: Zugang von außen, KI-Stufe, Größe der Sicherung.</p>
<p class="mu">Enthalten sind technische Angaben zu Rechner, Netz und Internetanschluss (öffentliche Adresse, Router-Typ, Geschwindigkeit, erreichbare Dienste). Keine Dokumente, keine Benutzernamen, keine Passwörter.</p>
</body></html>
"@
$htmlPfad = Join-Path $Ziel 'Pruefbericht.html'
$html | Out-File -FilePath $htmlPfad -Encoding utf8
Write-Host ""
Write-Host ("Bericht gespeichert: " + $htmlPfad) -ForegroundColor Green
if (-not $NichtOeffnen) { try { Start-Process $htmlPfad } catch {} }

# ---------------- Senden ----------------
$senden = $Senden
if (-not $senden -and -not $Stumm -and $Zentrale) { $a = Read-Host "Bericht jetzt an die Zentrale senden? (j/n)"; $senden = ($a -match '^(j|ja|y)') }
if ($senden -and $Zentrale) {
  if (-not $Stumm -and -not $Firma) { $Firma = Read-Host "Name der Hausverwaltung (damit der Bericht zugeordnet werden kann)"; if (-not $Kontakt) { $Kontakt = Read-Host "Ansprechpartner mit Telefon oder E-Mail (freiwillig)" } }
  $Daten.absender = [ordered]@{ firma = $Firma; kontakt = $Kontakt }
  try { $r = Invoke-RestMethod -Uri ($Zentrale.TrimEnd('/') + '/api/pruefbericht') -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes(($Daten | ConvertTo-Json -Depth 6))) -TimeoutSec 20; Write-Host ("Gesendet. Vorgangsnummer: " + $r.nr) -ForegroundColor Green } catch { Write-Host ("Senden fehlgeschlagen: " + $_.Exception.Message + " – bitte Pruefbericht.json per E-Mail schicken.") -ForegroundColor Yellow }
} elseif (-not $Zentrale) { Write-Host "Zum Senden: Pruefbericht.json als Anhang an die Hausverwaltung mit Wissen mailen." }
if (-not $Stumm) { Write-Host ""; Read-Host "Fertig. Eingabetaste schließt das Fenster" | Out-Null }
