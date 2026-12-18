<#
  Hausverwaltung mit Wissen – Schlüsselpaar für signierte Updates (einmalig)
  Erzeugt privat.xml (geheim: signiert Freigaben; nie ins Repository, nie auf Kundenrechner)
  und oeffentlich.xml (kommt ins Setup-Paket und prüft beim Kunden die Signatur).
  Aufruf: Schluessel.ps1 -Ordner C:\sicher\hv-schluessel
#>
param([string]$Ordner = (Join-Path $env:USERPROFILE 'hv-schluessel'))
New-Item -ItemType Directory -Force $Ordner | Out-Null
$priv = Join-Path $Ordner 'privat.xml'; $pub = Join-Path $Ordner 'oeffentlich.xml'
if (Test-Path $priv) { Write-Host "Es gibt schon einen Schlüssel: $priv – nichts geändert." -ForegroundColor Yellow; exit 0 }
$csp = New-Object Security.Cryptography.CspParameters(24)
$rsa = New-Object Security.Cryptography.RSACryptoServiceProvider(3072, $csp)
$rsa.ToXmlString($true) | Out-File $priv -Encoding ascii
$rsa.ToXmlString($false) | Out-File $pub -Encoding ascii
Write-Host "Geheimer Schlüssel: $priv (sichern, geheim halten)" -ForegroundColor Green
Write-Host "Öffentlicher Schlüssel: $pub (Release.ps1 legt ihn ins Setup-Paket)" -ForegroundColor Green
