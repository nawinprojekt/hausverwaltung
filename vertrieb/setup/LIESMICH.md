# Setup: Hausverwaltung mit Wissen als Windows-Dienst

Das Setup richtet die Software auf dem Server der Verwaltung ein. Danach läuft sie als Windows-Dienst, startet mit dem Rechner, startet sich nach einem Absturz selbst neu und holt sich nachts zwischen 3:30 und 4:00 Uhr die freigegebene Version. Alle Daten bleiben auf diesem Rechner.

## Für die Verwaltung

1. `setup-<Version>.zip` entpacken (zum Beispiel nach `C:\Setup`). Der Ordner enthält `Setup.cmd`, die Software unter `paket\app` und die Laufzeit unter `paket\runtime`.
2. Doppelklick auf **Setup.cmd**. Windows fragt nach Adminrechten. Das Fenster zeigt jeden Schritt; am Ende steht die Adresse der Software und der **Einrichtungscode** für den ersten Admin. Der Browser öffnet die Einrichtungsseite.
3. Im Browser den ersten Admin anlegen, dann Mitarbeiter unter „Benutzer und Server“.

Standard: Installation nach `C:\Hausverwaltung`, Port 8080, erreichbar im Haus unter `http://<Rechnername oder Adresse>:8080/`. Zugang von außen mit HTTPS richtet der Admin danach im Browser unter „Benutzer und Server › Zugang von außen“ ein (Portfreigabe oder Tunnel); die Firewall lässt 80 und 443 dafür schon zu.

### Was das Setup einrichtet

| Schritt | Was passiert |
|---|---|
| Dateien | `app` (Software, versioniert), `runtime\node.exe`, `daten` (alle Daten und `config.json`), `dienst` (Wächter), `protokoll`, `sicherung`, `werkzeug` (Update, Setup, Quelltext des Wächters, öffentlicher Schlüssel) |
| Konfiguration | `daten\config.json` mit Port, Datenordner, Netzen im Haus (für die Zwei-Faktor-Regel „nur von außen“), Update-Adresse (ohne `-Quelle` der Update-Server der Software-Reihe, Ordner `hausverwaltung`, siehe unten) und Kanal `stabil`. Eine vorhandene Konfiguration bleibt unverändert; nur ein ausdrückliches `-Quelle` oder `-Zentrale` trägt die genannte Adresse nach. |
| Ordnerrechte | Der Installationsordner erbt keine Rechte mehr (unter `C:\` dürften sonst alle angemeldeten Benutzer Unterordner ändern). SYSTEM und Administratoren: Vollzugriff; Dienstkonto LocalService: lesen und ausführen, ändern nur in `daten` und `protokoll`; andere Benutzer: kein Zugriff. So kann ein übernommener Serverprozess weder `runtime\node.exe` noch `werkzeug\Update.ps1` austauschen, die nachts als SYSTEM laufen. |
| Dienst | `HausverwaltungMitWissen` (Anzeige „Hausverwaltung mit Wissen“), Konto LocalService, Start automatisch, Neustart bei Absturz nach 5 s / 30 s / 60 s. Der Wächter `HvDienst.exe` wird beim Setup aus `HvDienst.cs` übersetzt (Compiler ist Teil von Windows) und startet den Server, schreibt sein Protokoll nach `protokoll\dienst.log` und startet ihn neu, wenn er endet. |
| Firewall | Eingehend TCP auf dem Port, nur Profile „privat“ und „Domäne“ |
| Dauerbetrieb | Kein Ruhezustand und kein Standby im Netzbetrieb |
| Virenschutz | Nur `daten\docs` (Dokumente des Servers, viele kleine JSON-Dateien) als Ausnahme bei Windows Defender. Hochgeladene Dateien in `daten\files`, auch von der öffentlichen Bewerbungsseite, prüft der Virenschutz weiter. Eine Ausnahme für den ganzen Ordner aus einem älteren Setup nimmt das Setup oder das nächste nächtliche Update zurück. Bei anderem Virenschutz von Hand eintragen, nicht für den ganzen Ordner. |
| Update | Aufgabe „Hausverwaltung mit Wissen - Update“, täglich 03:30–03:59 Uhr (Minute zufällig), als SYSTEM, nur mit Netz |
| Wartung | Aufgabe „Hausverwaltung mit Wissen - Wartung“, alle 5 Minuten als SYSTEM. Sie tut nur etwas, wenn die Fernwartung einen Auftrag (`protokoll\wartung-auftrag.json`, Update oder Rückfall) abgelegt hat, und ruft dann `Update.ps1 -Auftrag` auf. |

Setup noch einmal laufen lassen bringt die Software auf die Paketversion und lässt Daten und Konfiguration in Ruhe. `Setup.cmd -Entfernen` entfernt Dienst, Aufgabe und Firewall-Regel; die Daten bleiben.

### Nächtliches Update

`werkzeug\Update.ps1` läuft über die Aufgabe. Zuerst kopiert es bei jedem Lauf die Nachtsicherungen der letzten drei Tage aus `daten\backups` nach `sicherung\daten-nacht`. Diesen Ordner darf der Dienst nur lesen; vorhandene Kopien werden nie überschrieben, es bleiben 14 Nächte. Dann geht es so vor:

1. Manifest `<Update-Adresse>/<Kanal>.json` holen. Kanäle `stabil` und `test`: der Kanal steht in der Lizenz der Zentrale, sonst in `config.json` unter `update`. Die Update-Adresse steht in `config.json` (`update.quelle`); das Setup trägt dort den Update-Server der Software-Reihe ein (`https://updates.0dm3eyy9p69jd7w2.myfritz.net/hausverwaltung/`, nur über IPv6 erreichbar), mit `-Quelle` eine andere, etwa `<Zentrale>/updates`. Fehlt der Eintrag, gilt `<Zentrale>/updates`.
2. **Signatur** des Manifests mit `werkzeug\oeffentlich.xml` prüfen. Ohne gültige Signatur wird nichts eingespielt. Ohne Schlüsseldatei auch nicht.
3. Versionsvergleich. Ist die installierte Version aktuell, endet der Lauf.
4. Paket laden, **SHA-256** prüfen, entpacken und prüfen, ob Version und `server\server.js` enthalten sind.
5. **Sichern:** bisherige Software nach `sicherung\app-<Version>`.
6. Dienst anhalten. Bei angehaltenem Dienst die Daten nach `sicherung\daten-vor-<Version>.zip` sichern: Stammdateien, alle Dokumente (`daten\docs`) und Kontoauszüge, ohne Uploads und Nachtsicherungen. Eine Rückkehr auf die alte Version passt so auch nach einer Datenumstellung (Zip von Hand nach `daten` entpacken). Es bleiben je fünf. Dann Ordner tauschen, Dienst starten, bis zu 90 Sekunden auf `/health` warten.
7. Antwortet der Server nicht, wird **zurückgenommen**: alte Software zurück, Dienst starten, fehlgeschlagenes Paket liegt unter `sicherung\app-fehler-<Version>`.
8. Nach einem erfolgreichen Update ersetzt die im Paket mitgelieferte `werkzeug\Update.ps1` das Update-Skript selbst.

**Laufzeit (node.exe):** Nennt das Manifest eine andere Node-Version als die installierte, wird `node-v….exe` geladen, gegen ihre eigene Signatur und SHA-256 geprüft und muss beim Aufruf mit `--version` die angekündigte Version melden. Sie wird zusammen mit der Software getauscht, oder allein, wenn die Software schon aktuell ist. Die bisherige liegt unter `sicherung\runtime-<Version>.exe` (es bleiben drei); antwortet der Server nicht, kommt sie zurück. Lässt sich die neue Laufzeit nicht laden, wird die Software trotzdem eingespielt und die bisherige Laufzeit behalten.

Jeder Lauf schreibt nach `protokoll\update.log` und das Ergebnis nach `protokoll\update-status.json` (für den Nachtstatus an die Zentrale, kommt mit dem Baustein Zentrale). Von Hand als Administrator: `Update.ps1 -Pruefen` (nur nachsehen), `Update.ps1` (einspielen), `Update.ps1 -Zurueck` (letzte gesicherte Version zurück), `Update.ps1 -Paket C:\x\hausverwaltung-….zip` (aus Datei, zum Beispiel ohne Internet; das Manifest `….json` liegt daneben). `Update.ps1 -Auftrag` führt einen Auftrag der Fernwartung aus (nur Update oder Rückfall), löscht ihn und schreibt das Ergebnis nach `protokoll\wartung-ergebnis.json`; der Server meldet es der Zentrale.

### Spracherkennung für die Tonaufnahme der Versammlung (optional)

Soll die Eigentümerversammlung in der Software aufgenommen und auf dem eigenen Server in Text umgewandelt werden, startet man das Setup einmal mit dem Schalter `-Spracherkennung` (in Setup.cmd eintragen oder in einer Administrator-PowerShell: `.\Setup.ps1 -Spracherkennung`). Das Setup zeigt Quelle und Größe der zwei Dateien an und fragt vor jedem Download:

- whisper.cpp Programmpaket für Windows (etwa 9 MB) von github.com/ggml-org/whisper.cpp
- Sprachmodell ggml-large-v3-turbo (etwa 1,6 GB) von huggingface.co/ggerganov/whisper.cpp

Beide Prüfsummen werden geprüft, die Dateien landen unter `C:\Hausverwaltung\sprache`, und `config.json` bekommt den Abschnitt `ton`. Der Dienst startet whisper-server dann selbst. Ohne Internet am Server: Dateien mitbringen und mit `-WhisperZip <Pfad> -WhisperModell <Pfad>` übergeben. Der Ton verlässt den Server nicht; Einzelheiten und Löschregeln in server/LIESMICH.md, Abschnitt 29.

## Für den Hersteller

**Einmalig:** `Schluessel.ps1 -Ordner C:\sicher\hv-schluessel` erzeugt `privat.xml` (geheim, signiert jede Freigabe) und `oeffentlich.xml` (kommt ins Setup-Paket). Der geheime Schlüssel gehört nicht ins Repository und auf keinen Kundenrechner. Geht er verloren, nehmen die Kunden keine Updates mehr an, bis ein neues Setup mit neuem öffentlichen Schlüssel eingespielt wurde.

**Laufzeit:** Von nodejs.org das Windows-Binary (`node-v…-win-x64.zip`) laden, die `node.exe` daraus einmal ablegen und bei `Release.ps1` mit `-Node` angeben. Sie landet im Setup-Paket und als `node-v<Version>.exe` mit eigener Signatur neben dem Update-Paket. Bei einer Sicherheitslücke in Node genügt eine neue Freigabe mit der neuen `node.exe`; die Kunden tauschen sie nachts mit. Ohne `-Node` bleibt die Laufzeit beim Kunden, wie sie ist.

**Freigabe bauen:**

```powershell
.\vertrieb\setup\Release.ps1 -Schluessel C:\sicher\hv-schluessel\privat.xml -Node C:\werkzeug\node.exe -Kanal stabil -Hinweise "Was ist neu"
```

Ergebnis im Ordner `hausverwaltung-freigaben` neben dem Repository: `hausverwaltung-<Version>.zip` (Software ohne Konfiguration), `stabil.json` (signiertes Manifest), `hausverwaltung-<Version>.json` (dasselbe Manifest zum Mitgeben) und `setup-<Version>.zip` für Neukunden. Die Version ist `Jahr.Monat.Tag.Nummer`. Mit `-Kanal test` geht eine Version zuerst an Verwaltungen, die in `config.json` `update.kanal` auf `test` gesetzt haben.

**Veröffentlichen:** `.\vertrieb\setup\Hochladen.ps1 -Version <Version> -Kanal stabil` lädt die Freigabe auf den Update-Server der Software-Reihe (seit 02.01.2027 derselbe Server wie für die anderen Programme: Linux Mint auf dem iMac, Adresse `https://updates.0dm3eyy9p69jd7w2.myfritz.net/hausverwaltung/`, nur über IPv6 erreichbar). Reihenfolge wie beim `hochladen.sh` der Software-Reihe: erst `hausverwaltung-<Version>.zip`, die Laufzeit, `hausverwaltung-<Version>.json` und `setup-<Version>.zip`, zuletzt `<Kanal>.json`, damit kein Kunde eine Version sieht, deren Paket noch fehlt. Das Skript bricht ab, wenn im Freigabeordner ein geheimer Schlüssel liegt, die Prüfsumme nicht zum Manifest passt oder das Manifest nicht signiert ist (`-Unsigniert` nur zum Testen), und liest danach nach, was der Server wirklich ausliefert. Vorher sieht es nach, was schon dort liegt: eine Datei gleicher Größe wird nicht erneut übertragen, eine Datei gleichen Namens mit anderer Größe bricht ab, weil der Server ZIP, Laufzeit, Versions-Manifest und Setup ein Jahr lang als unveränderlich ausliefert (dann eine neue Versionsnummer bauen). Es braucht den SSH-Schlüssel `~\.ssh\update-server` (Benutzer `updates` auf dem Server, wie bei den anderen Programmen); `-Ziel D:\Update-Server-Daten` kopiert stattdessen in den Datenordner des Reserve-Servers auf dem Laptop, `-NurAnzeigen` zeigt nur, was passieren würde. Der Server liefert unter `/hausverwaltung/` nur diese Dateinamen aus, nimmt nichts an und zeigt keine Ordner; die Sicherheit liegt in der Signatur des Manifests, die `Update.ps1` mit `werkzeug\oeffentlich.xml` prüft. Die Zentrale kann Updates weiter als zweiter Weg liefern (Ordner `releases`, siehe `vertrieb/zentrale/LIESMICH.md`); dafür beim Setup `-Quelle https://zentrale…/updates` angeben. Die Kunden holen nachts selbst. Niemand schiebt etwas auf Kundenrechner. Prüfung ohne Server: `node tests/hochladen-test.js`.

**Zum Ausprobieren ohne Dienst** (ohne Adminrechte): `Setup.ps1 -NurDateien -Ziel C:\probe -Port 18081 -Node <node.exe>` legt alles an und übersetzt den Wächter; `C:\probe\dienst\HvDienst.exe C:\probe --konsole` lässt den Server im Fenster laufen. Update.ps1 erkennt den fehlenden Dienst und tauscht über den Wächter.
