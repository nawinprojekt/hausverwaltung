# Prüfdatei: passt der Rechner als Server?

Die Prüfdatei ist der erste Schritt im Verkauf. Die Verwaltung lässt sie **vor dem Kauf** auf dem Rechner laufen, der später der Server sein soll. Sie installiert nichts und ändert nichts, dauert etwa eine Minute und zeigt am Ende einen Bericht im Browser.

## Für die Verwaltung

1. Den Ordner `pruefung` auf den vorgesehenen Rechner kopieren (USB-Stick oder Download).
2. Doppelklick auf **Pruefung.cmd**. Ein schwarzes Fenster zeigt die Prüfung Punkt für Punkt, danach öffnet sich der Bericht.
3. Im Ordner liegen danach `Pruefbericht.html` (zum Lesen) und `Pruefbericht.json` (dieselben Angaben in Maschinenform). Die JSON-Datei geht an die Hausverwaltung mit Wissen: per Klick am Ende der Prüfung, sobald die Zentrale eingetragen ist, sonst als E-Mail-Anhang.

Adminrechte sind nicht nötig. Windows SmartScreen fragt beim ersten Start einer heruntergeladenen Datei nach („Weitere Informationen › Trotzdem ausführen“); mit der Code-Signatur entfällt das.

## Was geprüft wird

| Bereich | Punkte | Grenzen |
|---|---|---|
| Rechner | Windows-Version und 64-Bit, Prozessor, Arbeitsspeicher, freier Platz auf dem Systemlaufwerk, SSD, Plattenzustand, Grafikkarte, Notebook oder stationär, Energiesparplan, Adminrechte, Virenschutz, Zeitabgleich, Ports 80/443/8080 | Windows 10 22H2 / 11 / Server 2019+; 8 GB RAM (16 für KI-Stufe 1, 32 für Stufe 2); 50 GB frei (besser 100); 4 Kerne für KI |
| Browser | Edge, Chrome, Firefox mit Version | Chrome oder Edge für Spracherkennung und Portal-Erweiterung |
| Netz vor Ort | Domäne oder Arbeitsgruppe, Kabel oder WLAN, Adresse und Router, Router-Typ (z. B. FRITZ!Box), Zahl der Geräte, Netzlaufwerke und Freigaben als Sicherungsziel, vorhandener Windows Server | Kabel empfohlen; Sicherung auf ein anderes Gerät |
| Internet | Namensauflösung, Antwortzeit, Geschwindigkeit herunter/hinauf, öffentliche IPv4/IPv6, DS-Lite oder Anbieter-NAT (CGNAT), wechselnde Adresse, Erreichbarkeit von Zentrale, KI-Dienst, Bank (finAPI), Statistik (VPI), ImmoScout24, Microsoft 365, Let's Encrypt; ausgehende Ports 587/465/993/21 | Upload ab 10 Mbit/s für Zugriff von außen |

## Einstufung

Am Ende stehen drei Sätze, die Angebot und Setup bestimmen:

- **Als Server:** geeignet / geeignet mit Auflagen (gelbe Punkte) / nicht geeignet (rote Punkte).
- **Zugang von außen:** eigene Adresse möglich (Portfreigabe 443 im Router, bei wechselnder Adresse DynDNS) oder Tunnel über die Zentrale nötig (DS-Lite, CGNAT, kein Zugriff auf den Router).
- **KI-Stufe:** 0 = KI als Dienst (nichts auf dem Server), 1 = kleines Tagmodell auf dem Server (16 GB RAM und 6 GB Grafikspeicher oder 6 Kerne), 2 = Tag- und Nachtmodell (32 GB RAM und 16 GB Grafikspeicher oder 12 Kerne).

## Was im Bericht steht und was nicht

Technische Angaben zu Rechner, Netz und Internetanschluss: Rechnername, Windows-Build, Hardware, lokale und öffentliche Adresse, Router-Typ, erste Sprünge der Verbindung, Geschwindigkeit, erreichbare Dienste, Browser-Versionen, Namen von Freigaben und Netzlaufwerken. **Nicht enthalten:** Dokumente, Benutzernamen, Passwörter, Mail-Inhalte, Dateilisten. Das steht so auch im Bericht, damit die Verwaltung weiß, was sie sendet.

## Für den Vertrieb

- `Pruefung.ps1` ist die eigentliche Prüfung (PowerShell 5.1, auf jedem Windows ab 10 vorhanden), `Pruefung.cmd` startet sie per Doppelklick.
- Schalter: `-Stumm` (keine Rückfragen, für Fernwartung), `-NichtOeffnen` (Bericht nicht im Browser öffnen), `-Senden` (ohne Rückfrage an die Zentrale), `-Ausgabe <Ordner>` (Berichte woanders ablegen).
- Adresse der Zentrale: Schalter `-Zentrale <Adresse>` oder erste Zeile einer `zentrale.txt` neben der Prüfdatei (gehört ins Paket für den Kunden). Ohne Adresse wird nur gespeichert. Mit Adresse fragt die Prüfung „Bericht jetzt an die Zentrale senden?“, dann nach Name der Hausverwaltung und Ansprechpartner (freiwillig, `-Firma`, `-Kontakt`), und schickt den Bericht an `/api/pruefbericht`. Die Antwort ist eine Vorgangsnummer; der Bericht erscheint in der Verwaltungsseite der Zentrale.
- Vor der Weitergabe signieren (Code-Signatur-Zertifikat, siehe offene Punkte im Ausbauplan): `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a Pruefung.ps1` – PowerShell prüft die Signatur, SmartScreen lernt den Herausgeber kennen.
- Die Grenzwerte stehen in den `Add-Check`-Zeilen und in der Einstufung am Ende des Skripts; bei neuen Erfahrungen aus Installationen dort anpassen und die Versionsnummer `$Version` hochzählen (sie steht im Bericht).
