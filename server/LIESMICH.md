# Hausverwaltung auf dem eigenen Server

Der Server stellt dieselbe Software bereit, die du heute im Browser nutzt. Zusätzlich gibt es:

- **Gemeinsame Daten**: Alle Mitarbeiter arbeiten auf demselben Stand. Änderungen erscheinen bei den anderen sofort.
- **Nächtliche Prüfung**: Fristen, Verjährung und Zahlungsverzug werden jede Nacht geprüft, auch wenn niemand die Software öffnet. Die tägliche Fristen-Mail wird dabei versendet.
- **E-Mail über jedes Postfach**: Outlook / Microsoft 365, IONOS, Strato, GMX, web.de, T-Online, Gmail oder der eigene Mailserver.
- **Kalender für jedes Programm**: Eine Abo-Adresse für Outlook, Apple Kalender, Google Kalender oder Thunderbird enthält alle Fristen und Termine.
- **Fotos und Videos** im Übergabeprotokoll. Die Grenze ist nur der Speicherplatz des Servers.
- **Tägliche Sicherung** der Daten (30 Tage).

Der Server braucht nur **Node.js ab Version 20**. Weitere Pakete sind nicht nötig.

> Hinweis: Dieser Server wurde geschrieben, aber noch nicht auf einem echten Server gestartet. Bitte vor dem Einsatz mit echten Daten einmal mit Testdaten durchspielen (siehe „Erster Test“).

---

## 1. Server mieten

**Server vor Ort (Windows):** Für Verwaltungen mit eigenem Windows-Server gibt es das Setup unter `vertrieb/setup` (Dienst, Firewall, nächtliches signiertes Update) und davor die Prüfdatei unter `vertrieb/pruefung`. Dieser Abschnitt beschreibt den gemieteten Linux-Server.

Ein kleiner Server reicht für den Anfang:

- Hetzner Cloud CX22 (Standort Deutschland), ca. 4–5 € im Monat
- alternativ IONOS VPS oder Strato V-Server

Für viele Videos: ein „Volume“ (Zusatzspeicher) dazubuchen, zum Beispiel 100 GB für ca. 5 € im Monat. Dann `dataDir` darauf zeigen lassen.

Als Betriebssystem **Ubuntu 24.04** wählen. Eine eigene Domain oder Subdomain (z. B. `verwaltung.deinefirma.de`) muss auf die IP-Adresse des Servers zeigen (A-Eintrag beim Domain-Anbieter).

**Datenschutz:** Mit dem Server-Anbieter einen Vertrag zur Auftragsverarbeitung (AVV, Art. 28 DSGVO) abschließen. Bei Hetzner und IONOS geht das online im Kundenkonto.

## 2. Einrichten (einmalig, per SSH)

```bash
# Node.js 22 installieren
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs caddy git

# Software holen
sudo useradd -m -s /bin/bash hv
sudo -u hv git clone https://github.com/nawinprojekt/hausverwaltung.git /home/hv/hausverwaltung
cd /home/hv/hausverwaltung/server
sudo -u hv cp config.example.json config.json
sudo -u hv nano config.json      # Name, publicUrl und E-Mail eintragen (siehe unten)
```

### Dauerhaft laufen lassen (systemd)

Datei `/etc/systemd/system/hausverwaltung.service`:

```ini
[Unit]
Description=Hausverwaltung
After=network-online.target

[Service]
User=hv
WorkingDirectory=/home/hv/hausverwaltung/server
ExecStart=/usr/bin/node server.js
Environment=TZ=Europe/Berlin
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hausverwaltung
sudo journalctl -u hausverwaltung -n 30     # zeigt u. a. den Einrichtungscode
```

`TZ=Europe/Berlin` ist wichtig, damit die nächtliche Prüfung um 3 Uhr deutscher Zeit läuft.

### HTTPS mit Caddy

Datei `/etc/caddy/Caddyfile`:

```
verwaltung.deinefirma.de {
    reverse_proxy 127.0.0.1:8080 {
        flush_interval -1
    }
    request_body {
        max_size 600MB
    }
}
```

```bash
sudo systemctl reload caddy
```

Caddy holt das HTTPS-Zertifikat automatisch. Der Node-Server selbst ist nur intern (127.0.0.1) erreichbar.

### Ersteinrichtung

1. `https://verwaltung.deinefirma.de` öffnen. Es erscheint die Ersteinrichtung.
2. Den **Einrichtungscode** eingeben. Er steht in der Server-Ausgabe (`journalctl`, siehe oben) oder in `server/data/secret.json`.
3. Das Admin-Konto anlegen.
4. In der Software erscheint „Wo sollen die Daten liegen?“. Am besten so:
   - Zuerst im **bisherigen Browser** unter Büro › Datensicherung eine Sicherungsdatei herunterladen.
   - Auf dem Server „Leer starten“ wählen.
   - Dann unter Büro › Datensicherung die Sicherungsdatei einspielen.
5. Mitarbeiter anlegen: oben rechts über **/benutzer** (Adresse `…/benutzer`). Jede Person erhält ein Startpasswort, das sie danach selbst ändert. Danach in der Software unter Einstellungen › Mitarbeiter und Zugänge die Rechte vergeben. Bewerber- und Interessentendaten bekommt nur, wer den Bereich „Vermietung“ hat (Abschnitt 22).

Rollen auf dem Server:

| Rolle | Darf |
|---|---|
| admin | alles, auch Einstellungen, Vorlagen und Benutzer |
| mitarbeiter | Daten lesen und bearbeiten, Mails senden, Fotos hochladen |
| lesen | nur ansehen |

## 3. E-Mail einrichten

In `config.json` den Abschnitt `"mail"` ausfüllen und den Dienst danach neu starten (`sudo systemctl restart hausverwaltung`). In der Software unter Einstellungen den E-Mail-Modus auf **„Senden“** stellen.

### Variante A: SMTP (fast jeder Anbieter)

| Anbieter | host | port | secure |
|---|---|---|---|
| IONOS | smtp.ionos.de | 587 | false |
| Strato | smtp.strato.de | 465 | true |
| GMX | mail.gmx.net | 587 | false |
| web.de | smtp.web.de | 587 | false |
| T-Online | securesmtp.t-online.de | 465 | true |
| Gmail (App-Passwort nötig) | smtp.gmail.com | 465 | true |
| Microsoft 365 (wenn SMTP-AUTH freigeschaltet) | smtp.office365.com | 587 | false |

`user` und `pass` sind die Zugangsdaten des Postfachs. Bei Gmail und GMX braucht man ein **App-Passwort** bzw. muss SMTP im Postfach erlauben. Der Server verschickt nur verschlüsselt (TLS / STARTTLS).

Mit SMTP gibt es keine Entwürfe. Die Software sendet direkt; eine Kopie landet nicht automatisch im „Gesendet“-Ordner. Tipp: in `replyTo` die eigene Adresse eintragen oder sich selbst in BCC setzen.

### Variante B: Outlook / Microsoft 365 (empfohlen bei Microsoft 365)

Damit landen gesendete Mails im Ordner „Gesendet“, Entwürfe im Ordner „Entwürfe“ und Termine auf Wunsch direkt im Outlook-Kalender.

1. Im Microsoft Entra Admin Center (entra.microsoft.com) unter **App-Registrierungen** › Neue Registrierung eine App anlegen, z. B. „Hausverwaltung-Server“.
2. Unter **API-Berechtigungen** › Microsoft Graph › **Anwendungsberechtigungen** hinzufügen:
   - `Mail.Send`
   - `Mail.ReadWrite` (für Entwürfe)
   - `Calendars.ReadWrite` (nur wenn Termine in Outlook eingetragen werden sollen; auch für die Abwesenheit aus der Zeiterfassung, Abschnitt 31)
   - `MailboxSettings.ReadWrite` (nur für die Abwesenheitsnotiz je Person aus der Zeiterfassung, Abschnitt 31)

   Danach „Administratorzustimmung erteilen“ klicken.
3. Unter **Zertifikate & Geheimnisse** einen geheimen Clientschlüssel erzeugen.
4. Den Abschnitt `mail_beispiel_outlook_microsoft365` aus der Beispieldatei als `"mail"` übernehmen. Dort eintragen: Verzeichnis-ID (tenant), Anwendungs-ID (clientId), Geheimnis (clientSecret) und die Absenderadresse (from).
5. Für Termine in Outlook zusätzlich `"calendar": { "graph": true }` setzen.

Sicherheitstipp: Eine Anwendungsberechtigung darf grundsätzlich alle Postfächer der Firma nutzen. Mit einer „Application Access Policy“ (Exchange Online PowerShell, `New-ApplicationAccessPolicy`) lässt sie sich auf das eine Verwaltungspostfach beschränken. Sollen Urlaub und Krankheit aus der Zeiterfassung in Kalender und Abwesenheitsnotiz der Mitarbeiter eingetragen werden (Abschnitt 31), nimmt man deren Postfächer in eine Sicherheitsgruppe und gibt diese Gruppe in der Application Access Policy zusätzlich frei. Ohne Freigabe landet der Eintrag im Verwaltungskalender, und die Person bekommt den Abwesenheitstext zum Einfügen.

## 4. Kalender abonnieren (jedes Kalenderprogramm)

Unter `…/benutzer` steht als Admin die **Kalender-Adresse** (`…/kalender/<geheimer-schlüssel>.ics`). So abonnierst du sie:

- **Outlook**: Kalender hinzufügen › Aus dem Internet abonnieren
- **Apple Kalender**: Ablage › Neues Kalenderabonnement
- **Google Kalender**: Weitere Kalender › Per URL
- **Thunderbird**: Neuer Kalender › Im Netzwerk

Der Feed enthält alle offenen Fristen, Wiedervorlagen, Termine und Eigentümerversammlungen. Er wird stündlich aktualisiert, bei Google etwas seltener. Was in der Software unter „in den Kalender übertragen“ läuft, erscheint dort ebenfalls.

## 5. Nächtliche Prüfung

Jede Nacht (Einstellung `nightly`, Standard 03:00) läuft dasselbe wie beim Öffnen der Software:

- Fristen-Tickets anlegen (Verjährung, Zahlungsverzug, § 548, ETV-Fristen, Heizungsprüfung, Wartungsverträge, Zinsbindung usw.)
- die tägliche Fristen-Mail versenden, wenn sie in der Software eingeschaltet ist (Fristen › Fristen-Mail)
- eine Sicherung schreiben: `server/data/backups/sicherung-JJJJ-MM-TT.json.gz`, die letzten 30 Tage

Von Hand auslösen: unter `…/benutzer` › „Fristen jetzt prüfen“ oder auf dem Server mit `node server.js pruefen`.

## 6. Posteingang: E-Mails, E-Rechnungen und Kontoauszüge automatisch

Der Server sieht alle 5 Minuten in ein Postfach. Am besten eignet sich ein eigenes Postfach nur für die Verwaltung, zum Beispiel `eingang@deinefirma.de`. Neue E-Mails landen in der Software unter **Büro › Posteingang**:

| Was kommt an | Was passiert |
|---|---|
| E-Rechnung (XRechnung als XML, ZUGFeRD/Factur-X als PDF) | Sie wird als Rechnung erfasst. Gibt es genau einen offenen Auftrag dieses Handwerkers, wird sie zugeordnet und der Betrag verglichen. |
| Kontoauszug (CAMT.053-XML oder CSV) | Die Buchungen werden eingelesen und den Sollstellungen zugeordnet. |
| Mail von einem bekannten Mieter oder Eigentümer | Daraus wird ein Ticket beim richtigen Objekt. |
| Mail von einem Handwerker mit laufendem Auftrag | Sie wird beim Auftrag vermerkt. |
| Alles andere | Es bleibt im Posteingang, ein Ticket legst du mit einem Klick an. |

Die Mail wird danach im Postfach als gelesen markiert, nicht gelöscht. Anhänge liegen auf dem Server.

**IMAP** (IONOS, Strato, GMX, web.de, T-Online, Gmail mit App-Passwort): In `config.json` den Abschnitt `"inbox"` wie in der Beispieldatei ausfüllen. Der Server verbindet sich nur verschlüsselt (Port 993).

**Outlook / Microsoft 365:** `"inbox": { "type": "graph", "mailbox": "eingang@deinefirma.de" }`. Voraussetzung ist die App-Registrierung aus Abschnitt 3, Variante B, mit der Berechtigung `Mail.ReadWrite`.

**Kontoauszüge ohne Mail:** Dateien, die im Ordner `server/data/kontoauszuege` abgelegt werden (oder in `bankDir`), werden eingelesen und danach nach `erledigt` verschoben. So lässt sich zum Beispiel ein Banking-Programm anbinden, das Auszüge automatisch als CAMT-Datei speichert.

Von Hand abholen: `node server.js postfach`.

> Eine direkte Verbindung zum Bankkonto gibt es über EBICS, FinTS oder finAPI (Abschnitt 10). Sie braucht einen Vertrag mit der Bank oder dem Dienst und eine Freigabe per TAN. Der Weg über CAMT-Dateien funktioniert ohne das mit jeder Bank.

## 7. Mieter- und Eigentümerportal

Mieter und Eigentümer bekommen einen eigenen, stark eingeschränkten Zugang unter `…/portal`. Dort sehen sie:

- ihre eigenen Anliegen mit Bearbeitungsstand
- den monatlichen Verbrauch ihrer Wohnung
- das Schwarze Brett
- die für sie freigegebenen Unterlagen
- die Zähler ihrer Wohnung mit dem letzten Stand – neue Stände melden sie direkt dort, gern mit Foto. Die Software prüft die Plausibilität (nicht kleiner als zuletzt, kein Verbrauchssprung, Zähler bekannt) und übernimmt den Wert; bei Zweifeln entsteht ein Prüf-Ticket.
- Eigentümer zusätzlich die offenen Abstimmungen ihrer WEG (Umlaufbeschluss, Abstimmung in Textform, Online-Abstimmung zur Versammlung) und stimmen mit Ja, Nein oder Enthaltung ab. Die Verwaltung legt Abstimmungen unter ETV › Abstimmungen an, sieht dort das Ergebnis nach Köpfen und Miteigentumsanteilen und überträgt den Beschluss in die Beschluss-Sammlung.
- Eigentümer außerdem die nächste hybride oder virtuelle Eigentümerversammlung ihrer WEG (§ 23 WEG): Termin, Tagesordnung, Link zur Videokonferenz und Zugangshinweis. Sie melden dort, ob sie online teilnehmen; die Verwaltung sieht die Rückmeldung in der Versammlung und trägt sie als „online anwesend“ ein. Während der Versammlung stimmen sie je Tagesordnungspunkt im Portal ab, die Verwaltung übernimmt die Online-Stimmen in den Beschluss.

Sie können Schäden mit Fotos oder Video melden. Daraus entsteht in der Software sofort ein Ticket beim richtigen Objekt. Auf die Verwaltungsdaten haben sie keinen Zugriff.

So lädst du jemanden ein:

1. In der Software unter Objekt › Mieter bzw. Eigentümer bei der Person auf **„Code senden“** klicken. Die E-Mail enthält den Code und die Portal-Adresse.
2. Die Person öffnet `…/portal/registrieren`, gibt den Code, ihre E-Mail-Adresse und ein Passwort ein. Der Code gilt 90 Tage.
3. Bei vergessenem Passwort hilft „Passwort vergessen“ auf der Anmeldeseite. Dafür muss der E-Mail-Versand eingerichtet sein.

Zugänge sperren: unter `…/benutzer`.

## 8. Zwei-Faktor-Anmeldung

Unter `…/benutzer` › Zwei-Faktor-Anmeldung lässt sich eine Authenticator-App einrichten, zum Beispiel Microsoft Authenticator, Google Authenticator oder 2FAS. Danach fragt die Anmeldung zusätzlich nach dem 6-stelligen Code. Mit `"totpAdmin": true` in `config.json` ist das für Admins Pflicht: Sie können die Software erst nutzen, wenn die App eingerichtet ist. Verliert ein Admin sein Handy, schaltet ein anderer Admin oder der Befehl `node server.js 2fa-aus <login>` die Abfrage ab.

**Zweite Stufe von außen (Pflicht für alle Mitarbeiter):** Kommt die Anmeldung nicht aus dem Büronetz, verlangt der Server von jedem Mitarbeiter – nicht nur von Admins – eine zweite Stufe. Wer die Authenticator-App eingerichtet hat, gibt ihren Code ein. Wer keine App hat, bekommt einen 6-stelligen Code per E-Mail (gültig 10 Minuten), sofern E-Mail eingerichtet ist und eine Adresse hinterlegt ist; sonst ist die Anmeldung von außen nicht möglich. Eine im Büro begonnene Sitzung läuft von außen nicht weiter: Der Server verlangt eine neue Anmeldung mit Code. Für Mieter und Eigentümer im Portal gilt die Regel nicht.

Als Büronetz gelten Privat- und Loopback-Adressen (10.x, 172.16–31.x, 192.168.x, fc00::/7, 127.0.0.1) und alles, was in `config.json` unter `"innenNetze"` steht – als einzelne Adresse, Präfix (`"203.0.113."`) oder CIDR (`"203.0.113.0/24"`), zum Beispiel die feste öffentliche Adresse des Büros. Ausschalten mit `"totpAussen": false`. Steht ein Proxy oder Tunnel vor dem Server, muss er die Absenderadresse im Kopf `X-Forwarded-For` weitergeben und `"trustProxy": true` gesetzt sein, sonst sieht der Server jede Verbindung als innen. Unter `…/benutzer` zeigt die Seite, ob die eigene Verbindung als innen oder außen gilt. Im Änderungsprotokoll (Abschnitt 21) steht bei jeder Anmeldung die Adresse und ob sie von außen kam.

## 9. Sicherung

- `server/data/docs` enthält alle Daten, als tägliche Kopie in `server/data/backups`.
- `server/data/files` enthält Fotos, Videos, Belege und Mail-Anhänge.
- **Zweitkopie:** Mit `"filesBackupDir"` in `config.json` kopiert der Server jede Nacht alle neuen Dateien, die Sicherungen und das Änderungsprotokoll in einen zweiten Ordner, mit `"backupKey"` verschlüsselt. Das kann eine eingebundene Hetzner Storage Box sein, ein NAS oder ein zweites Laufwerk. Am besten zusätzlich die Server-Backups beim Anbieter einschalten (Hetzner: 20 % Aufpreis). Wiederherstellung, Verschlüsselung und Überwachung: Abschnitt 28.
- `server/data/protokoll/` hält fest, wer wann was gespeichert, versendet oder gelöscht hat (Abschnitt 21).
- **Mit dem Windows-Setup** kopiert die nächtliche Update-Aufgabe (als SYSTEM) die Sicherungen der letzten drei Tage nach `sicherung\daten-nacht`. Diesen Ordner darf der Dienst nur lesen. Ein übernommener Serverprozess oder eine Schadsoftware unter dem Dienstkonto kann ihn also nicht löschen. Vorhandene Kopien werden nie überschrieben; es bleiben 14 Nächte.

## 21. Änderungsprotokoll mit Hash-Kette

Jeder Eintrag (wer, wann, was, bei gespeicherten Dokumenten der SHA-256-Hash des Inhalts) trägt seine laufende Nummer, den Hash des vorigen Eintrags und einen eigenen Hash über alles. Wer eine Zeile ändert, löscht, einfügt oder das Ende abschneidet, bricht die Kette. Die Dateien liegen je Monat in `data/protokoll/audit-JJJJ-MM.log`; die Kette läuft über die Monatsgrenzen weiter.

- **Beginn:** Beim ersten Start nach dem Update legt der Server `data/protokoll/basis.json` an (Hash jedes vorhandenen Dokuments) und übernimmt ein altes `data/audit.log` unverändert als `data/protokoll/audit-alt.log`. Der erste Eintrag der Kette enthält die Hashes beider Dateien.
- **Prüfung:** 10 Sekunden nach dem Start, in jeder nächtlichen Prüfung und vor jeder Meldung an die Zentrale. Geprüft werden die Kette und jede Dokumentdatei in `data/docs`: Passt ihr Inhalt zum letzten Protokolleintrag? Fehlt eine, oder ist eine ohne Eintrag dazugekommen? Bei einem Befund kommt einmal ein Hinweis in den Posteingang, und „Benutzer und Server“ zeigt die Befunde rot. Sonst steht dort zum Beispiel „Änderungsprotokoll: 1.204 Einträge, geprüft … – Kette lückenlos, 3.410 Dokumente unverändert“.
- **Anker bei der Zentrale:** Eine Kette lässt sich mit Zugriff auf den Server komplett neu berechnen. Deshalb meldet der Server jede Nacht nur Nummer und Hash des letzten Eintrags an die Zentrale, keine Inhalte. Die Zentrale gibt den Stand als Anker zurück (`data/protokoll/anker.json`). Bei der nächsten Prüfung muss der Eintrag an dieser Stelle noch denselben Hash haben. Wird das Protokoll gekürzt, neu berechnet oder die Ankerdatei gelöscht, zeigt die Zentrale beim Kunden eine rote Warnung.
- **Stromausfall:** Eine halb geschriebene letzte Zeile wird beim Start entfernt und als eigener Eintrag vermerkt.
- **Eine alte Sicherung einspielen** (Dateien in `data/docs` von Hand ersetzen) zeigt sich ebenfalls als Befund. Das ist gewollt: Es bleibt sichtbar, wann der Datenbestand außerhalb der Software ersetzt wurde. Die Sicherung über die App (⚙ Einstellungen › Datensicherung) läuft dagegen über die Software und wird normal protokolliert.
- Test: `node tests/protokoll-test.js` (Eingriffe aller Art, Anker, Monatswechsel, abgeschnittene Zeile, 5.000 Einträge).

## 22. Leserechte je Bereich und je Datensatz

Die Bereichsrechte aus Einstellungen › Mitarbeiter und Zugänge gelten für die sensiblen Listen auch auf dem Server, nicht nur in der Ansicht. Ohne sie liefert der Server diese Listen nicht aus, weder beim Laden noch als Live-Änderung, und nimmt auch keine Änderungen daran an:

| Liste | Nötiges Recht |
|---|---|
| Selbstauskünfte, Anfragen, Suchprofile, Besichtigungen, GwG-Prüfungen, Maklerverträge, Provisionen | Bereich „Vermietung“ (intern `Vermarktung`) |
| Festgehaltene Bonusverteilungen | nur Admins |
| Arbeitszeiten, Stempeluhr, Überstundenkonto, Kernzeit-Abweichungen | je Datensatz: nur die Person selbst, ihre Vorgesetzten und Admins (Abschnitt 31) |
| Urlaub, Krankmeldungen | vollständig nur Person, Vorgesetzte und Admins; alle anderen sehen nur „abwesend von–bis“ |
| Gehalt im Mitarbeiter-Eintrag | nur Person, Vorgesetzte und Admins; für andere ausgeblendet |

- Maßgeblich ist der Mitarbeiter-Eintrag, der mit dem Anmeldekonto verknüpft ist („freigeschaltet“). Ein Konto ohne verknüpften Eintrag sieht diese Listen nicht. Admins sehen alles.
- Ändert der Admin die Rechte, laden die offenen Browser der betroffenen Person die Daten sofort neu. Kommt ein Recht hinzu, erscheinen die Listen. Fällt es weg, verschwinden sie aus dem Browser.
- Einträge in einer gesperrten Liste speichert der Server nicht. Die App sagt das einmal und verwirft sie, statt es immer wieder zu versuchen.
- Seit Schritt 5 (23.12.2026) gilt für Arbeitszeit, Stempeluhr, Überstunden, Kernzeit-Abweichungen, Urlaub und Krankmeldungen ein **Leserecht je Datensatz**: Der Server liefert beim Laden, beim Einzelabruf und im Live-Strom nur die Einträge der Person selbst und ihrer Zugeordneten (Kette über das Organigramm); Admins sehen alles. Beim Speichern verschmilzt der Server die Liste: fremde Einträge bleiben, wie sie waren; einen fremden Neueintrag, die Genehmigung des eigenen Urlaubs und Änderungen in einem abgeschlossenen Monat lehnt er mit 403 ab. Ein Konto ohne verknüpften Mitarbeiter-Eintrag kann diese Listen nicht schreiben. Kennzahlen und Bonus rechnet nur die Admin-Ansicht.
- Die Rollenvorlagen (Hausmeister, Buchhaltung, Vermietung, Beirat, Sachbearbeitung) setzen die heutigen Bereichsnamen. Ältere Vorlagen setzten Namen wie „Vermietung“ oder „Rechnungen“, die als Recht nicht mehr gelten. Bitte die Rechte bestehender Mitarbeiter einmal ansehen.
- Test: `node tests/leserechte-test.js` (startet einen Server mit leerem Datenordner, Prüfungen einschließlich der Rechnungsnummern aus Abschnitt 23); das Leserecht je Datensatz prüft `node tests/zeit-test.js`.

## 23. Rechnungsnummern und Offene Posten

Honorar- und Provisionsrechnungen der Verwaltung tragen fortlaufende Nummern `RE-JAHR-NNNN`. Mit Server vergibt der Server die Nummer (`POST /api/nummer`, Datei `data/nummern.json`), damit auch bei mehreren gleichzeitig arbeitenden Browsern keine Nummer doppelt oder zweimal vergeben wird:

- Jede Anfrage nennt Reihe (`RE`), Jahr und die höchste Nummer, die die App schon kennt. Der Server zählt ab dem Maximum aus Datei und gemeldeter Nummer weiter; so entstehen nach der Umstellung einer bestehenden Installation keine Dubletten. Lesen und Schreiben der Datei passieren ohne Unterbrechung, deshalb bekommen gleichzeitige Anfragen verschiedene Nummern.
- Nur Rollen mit Schreibrecht erhalten Nummern; jede Vergabe steht im Audit-Protokoll (`rechnungsnummer`).
- Ohne Server zählt die App im Browser weiter (für den Einzelplatz ausreichend).
- Rechnungen werden nicht gelöscht. **Storno** (in der Rechnungsansicht, unter Firma › Honorarrechnungen und Firma › Offene Posten) erzeugt eine Stornorechnung mit eigener Nummer, negativen Beträgen, XRechnung-Typ 384 und Bezug auf die Ursprungsrechnung. Ein noch nicht bezahltes Honorar wird im Rechnungseingang storniert, ein bezahltes erzeugt ein Ticket „Gutschrift auszahlen“; eine stornierte Provisionsrechnung gibt die Provision wieder frei (ohne erneute Automatik).
- **Firma › Offene Posten** zeigt alle Ausgangsrechnungen mit Fälligkeit, Stand und Mahnstufe. Wird der Kontoauszug des Geschäftskontos unter Finanzen › Bank ohne gewähltes Objekt eingelesen, ordnet die App Eingänge mit Rechnungsnummer im Verwendungszweck sofort zu (auch ohne Bindestriche geschrieben) und schlägt gleiche Beträge mit passendem Namen vor. Für Provisionsrechnungen gibt es Zahlungserinnerung, Mahnung und letzte Mahnung als E-Mail-Entwurf; überfällige Rechnungen stehen im Cockpit.
- Die Dateien `nummern.json` und `audit.log` gehören zur Sicherung (Abschnitt 9).

## 24. Transaktionsjournal: zusammengehörige Änderungen ganz oder gar nicht

Ein Vorgang in der App ändert oft mehrere Listen auf einmal: ein Bankimport legt Buchungen an, ordnet Sollstellungen zu und erzeugt Tickets; ein Rechnungslauf schreibt Rechnungen, Nummern und Posteingang. Mit Server gehen alle geänderten Dokumente einer Speicherrunde als **ein Paket** an `POST /api/docs`:

- Der Server prüft zuerst jedes Dokument (Pfad, Größe, Schreibrecht, Leserecht der Liste). Stimmt eines nicht, wird das ganze Paket abgelehnt und nichts geschrieben.
- Dann legt er das Paket als Datei in `data/journal/` ab, wendet es an (Speicher, Dokumentdateien, Änderungsprotokoll, Live-Strom) und löscht die Datei wieder.
- Stirbt der Dienst dazwischen (Stromausfall, Absturz), zieht der nächste Start jede liegengebliebene Journaldatei nach. Sie enthält den vollständigen neuen Inhalt jedes Dokuments, deshalb ist das Nachziehen beliebig oft möglich. Der Wiederanlauf steht im Änderungsprotokoll (`wiederanlauf`) und im Dienstprotokoll; eine unlesbare Journaldatei wird als `.unbrauchbar` beiseitegelegt.
- Jedes Paket trägt eine Kennung des Browsers. Bricht die Verbindung ab, bevor die Antwort ankommt, wiederholt die App das Paket mit derselben Kennung; der Server erkennt es in `data/journal/erledigt.json` (die letzten 500 Pakete) und antwortet mit dem alten Ergebnis, ohne noch einmal zu schreiben.
- Kontoauszüge: Jede Buchung trägt die Referenz der Bank (`AcctSvcrRef`). Dieselbe Referenz je Konto und Betrag, oder derselbe Inhalt (Datum, Betrag, Name, Verwendungszweck, Ende-zu-Ende-Kennung), wird nie ein zweites Mal eingelesen – auch nicht, wenn derselbe Auszug zweimal ankommt.
- Ohne Server (nur Browser) ist jede Speicherung ohnehin ein einziger Schreibvorgang.
- Einzelne Dokumente (`PUT /api/doc`) bleiben für die Plattform-Datenbank und alte Browserstände erhalten.

Geprüft wird das in `tests/leserechte-test.js` (Paket, Ablehnung, Wiederholung, Absturz mit Neustart) und `tests/app-test.js` (Block 24: Paketversand der App, Wiederholung mit derselben Kennung, doppelte Kontoauszugszeilen).

## 25. E-Rechnung komplett: Prüfung, ZUGFeRD, Versand mit Anhang, Eingang mit Original

Die Honorar- und Provisionsrechnungen der Verwaltung entstehen als XRechnung (UBL, Spezifikation XRechnung 3.0). Dazu kommt:

- **Regelprüfung.** Jede eigene und jede eingehende E-Rechnung wird gegen einen Auszug der Geschäftsregeln EN 16931 und XRechnung geprüft (BR-, BR-CO- und BR-DE-Regeln): Pflichtfelder, Anschriften und Land, Verkäufer-Kennung und Kontakt (Name, Telefon, E-Mail), Käuferreferenz/Leitweg-ID, Zahlungsanweisungen mit gültiger IBAN, Positionen, Summenrechnung (BR-CO-10 bis 16), Steueraufschlüsselung je Kategorie (BR-CO-17, Befreiungsgrund), Fälligkeit. Der Prüfbericht nennt die Regelnummern. Das ist ein Auszug, kein Ersatz für den amtlichen KoSIT-Validator (vollständiges Schematron); der ist kein Teil dieser Software.
- **Zwei Ausgabeformate.** XRechnung (UBL) für Behörden und Peppol sowie CII (UN/CEFACT Cross Industry Invoice, Profil EN 16931) als das Format im ZUGFeRD-PDF. Beide stehen in der Rechnungsansicht unter „E-Rechnung (XML)“ mit Prüfbericht und „Als Datei speichern“.
- **ZUGFeRD-PDF.** „ZUGFeRD-PDF“ erzeugt die lesbare Rechnung als PDF (Brief nach DIN 5008) mit eingebetteter `factur-x.xml` (Beziehung „Alternative“, XMP-Metadaten mit Factur-X-Kennung und PDF/A-3-Angabe). Offen gesagt: Die Schriften sind nicht eingebettet und das PDF ist nicht gegen PDF/A-3 geprüft. Den Datenteil liest Empfängersoftware, und der eigene Rechnungseingang holt ihn aus dem PDF wieder heraus.
- **Versand per E-Mail mit Anhang.** „Per E-Mail“ hängt XRechnung-XML und ZUGFeRD-PDF an. Mit Server gehen die Anhänge über SMTP (multipart/mixed) oder Microsoft 365 mit; der Server prüft Anzahl (höchstens 10), Größe (zusammen 15 MB), Dateinamen und Inhaltstyp (`server/mime.js`). Im Claude-Artefakt (Gmail-Entwurf) gibt es keine Anhänge: Die Dateien lassen sich im Mailfenster anklicken und speichern, dann von Hand anhängen.
- **Versandprotokoll.** Jeder Versand steht an der Rechnung: Datum, Uhrzeit, Empfänger, gesendet oder Entwurf, Anhänge, Prüfsumme des XML, wer. Zusätzlich wie bisher im Mail-Protokoll der App und im Änderungsprotokoll des Servers (`mail gesendet` mit den Anhangnamen).
- **Eingang.** Eingelesene E-Rechnungen (XML oder ZUGFeRD-PDF, einzeln oder im Rechnungseingang) behalten das Original-XML unverändert in der Rechnung, mit SHA-256-Prüfsumme, Datum, Uhrzeit, Dateiname und wer eingelesen hat („Original-XML“ in der Zeile, „Als Datei speichern“). Die Regelprüfung läuft sofort: Bei Verstößen bleibt die Rechnung in „Bitte prüfen“ und lässt sich nicht freigeben. Dort gibt es „Prüfbericht“, „Zurückweisen“ (Status „Zurückgewiesen“, Grund, Protokolleintrag, E-Mail-Entwurf an den Lieferanten mit den Verstößen; die Rechnung bleibt als Nachweis in der Liste, zählt nicht mehr als offen und geht nicht in den Zahlungslauf) und „Trotzdem annehmen“ (wer und wann steht an der Rechnung). Für die Zuordnung (Objekt nach Anschrift, Lieferant, IBAN-Abgleich) wird bei XML-Rechnungen der Text der Datei ausgewertet.

Geprüft in `tests/app-test.js` (Block 25) und `tests/erechnung-test.js` (Mailaufbau mit Anhängen).

## 26. Rücklastschriften als Prozess

Kommt eine Lastschrift zurück, läuft seit diesem Stand ein fester Ablauf statt nur „Sollstellung wieder öffnen“:

- **Erkennung im Kontoauszug.** Im CAMT-Auszug erkennt die Software eine Rückgabe am Rückgabegrund (`RtrInf`, z. B. AM04 „Konto nicht gedeckt“, MD01 „Kein gültiges Mandat“, MD06 „Widerspruch“), an der Buchungsart (Unterfamilie RRTN, Geschäftsvorfallcode 109) oder am Verwendungszweck (Rücklastschrift, Retoure, Rückgabe). Steht die Ende-zu-Ende-Kennung aus dem eigenen Lastschriftlauf oder die Mandatsreferenz mit passendem Betrag dabei, wird die Rückgabe sofort verbucht; sonst bleibt die Buchung als „mögliche Rücklastschrift“ markiert und wird im Kontoauszug von Hand der Forderung zugeordnet.
- **Verbuchung.** Die Forderung ist wieder offen (eine bereits zugeordnete Gutschrift wird durch die Rückgabe neutralisiert, nicht gelöscht), der Rückgabegrund steht an der Forderung, ein Protokolleintrag auch. Das Schreiben erscheint als Entwurf unter Büro › Schreiben (Vorlage „Rücklastschrift“, anpassbar) und zählt als Zahlungserinnerung (Mahnstufe 1); danach macht das normale Mahnwesen mit Mahnung und letzter Mahnung weiter, auch der automatische Mahnlauf überspringt die Erinnerung.
- **Sperre.** Für den Zahler wird der Lastschrifteinzug ausgesetzt: Der nächste Lauf zieht bei ihm nichts ein und zeigt den Grund. Wieder zugelassen wird unter Mahnwesen › Rücklastschriften, unter Mandate oder im Lastschrift-Einzug mit „Wieder zulassen“ (wer und wann steht im Protokoll des Zahlers). Bei „Kein Mandat“ oder „Widerspruch“ vorher ein neues Mandat einholen.
- **Gebühren.** Ist in der Rückgabe ein Bankentgelt enthalten (Rückgabebetrag über dem eingezogenen Betrag), entsteht eine eigene Forderung „Rücklastschriftgebühr“ im Monat der Rückgabe, 14 Tage fällig, dem Zahler zugeordnet. In den Einstellungen lässt sich eine Pauschale je Rücklastschrift ergänzen; sie ist nur zulässig, wenn ein entsprechender Aufwand nachweisbar ist, Standard 0. Gebühren werden nie per Lastschrift eingezogen, der Zahler überweist sie mit dem Rückstand.
- **Zweite Rückgabe.** Bei der zweiten Rücklastschrift desselben Zahlers wird das Schreiben deutlicher (Einzug dauerhaft ausgesetzt, Zahlung nur noch per Überweisung) und die Software weist auf die anwaltliche Prüfung einer Kündigung nach § 543 Abs. 2 Nr. 3 BGB hin.

Geprüft in `tests/app-test.js` (Block 26): CAMT-Erkennung mit Rückgabegrund, automatische Zuordnung über die Ende-zu-Ende-Kennung, Sperre und Wiederaufnahme, Gebührenforderung mit Pauschale, zweite Rückgabe, Markierung ohne Kennungen.

## 27. Datenexport als Exit-Garantie

Wer die Software verlässt, einen Prüfer beauftragt oder die Verwaltung übergibt, bekommt alle Daten in einer Form, die ohne diese Software lesbar ist. Den Export gibt es als ZIP-Download unter „Benutzer und Server › Datenexport“ und in der App unter ⚙ Einstellungen › Datensicherung (Datei), beides nur für Admins, sowie auf dem Server als Befehl `node server.js export [Ziel]` (ein Ordner, oder eine Datei mit Endung `.zip`; ohne Ziel nach `data/export/`). Darin liegt ein Ordner `Export-JJJJ-MM-TT_HH-MM` mit:

- **Je Liste zwei Dateien** in sprechenden Ordnern (`01 Stammdaten`, `02 Buchungen`, `03 Abrechnungen`, `04 Versammlungen und Beschlüsse`, `05 Vorgänge`, `06 Vermarktung`, `07 Personal`, `08 Schreiben`, `09 Protokolle`): `liste.csv` für Excel oder LibreOffice (Semikolon, UTF-8 mit BOM, Dezimalkomma, Datum JJJJ-MM-TT, ja/nein, Verschachtelungen als JSON-Text in der Zelle; Zellen, die wie Formeln aussehen, werden entschärft) und `liste.json` mit den exakten Werten. Die Spalten sind die Feldnamen der Software, `id` zuerst. Listen, die das Modul nicht kennt, landen unter „Weitere Listen“; Einstellungen ohne Listenform (Firma, Konfiguration) als JSON unter `01 Stammdaten/Einstellungen`.
- **Texte:** Schreiben, Rundschreiben, Versammlungsprotokolle und Textvorlagen zusätzlich als Textdateien in Unterordnern „… als Text“, benannt nach Datum und Titel, mit den Feldern im Kopf.
- **Dateien** (`10 Dokumente`): alle hochgeladenen Fotos, Belege, Videos und Anhänge unter ihrem Originalnamen mit der Kennung davor; `dokumente.csv` nennt Typ, Größe, wer wann hochgeladen hat, SHA-256 und in welcher Liste, welchem Eintrag und Feld die Datei verwendet wird (in den Daten steht sie als `/api/files/<Kennung>`). Bilder, die direkt in den Daten gespeichert waren (Betrieb ohne Server), kommen als Dateien nach `Eingebettet/`; in CSV und JSON steht an ihrer Stelle der Pfad. Verweise auf Dateien, die auf dem Server fehlen, werden im Inhaltsverzeichnis gemeldet.
- **Änderungsprotokoll des Servers** (Abschnitt 21) unverändert, die **Benutzerkonten** ohne Passwörter, die **Rohdaten** als eine JSON-Datei (`Rohdaten/daten.json`, einspielbar unter Einstellungen › Datensicherung).
- **INHALT.md**: wie man die Dateien liest, die häufigsten Feldnamen, eine Objektübersicht und je Ordner die Listen mit Anzahl und Spalten; **INHALT.json** dasselbe als Daten plus Größe und SHA-256 jeder Datei des Exports.

Der Export ist vollständig – auch Bewerber- und Personaldaten sind enthalten. Deshalb nur für Admins, und jeder Export über die App steht im Änderungsprotokoll (`export`, mit Umfang). Die ZIP-Datei entsteht als Strom, auch bei großen Dateiablagen ohne Zwischenspeicher auf der Platte; Grenze 4 GB, darüber den Export als Ordner auf dem Server schreiben. Läuft der Befehl, während der Dienst läuft, schreibt er nicht ins Änderungsprotokoll (zwei Schreiber würden die Hash-Kette brechen) und sagt das; das gilt seit diesem Stand für alle Befehle der Befehlszeile. Test: `node tests/export-test.js` (startet einen Server, 58 Prüfungen: Befehl und Schnittstelle, CSV-Sonderfälle, Textdateien, Dateien mit Zuordnung, eingebettete Bilder, Prüfsummen, ZIP-Verzeichnis, Rechte, Protokoll).

## 28. Datensicherung: Wiederherstellung, verschlüsselte Zweitkopie, Überwachung

Jede Nacht (Uhrzeit `"nightly"` in `config.json`, Vorgabe 03:00 Uhr) tut der Server drei Dinge:

1. **Sicherung** nach `data/backups/sicherung-JJJJ-MM-TT.json.gz`: alle Dokumente, die Ereignisliste und die Einstellungsdateien des Datenordners (`users.json`, `secret.json`, `bank.json`, `nummern.json`, `eingang.json`, …; nicht `sessions.json` und `status.json`). `"backupsKeep"` Stände bleiben liegen (Vorgabe 30). Hochgeladene Dateien liegen nicht in dieser Datei, sondern im Ordner `data/files`; sie gehören in die Zweitkopie.
2. **Zweitkopie** in den Ordner `"filesBackupDir"`: die Ordner `files`, `backups` und `protokoll`, nur neue und veränderte Dateien. Mit `"backupKey"` in `config.json` wird jede Datei verschlüsselt abgelegt (AES-256-GCM, Dateiname `<name>.enc`); ohne Schlüssel unverschlüsselt wie bisher. Schlüssel erzeugen: `node server.js sicherungsschluessel`, in `config.json` eintragen und zusätzlich an einem zweiten Ort aufbewahren (Passwortverwalter, Tresor) – ohne ihn ist die Kopie nicht lesbar. Der Schlüssel gehört nie in die App. Ziel kann ein zweiter Ordner, eine NAS-Freigabe, ein eingehängtes Laufwerk oder eine Storage Box sein. Eine einzelne Datei ohne Server lesen: `node server.js entschluesseln <Datei.enc> [Ziel]` (Schlüssel aus `config.json`).
3. **Überwachung**, 30 Sekunden nach dem Start, danach stündlich, nach dem Nachtlauf und bei „Sicherung jetzt schreiben“. Warnungen: letzte Sicherung älter als 36 Stunden oder fehlgeschlagen; Zweitkopie fehlgeschlagen, seit 36 Stunden nicht gelaufen oder Ziel nicht erreichbar; freier Platz unter 2 GB oder 5 % (Datenlaufwerk und Laufwerk der Zweitkopie); nächtliche Prüfung fehlgeschlagen oder älter als 36 Stunden; Befunde des Änderungsprotokolls; Vorgänge, die seit über einer Stunde im Transaktionsjournal liegen. Jede neue Warnlage steht einmal im Änderungsprotokoll (`überwachung`) und als Hinweis im Eingang; ist sie behoben, folgt `überwachung ok`. Zu sehen ist der Stand unter „Benutzer und Server › Sicherung und Überwachung“ (Tabelle mit letzter Sicherung, Zweitkopie, freiem Platz, Nachtprüfung und dem Knopf „Sicherung jetzt schreiben“), in der App unter ⚙ Einstellungen › Datensicherung (Datei) in einer Zeile für alle Angemeldeten (Mitarbeiter ohne Serverpfade), in der Meldung an die Zentrale und mit `node server.js ueberwachung` (JSON; Exit-Code 2 bei Warnungen, für Skripte und die Aufgabenplanung). Schwellen bei Bedarf in `config.json`: `"ueberwachung": {"sicherungStunden": 36, "zweitkopieStunden": 36, "nachtStunden": 36, "platzMinGB": 2, "platzMinProzent": 5}`.

**Wiederherstellen:** `node server.js wiederherstellen <Datei> [--ja] [--alles] [--dateien <Ordner>]`

- Nur bei gestopptem Dienst (Windows: Dienste › Hausverwaltung › Beenden; Linux: `systemctl stop hausverwaltung`); läuft er, bricht der Befehl mit einem Hinweis ab.
- Datei: eine Sicherung aus `data/backups` oder die verschlüsselte Kopie (`.enc`; dann muss `"backupKey"` in `config.json` stehen). Auch die alten Sicherungen (Format 1, ohne Einstellungsdateien) lassen sich einspielen.
- Der Befehl zeigt zuerst, was passieren würde (Dokumente: kommen hinzu, werden ersetzt, sind gleich, werden gelöscht; Einstellungsdateien; Dateien) und fragt „Wiederherstellen? (ja/nein)“. `--ja` überspringt die Frage (Skripte).
- Vor der ersten Änderung wird der Ist-Stand nach `data/backups/vor-wiederherstellung-JJJJ-MM-TT_HH-MM.json.gz` gesichert (diese Dateien fallen nicht unter die Aufbewahrung). So lässt sich eine Wiederherstellung mit demselben Befehl rückgängig machen.
- Die Dokumente laufen über den Dokumentenspeicher, also mit Einträgen in der Hash-Kette (Verfasser „Wiederherstellung“, Abschnitt 23). Die Kette bleibt lückenlos, und das Protokoll zeigt, was die Wiederherstellung geändert hat. Unveränderte Dokumente werden nicht angefasst.
- Einstellungsdateien (`users.json`, `secret.json`, `bank.json`, …): auf einem leeren Datenordner werden alle übernommen, sonst nur fehlende angelegt; `--alles` überschreibt alle. Nummernkreise (`nummern.json`) werden ohne `--alles` nie zurückgedreht (der höhere Stand gilt).
- Hochgeladene Dateien: aus `--dateien <Ordner>` oder automatisch aus dem Ordner `files` neben der Sicherung (so liegt er in der Zweitkopie). Fehlende Dateien werden zurückgeholt, vorhandene bleiben; verschlüsselte werden dabei entschlüsselt.
- Danach den Dienst starten. Die Browser laden den Stand beim nächsten Öffnen.
- **Totalausfall des Servers:** neuen Server nach Abschnitt 1 einrichten, in `config.json` denselben `"backupKey"` eintragen, dann `node server.js wiederherstellen <Zweitkopie>/backups/sicherung-JJJJ-MM-TT.json.gz.enc --ja`. Benutzer, Schlüssel, Dokumente und Dateien sind damit zurück, die Anmeldung geht mit den alten Passwörtern. Nicht übernommen werden Zertifikate (`zugang/`, werden neu bestellt) und die alte Hash-Kette: sie beginnt auf dem neuen Server neu, die alte liegt als Beleg in der Zweitkopie unter `protokoll/` (mit `entschluesseln` lesbar).

Test: `tests/sicherung-test.js` (74 Prüfungen: Sicherung von Hand, Zweitkopie und Entschlüsselung, falscher Schlüssel, veränderte Datei, Warnungen im Status, Protokoll und Eingang, Wiederherstellung mit „nein“ und mit `--ja`, Hash-Kette danach, leerer Server aus der verschlüsselten Kopie). Der Lauf auf dem Testserver mit eingehängtem Laufwerk steht in der Prüfliste.

## 29. Tonaufnahme der Versammlung und Spracherkennung (whisper.cpp)

Die Eigentümerversammlung kann in der Software aufgenommen werden (Mitschrift-Art „Tonaufnahme in der Software“). Der Browser schneidet den Ton in Teile von 30 Sekunden (WAV, 16 kHz, mono) und schickt sie an diesen Server (`POST /api/ton/teil`). Der Server lässt jeden Teil von **whisper.cpp** auf demselben Rechner in Text umwandeln; der Text läuft in die Mitschrift der Versammlung. Es verlässt nichts das Haus.

**Zwei getrennte Einwilligungen.** Die Mitschrift (Text) braucht wie bisher die Einwilligung aller Anwesenden. Der Ton wird nur dann aufbewahrt, wenn zusätzlich alle in die Tonaufnahme eingewilligt haben (Anwesenheitsliste: Spalte „Ton“ bzw. drittes Unterschriftsfeld am Tablet). Fehlt eine Einwilligung oder wird sie widerrufen, läuft die Aufnahme als „Nur Mitschrift“: Der Teil wird umgewandelt und sofort verworfen. Die App entscheidet das und übergibt es dem Server je Teil (`keep=1`).

**Aufbewahrung.** Aufbewahrte Teile liegen verschlüsselt (AES-256-GCM, Schlüssel `tonKey` in `data/secret.json`) unter `data/ton/<Versammlung>/NNNNN.wav.enc`, dazu `info.json` (Teile, Dauer, wer). Anhören (`GET /api/ton/teil`) und Löschen (`DELETE /api/ton`) dürfen Admin, Versammlungsleitung und Protokollführung der jeweiligen Versammlung; jedes Anhören steht im Änderungsprotokoll. Gelöscht wird: wenn die Niederschrift unterschrieben und versendet ist (Nachfrage in der App), spätestens zwei Monate nach der Versammlung automatisch (Einstellungen › Gesetzliche Fristen, „Mitschrift und Tonaufnahme aufbewahren“), außer bei Löschsperre (von Hand oder offener Rechtsfall „WEG: Beschlussanfechtung“). Der Nachtlauf führt die Löschliste der App aus und räumt Ordner ohne Vermerk in den Daten nach einem Tag weg.

**Einrichten unter Windows (Setup):** `Setup.ps1 -Spracherkennung` lädt nach Rückfrage das Programmpaket und das Sprachmodell, prüft die Prüfsummen und trägt alles in `config.json` ein:

| Was | Quelle | Größe | SHA-256 |
|---|---|---|---|
| whisper.cpp Programmpaket (Windows x64, Stand b5907 vom 20.11.2026, enthält `whisper-server.exe`) | https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip | 9.168.428 Bytes | ECCA07B277D943E9B9F4712856A144B857271A6B333104E511E1988E80DB582B |
| Sprachmodell `ggml-large-v3-turbo.bin` (Deutsch und weitere Sprachen) | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin | 1.624.555.275 Bytes | 1FC70F774D38EB169993AC391EEA357EF47C88757EF72EE5943879B7E8E2BC69 |

Liegen die Dateien schon vor (z. B. vom USB-Stick), übergibt man sie mit `-WhisperZip <Pfad>` und `-WhisperModell <Pfad>`. Das Modell braucht etwa 2 GB Arbeitsspeicher; ein Teil von 30 Sekunden dauert auf einem Büro-PC mit 4 bis 8 Kernen ungefähr 5 bis 20 Sekunden (CPU). Die Teile werden nacheinander verarbeitet, die Mitschrift hinkt also höchstens um einige Teile hinterher.

```json
"ton": { "typ": "whisper", "url": "http://127.0.0.1:8178", "exe": "C:\\Hausverwaltung\\sprache\\whisper-server.exe",
         "modellDatei": "C:\\Hausverwaltung\\sprache\\modelle\\ggml-large-v3-turbo.bin", "sprache": "de", "start": true, "threads": 0 }
```

Mit `start: true` startet der Server `whisper-server.exe -m <Modell> --host 127.0.0.1 --port 8178 -l de` selbst, überwacht den Prozess und startet ihn nach einem Absturz neu (Wartezeit verdoppelt sich, höchstens 5 Minuten). `threads` 0 lässt whisper die Kerne selbst wählen. Unter Linux baut man whisper.cpp aus dem Quelltext (`cmake -B build && cmake --build build -j`) und startet `build/bin/whisper-server` ebenso, oder man trägt `"start": false` ein und betreibt den Dienst selbst (systemd). Eine OpenAI-kompatible Schnittstelle auf dem eigenen Server (z. B. Speaches/faster-whisper) geht mit `"typ": "openai"`, `"url"`, `"modell"` und – nur falls der eigene Dienst eines verlangt – `"key"`; Anfragen gehen dann an `<url>/v1/audio/transcriptions`. **Einen Cloud-Dienst sollte man hier nicht eintragen:** Der Hinweis an die Eigentümer verspricht, dass der Ton im Haus bleibt.

**Stille.** Teile unter −50 dBFS (einstellbar: `"stilleDb"`) schickt der Server gar nicht erst an die Spracherkennung, sondern liefert leeren Text – whisper erfindet bei Stille sonst Floskeln wie „Vielen Dank.“ oder „Untertitelung des ZDF“. Bei sehr leisem Ton (unter −35 dBFS) wird eine solche Floskel als Ergebnis verworfen. Mit `keep` wird der stille Teil trotzdem aufbewahrt, damit die Aufnahme lückenlos bleibt.

Stand und Erreichbarkeit: Einstellungen › Benutzer und Server (Karte „Server“) oder `GET /api/ton/status`. Ohne Einrichtung (`"typ": "aus"`) bietet die App die Tonaufnahme in der Software nicht an; Spracherkennung der Plattform, eigenes Aufnahmegerät und Mitschrift von Hand bleiben wie gehabt.

Test: `node tests/ton-test.js` startet einen nachgebauten whisper-server (`tests/fake-whisper.js`) und einen echten Hausverwaltungs-Server und prüft Umwandlung, Verschlüsselung, Rechte, Löschung und Nachtlauf. Mit `HV_TON_URL=http://127.0.0.1:8178` läuft derselbe Test zusätzlich gegen einen echten whisper-server mit einer deutschen Sprachprobe.

## 10. Bankzugänge (Kontoauszüge direkt von der Bank)

Unter `…/bank` (nur Admins) holt der Server Kontoauszüge selbst ab, standardmäßig alle 6 Stunden (`"bankEveryHours"` in `config.json`). Neue Buchungen landen als camt-Auszug im Posteingang und werden dort wie hochgeladene Auszüge zugeordnet. Bereits abgerufene Buchungen erkennt der Server und übernimmt sie nicht doppelt. Über denselben Zugang lassen sich auch Überweisungen und Lastschriften einreichen (Abschnitt 11). Das geschieht nie automatisch.

Für jeden Weg (SEPA-Datei, GiroCode, FinTS, EBICS, finAPI) gibt es in der Software unter **Finanzen › Mieten & Bank › Bankanbindung** eine Schritt-für-Schritt-Anleitung. Dort lassen sich erledigte Schritte abhaken, und die Anleitung kann als HTML-Datei heruntergeladen und ausgedruckt werden.

Drei Wege stehen zur Wahl:

**EBICS** (empfohlen für Geschäftskonten, läuft ohne TAN)
1. Bei der Bank einen EBICS-Vertrag abschließen (meist 5–15 € im Monat). Die Bank schickt Host-ID, Partner-ID, Teilnehmer-ID und die EBICS-Adresse.
2. Unter `…/bank` „EBICS“ wählen, die Daten eintragen, dann „Schlüssel erzeugen und an die Bank senden“. Danach den Initialisierungsbrief öffnen, ausdrucken, unterschreiben und an die Bank schicken.
3. Nach der Freischaltung „Bankschlüssel holen“ klicken. Die angezeigten Prüfsummen mit dem Schreiben der Bank vergleichen und nur bei Übereinstimmung „Stimmt überein – freischalten“ klicken.
4. Version: H005 (EBICS 3.0) ist voreingestellt, H004 (EBICS 2.5) lässt sich wählen. Abgerufen wird camt.053 (Tagesauszug) über BTD EOP/DE/camt.053, bei H004 über C53.

**FinTS / HBCI** (fast jede deutsche Bank, auch Privatkonten)
1. Voraussetzung ist eine kostenlose Produktregistrierung bei der Deutschen Kreditwirtschaft (Formular auf hbci-zka.de, Bearbeitung dauert einige Wochen). Die erhaltene Produkt-ID in `config.json` als `"fintsProduct"` eintragen.
2. Unter `…/bank` „FinTS“ wählen: FinTS-Adresse der Bank (steht oft auf der Website der Bank oder bei hbci-zka.de), BLZ, Anmeldename und PIN. Dann „Mit der Bank verbinden“ klicken und das TAN-Verfahren wählen. Am bequemsten ist die Freigabe in der Banking-App.
3. Die Banken verlangen alle 90 bis 180 Tage eine neue Freigabe. Ist sie fällig, erscheint ein Hinweis im Posteingang. Dann unter `…/bank` „Jetzt abrufen“ klicken und in der App freigeben oder die TAN eintragen.

**finAPI** (Dienstleister mit Zugang zu fast allen Banken in Deutschland und Österreich)
1. Einen Vertrag mit finAPI abschließen. Man erhält Client-ID und Client-Secret, zuerst für die Sandbox und später für Live.
2. Unter `…/bank` „finAPI“ wählen, die Zugangsdaten eintragen, „Konto verbinden“ klicken, im finAPI-Formular die Bank auswählen und danach „Fertig – Status prüfen“ klicken. Bankzugangsdaten gibt man nur dort ein, sie kommen nie auf den eigenen Server.
3. Muss die Verbindung erneuert werden, erscheint ein Hinweis, und „Zugang erneuern“ öffnet das Formular wieder.

PIN, Schlüssel und Secrets liegen verschlüsselt in `server/data/bank.json`. Der Schlüssel dazu steht in `server/data/secret.json`. **Beide Dateien gehören zusammen in die Sicherung**, denn ohne `secret.json` lässt sich `bank.json` nicht mehr lesen.

## 11. Zahlungen: Überweisung, Echtzeitüberweisung, Lastschrift, GiroCode

In der Software unter Finanzen › Überweisungen bzw. Lastschriften entsteht wie bisher ein Zahlungslauf mit SEPA-Datei. Danach gibt es vier Wege zur Bank:

| Weg | Kosten | So läuft es |
|---|---|---|
| **SEPA-Datei hochladen** | keine | Datei speichern, im Online-Banking hochladen, dort mit TAN freigeben. Geht mit jeder Bank, auch ohne eigenen Server. |
| **Direkt per FinTS** | keine | Im Zahlungslauf „Jetzt an die Bank senden“, eigenes Passwort eingeben, dann in der Banking-App freigeben oder die TAN eintragen. |
| **Direkt per EBICS** | EBICS-Vertrag | Wie FinTS, aber ohne TAN: Der Server unterschreibt mit dem EBICS-Schlüssel. Wahlweise zusätzlich Freigabe in der VEU der Bank (Häkchen unter `…/bank`). |
| **Direkt per finAPI** | finAPI-Vertrag | Die Software öffnet das finAPI-Formular, dort gibt man mit TAN frei. |
| **GiroCode** (nur einzelne Rechnung) | keine | QR-Code mit der Banking-App scannen („Foto-Überweisung“). |

- **Echtzeitüberweisung:** Häkchen „Echtzeitüberweisung (sofort)“ beim Erstellen. Das Geld ist in Sekunden beim Empfänger und lässt sich nicht zurückholen.
- **Lastschriften** brauchen eine Gläubiger-ID (kostenlos bei der Bundesbank) und eine Inkassovereinbarung mit der Bank, die meist nur für Geschäftskonten angeboten wird. Die Mandate pflegt man unter Finanzen › Mandate.
- **Vorankündigung (Pre-Notification):** Ein geänderter Lastschriftbetrag (Mieterhöhung, Vorauszahlungs-Anpassung, Nachzahlung, Sonderumlage) ist dem Zahler vor dem Einzug anzukündigen. Die Karte „Vorankündigung“ unter Zahlungen › Lastschriften zeigt, wessen Betrag vom zuletzt angekündigten oder eingezogenen abweicht, erzeugt die Schreiben aus der Vorlage „Lastschrift-Vorankündigung“ (Betrag, Einzugstag, Mandatsreferenz, Gläubiger-ID), hält die Ankündigung je Zahler fest und legt das Schreiben in die Akte; der Monatslauf führt den Schritt vor dem Einzug, der Lastschriftlauf fragt nach, wenn eine Ankündigung fehlt oder der Einzugstag zu früh liegt. Frist zwischen Versand und Einzug: Einstellungen › Gesetzliche Fristen (Vorgabe 14 Tage; das Mandat dieser Software verkürzt auf einen Tag). Unter Mandate lässt sich der Einzug eines Zahlers auch ohne Rücklastschrift aussetzen (Widerspruch, Anwalt, Kontowechsel).
- **Empfängerüberprüfung:** Bei Überweisungen gleicht die Bank den Namen mit der IBAN ab. Passt er nicht oder nur ungefähr, zeigt die Software das Ergebnis und fragt, ob die Zahlung trotzdem ausgeführt werden soll. Im Zweifel nicht ausführen und beim Empfänger nachfragen.
- **Sicherheit:** Direkt senden dürfen nur Admins, und jedes Mal mit erneuter Eingabe des eigenen Passworts (und des Codes, wenn Zwei-Faktor eingerichtet ist). Jede Zahlung wird nur einmal übermittelt, auch wenn die Datei neu erzeugt wird. Alles steht im Änderungsprotokoll (Abschnitt 21).
- **Bei EBICS ohne VEU** ist die Unterschrift des Servers schon die Freigabe, eine TAN fragt die Bank nicht mehr ab. Wer das nicht möchte, setzt unter `…/bank` das Häkchen „Zahlungen zusätzlich in der VEU der Bank freigeben“ oder lässt bei der Bank nur eine Transportunterschrift einrichten.
- Für FinTS-Zahlungen muss die Bank die Aufträge über FinTS anbieten. Sonst meldet die Software, welcher Auftrag fehlt, und der Weg über die SEPA-Datei bleibt.
- **Erste Zahlungen** über einen neuen Zugang mit einem kleinen Betrag ausprobieren.

## 12. Aufs Handy: App-Installation und Push-Benachrichtigungen

Der Server liefert alles, was ein Handy für **„Zum Startbildschirm hinzufügen“** braucht (Manifest, Symbol, Service Worker). Voraussetzung ist HTTPS (siehe Caddy). Danach:

- iPhone: Seite in Safari öffnen › Teilen › „Zum Home-Bildschirm“. Android: Chrome-Menü › „App installieren“.
- Die Software startet dann wie eine App im Vollbild; Fotos gehen direkt aus der Kamera in Ticket, Übergabe und Begehung. Die Daten liegen auf dem Server, das Handy braucht Verbindung.
- **Push:** In der Software unter ⚙ Einstellungen › „Aufs Handy“ auf jedem Gerät einmal „Push einschalten“. Der Server meldet dann neue Portal-Meldungen und das Ergebnis der nächtlichen Prüfung – auch bei geschlossener Software. iPhone: nur aus der installierten App heraus (ab iOS 16.4).
- Die Schlüssel dafür erzeugt der Server beim ersten Start selbst (`data/secret.json`, Feld `vapid`). In `config.json` sollte unter `"push": {"subject": "mailto:…"}` eine Kontaktadresse stehen; die Push-Dienste der Browser verlangen sie.
- Geräte stehen in `data/push.json`; abgemeldete Geräte entfernt der Server von selbst.

Die Symbolfarbe (`themeColor`) lässt sich in `config.json` ändern. Das Farbschema der Software selbst (Dunkel als Standard, Nachtblau, Hell, Warm, Grün, Schwarz-weiß, eigene Akzentfarbe) wählt jede Person unter ⚙ Einstellungen › Darstellung oder über „Farben“ unten links in der Leiste; die Wahl gilt je Gerät und Browser.

## 13. Verbraucherpreisindex für Indexmieten

Mit einem kostenlosen Konto bei GENESIS-Online (www-genesis.destatis.de, Registrierung) holt der Server einmal im Monat den Verbraucherpreisindex (Tabelle 61111-0002, Basis 2020 = 100). Zugangsdaten in `config.json` unter `"vpi": {"user": "…", "pass": "…"}` eintragen. Die Werte erscheinen unter Vermietung › Erhöhungs-Radar; die Software prüft damit jede Indexmiete und legt bei ausreichendem Anstieg (Standard 3 %) ein Ticket mit dem Erhöhungsvorschlag an. Ohne Konto trägst du die Werte dort von Hand ein.

## 14. Aktualisieren

```bash
cd /home/hv/hausverwaltung && sudo -u hv git pull && sudo systemctl restart hausverwaltung
```

Daten und `config.json` bleiben dabei erhalten (sie sind von git ausgeschlossen).

## 15. Immobilienportale: Inserate mit einem Klick

Mit einem Zugang je Portal veröffentlicht die Software ein Exposé mit einem Klick auf ImmoScout24, Immowelt und Kleinanzeigen und auf der eigenen Seite `/mieten` – und nimmt es mit einem Klick überall wieder herunter (Vermietung › Portale, am Exposé „Überall veröffentlichen“ / „Überall deaktivieren“). Die Antwort jedes Portals (Status, Inserats-Nr., Link oder Ablehnung) steht danach je Portal am Exposé.

Die Zugangsdaten der Portale liegen **nur auf dem Server**, verschlüsselt in `daten/portale.json` (Schlüssel in `secret.json`), nie in der Datenbank der Software. Angelegt werden sie als Admin auf der Seite `/portale` (Link unter „Benutzer und Server“).

Jeder Zugang hat einen Modus:

- **Test:** Es wird nichts übertragen. Der Server meldet eine erfundene Inserats-Nr. zurück. So lässt sich der ganze Ablauf ohne Vertrag mit dem Portal üben und vorführen.
- **Live:** Der Server spricht mit dem Portal. Dafür braucht die Verwaltung ihren eigenen Vertrag:
  - **ImmoScout24** – Import/Export-API. Consumer Key und Secret aus dem Entwicklerportal eintragen, dann „Freigabe starten“: ImmoScout24 öffnet sich, du erlaubst den Zugriff und trägst den angezeigten Code unter „Freigabe abschließen“ ein. Das Häkchen „Sandbox“ nutzt das Testsystem von ImmoScout24.
  - **Immowelt** – OpenImmo-Import per FTP (wahlweise FTPS). Host, Benutzer, Passwort und Anbieternummer vom Portal. Der Server legt je Übertragung eine ZIP-Datei ab; das Portal verarbeitet sie zeitversetzt und bestätigt per E-Mail, deshalb steht das Inserat zunächst auf „übertragen“.
  - **Kleinanzeigen** – OpenImmo-Import per FTP wie bei Immowelt (Übertragungsweg „openimmo“, Standard). Kleinanzeigen nimmt Anzeigen aus Software nur von **Paketkunden** (gewerbliches Anzeigenpaket) an und gibt die FTP-Zugangsdaten nach der Buchung aus; Anbieternummer, Host, Benutzer, Passwort, Ordner eintragen. Der ältere REST-Weg mit Partnerzugang bleibt als Übertragungsweg „api“ für Bestandskunden wählbar. Stand 23.12.2026, Quelle: themen.kleinanzeigen.de/suche-gewerblich/schnittstelle_1/.

„Verbindung prüfen“ auf `/portale` testet den Zugang, ohne ein Inserat anzulegen. Die Live-Abläufe folgen den veröffentlichten Unterlagen der Portale und wurden ohne echten Portalvertrag noch nicht gegen die Portale geprüft: vor dem ersten Einsatz ein Testinserat übertragen und beim Portal nachsehen.

**Recht und Kostenbestätigung (23.12.2026).** Veröffentlichen dürfen Admins und Mitarbeiter mit dem Recht „Inserate veröffentlichen“ (Häkchen in Firma › Mitarbeiter, nur der Admin sieht und setzt es). Der Server prüft das Recht bei jeder Übertragung (`/api/portale/publish`, Antwort 403 ohne Recht); Deaktivieren darf jede Person mit Schreibrecht. Vor jeder Übertragung bestätigt die Person je Portal die Kosten – der Hinweistext je Portal steht unter Vermietung › Portale (Spalte „Kostenhinweis“); die Bestätigung wird mit Name, Zeit und Portalen am Exposé vermerkt (Verlauf im Fenster „Portale“). Wer das Recht nicht hat, legt das Inserat zur Veröffentlichung vor: die Berechtigten bekommen eine Nachricht über die Glocke und ein Ticket, prüfen das Exposé und veröffentlichen oder lehnen ab (mit Grund, Nachricht zurück).

**Bilder und Energiedaten in jeder Übertragung.** Fotos und Grundrisse des Exposés gehen mit: bei OpenImmo im ZIP (`<anhaenge>` verweist auf bild1.jpg …), bei ImmoScout24 über die Attachment-Schnittstelle (vorhandene Anhänge werden ersetzt; metadata als JSON, attachment als Datei). Dateien auf dem Server liest der Server selbst aus `files`, Bilder aus dem Gerätespeicher kommen Base64-kodiert mit (höchstens 20 Bilder, 12 MB je Bild, 48 MB je Aufruf). Die Energiedaten stehen vollständig in OpenImmo (`energiepass` mit Warmwasser) und bei ImmoScout24 (`energyCertificate`, `buildingEnergyRatingType`, `thermalCharacteristic`, `heatingTypeEnev2014`, `energySourcesEnev2014`; Ausweise ab 2027 mit Primärenergie). Die ImmoScout24-Elemente stehen in der Reihenfolge des Schemas; Energieträger, die das Portal erst seit 2024 kennt, gehen mit dem Parameter `usenewenergysourceenev2014values=true`.

**Pausieren** nimmt ein Inserat beim Portal zurück und merkt es als „pausiert“ (Fortsetzen überträgt es wieder, mit erneuter Kostenbestätigung); bei OpenImmo-Portalen ist das eine Lösch-Übertragung, das Portal legt die Anzeige beim Fortsetzen neu an. Nach der Vertragsunterschrift (Kette Neuvermietung, Schritt „Mietvertrag von beiden Seiten unterschrieben“) deaktiviert die Software das Inserat überall von selbst; ohne Server entsteht ein Ticket.

**Bilder auf der eigenen Website.** `/mieten/bild/<id>` liefert ohne Anmeldung nur Bilder von Exposés, die bei „Eigene Website“ online sind (Liste wird höchstens eine Minute zwischengespeichert).

Ohne eigenen Server bleibt der bisherige Weg: OpenImmo-Datei je Portal erzeugen und beim Portal hochladen; die eigene Website wird am Exposé geschaltet.

## 16. Browser-Erweiterung: Inserate ohne Portalvertrag

Nicht jede Verwaltung hat einen API- oder FTP-Vertrag mit den Portalen. Dafür gibt es im Ordner `extension` eine Erweiterung für Chrome und Edge (Manifest V3). Sie spricht mit diesem Server und hilft auf den Seiten von ImmoScout24, Immowelt und Kleinanzeigen:

- **Einfüllen:** Auf „Inserat anlegen“ holt sie das Exposé vom Server und füllt das Formular in der angemeldeten Sitzung aus. Veröffentlichen klickt die Person selbst (die Portale verbieten automatisches Einstellen). Danach meldet sie Inserats-Nr. und Link zurück – das Exposé zeigt das Portal als online, „Überall deaktivieren“ und die Anfragenzuordnung kennen den Weg.
- **Zuordnung mit Versionen:** Welches Formularfeld zu welchem Exposé-Feld gehört, liegt je Portal in `data/ext-zuordnung.json` (Version, Datum, wer, Grund, erfasste Felder). Ändert das Portal sein Formular, liefert der Server einen neuen Vorschlag: nach den Beschriftungen, oder mit der KI des Servers, sobald sie eingerichtet ist (Abschnitt 19). Die Erweiterung schickt dafür nur die Struktur der Seite, keine Inhalte. Nach Prüfung speichert die Person die Zuordnung als neue Version; alte bleiben erhalten.
- **Einrichten:** Auf der Seite mit den Zugangsdaten des Portals liest die Erweiterung die Werte ab und legt den Zugang verschlüsselt an (Testmodus). Nur Admins.

Anmeldung der Erweiterung: Unter `…/benutzer` › **Browser-Erweiterung** erzeugt jeder Mitarbeiter einen Erweiterungsschlüssel (einmal sichtbar, der Server speichert nur den Hash) und trägt ihn mit der Server-Adresse in der Erweiterung ein. Die Routen `/api/ext/…` sind für Aufrufe aus Erweiterungen per CORS freigegeben; alles Weitere steht in `extension/LIESMICH.md`.

## 17. Zugang von außen: eigene Adresse oder Tunnel

Unter `…/zugang` (Admin, verlinkt auf „Benutzer und Server“) wird der Server von außen erreichbar, mit eigenem Zertifikat von Let's Encrypt. Im Büro bleibt der bisherige Port. Die Einstellungen liegen in `data/zugang.json`, Schlüssel und Zertifikat in `data/zugang/`.

- **Direkt:** Der Router leitet Port 443 und 80 auf den Server (Portfreigabe, die Seite zeigt die Anleitung für FRITZ!Box und andere mit der Adresse des Rechners). Der Server lauscht auf beiden Ports. Port 80 beantwortet nur die Prüfung von Let's Encrypt und leitet sonst auf https um. Wechselt die Adresse des Anschlusses, hält der Router einen DynDNS-Namen aktuell (zum Beispiel MyFRITZ!). Kann er das nicht, ruft der Server eine DynDNS-Update-Adresse selbst auf, sobald sich die Adresse ändert.
- **Tunnel:** Für Anschlüsse ohne eigene Adresse oder ohne Zugriff auf den Router. Der Server baut eine ausgehende Verbindung zum Relay der Zentrale auf (`vertrieb/zentrale`). Das Relay reicht verschlüsselte Verbindungen nur durch und sieht keine Inhalte. Alle Verbindungen über den Tunnel gelten als „von außen“.
- **Zertifikat:** ACME-Client ohne Fremdpakete (Prüfung über http-01). Bestellt wird beim Einschalten, erneuert 30 Tage vor Ablauf, nach einem Fehler höchstens alle 6 Stunden ein neuer Versuch. Auf der Seite stehen Aussteller, Ablaufdatum und der letzte Fehler, dazu „Zertifikat jetzt holen“. Für Versuche gibt es „Let's Encrypt Test“; die Browser warnen dann.
- **publicUrl:** Ist sie in `config.json` leer, gilt die Adresse mit gültigem Zertifikat (Links in E-Mails, Portal-Einladungen, Kalender).
- **Sicherheit:** Von außen gilt die zweite Anmeldestufe (Abschnitt 8). Auf https setzt der Server `Strict-Transport-Security`, Cookies tragen `Secure`.

## 18. Zentrale und Lizenz

Unter `…/zentrale` (Admin, verlinkt auf „Benutzer und Server“) wird der Server mit der Zentrale des Herstellers verbunden: Adresse, Kundennummer und Schlüssel. Den Schlüssel gibt die Zentrale einmal aus, gespeichert wird er nur auf dem Server und in der Oberfläche nie angezeigt. Einstellungen und Stand liegen in `data/zentrale.json`. Die Vorgabe für die Adresse kommt aus `config.json` (`zentrale`, setzt `Setup.ps1 -Zentrale`).

- **Nächtliche Meldung** (Ferndiagnose, im Grundpreis): einmal je Nacht zwischen 4 und 6 Uhr mit festem Versatz je Kunde, nach dem Update-Fenster. Wurde eine Nacht verpasst (Rechner aus), meldet der Server im Lauf des Tages nach. Bei Fehlern versucht er es stündlich neu. „Jetzt melden“ geht jederzeit. Gemeldet werden nur Technikwerte. Die Seite zeigt den genauen Inhalt („Was gemeldet wird“); die Liste steht in `vertrieb/zentrale/LIESMICH.md`.
- **Lizenz:** kommt mit jeder Meldung zurück, mit Ed25519 signiert. Geprüft werden Signatur (öffentlicher Schlüssel `server/lizenz-oeffentlich.pem`), Kundennummer und Ablauf. Die Seite zeigt gebuchte Stufen (Tunnel, Wartungsbefehle, Support-Sitzung), nicht gebuchte ausgegraut, dazu Laufzeit, Update-Kanal und eine Nachricht der Zentrale. **Die Lizenz sperrt nie den Zugriff auf die eigenen Daten.** Bei Ablauf ruhen nur gebuchte Zusatzstufen.
- **Update-Kanal:** `Update.ps1` nimmt den Kanal aus der Lizenz. Die Update-Adresse steht in `config.json` (`update.quelle`; das Setup trägt seit 02.01.2027 den Update-Server der Software-Reihe ein, `https://updates.0dm3eyy9p69jd7w2.myfritz.net/hausverwaltung/`, siehe `vertrieb/setup/LIESMICH.md`); fehlt sie, gilt `<Zentrale>/updates`.
- **Bausteine:** Die Lizenz nennt die gebuchten fachlichen Bausteine (Fristenübersicht, Versammlungsprotokoll, Inserieren, Objektablage, Zeiterfassung) als Obergrenze; der Admin kann darunter abschalten (Abschnitt 33). Fehlt die Angabe, gelten alle als gebucht.
- **Version:** gemeldet wird die installierte Paketversion aus `app/version.json` (dieselbe Zählung wie beim Update), ohne Setup die Programmversion.

## 30. Objektablage und Texterkennung (Tesseract)

Die Objektablage (Baustein vom 22.12.2026, Schritt 4) ist eine Ablage für alle Unterlagen. Der Server führt: Die Dateien liegen wie bisher unter `data/files` und werden über `/api/files/<Kennung>` ausgeliefert; den Index bildet die Liste `dokumente` (Objekt, Einheit, Ordner-Nummer, Dokumentart, Datum, Abrechnungsjahr, Absender, Betreff, Vertraulichkeit, Pfad im Ordnerbaum, Verlauf). Der Ablage-Ordner am Arbeitsplatz (Abschnitt zu „Akten“ in der App) ist nur noch ein Spiegel: Die App kopiert jede abgelegte Unterlage dorthin, überschreibt aber nie eine vorhandene Datei. Ohne Server arbeitet die Ablage genauso, nur mit dem Gerätespeicher des Browsers und ohne Texterkennung.

**Einrichtung (Admin, Einstellungen › Objektablage):** einmalig den nummerierten Vorschlag je Verwaltungsart übernehmen (WEG: 01 Verwaltung und Verträge, 02 Eigentümer und Einheiten, 03 Versammlungen und Beschlüsse, 04 Abrechnungen und Wirtschaftspläne, 05 Buchhaltung und Belege, 06 Technik, Wartung und Prüfungen, 07 Versicherungen und Schäden, 08 Schriftverkehr, 09 Fotos und Pläne, 10 Sonstiges; Miete, SEV, GM und Gewerbe mit 02 Mieter und Mietverträge und 04 Betriebskostenabrechnungen) oder eine eigene Struktur anlegen bzw. aus einem ZIP-Paket übernehmen. Beim Vorschlag ist die Zuordnung Dokumentart → Ordner vorbelegt, bei eigener Struktur muss sie vor dem ersten Ablegen gesetzt werden (Ziehen der Dokumentart auf den Ordner oder Auswahl), sonst bleibt alles unter „Nicht zuordenbar“. Je Ordner: Aufbewahrung in Jahren (0 = dauerhaft) und Vertraulichkeitsstufe. Ordnername je Objekt „Nummer Name, PLZ Ort“, Dateiname aus Bausteinen (Vorgabe „JJJJ-MM-TT Art Absender Betreff“).

**Eingang:** Jede Unterlage kommt zuerst in den Eingang (Ziehen oder Datei wählen unter Dokumente › Objektablage oder beim Objekt, PDF- und Bildanhänge aus dem Posteingang, Dateien im Ablage-Ordner unter `_Eingang`). Die App liest die Textebene (PDF) oder lässt Scans vom Server erkennen und schlägt Objekt, Einheit, Dokumentart, Datum, Abrechnungsjahr, Absender und Betreff vor. Bestätigt wird einzeln oder gesammelt (nur sichere Vorschläge). Was nicht zuzuordnen ist, steht mit Grund unter „Nicht zuordenbar“ und wird von Hand zugeordnet. Jeder Schritt (abgelegt, verschoben, umbenannt, Vertraulichkeit, Portalfreigabe, gelöscht) steht im Ablagejournal (Liste `abljournal`) und im Verlauf der Unterlage; Ablegen, Verschieben, Umbenennen und Vertraulichkeit lassen sich zurücknehmen. Eine abgelegte Heizkostenabrechnung erzeugt in der Fristenübersicht einen Vorschlag „Abrechnung eingegangen“, den eine Person übernimmt oder verwirft.

**Leserecht je Datei:** Standardmäßig liest jeder Mitarbeiter alles. Der Admin kann je Person unter Firma › Mitarbeiter eine Lesegrenze setzen (bis „vertraulich“ oder nur „normal“), Objekte oder Ordner-Nummern ausnehmen und eine Personalrolle vergeben. Personalakten (Unterlagen mit Personenbezug) sind immer „streng vertraulich“ und für Admin, die Person selbst, ihre Vorgesetzten (Feld „Vorgesetzte/r“ der Mitarbeiterliste) und Personalrollen lesbar. Der Server prüft das bei jedem Abruf einer Datei (`GET`/`HEAD /api/files/<Kennung>`, Funktion `ablDarf`) anhand der Mitarbeiterliste (Verknüpfung über die Benutzerkennung `uid` oder den Namen) und antwortet sonst mit 403 und Begründung. Portalzugänge sind davon unberührt: Sie sehen weiter nur, was unter „Unterlagen“ freigegeben ist (Häkchen „Portal“ in der Ablage legt den Portaleintrag an).

**Aufbewahrung und Löschliste:** Einmal im Jahr (Monat einstellbar, Vorgabe Januar) stellt die App alle Unterlagen zusammen, deren Frist abgelaufen ist (Frist = Jahr des Dokuments bzw. Abrechnungsjahr plus Aufbewahrung des Ordners); auch die nächtliche Prüfung des Servers stößt das an (Aufgabe `oaNacht`, Ergebnis unter `ablage` in der Antwort von `POST /api/pruefen`). Der Admin bekommt eine Glocke, setzt je Eintrag „noch behalten“ (kommt im Folgejahr wieder) oder „freigeben“. Gelöscht wird nur Freigegebenes: Die Datei verschwindet vom Server (und, wenn möglich, aus dem Spiegel am Gerät), der Eintrag bleibt mit Vermerk `geloescht` (wann, wer, Frist) im Index und im Journal. Dauerhaft aufzubewahrende Ordner (Aufbewahrung 0) kommen nie auf die Liste.

**Texterkennung (OCR) mit Tesseract:** Scans ohne Textebene (Fotos, Bild-PDFs) liest der Server lokal mit Tesseract 5 und der deutschen Sprachdatei – keine Cloud, kein Internet im Betrieb. Einrichtung über das Setup: `Setup.ps1 -Texterkennung` lädt nach Bestätigung von Quelle und Größe das Installationspaket der Universitätsbibliothek Mannheim (`tesseract-ocr-w64-setup-5.4.0.20240606.exe`, 50.175.248 Bytes, SHA-256 geprüft) und die Sprachdatei `deu.traineddata` aus `tessdata_best` (8.628.461 Bytes, SHA-256 geprüft), installiert nach `<Ziel>\ocr` und trägt in `config.json` ein:

```json
"ocr": { "exe": "C:\\Hausverwaltung\\ocr\\tesseract.exe", "tessdata": "C:\\Hausverwaltung\\ocr\\tessdata", "sprache": "deu", "psm": 3, "seiten": 5, "zeitS": 120 }
```

Schon vorhandene Dateien übergibt man mit `-TesseractSetup` und `-TesseractDeu`. Ohne Eintrag sucht der Server `tesseract.exe` unter `C:\Hausverwaltung\ocr` und `C:\Program Files\Tesseract-OCR`; `"ocr": { "typ": "aus" }` schaltet die Texterkennung ab. Routen: `GET /api/ocr` (Zustand: aktiv, Programm, Sprachdatei, Hinweis), `POST /api/ocr` mit dem Bild oder Scan-PDF als Rohdaten (Content-Type `image/png`, `image/jpeg`, `image/tiff`, `application/pdf`; höchstens 48 MB; nur mit Schreibrecht) → `{ "text", "seiten", "dauer" }`. Aus Scan-PDFs löst der Server die eingebetteten JPEG-Seiten heraus (höchstens `seiten`); enthält ein PDF andere Bildformate, antwortet er mit 422 und die App rastert die Seiten im Browser (pdf.js) zu PNG und schickt sie einzeln. Ohne eingerichtete Texterkennung antwortet `POST /api/ocr` mit 503, die App meldet das der Anwenderin beim Laden (`HV_SERVER.ocr`) und legt Scans unter „Nicht zuordenbar“ ab (Grund „keine Texterkennung“). Jede Erkennung steht im Änderungsprotokoll (`texterkennung`, Person, Seiten, Größe, Dauer). Tesseract läuft mit höchstens 4 Threads (`OMP_THREAD_LIMIT`) und einer Zeitgrenze (`zeitS`), damit der Server nicht blockiert.

**Bestehende Ablage überführen:** Objekte, die noch Dateien im alten Ordnerbaum (`Objekte/<Name>/…`) haben, zeigt die App unter Dokumente › Objektablage und beim Objekt an. Jedes Objekt wird erst nach Vorschau und Bestätigung in den nummerierten Baum überführt (Dateien verschoben, Pfade der Schreiben und Akten umgeschrieben, Eintrag in `ablmig`), mit Rückgängig; bis dahin bleibt der alte Baum lesbar. Neue Objekte bekommen die nächste Objektnummer und ihre Ordner direkt im neuen Baum; Objekte lassen sich auch aus einer PDF-Liste (Adressen „Straße Nr, PLZ Ort“) anlegen.

**Tests:** `node tests/ablage-test.js` prüft `server/ocr.js` (JPEG-Seiten aus PDFs, Zustand ohne Einrichtung, Fehlerfälle) mit dem nachgebauten Tesseract `tests/fake-tesseract.js`, die Routen `/api/ocr`, das Leserecht je Datei (Lesegrenze, Ordnerstufe, Ausschluss, Personalakte) und die nächtliche Aufgabe; der App-Test (`tests/app-test.js`, Abschnitt 33) prüft Einrichtung, Regeln, Ablegen, Rückgängig, Löschliste, Überführung und Ansichten.

## 31. Zeiterfassung: Stempeluhr, Urlaub, Krankmeldung, Monatsabschluss, Lohnexport, Microsoft 365

Schritt 5 der Bausteine vom 22.12.2026 (umgesetzt 23.12.2026). Alles baut auf den vorhandenen Listen Arbeitszeit, Urlaub und Überstunden auf; neu sind die Listen Stempeluhr (`stempel`), Krankmeldungen (`krank`) und Kernzeit-Abweichungen (`ztabw`). Es läuft ohne KI und ohne Internet.

**Was die Software tut**

- **Stempeluhr** (Zeiterfassung › Arbeitszeit): Start, Pause, Weiter, Ende am PC oder Handy. Jeder Druck wird sofort im Gerät gespeichert; ohne Verbindung läuft die Uhr weiter und gleicht sich beim nächsten Kontakt ab. „Ende“ bucht die Arbeitszeit mit Pause und Quelle „Stempeluhr“. Eine vergessene Uhr schließt der Nachtlauf und bittet die Person per Glocke, die Zeit von Hand einzutragen.
- **Regelarbeitszeit** je Wochentag unter Einstellungen › Zeiterfassung (leer = Wochenstunden ÷ 5 an Mo–Fr), Abweichung je Person im Organigramm (Feld „Regelarbeitszeit Mo–So“). **Feiertage immer nach dem Bundesland** (Entscheidung 12): Arbeitszeit nach dem Bundesland des Arbeitsorts der Person, sonst der Verwaltung; Fristen nach dem Objekt. Örtliche Feiertage (Fronleichnam in Teilen von Sachsen/Thüringen, Mariä Himmelfahrt, Augsburger Friedensfest) sind Schalter.
- **Arbeitszeitgesetz nur als Hinweis** (Entscheidung 28): zu kurze Pause (ab 6 h 30 Min., ab 9 h 45 Min.), mehr als 10 Stunden, weniger als 11 Stunden Ruhezeit. Nichts wird gesperrt oder geändert; der Hinweis steht in der Spalte „Hinweise“ und geht einmal per Glocke an Admin und Vorgesetzte.
- **Kernarbeitszeit** (Entscheidung 28a): Schalter mit Zeiten und Kernpause, Abweichung je Wochentag oder Person. Fehlt jemand in der Kernzeit, werden Admin und Vorgesetzte informiert; die Person trägt unter Arbeitszeit einen Grund ein, der ihnen angezeigt wird.
- **Urlaub**: Konto je Jahr (Anspruch, Übertrag Vorjahr nur Admin, genommen, beantragt, Rest), halbe Tage, Sonderurlaub und unbezahlte Tage ohne Kontoabzug. Antrag durch die Person, Genehmigung nur durch Vorgesetzte oder Admin, nie durch die Person selbst (der Server prüft das). Glocke in beide Richtungen.
- **Krankmeldung**: Dauer, Attest ja/nein, „Kind krank“. Meldung per Glocke und, wenn eine Adresse hinterlegt ist, per Mail an alle Vorgesetzten (Server-Mailweg, sonst Mailprogramm). Krankheitstage mindern das Soll und erzeugen keine Minusstunden. Fristen und Aufgaben gehen automatisch an die Vertretung bzw. Vorgesetzte über; diese sehen unter Tickets › Meine die offenen Aufgaben der abwesenden Person.
- **Monatsabschluss**: Der Admin schließt einen Monat ab; danach ändern Mitarbeiter dort keine Zeiten mehr (App und Server). Wieder öffnen jederzeit.
- **Lohnexport** (Entscheidung 31): LODAS-Bewegungsdaten (`[Allgemein]`, `[Satzbeschreibung]` 100 mit Personalnummer, Abrechnungszeitraum, Wert, eigener Lohnart, `[Bewegungsdaten]`) und Lohn und Gehalt ASCII (CSV plus Importbeschreibung .ini). Berater-, Mandantennummer und Lohnartnummern unter Einstellungen › Zeiterfassung. **Beide Formate sind nach den veröffentlichten DATEV-Beschreibungen gebaut und gegen DATEV ungeprüft** – vor dem ersten Einsatz mit dem Steuerberater abstimmen und einen Testimport machen.
- **Bonus** nur hinter dem Schalter „Bonusregel ist rechtlich geprüft“ (Entscheidung 7, Standard aus). Die Kennzahl „Umsatz je Stunde“ bleibt sichtbar.

**Leserecht je Datensatz** (Entscheidung 9, Abschnitt 22): Jede Person sieht nur ihre eigenen Zeiten, Vorgesetzte ihr Team (Kette über das Organigramm), der Admin alles. Von fremdem Urlaub und fremder Krankheit sehen andere nur „abwesend von–bis“. Der Server filtert und prüft dieselbe Regel.

**Microsoft 365** (Entscheidung 11): Genehmigter Urlaub und Krankheit lassen sich mit „Outlook“ als ganztägiger Termin „abwesend“ und als geplante Abwesenheitsnotiz in das Postfach der Person eintragen (`POST /api/m365/abwesenheit`). Dafür braucht die App-Registrierung aus Abschnitt 3 die Anwendungsberechtigungen `Calendars.ReadWrite` und `MailboxSettings.ReadWrite`, und die Application Access Policy muss neben dem Verwaltungspostfach eine **Sicherheitsgruppe mit den Postfächern der Mitarbeiter** freigeben (das richtet die IT des Kunden ein). Ohne Freigabe oder ohne Mailadresse der Person landet der Eintrag im Verwaltungskalender, und die Person erhält den Abwesenheitstext zum Einfügen unter Datei › Automatische Antworten. Ohne Microsoft 365 gibt es nur den Text.

**Nachtlauf**: prüft den Vortag aller Personen (Arbeitszeitgesetz, Kernzeit) und schließt vergessene Stempeluhren; Ergebnis unter `zeit` in der Antwort von `POST /api/pruefen`.

**Rechtlicher Hinweis**: Arbeitszeit, Mitarbeiterdaten, Krankmeldungen und Bonus vor dem ersten echten Einsatz rechtlich prüfen lassen (Mitbestimmung, Datenschutz, Arbeitszeitgesetz).

Test: `node tests/zeit-test.js` (21 Prüfungen: gefilterte Sicht beim Laden, Einzelabruf und im Live-Strom, Verschmelzen beim Schreiben mit allen Ablehnungen, Gehalt, Microsoft 365 mit nachgebautem Graph-Dienst, Nachtlauf) und Abschnitt 34 in `tests/app-test.js`.

## 32. Tutorial-Modus und Anleitung

Einstellungen › Tutorial-Modus (Admin) blendet Übungsdaten ein, alle mit 🎓 markiert und getrennt von den echten Daten: zwei Objekte mit Einheiten, Eigentümern und Mietern, zwei Mitarbeiter mit Urlaub und Arbeitszeiten, Aufgaben, eine geplante Versammlung und eine Heizkostenabrechnung im Eingang der Objektablage. Oben im Inhalt startet die Tour für den Reiter, in dem man gerade ist (Technik des Assistenten „Wie mache ich …?“); die fünf Verbindungen des Auftrags vom 22.12.2026 sind Touren in ihren Reitern. Beim Ausschalten entfernt die App alle Übungsdaten samt Folgeeinträgen. Im Serverbetrieb gilt der Schalter für die ganze Verwaltung (Einstellung `cfg.tutorial`), die Übungsdaten werden wie normale Daten gespeichert und beim Ausschalten wieder gelöscht.

Die Anleitung zu den fünf Bausteinen steht in der Software (Einstellungen › Tutorial-Modus › „Anleitung lesen“, druckbar, im Druckdialog „Als PDF speichern“) und als Datei `ANLEITUNG.md` im Programmordner; beide sind derselbe Text (`tests/app-test.js` Abschnitt 35 prüft das). Kein Video, kein Pflichtdurchlauf.

## 33. Bausteine ein- und ausschalten

Die fünf fachlichen Bausteine vom 22.12.2026 – Fristenübersicht, Versammlungsprotokoll, Inserieren, Objektablage, Zeiterfassung – lassen sich je Kunde ein- und ausschalten. Zwei Stufen: Die **Lizenz der Zentrale** nennt die gebuchten Bausteine (Obergrenze; Abschnitt 18). Darunter schaltet der **Admin** in der App unter Einstellungen › Bausteine ab, für alle Arbeitsplätze (Einstellung `module` in der Einstellungs-Map, Beispiel `{ "zeit": false }`). Ohne Lizenz oder ohne Bausteinangabe in der Lizenz gilt alles als gebucht; eine ungültige Lizenz bucht und sperrt nichts; eine abgelaufene behält ihre Bausteinangabe.

Ein ausgeschalteter Baustein verschwindet als Ganzes: seine Reiter und Unterpunkte (Fristen; Krankmeldungen; Unterlagen beim Objekt), seine Einstellungskarten, seine Automatiken, die Neues anlegen (Glocke und Tagesmail der Fristen, Ordner bei neuen Objekten, Eingangsregeln, Anfragen aus dem Postfach, Inserat aus der Kette), seine Tutorial-Touren und seine Server-Routen (`/api/ton…` für das Protokoll, `/api/ocr` für die Ablage, `/api/m365…` für die Zeiterfassung, `/api/portale…` und die öffentliche Seite `/mieten` für das Inserieren; Antwort 404 mit Fehlercode `modul_aus`). Der Nachtlauf führt nur die Aufgaben eingeschalteter Bausteine aus (Tagesmail, Löschliste, Stempeluhr-Abschluss) und nennt sie im Ergebnis (`bausteine`). Was vorher da war, läuft weiter: Jahresplaner, Verträge & Versicherungen und Fristen-Automatik stehen wieder unter Büro und Tickets, Arbeitszeit und Urlaub lassen sich wie bisher eintragen, Inserate und Exposés bleiben pflegbar, die bisherige Dokumentenablage erscheint. Daten bleiben erhalten, werden gesichert und exportiert; Lösch-, Schutz- und Leserechtsregeln (Löschung alter Tonaufnahmen, Monatssperre, Bonus-Sperre, Leserecht je Datei und je Datensatz) gelten unabhängig vom Schalter.

Die Seite „Zentrale und Lizenz“ zeigt die gebuchten Bausteine. Für eine eigene Test-Zentrale lässt sich der öffentliche Lizenzschlüssel in `config.json` mit `lizenzSchluessel` (Pfad zur PEM-Datei) umstellen; Vorgabe ist `server/lizenz-oeffentlich.pem`.

## 34. Belegdateien: Löschsperre und Dateiprüfung

Hochgeladene Dateien (Rechnungen aus dem Posteingang, Unterlagen der Objektablage, Anhänge) tragen ihre SHA-256-Prüfsumme in der Datei-Beschreibung (`data/files/<id>.json`). Seit dem 24.12.2026 kommen zwei Dinge dazu (Feedback-Punkt A2):

**Löschsperre.** Die App setzt beim Festschreiben (Büro › GoBD) für die Dateien der festgeschriebenen Belege und beim Ablegen in einen Ordner der Objektablage mit Aufbewahrungsfrist eine Sperre `sperre: {bis, grund, von, am}` in der Datei-Beschreibung (`POST /api/files/<id>/sperre`, jede Schreibrolle). `bis` ist der 31.12. des letzten Aufbewahrungsjahres: bei Belegen das Belegjahr plus die Einstellung „Aufbewahrung Belege“ (Vorgabe 8 Jahre, § 147 AO; Einstellungen › Gesetzliche Fristen), bei der Ablage die Vorgabe des Ordners (Abschnitt 30). Eine Sperre lässt sich nur verlängern, nie verkürzen oder aufheben – auch nicht vom Admin. `DELETE /api/files/<id>` antwortet für eine gesperrte Datei mit 423 `gesperrt`; der Versuch steht im Änderungsprotokoll. Nach Ablauf löscht die Löschliste der Ablage wie gewohnt. In der Ablage zeigt die Zeile „🔒 bis 31.12.JJJJ“.

**Dateiprüfung.** Der Nachtlauf rechnet die Prüfsummen aller Dateien nach (`dateien` im Ergebnis der Prüfung und in `status.json`). Fehlt eine Datei oder stimmt die Prüfsumme nicht, stehen die Befunde im Änderungsprotokoll (`dateiprüfung`), die Überwachung (Abschnitt 28) warnt „Dateiprüfung: n Datei(en) fehlen oder wurden verändert“, und einmal je neuem Befund kommt ein Hinweis in den Posteingang. Von Hand: `node server.js dateien-pruefen` (Exit-Code 2 bei Befunden; läuft der Server gerade, rechnet der Befehl nur und schreibt nichts). Beides steht in der Verfahrensdokumentation (Büro › GoBD), Abschnitt 5 „Internes Kontrollsystem“.

Was die Sperre nicht kann: Sie hält, solange die Datei über den Server angesprochen wird. Wer mit Zugriff auf den Datenordner eine Datei im Explorer löscht oder ändert, umgeht sie – genau das deckt die Dateiprüfung am nächsten Morgen auf. Die Zweitkopie (Abschnitt 28) bleibt der Weg, die Datei zurückzuholen.

## 19. KI-Stufen: Modelle auf diesem Server

Unter `…/ki` (Admin, verlinkt auf „Benutzer und Server“) wird die KI eingerichtet. Sie läuft auf diesem Server: Die Daten verlassen das Büro nicht. Gebraucht wird eine Modell-Laufzeit, empfohlen **Ollama** (Windows-Installer von ollama.com, läuft als Dienst auf `http://127.0.0.1:11434`). Alternativ geht jede OpenAI-kompatible Laufzeit (llama.cpp-Server, LM Studio).

- **Modellwahl nach Hardware:** Der Server misst Arbeitsspeicher, Kerne und Grafikkarte (über `nvidia-smi`, sonst von Hand eintragen) und wählt aus der Modellliste das größte passende Modell. Die Liste mit dem Bedarf je Modell pflegt der Hersteller in der Zentrale (`/api/modelle`, Vorlage `vertrieb/zentrale/modelle.example.json`); ohne Zentrale gelten eingebaute Startwerte. Tagsüber bleiben 8 GB für System und Programm frei, nachts 4 GB.
- **Stufe 1 – Tagmodell:** ein kleines Modell für die Arbeit am Tag: Vorschläge für Rechnungen ohne sichere Zuordnung, KI-Assistent (Büro › KI-Assistent), freie Fragen im „Wie mache ich …?“, Vorschläge der Browser-Erweiterung. Bei Rechnungen gelten zuerst die Regeln (Lieferant, frühere Rechnungen, Einsätze). Die KI fragt die App nur für den Rest, und nur mit den Listen der Objekte und Konten. Was sie nennt, muss in diesen Listen stehen, sonst wird es verworfen. Ein KI-Vorschlag wird nie automatisch übernommen. Bestätigt jemand ihn, lernen die Regeln daraus für den nächsten Beleg dieses Lieferanten.
- **Stufe 2 – Nachtmodell:** Passt ein größeres Modell, prüft es nachts (Vorgabe 01:00–03:15, vor dem Update um 03:30) die Kontierungen des Tages gegen, die bestätigten und die automatisch zugeordneten. Es läuft nur, wenn es in den freien Speicher passt, und nur so viele Rechnungen, wie nach gemessener Geschwindigkeit ins Zeitfenster passen. Der Rest folgt in der nächsten Nacht. Es ändert nichts: Auffälligkeiten mit Begründung und Vorschlag kommen als Hinweis in den Posteingang. Danach wird das Nachtmodell entladen.
- **Nie zwei Modelle gleichzeitig:** Anfragen laufen nacheinander, höchstens 20 warten (je Mitarbeiter höchstens 40 je Minute). Vor einem Wechsel entlädt der Server das andere Modell.
- **Kapazität:** Jede Minute misst der Server Last und freien Speicher. Die Seite zeigt den Mittelwert je Stunde und die gemessene Geschwindigkeit je Modell. Beides geht ohne Inhalte in die nächtliche Meldung an die Zentrale.
- **Modelle laden:** Fehlt ein gewähltes Modell, zeigt die Seite „Jetzt laden“ (lädt mehrere GB über Ollama) oder den Befehl `ollama pull …`.
- **Zu schwacher Server (etwa 8 GB):** Kein lokales Modell passt. Dann bleibt die Cloud-Anbindung: Schlüssel nur in `config.json` unter `"ki": { "key": "…", "model": "…" }`, nie in den Daten der App. Die Anfragen gehen dann an den Anbieter; dafür braucht es einen Vertrag zur Auftragsverarbeitung. Mit „automatisch“ nimmt der Server lokal, wenn ein Modell passt und die Laufzeit erreichbar ist, sonst die Cloud.
- **Lizenz:** Die Lizenz der Zentrale kann die KI auf „Cloud“ oder „aus“ stellen. Ohne Lizenz entscheidet die Einstellung auf der Seite.
- **Dateien:** Einstellungen in `data/ki.json`, Messwerte und letzter Nachtlauf in `data/ki-stand.json`, Modellliste der Zentrale in `data/ki-modelle.json`. Tests: `node tests/ki-test.js` (mit nachgebauter Laufzeit, lädt nichts herunter).

## 20. Fernwartung

Unter `…/fernwartung` (Admin, verlinkt auf „Benutzer und Server“ und „Zentrale und Lizenz“) steht, wie der Hersteller helfen darf. Der Weg geht immer über die Zentrale: Der Server fragt sie alle zwei Minuten (`POST <Zentrale>/api/fernwartung`, angemeldet mit Kundennummer und Schlüssel aus Abschnitt 18). Von außen wird nichts hereingeschoben, eine Bildschirmfernsteuerung gibt es nicht. Welche Stufen gebucht sind, steht in der Lizenz; nicht gebuchte sieht der Admin ausgegraut.

- **Ferndiagnose** (im Grundpreis): Auf Anforderung der Zentrale schickt der Server Version, Rechnerwerte, Konfiguration ohne Passwörter und Schlüssel, Dateigrößen und Zeilen der Protokolle. Vom Server- und Dienstprotokoll gehen nur Zeilen mit einer bekannten Form hinaus (Positivliste in `server/fernwartung.js`, `ZEILEN`). Variable Teile aus den Daten werden darin zu „…“: Betreff, Namen von Bankkonten, Personen, Dateien und Browsern, der Einrichtungscode. Alle anderen Zeilen fallen weg; die Diagnose nennt nur ihre Anzahl. Neue Protokollzeilen im Server brauchen deshalb einen Eintrag in der Liste, sonst fehlen sie in der Diagnose. Vom Update-Protokoll gehen die technischen Zeilen hinaus. Überall werden E-Mail-Adressen, IBAN, Telefonnummern, das letzte Stück von IP-Adressen, Texte in Anführungszeichen, Pfade unter den Datenordnern und Kontonamen in Pfaden unkenntlich gemacht. Kundendaten gehen nicht hinaus. „Was gesendet würde“ zeigt den genauen Inhalt. Ohne „automatisch senden“ wartet die Anforderung, bis der Admin „Diagnose jetzt senden“ wählt.
- **Wartungsbefehle** (Stufe „Wartungsbefehle“): Dienst neu starten, Update jetzt holen, auf die vorige Version zurück, Daten prüfen (wie die Nachtprüfung), Sicherung jetzt. Jeder Befehl ist von der Zentrale mit dem Lizenzschlüssel signiert (geprüft mit `server/lizenz-oeffentlich.pem`), gehört zu genau einer Kundennummer, gilt 24 Stunden und läuft nur einmal. Einstellung je Server: automatisch ausführen, erst nach Freigabe (Hinweis im Posteingang, Admin gibt frei oder lehnt ab) oder aus. Neustart geht nur unter dem Dienst-Wächter des Setups, Update und Rückfall nur mit dem Setup: Der Server legt `protokoll\wartung-auftrag.json` ab, die Aufgabe „Hausverwaltung mit Wissen - Wartung“ führt `Update.ps1 -Auftrag` innerhalb von fünf Minuten aus und schreibt das Ergebnis zurück.
- **Support-Sitzung** (Stufe „Support-Sitzung“): Der Admin gibt sie je Fall frei, mit Dauer (30 Minuten bis 4 Stunden) und Rechten (nur lesen, Mitarbeiter oder Admin). Die Zentrale bekommt einen Link `<Adresse>/support/<Zeichen>`, die sechsstellige PIN sieht nur der Admin und nennt sie am Telefon. Der Support arbeitet als eigener Benutzer „Support Hersteller“ in der normalen Oberfläche; jede Änderung steht im Änderungsprotokoll. Benutzer, Passwörter, Zugang von außen, Zentrale und Fernwartung bleiben für ihn gesperrt. Nach Ablauf, „Sitzung beenden“ oder fünf falschen PINs ist der Benutzer gelöscht und der Link ungültig. Ohne Adresse von außen (Abschnitt 17) erreicht der Support den Server nicht; die Seite sagt das.
- **Fälle:** Jede Hilfe bekommt in der Zentrale einen Fall mit Ursache. Softwarefehler sind kostenlos; Bedienfehler, Hardware oder Netz des Kunden und Kundenwünsche werden nach Aufwand berechnet. Der Admin sieht alle Fälle mit Ursache und Minuten und kann unter „Hilfe anfordern“ selbst einen Fall eröffnen.
- **Dateien und Test:** Stand in `data/fernwartung.json` (Befehle, Sitzungen, Fälle, Diagnosen). Freigaben, Anmeldungen, Befehle und Anfragen stehen im Audit. Test: `node tests/fernwartung-test.js` (startet eine Zentrale auf 127.0.0.1, 45 Prüfungen).

## Befehle

```
node server.js                                           Server starten
node server.js benutzer-anlegen <login> "<Name>" <rolle> Benutzer anlegen (gibt Startpasswort aus)
node server.js passwort-neu <login>                      neues Passwort erzeugen
node server.js benutzer-liste
node server.js pruefen                                   Prüfung einmal ausführen
node server.js sicherung                                 Sicherung und Zweitkopie jetzt schreiben (Abschnitt 28)
node server.js wiederherstellen <Datei> [--ja] [--alles] Sicherung einspielen, nur bei gestopptem Dienst (Abschnitt 28)
node server.js sicherungsschluessel                      Schlüssel für die verschlüsselte Zweitkopie erzeugen
node server.js entschluesseln <Datei.enc> [Ziel]         Datei der Zweitkopie entschlüsseln
node server.js ueberwachung                              Stand der Datensicherung als JSON; Exit-Code 2 bei Warnungen
node server.js dateien-pruefen                           Prüfsummen aller Dateien nachrechnen; Exit-Code 2 bei Befunden (Abschnitt 34)
node server.js postfach                                  Postfach und Kontoauszug-Ordner jetzt abholen
node server.js 2fa-aus <login>                           Zwei-Faktor-Anmeldung eines Benutzers abschalten
node server.js bank                                      alle aktiven Bankzugänge jetzt abrufen
node server.js export [Ziel]                             Datenexport für Prüfer oder Nachfolger: Ordner oder .zip (Abschnitt 27)
```

## Erster Test (lokal oder auf dem Server)

1. `node server.js` starten und `http://127.0.0.1:8080` öffnen. Die Einrichtung durchspielen, dann „Leer starten“ wählen.
2. Ein Objekt und einen Mietvertrag anlegen. In einem zweiten Browserfenster (anderer Benutzer) prüfen, ob die Änderung erscheint.
3. Im Übergabeprotokoll ein Foto und ein kurzes Video hinzufügen und das PDF erzeugen.
4. Fristen › Fristen-Mail: die eigene Adresse eintragen und „Jetzt senden“ klicken.
5. `node server.js pruefen` ausführen. Die Ausgabe soll `"ok": true` zeigen.
6. Die Kalender-Adresse in Outlook oder auf dem Handy abonnieren.

## Tests der Fachlogik

```
node tests/app-test.js
```

lädt die App ohne Browser mit einem festen Testbestand und prüft Nebenkostenabrechnung, Mahnwesen, die Fristen-Automatik (Prüfserien, Rechtsfälle, Anträge, Liquidität, GEG, Erhöhungs-Radar, Skonto, Kündigungskette, Mahnlauf), die lernende Bankzuordnung, Zählerstände aus dem Portal, Abstimmungen, das Änderungsprotokoll mit Papierkorb, Instandhaltungsplan, Liquidität, Suche, Cockpit, Rollenvorlagen und Importziele sowie die rechtlichen Fristen (Eichfristen, Sperrfrist § 577a, Vermieterkündigung mit Widerspruchsfrist, Kautionsabrechnung, Modernisierungskette, Verwalterbestellung, § 28 WEG, neue Prüfserien), die DATEV-Kopfzeile, die Objektübernahme-Kette und den Jahresplaner sowie Ratenzahlung, NK-Hochrechnung, Reaktionszeiten mit Eskalation, den Eigentümerbericht, die Datenqualitäts-Prüfung sowie Farbschemata, Leiste mit Untermenü und den Anruf-Assistenten für Verträge. Ergebnis in `tests/app-test.txt`, Exit-Code 1 bei Fehlern. Vor jeder Änderung an der Fachlogik laufen lassen.

`node tests/erechnung-test.js` prüft den E-Mail-Aufbau mit Anhängen (`server/mime.js`): Textteil, XML- und PDF-Anhang, Dateinamen mit Umlauten, Grenzen (Anzahl, Größe, Base64), keine eingeschleusten Kopfzeilen.

`node tests/zeit-test.js` prüft die Zeiterfassung auf dem Server (Abschnitt 31): Leserecht je Datensatz beim Laden, Einzelabruf und im Live-Strom, Verschmelzen beim Schreiben mit allen Ablehnungen, Gehalt, Microsoft-365-Abwesenheit mit nachgebautem Graph-Dienst, Nachtlauf.

`node tests/modul-test.js` prüft die Bausteine-Schalter auf dem Server (Abschnitt 33): ohne Lizenz alles gebucht, Admin-Schalter sperrt die Routen von Zeiterfassung und Inserieren samt `/mieten` (404 `modul_aus`), der Nachtlauf führt nur eingeschaltete Aufgaben aus, eine signierte Lizenz (eigenes Ed25519-Schlüsselpaar über `lizenzSchluessel`) nimmt der Objektablage die Buchung und der Admin kann sie nicht einschalten, eine manipulierte Lizenz bucht und sperrt nichts.

`node tests/belege-test.js` prüft Löschsperre und Dateiprüfung der Belegdateien (Abschnitt 34): Sperre nur verlängerbar und nur mit Schreibrecht, 423 beim Löschen auch für den Admin, abgelaufene Sperre gibt frei, veränderte und fehlende Datei werden gefunden und in status.json, Überwachung, Änderungsprotokoll und Posteingang gemeldet (einmal je Befund), Befehl `dateien-pruefen` bei laufendem und gestopptem Server.

`node tests/doppelte-namen-test.js` prüft, dass kein Funktionsname doppelt vergeben ist. In `index.html` teilen sich alle eingebetteten Skripte einen Namensraum; heißen zwei Funktionen gleich, gilt ohne Warnung die spätere, und die frühere wird zu totem Code (so zeigte der Menüpunkt „Übergaben“ vom 7.12. bis zum 24.12.2026 die Objektübernahme). Geprüft werden außerdem `wbs-admin.html`, `server/*.js`, `extension/*.js`, `vertrieb/zentrale/*.js` und `tests/*.js`, dazu `var`-Doppelungen und Deklarationen, die hinter einer Zuweisung auf denselben Namen stehen und deshalb wirkungslos sind. Der Test nutzt den TypeScript-Parser aus der VS-Code-Installation (`%LOCALAPPDATA%\Programs\Microsoft VS Code`) oder ein installiertes `typescript`-Paket; fehlt beides, meldet er einen Hinweis und überspringt (Pfad notfalls mit `HV_TS=…\typescript.js` vorgeben). Regel für neue Funktionen: ein eindeutiges Präfix des Bausteins wählen (etwa `va…` für die Lastschrift-Vorankündigung) und diesen Test laufen lassen.

Zwei weitere Werkzeuge für den Rundgang durch die Software: `node tests/testbestand.js` erzeugt `tests/testbestand.json`, einen erfundenen Bestand mit vier Objekten (WEG und Mietobjekt, je einmal 12 und einmal 100 Einheiten) samt Eigentümern, Mietern, Verträgen, zwölf Monaten Sollstellung und Bankumsätzen, Buchungen, Wirtschaftsplänen, Rechnungen, Tickets, Versammlungen, Zählern, Anlagen und Prüfserien; einspielen unter ⚙ Einstellungen › Datensicherung › „Sicherung einspielen“ (ersetzt alle Daten). `node tests/render-test.js` ruft mit diesem Bestand jede Ansicht der Software einmal auf (Bereiche, Unterpunkte, Objekt-Registerkarten, Einstellungen, Cockpit) und meldet Fehler, leere Seiten und Rohwerte; mit `liste` schreibt er `PRUEFLISTE.md`, die Liste aller Unterpunkte zum Abhaken.

**Wohnberechtigung (WBS).** Für Miet-, Sondereigentums- und Garantiemietverwaltung zeigt der Reiter Stammdaten eines Objekts die Karte „Wohnberechtigung (WBS)“: Das Bundesland wird aus Postleitzahl und Ort im Objektnamen erkannt (bei Bedarf von Hand wählbar), je Einheit lassen sich Belegungsbindung, geforderte Stufe und Bindungsende eintragen. Das Regelwerk je Bundesland (Stufen wie „Stufe I bis III“ in Bayern, „Einkommensgruppe A/B“ in Nordrhein-Westfalen, „WBS 100 bis 220“ in Berlin, Einkommensgrenzen für 1 und 2 Personen, je weitere Person und je Kind) steht unter ⚙ Einstellungen › „Wohnberechtigung (WBS) nach Bundesland“ mit Stand und Quelle; es sind Startwerte aus den Bekanntmachungen der Länder, die vor dem Einsatz abgeglichen und dort angepasst werden sollten. Unter Vermarktung › Selbstauskunft prüft die Spalte „Wohnberechtigung“ je Bewerber Schein, Gültigkeit und Stufe gegen die gewünschte Einheit. Das Formular für Bewerbungen über die eigene Website ist in `BEWERBUNGSFORMULAR.md` entworfen.

**Zentrales WBS-Regelwerk.** Die Einkommensgrenzen aller Länder pflegt der Hersteller zentral in der Datei `wbs-regeln.json` (Standardadresse `https://nawinprojekt.github.io/hausverwaltung/wbs-regeln.json`). Jede Installation holt die Datei einmal täglich im Browser der Nutzer ab (unter ⚙ Einstellungen › „Zentrales Regelwerk“ abschaltbar, dort auch „Jetzt abrufen“, eine andere Adresse oder das Laden einer Datei von Hand) und ersetzt damit ihre eingebauten Startwerte, sobald eine höhere Version vorliegt. Ein Land, das in der Installation selbst angepasst wurde, bleibt unverändert, bis dort „Startwerte wiederherstellen“ gewählt wird. Mit eigenem Server fragt die App nur ihn (`/api/wbs-regeln`). Er holt die Datei bei seiner Zentrale (`<Zentrale>/wbs-regeln.json`), ohne Zentrale von der Adresse oben oder aus `config.json` (`wbsQuelle`), höchstens alle 6 Stunden, und hält eine Kopie in `data/wbs-regeln.json`. Ohne Internet gelten die zuletzt geholten oder die eingebauten Werte. Gepflegt wird die Datei auf der Seite `wbs-admin.html` (gleiche Adresse wie die Datei): Stufen je Land bearbeiten, prüfen, herunterladen oder mit einem GitHub-Token des Hauptadmins direkt veröffentlichen.

**Bewerbungsseite für die eigene Website.** Unter `https://IHRE-ADRESSE/mieten` zeigt der Server ohne Anmeldung alle Mietinserate, deren Exposé bei „Eigene Website“ auf „online“ steht (Makler › Exposé › Portale), mit den Formularen „Besichtigung anfragen“ und „Diese Wohnung möchte ich mieten“ nach der Orientierungshilfe der Datenschutzkonferenz (Version 2.0). Diese Adresse auf der eigenen Website verlinken; die Seite erneuert sich alle fünf Minuten oder sofort nach einer Änderung. Eingänge erscheinen unter Vermarktung › Anfragen (Anmietwünsche auch in der Selbstauskunft), das Team bekommt eine Push-Nachricht, der Bewerber sofort eine Bestätigungsmail, sobald E-Mail eingerichtet ist (Abschnitt 3). Hochgeladene Wohnberechtigungsscheine (PDF oder Foto, bis 10 MB) liegen im Datenordner unter `files/` und sind nur angemeldeten Nutzern zugänglich; Dateien ohne Bewerbung löscht die nächtliche Prüfung nach zwei Tagen. Schutz vor Missbrauch: verstecktes Feld, Mindestzeit beim Ausfüllen, je Adresse am Tag höchstens 10 Bewerbungen und 5 Uploads. Je Inserat lässt sich im Exposé eine „Betragsgrenze Haushaltsnetto“ eintragen (Vorschlag: etwa das Dreifache der Warmmiete), mit der die freiwillig gewählte Einkommensspanne verglichen wird; der Haken „Tierhaltung zustimmungspflichtig“ im Objekt blendet die Haustierfrage ein. Nach der Vergabe einer Wohnung unter Vermarktung › Anfragen „Vergabe abschließen“ wählen: Die Daten der übrigen Bewerber werden gelöscht, es bleibt ein Vermerk ohne Namen. Ohne Server erzeugt Makler › Portale › „Seite als Datei herunterladen“ dieselbe Seite als Datei, deren Formulare per E-Mail an die Firmenadresse gehen.

Die Fristen der rechtlichen Automatiken (Eichfristen je Zählerart, Sperrfrist nach Umwandlung, Frist der Kautionsabrechnung, Höchstdauer der Verwalterbestellung) stehen in der App unter ⚙ Einstellungen › „Gesetzliche Fristen“ und lassen sich ohne Programmänderung anpassen.

## Technik in Kürze

- `server.js`: HTTP-Server, Anmeldung (Passwörter mit scrypt), Rollen, Datenhaltung als JSON-Dateien mit Transaktionsjournal (`data/journal`, Abschnitt 24), Live-Änderungen per Server-Sent Events, Dateiablage mit Range-Anfragen (Videos lassen sich spulen), SMTP- und Microsoft-Graph-Versand, ICS-Feed, Zeitplan, Portal-Schnittstelle (Meldungen, Zählerstände, Stimmen), Web Push, VPI-Abruf, fortlaufende Rechnungsnummern (`nummern.json`)
- `protokoll.js`: Änderungsprotokoll mit Hash-Kette, Ausgangsstand, Prüfung der Dokumentdateien und Anker der Zentrale
- `export.js`: Datenexport als Ordner- und Dateistruktur (CSV, JSON, Texte, Dateien, Inhaltsverzeichnis mit Prüfsummen), ZIP als Strom ohne Zwischenspeicher (Abschnitt 27)
- `sicherung.js`: verschlüsselte Zweitkopie (AES-256-GCM als Strom, Schlüssel per scrypt aus `"backupKey"`), Lesen von Sicherungsdateien und Dateien der Zweitkopie für die Wiederherstellung, Überwachung (Sicherungsalter, Zweitkopie, freier Platz, Nachtprüfung, Protokoll, Journal) (Abschnitt 28)
- `pwa.js`: Manifest, Service Worker und Symbol für die App-Installation; Web Push nach RFC 8291/8292 ohne fremde Pakete
- `core.js`: Datenspeicher, Kalender-Feed, Portal-Daten und der Kopflos-Betrieb. Für die nächtliche Prüfung führt der Server die App selbst ohne Bildschirm aus. So gelten dieselben Regeln wie im Browser, und die Prüflogik muss nicht doppelt gepflegt werden.
- Die nächtliche Prüfung stellt außerdem die Tagesmail je Person zusammen (Reiter „Fristen“: gelbe und rote Fristen der eigenen Objekte, eigene Tickets der nächsten 7 Tage) und versendet sie über den eingerichteten Mailweg (`mail` in config.json). Ohne Mailweg wartet sie und wird nicht als gesendet vermerkt.
- Die App erkennt den Server automatisch und speichert dann dort statt im Browser.
