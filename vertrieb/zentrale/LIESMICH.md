# Zentrale des Herstellers

Die Zentrale läuft auf einem kleinen Mietserver des Herstellers (in der Testphase reicht ein Gerät im eigenen Netz). Sie besteht aus zwei Programmen ohne Fremdpakete (Node.js 20 oder neuer):

- **`zentrale.js`:** Nimmt Prüfberichte und die nächtlichen Technik-Meldungen der Kundenserver an. Sie gibt signierte Lizenzen aus und stellt Updates und die Modellliste bereit. Auf einer Verwaltungsseite pflegst du Kunden, Lizenzen, Tunnel und Sperren und siehst, wo es klemmt.
- **`relay.js`:** Tunnel für Verwaltungen ohne eigene Adresse. Er reicht verschlüsselte Verbindungen nur durch und kann sie nicht lesen. Dazu leitet er die eigenen Namen der Zentrale an `zentrale.js` weiter, damit beide Programme die Ports 443 und 80 teilen.

**Keine Kundendaten in der Zentrale.** Kundenserver melden nur Technikwerte. Der Admin der Verwaltung sieht unter „Zentrale und Lizenz“ genau, was gesendet wird. Prüfberichte enthalten Rechnerdaten und auf Wunsch Firmenname und Ansprechpartner. Das Relay sieht nur Servernamen, Adressen und Datenmengen. Für den Tunnel gehört trotzdem ein Vertrag zur Auftragsverarbeitung dazu.

## Einrichten auf einem Linux-Server (z. B. Hetzner CX22)

**Namen beim Domain-Anbieter**, Beispiel mit der Domain `hv-zentrale.de`:

| Eintrag | Ziel | Wofür |
|---|---|---|
| `zentrale.hv-zentrale.de` (A) | Adresse des Servers | Zentrale und Steuerport des Relays |
| `*.kunden.hv-zentrale.de` (A) | Adresse des Servers | Tunnel-Adressen der Kunden, z. B. `musterverwaltung.kunden.hv-zentrale.de` |

**Dateien** in `/opt/hv-zentrale`: `zentrale.js`, `relay.js`, dazu `zugang.js` aus `server/` (damit holt sich die Zentrale ihr Zertifikat selbst bei Let's Encrypt).

`zentrale.json`: Die Zentrale lauscht nur lokal, nach außen spricht das Relay.

```json
{ "domain": "zentrale.hv-zentrale.de", "mail": "technik@hv-zentrale.de",
  "httpsPort": 8443, "aussenPort": 443, "httpPort": 8080, "bind": "127.0.0.1",
  "verwaltungPort": 7080, "verwaltungBind": "127.0.0.1",
  "tunnelDomain": "kunden.hv-zentrale.de", "relayAdresse": "zentrale.hv-zentrale.de:7443" }
```

`relay.json`: Die eigenen Namen gehen an die Zentrale. Der Steuerport nutzt das Zertifikat der Zentrale, das das Relay nach jeder Erneuerung selbst nachlädt.

```json
{ "steuerPort": 7443, "httpsPort": 443, "httpPort": 80, "bind": "0.0.0.0",
  "tlsKey": "daten/zugang/schluessel.pem", "tlsCert": "daten/zugang/zertifikat.pem",
  "lokal": { "zentrale.hv-zentrale.de": { "https": 8443, "http": 8080 } },
  "kunden": [] }
```

**Einmalig:**

```sh
node zentrale.js schluessel             # Lizenz-Schlüsselpaar (Ed25519)
node zentrale.js verwaltung-schluessel  # Anmeldeschlüssel für die Verwaltungsseite, einmal angezeigt
```

`lizenz-privat.pem` bleibt auf dem Server und gehört in die Sicherung. Ein neuer Schlüssel macht alle ausgegebenen Lizenzen ungültig. `lizenz-oeffentlich.pem` kommt als `server/lizenz-oeffentlich.pem` in den Quellstand und damit ins nächste Release. Erst dann prüfen die Kundenserver die Signatur. Ohne diese Datei zeigen sie „Signatur nicht prüfbar“.

**Als Dienste (systemd),** je eine Einheit für Zentrale und Relay:

```ini
[Unit]
Description=Hausverwaltung Zentrale
After=network-online.target
[Service]
WorkingDirectory=/opt/hv-zentrale
ExecStart=/usr/bin/node /opt/hv-zentrale/zentrale.js
Restart=always
User=hvzentrale
[Install]
WantedBy=multi-user.target
```

Für das Relay `ExecStart=/usr/bin/node /opt/hv-zentrale/relay.js` und zusätzlich `AmbientCapabilities=CAP_NET_BIND_SERVICE` (Ports unter 1024). Beide Dienste laufen unter demselben Benutzer, damit das Relay das Zertifikat lesen darf. Firewall: 80, 443 und 7443 eingehend öffnen, 7080 nicht.

Das Relay startet sofort. Seinen Steuerport öffnet es erst, wenn das Zertifikat da ist: Die Zentrale holt es rund 20 Sekunden nach ihrem Start über Port 80 des Relays.

**Testphase ohne Mietserver:** Nur `zentrale.js` mit `"httpsPort": 443, "httpPort": 80, "bind": "0.0.0.0"` und Portfreigabe im Router. Für einen reinen Test im eigenen Netz geht es auch ohne `domain`: Dann gibt es nur http auf `httpPort`, und die Kundenserver nehmen http nur für Adressen im eigenen Netz an.

## Verwaltungsseite

Sie lauscht nur auf dem Server selbst. Vom eigenen Rechner aus:

```sh
ssh -L 7080:127.0.0.1:7080 benutzer@zentrale.hv-zentrale.de
```

Danach `http://localhost:7080` öffnen und mit dem Anmeldeschlüssel anmelden. Die Sitzung gilt 12 Stunden. Nach zehn Fehlversuchen in 15 Minuten ist die Anmeldung gesperrt.

- **Kunden** mit Ampel. Rote Fälle stehen oben: keine Meldung seit 36 Stunden, keine oder alte Sicherung, Update fehlgeschlagen oder zurückgenommen, Zertifikat unter 14 Tagen, Platte fast voll, Lizenz abgelaufen. Gelb sind: Nachtprüfung mit Fehler, Tunnel getrennt, veraltete Version, Lizenz läuft in 30 Tagen ab.
- **Kunde öffnen:** gebuchte Stufen (Tunnel, Wartungsbefehle, Support-Sitzung), gebuchte Bausteine (Fristenübersicht, Versammlungsprotokoll, Inserieren, Objektablage, Zeiterfassung – Obergrenze, der Admin der Verwaltung kann darunter abschalten), KI (automatisch, Cloud, aus), Update-Kanal, Laufzeit der Lizenz. Dazu eine Nachricht an die Verwaltung, die beim Admin erscheint, und eine interne Notiz. Außerdem: Kunde sperren, neuer Schlüssel, Tunnel einrichten (legt den Eintrag in `relay.json` an und zeigt den Tunnel-Schlüssel einmal), die letzten 20 Meldungen.
- **Fernwartung:** offene Support-Sitzungen mit Link, offene Fälle und die Abrechnung je Kunde und Monat (erledigte Fälle mit kostenpflichtiger Ursache, Minuten). Im Kunden: „Diagnose anfordern“ und die gesendeten Diagnosen, Wartungsbefehl senden (nur mit gebuchter Stufe; Stand und Ergebnis erscheinen nach der nächsten Abfrage des Servers), Support-Sitzungen, Fälle anlegen und bearbeiten (Ursache, Minuten, Antwort an den Kunden; ohne Ursache kein Abschluss).
- **Prüfberichte** mit Einstufung, „Ansehen“ (alle Prüfpunkte) und „Als Kunde“ (übernimmt Name und Kontakt in „Neuer Kunde“).

## Ablauf für eine neue Verwaltung

1. **Prüfdatei:** In den Ordner der Prüfdatei kommt eine `zentrale.txt` mit der Adresse, z. B. `https://zentrale.hv-zentrale.de`. Die Verwaltung startet die Prüfung und klickt auf Senden. Der Bericht erscheint unter „Prüfberichte“.
2. **Kunde anlegen** („Als Kunde“ oder „Neuer Kunde“). Kundennummer und Schlüssel werden einmal angezeigt. Gespeichert wird nur der Hash des Schlüssels.
3. **Setup** beim Kunden mit `Setup.cmd -Zentrale https://zentrale.hv-zentrale.de`. Die Update-Adresse bleibt der Update-Server der Software-Reihe (seit 02.01.2027, siehe `vertrieb/setup/LIESMICH.md`); soll die Zentrale die Updates liefern, zusätzlich `-Quelle https://zentrale.hv-zentrale.de/updates` angeben.
4. Der Admin der Verwaltung trägt unter **Benutzer und Server › Zentrale und Lizenz** Kundennummer und Schlüssel ein und klickt auf „Jetzt melden“. Die Lizenz kommt zurück. Ab dann meldet der Server jede Nacht zwischen 4 und 6 Uhr (fester Versatz je Kunde) und nach einer verpassten Nacht im Lauf des Tages.
5. **Updates:** Standardweg ist seit 02.01.2027 der Update-Server der Software-Reihe (`vertrieb/setup/Hochladen.ps1`). Die Zentrale bleibt als zweiter Weg: Was `Release.ps1` erzeugt (`hausverwaltung-<Version>.zip`, `hausverwaltung-<Version>.json`, `stabil.json`, `test.json`), kommt in den Ordner `releases` neben `zentrale.js` und ist unter `/updates/<Datei>` erreichbar. Welchen Kanal ein Kunde bekommt, steht in seiner Lizenz; `Update.ps1` liest ihn aus, egal woher die Updates kommen.
6. **Tunnel** nur bei Bedarf: In der Verwaltungsseite „Tunnel einrichten“ wählen und Adresse, Relay und Tunnel-Schlüssel an die Verwaltung geben. Sie trägt das unter „Zugang von außen › Tunnel“ ein.
7. **KI-Modelle:** Die Liste der Modelle mit Hardware-Bedarf (Arbeitsspeicher, Grafikspeicher, Kerne, Rolle tag/nacht/beide) liegt als `daten/modelle.json` in der Zentrale, Vorlage `modelle.example.json`. Die Kundenserver holen sie unter `/api/modelle` und wählen danach Tag- und Nachtmodell. Ein neues Modell trägt man hier ein, ohne Update. Über die Lizenz (`ki`: auto, cloud, aus) lässt sich die KI je Kunde steuern.
8. **WBS-Regelwerk:** Die Kundenserver holen die Einkommensgrenzen unter `/wbs-regeln.json`. Die Zentrale lädt die Datei höchstens alle 6 Stunden von `wbsQuelle` in `zentrale.json` nach (Vorgabe: die Adresse, auf die `wbs-admin.html` veröffentlicht) und hält sie in `daten/wbs-regeln.json`. Mit `"wbsQuelle": ""` gilt nur die dort hinterlegte Datei.

## Lizenz

Die Lizenz ist JSON (Kundennummer, Name, gebuchte Stufen, gebuchte Bausteine, KI, Kanal, gültig bis, ausgestellt), mit Ed25519 signiert. Sie kommt mit jeder Meldung neu. Der Kundenserver prüft Signatur, Kundennummer und Ablauf. Eine manipulierte oder fremde Lizenz gilt als ungültig und bucht nichts. **Eine Lizenz sperrt nie den Zugriff auf die eigenen Daten.** Ist sie abgelaufen, läuft alles weiter, nur gebuchte Zusatzstufen ruhen. Nicht gebuchte Stufen sieht der Admin ausgegraut.

## Fernwartung

Der Kundenserver fragt alle zwei Minuten `POST /api/fernwartung` (gleiche Anmeldung wie die Meldung). Er schickt Ergebnisse von Befehlen, den Stand seiner Support-Sitzungen (mit Link, solange offen), eine Diagnose und Hilfe-Anfragen des Admins. Zurück bekommt er neue Befehle (signiert mit `lizenz-privat.pem`, 24 Stunden gültig, einmalig), den Wunsch nach einer Diagnose und seine Fälle. Die Zentrale kann nichts ausführen, was der Kunde nicht gebucht und freigegeben hat; ein gesperrter Kunde wird abgewiesen.

| Ursache | Abrechnung |
|---|---|
| Softwarefehler | kostenlos |
| Bedienfehler | nach Aufwand |
| Hardware oder Netz des Kunden | nach Aufwand |
| Kundenwunsch | nach Aufwand |

Dateien: `daten/faelle.json` (Fälle F1001 …), `daten/diagnosen/` (eine Datei je Diagnose), Befehle und Sitzungen im Kunden (`daten/kunden.json`).

## Was ein Kundenserver meldet

Kundennummer, Paketversion, Rechner (Betriebssystem, Prozessor, Kerne, Arbeitsspeicher, Plattenplatz des Datenordners, Laufzeit), KI (Quelle lokal/Cloud/aus, Tag- und Nachtmodell, Hardwareklasse, freie Rechenzeit tagsüber, Token je Sekunde je Modell, letzter Nachtlauf mit Zahl der Prüfungen und Funde, ohne Inhalte), Name der letzten Sicherung und ob es eine Zweitkopie gibt, Ergebnis der Nachtprüfung, Ergebnis des letzten Updates, Zugang von außen (Betriebsart, Resttage des Zertifikats, Tunnelzustand), Zahl der Mitarbeiter- und Portalzugänge, Zahl der Datensätze, welche Dienste eingerichtet sind (Mail, Postfach, KI).

**Änderungsprotokoll:** Mit jeder Meldung kommen Nummer und Hash des letzten Protokolleintrags (keine Inhalte) und das Ergebnis der Prüfung auf dem Server. Die Zentrale merkt sich die letzten 60 Stände als Anker beim Kunden und gibt den neuesten zurück. Meldet der Server später einen anderen Hash an einer bestätigten Stelle, ein kürzeres Protokoll oder keinen Anker mehr, steht beim Kunden eine rote Warnung „Änderungsprotokoll verändert“. Sie bleibt, bis sie in der Kundenansicht mit „Geklärt, quittieren“ bestätigt wird (quittierte Fälle bleiben in `kunden.json` unter `protokollGeklaert`). Typische harmlose Ursache: Die Verwaltung hat eine alte Sicherung des Datenordners zurückkopiert.

## Befehle

```sh
node zentrale.js                                # starten
node zentrale.js schluessel [--neu]             # Lizenz-Schlüsselpaar
node zentrale.js verwaltung-schluessel          # Anmeldeschlüssel der Verwaltungsseite (neu, der alte verfällt)
node zentrale.js kunde-anlegen <kurz> <Name …>  # wie „Neuer Kunde“
node zentrale.js kunden                         # Liste
node zentrale.js baustein <kurz|Nr> <fristen|protokoll|inserate|ablage|zeit> an|aus   # Baustein in der Lizenz
node relay.js kunde-anlegen <name> <host …>     # Tunnel ohne Zentrale anlegen
node relay.js kunden | kunde-sperren <name>
```

## So läuft eine Tunnel-Verbindung

1. Der Server der Verwaltung öffnet eine TLS-Verbindung zum Steuerport und meldet sich mit `HV-TUNNEL 1 <Schlüssel>` an. Das Relay antwortet `OK <Name>`. Beide Seiten senden alle 30 Sekunden ein Lebenszeichen. Bei Abbruch verbindet sich der Server mit wachsender Pause neu.
2. Ein Besucher öffnet `https://<Name>`. Das Relay liest aus der ersten TLS-Nachricht nur den Servernamen und meldet dem Server `NEU <id> <Adresse> https`. Für die Namen unter `lokal` geht die Verbindung stattdessen an den Dienst auf diesem Rechner.
3. Der Server öffnet eine zweite Verbindung `HV-DATEN <id>`. Das Relay reicht ab dann die Bytes in beide Richtungen durch.
4. Port 80 läuft genauso, gesteuert über die Host-Zeile. Er dient nur der Prüfung durch Let's Encrypt und der Umleitung auf https.

Auf dem Server der Verwaltung gelten alle Verbindungen über den Tunnel als „von außen“. Dafür ist die zweite Anmeldestufe Pflicht, unabhängig von der Adresse, die das Relay meldet. Ein laufendes Relay liest Änderungen an `relay.json` selbst nach. Gesperrte Kunden werden getrennt.
