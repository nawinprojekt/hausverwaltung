# Prüfliste: jede Funktion einmal durchgehen

Erzeugt aus der Navigation der Software (tests/render-test.js liste). Status: ☐ offen · ☑ geprüft · ✎ Verbesserung notiert. Anmerkungen in die letzte Spalte.

**Durchgegangen am 17.12.2026** auf dem Testserver im Browser (Sichtprüfung aller Ansichten, Abläufe 1–11 mit Testdaten durchgespielt). Ergebnis: alle Zeilen geprüft; 18 Fehler in `index.html` behoben (in den Anmerkungen mit „behoben“ markiert, Zusammenfassung in AUSBAUPLAN.md, Nachtrag „Prüfliste durchgegangen“), 8 Verbesserungen notiert (✎). Tests danach: app-test 193 bestanden, render-test 231 Ansichten ohne Fehler.

**Vor der Auslieferung (Auftrag vom 22.12.2026, noch offen):** Fristen (§ 556 BGB, § 24 und § 28 WEG, interne Ziele), Arbeitszeit (ArbZG, Pausen, Ruhezeit, Nachweis), Tonaufnahme und Mitschrift (DSGVO, § 201 StGB), Mitarbeiterdaten (Krankmeldung, Leserechte, Gehalt) und Bonus rechtlich prüfen lassen, bevor eine Verwaltung damit arbeitet. Dieser Hinweis wird vor der Auslieferung wiederholt.

| Status | Bereich | Teil | Unterpunkt | Anmerkung |
|---|---|---|---|---|
| ☑ | Verträge | Verträge | Anruf-Assistent | Ablauf 2: Vertragsentwurf und Neuvermietung aus dem Assistenten geprüft |
| ☑ | Verträge | Verträge | Entwürfe |  |
| ☑ | Verträge | Verträge | Mietverträge |  |
| ☑ | Verträge | Verträge | Enden bald |  |
| ☑ | Tickets | Tickets | Heute |  |
| ☑ | Tickets | Tickets | Kalender |  |
| ☑ | Tickets | Tickets | Liste |  |
| ☑ | Tickets | Tickets | Aufträge |  |
| ☑ | Tickets | Tickets | Fristen-Automatik |  |
| ☑ | Tickets | Tickets | Schäden | 4 doppelte Zeilen stammen aus den Testdaten, nicht aus dem Programm |
| ☑ | Tickets | Tickets | Wiederkehrend |  |
| ☑ | Tickets | Tickets | Reaktionszeiten |  |
| ☑ | Objekte | Objekte | – |  |
| ☑ | Objekte | Eigentümerversammlungen | Planung |  |
| ☑ | Objekte | Eigentümerversammlungen | Tagesordnung |  |
| ☑ | Objekte | Eigentümerversammlungen | Beschluss-Sammlung |  |
| ☑ | Objekte | Eigentümerversammlungen | Protokoll |  |
| ☑ | Objekte | Eigentümerversammlungen | Abstimmungen | MEA-Summe erschien mit Gleitkomma-Rest (1000.0000000000001) – behoben, Ergebnis wird gerundet |
| ☑ | Objekte | Eigentümerversammlungen | Eigentümerwechsel |  |
| ☑ | Vermietung | Vermarktung | Neuvermietung |  |
| ☑ | Vermietung | Vermarktung | Inserate |  |
| ☑ | Vermietung | Vermarktung | Anfragen |  |
| ☑ | Vermietung | Vermarktung | Besichtigungen |  |
| ☑ | Vermietung | Vermarktung | Exposé | Neu am 22.12.2026: Fotos, Grundrisse und Dokumente am Exposé (mit Server auf dem Server, sonst im Gerätespeicher), Titelbild, Bildtitel, Exposé als PDF mit Logo, OpenImmo-Zip mit Bildern; Fachtest (App-Test 23) und Browser auf lokalem Testserver: zwei PNG hochgeladen, Grundriss automatisch erkannt, Zip mit beiden Bildern, PDF-Seite mit Titelbild und Grundriss |
| ☑ | Vermietung | Vermarktung | Portale |  |
| ☑ | Vermietung | Vermarktung | Selbstauskunft |  |
| ☑ | Vermietung | Vermarktung | Mietverträge *(Mietverhältnis)* |  |
| ☑ | Vermietung | Vermarktung | Kündigungen | Ablauf 7 geprüft |
| ☑ | Vermietung | Vermarktung | Mieterwechsel | Neu am 17.12.2026: Stand je Einheit (vermietet, gekündigt, Leerstand, Neuvermietung), Journal je Wohnung mit eigenen Notizen und Textausgabe, Häkchen „ehemalige Mieter anzeigen“ (gilt auch für Objekt › Mieter und das Mietverträge-Archiv); App-Test Abschnitt 20, Render-Test, im Browser geprüft |
| ☑ | Vermietung | Vermarktung | Portale: Überall veröffentlichen / deaktivieren | Neu am 17.12.2026: Server-Anbindung mit Testmodus (ImmoScout24, Immowelt, Kleinanzeigen) und eigene Website; Status und Ablehnung je Portal am Exposé; Admin-Seite /portale; App-Test Abschnitt 21, Render-Test; Live-Wege ohne Portalvertrag ungeprüft |
| ☑ | Firma | Auswertung / Zeiterfassung | Kennzahlen, Überstunden, Zeit je Ticket | Neu am 18.12.2026: Umsatz je Stunde aus Grundhonorar + Sonderhonoraren ÷ Stunden, Bonusbudget mit Regel und Schreiben, Überstundenkonto (Vortrag, Monate, Auszahlung), Minuten je Ticket; nur Admin bzw. eigenes Konto; App-Test Abschnitt 22, Render-Test |
| ☑ | Einstellungen | Datenübernahme | Stichtag, Eröffnungssalden, Import-Vorlagen, Übernahme-Status | Neu am 18.12.2026: Salden je Einheit als Saldovortrag (Mahnwesen, Vermögensbericht), Bank als Kontostand, Rücklage im Vermögensbericht; Spaltenzuordnung je Altprogramm merken/ausgeben/einlesen; Status je Objekt; App-Test Abschnitt 23, Render-Test, Browser |
| ☑ | Büro | GoBD | Festschreibung, Storno, Prüfsumme, Verfahrensdokumentation | Neu am 18.12.2026: Sperre je Objekt bis Stichtag für Buchungen/Rechnungen/Sollstellungen/Bank, Gegenbuchung statt Löschen, SHA-256-Nachweis, DATEV-Kennzeichen 1 schreibt fest, Verfahrensdoku als gespeicherte Fassung; nur Admin; App-Test Abschnitt 24, Render-Test, Browser |
| ☑ | ETV / Portal | Hybride und virtuelle Versammlung | Beschlussgrundlage, Online-Teilnahme, Online-Abstimmung, Niederschrift | Neu am 18.12.2026: Prüfung nach § 23 Abs. 1/1a und § 48 Abs. 6 WEG, Link in der Einladung, Teilnahme-Rückmeldung und Stimmen aus dem Portal, Anwesenheitsart „online“, Übernahme der Online-Stimmen in den Beschluss; App-Test Abschnitt 25, Render-Test, Browser-Durchlauf mit Portalkonto |
| ☑ | Server | Zweite Stufe von außen | innen/außen, App-Code, E-Mail-Code, Sitzungsbindung | Neu am 18.12.2026: `totpAussen` und `innenNetze` in config.json, Pflicht für alle Mitarbeiter von außen, Büro-Sitzung von außen erzwingt Neuanmeldung, Portal ausgenommen; curl-Durchlauf am lokalen Testserver, Netzprüfung mit 18 Adressen |
| ☐ | Server | Leserechte je Bereich | Mitarbeiter ohne „Vermietung“: keine Selbstauskünfte und Anfragen; Recht erteilen → Browser lädt nach | Neu am 22.12.2026: auf dem lokalen Testserver im Browser geprüft (Konto ohne Recht sieht 0 Selbstauskünfte, nach dem Erteilen 4 ohne Neuladen von Hand); auf dem Windows-Testserver noch offen |
| ☑ | Server | Änderungsprotokoll mit Hash-Kette | „Benutzer und Server“: Kette, Befunde; Zentrale: Anker, Warnung, Quittieren | Neu am 21.12.2026: auf dem lokalen Testserver Altbestand (715 Einträge, 101 Dokumente) übernommen, geänderte Dokumentdatei als Befund mit Posteingangs-Hinweis und Warnung in der Zentrale, gelöschte `anker.json` in der Zentrale rot, Quittieren im Browser |
| ☑ | Vermarktung / Server | Browser-Erweiterung | Einfüllen, Zuordnung mit Versionen, Einrichten, Rückmeldung | Neu am 18.12.2026: Ordner extension (Chrome/Edge), Server-Routen /api/ext mit Erweiterungsschlüssel, KI-Vorschlag bei ki.key; Feldlogik-Einzeltest, curl-Durchlauf, App-Test Abschnitt 26. Echte Portalformulare erst beim ersten Einsatz zuordnen |
| ☑ | Vertrieb | Prüfdatei | Rechner, Netz, Internet prüfen; Einstufung Server/Zugang/KI; Bericht HTML+JSON | Neu am 18.12.2026: vertrieb/pruefung (PowerShell, Doppelklick, keine Installation). Auf Windows 11 hinter FRITZ!Box geprüft. Offen: Code-Signatur, Senden an die Zentrale |
| ☑ | Vertrieb | Setup, Dienst, Update | Windows-Dienst mit Wächter, Firewall, Dauerbetrieb, signiertes Pull-Update mit Sicherung und Rücknahme, Release-Skript | Neu am 18.12.2026: vertrieb/setup. Geprüft ohne Adminrechte (Dateimodus, Wächter im Fenster, Update 1→2, Rücknahme bei kaputtem Paket, Zurück, manipuliertes Manifest). 02.01.2027: Update-Adresse ist der Update-Server der Software-Reihe, Hochladen mit `Hochladen.ps1` (tests/hochladen-test.js). Probelauf 02.01.2027 bestanden: unsignierte Freigabe im Kanal test auf den iMac geladen und mit Update.ps1 -Pruefen von dort geholt (IPv6, SHA-256 gleich). Offen: Lauf als echter Dienst auf einem Admin-Rechner, erste signierte Freigabe |
| ☑ | Vertrieb / Server | Zugang von außen | Direkt mit Portfreigabe oder Tunnel über Relay, Zertifikat von Let's Encrypt, DynDNS, Admin-Seite /zugang | Neu am 19.12.2026: server/zugang.js, vertrieb/zentrale/relay.js. Lokal geprüft mit Test-CA (direkt und Tunnel), Let's-Encrypt-Testdienst nimmt Konto und Bestellung an. Offen: Ausstellung mit echter Domain, Relay auf der Zentrale |
| ☑ | Vertrieb / Server | Zentrale | Prüfberichte, nächtliche Meldung, signierte Lizenz, Updates, Verwaltungsseite mit Ampel, Tunnel anlegen | Neu am 19.12.2026: vertrieb/zentrale/zentrale.js, server/meldung.js, Seite /zentrale. Lokal mit Relay und Test-CA geprüft. Offen: Mietserver mit Domain, Lizenzschlüssel einchecken |
| ☑ | Vertrieb / App | Assistent im Programm | Taste ? oder Knopf ?: „Wie mache ich …?“, Schritt für Schritt mit Ring und Pfeil, Erklärungen beim Zeigen, Rundgang beim ersten Start | Neu am 19.12.2026: index.html (ASSISTENT), 41 Anleitungen und ein Weg je Unterpunkt. Am 21.12.2026 behoben: Kopfzeile am Handy passt bis 320 px, Assistent-Knopf ? auch dort |
| ☐ | Vertrieb / Server | KI-Stufen | …/ki: Hardware, Tag- und Nachtmodell, Laufzeit, Nachtprüfung, Test; Rechnungen › „KI fragen“ | Neu am 19.12.2026: server/ki.js, nur mit nachgebauter Laufzeit geprüft. Offen: echter Lauf mit Ollama auf einem Server |
| ☐ | Vertrieb / Server | Fernwartung | …/fernwartung: Ferndiagnose, Wartungsbefehle, Support-Sitzung mit PIN, Fälle; Zentrale › Kunde › Fernwartung | Neu am 19.12.2026: server/fernwartung.js, lokal mit Zentrale geprüft. Offen: Lizenzschlüssel einchecken, echter Lauf mit Dienst und Wartungsaufgabe |
| ☑ | Vermietung | Vermarktung | Mieterhöhungen |  |
| ☑ | Vermietung | Vermarktung | Kautionen | Testdaten ohne Kautionskonto („Anlage nicht dokumentiert“); Prüfung „über 3 Kaltmieten“ schlug bei genau drei Kaltmieten an (Rundung) – behoben |
| ☑ | Vermietung | Vermarktung | Übergaben | Ursache gefunden 24.12.2026: Die Objektübernahme vom 7.12. trug denselben Funktionsnamen wie die Übergabeliste und verdrängte sie. Behoben durch Umbenennung; die Liste mit „Checkliste“ und „Protokoll“ ist zurück. Wächter: tests/doppelte-namen-test.js |
| ☑ | Vermietung | Vermarktung | Maklerverträge *(Makler)* |  |
| ☑ | Vermietung | Vermarktung | Provisionen | Rechnung mit fortlaufender Nummer, Automatik, Versand-Ticket, Bezahlt | Neu am 22.12.2026: E-Rechnung wie das Honorar; geprüft im Fachtest (3 % von 450.000 €) und im Browser (lokal): Rechnung RE-2026-0001, Vorschlag aus dem Kontoauszug übernommen, Storno RE-2026-0002 |
| ☑ | Vermietung | Vermarktung | Vermarktungsobjekt ohne Verwaltung (Exposé › Akte) | Auftraggeber, Stand, Maklervertrag und Provision anlegen, Objektauswahl in den Listen, Übernahme in die Verwaltung | Neu am 22.12.2026: Fachtest und Browser (lokal): Akte, Auftraggeber, Provision anlegen |
| ☑ | Vermietung | Vermarktung | GwG |  |
| ✎ | Vermietung | Vermarktung | Mietminderung | Auswahl des Mietvertrags zeigt rohe IDs statt Mieter · Einheit |
| ☑ | Vermietung | Vermarktung | Indexmieterhöhung |  |
| ✎ | Vermietung | Vermarktung | Staffelmiete | Staffeln werden als JSON-Text abgefragt – besser Zeilen mit Datum und Betrag |
| ☑ | Vermietung | Vermarktung | Mietspiegelabgleich |  |
| ☑ | Vermietung | Vermarktung | Modernisierung |  |
| ☑ | Vermietung | Vermarktung | Mietpreisbremse |  |
| ☑ | Vermietung | Vermarktung | Zeitmietvertrag |  |
| ☑ | Vermietung | Vermarktung | Schönheitsrep. |  |
| ☑ | Vermietung | Vermarktung | Eigenbedarf |  |
| ☑ | Vermietung | Vermarktung | Untervermietung |  |
| ☑ | Vermietung | Vermarktung | Sonderkündigung |  |
| ☑ | Vermietung | Vermarktung | Härtefall |  |
| ☑ | Vermietung | Vermarktung | Erhöhungs-Radar |  |
| ☑ | Vermietung | Vermarktung | Absicherung |  |
| ☑ | Vermietung | Vermarktung | Anträge |  |
| ☑ | Vermietung | Vermarktung | Vermieterkündigung |  |
| ☑ | Finanzen | Mieten & Bank | Übersicht |  |
| ☑ | Finanzen | Mieten & Bank | Sollstellung |  |
| ☑ | Finanzen | Mieten & Bank | Lastschriften |  |
| ☑ | Finanzen | Mieten & Bank | Überweisungen |  |
| ☑ | Finanzen | Mieten & Bank | Kontoauszug | CSV eingelesen, Zuordnung zu Rechnung, Zahllauf und offenem Soll geprüft |
| ☑ | Finanzen | Mieten & Bank | Mahnwesen |  |
| ☑ | Finanzen | Mieten & Bank | Ratenzahlung |  |
| ☑ | Finanzen | Mieten & Bank | Mandate |  |
| ☑ | Finanzen | Mieten & Bank | Verzugszinsen |  |
| ☑ | Finanzen | Mieten & Bank | Kautionskonto |  |
| ☑ | Finanzen | Mieten & Bank | Bankanbindung |  |
| ☑ | Finanzen | Abrechnungen | Betriebskosten | Import aus Buchungen lieferte 0 Positionen, weil Ausgaben negativ gebucht sind – behoben |
| ☑ | Finanzen | Abrechnungen | Heizkosten |  |
| ☑ | Finanzen | Abrechnungen | Nebenkostenabrechnung |  |
| ☑ | Finanzen | Abrechnungen | Rücklagenberechnung | Bei Gebäuden älter als die Lebensdauer eines Bauteils fiel dessen Jahresrücklage weg (Rest 0) – behoben |
| ☑ | Finanzen | Abrechnungen | §35a-Bescheinigung |  |
| ☑ | Finanzen | Abrechnungen | CO2-Aufteilung |  |
| ✎ | Finanzen | Abrechnungen | Leerstandskosten | Listet auch WEG-Objekte; dort gelten alle Einheiten ohne Mietvertrag als leer – WEG ausnehmen |
| ☑ | Finanzen | Abrechnungen | Eigentümerabrechnung |  |
| ☑ | Finanzen | Abrechnungen | Beschlusssammlung |  |
| ☑ | Finanzen | Abrechnungen | Rauchwarnmelder |  |
| ☑ | Finanzen | Abrechnungen | Legionellen |  |
| ☑ | Finanzen | Abrechnungen | Grundsteuer |  |
| ✎ | Finanzen | Abrechnungen | VZ-Anpassung | Hinweistext nennt interne Feldnamen (nkVz, letzteNk) |
| ☑ | Finanzen | Abrechnungen | Sonderumlage |  |
| ☑ | Finanzen | Abrechnungen | Belegeinsicht |  |
| ☑ | Finanzen | Abrechnungen | Frist-Warner |  |
| ☑ | Finanzen | Abrechnungen | BK-Spiegel |  |
| ✎ | Finanzen | Abrechnungen | Umlaufbeschluss | „Umlaufbeschluss starten“ fragt über prompt() – im eingebetteten Fenster ohne Wirkung; Abstimmungen (Umlaufbeschluss) nutzen oder Modal bauen |
| ☑ | Finanzen | Abrechnungen | Verwaltervertrag |  |
| ☑ | Finanzen | Abrechnungen | Bauliche Veränderung |  |
| ☑ | Finanzen | Abrechnungen | Prüffristen |  |
| ☑ | Finanzen | Abrechnungen | Hausgeld-Abrechnung | Testdaten ohne Hausgeld-Buchungen, daher 0,00 €; Rechenweg geprüft |
| ☑ | Finanzen | Abrechnungen | Verbrauchsinfo |  |
| ☑ | Finanzen | Abrechnungen | Instandhaltungsplan |  |
| ☑ | Finanzen | Abrechnungen | Liquidität |  |
| ☑ | Finanzen | Abrechnungen | Heizung & GEG |  |
| ☑ | Finanzen | Abrechnungen | Modernisierung (§ 555c) |  |
| ☑ | Finanzen | Abrechnungen | NK-Hochrechnung |  |
| ☑ | Dienstleister | Dienstleister | Handwerker |  |
| ☑ | Dienstleister | Dienstleister | Einsätze |  |
| ☑ | Dienstleister | Dienstleister | Aufträge |  |
| ☑ | Dienstleister | Dienstleister | Rechnungen | E-Rechnung (UBL) eingelesen; Betrag und Datum im Dialog waren roh (472.50 €, 2026-12-10) – behoben |
| ☑ | Dienstleister | Dienstleister | Mail-Eingang |  |
| ☑ | Dienstleister | Dienstleister | Hausmeister |  |
| ☑ | Dienstleister | Dienstleister | Versicherungsschäden |  |
| ☑ | Dienstleister | Dienstleister | Angebotsvergleich |  |
| ☑ | Dienstleister | Dienstleister | Verkehrssicherung |  |
| ☑ | Dienstleister | Dienstleister | Winterdienst |  |
| ☑ | Dienstleister | Dienstleister | Wartungsverträge |  |
| ☑ | Dienstleister | Dienstleister | Prüfserien |  |
| ☑ | Büro | Post, Termine, Telefon | Schreiben *(Post)* |  |
| ☑ | Büro | Post, Termine, Telefon | Akten |  |
| ☑ | Büro | Post, Termine, Telefon | Postausgang |  |
| ☑ | Büro | Post, Termine, Telefon | Termine |  |
| ☑ | Büro | Post, Termine, Telefon | Räume |  |
| ☑ | Büro | Post, Termine, Telefon | Telefon |  |
| ☑ | Büro | Post, Termine, Telefon | Anrufliste |  |
| ☑ | Büro | Post, Termine, Telefon | KI-Assistent *(KI)* |  |
| ☑ | Büro | Post, Termine, Telefon | Dokumentenablage |  |
| ☑ | Büro | Post, Termine, Telefon | DSGVO-Auskunft |  |
| ☑ | Büro | Post, Termine, Telefon | Kautionszinsen |  |
| ☑ | Büro | Post, Termine, Telefon | Aufbewahrungsfristen |  |
| ☑ | Büro | Post, Termine, Telefon | DSGVO-Verzeichnis |  |
| ☑ | Büro | Post, Termine, Telefon | GwG-Prüfung |  |
| ☑ | Büro | Post, Termine, Telefon | Datenlöschung | „Aufbewahren bis“ zeigte den 30.12. statt 31.12. – behoben |
| ✎ | Büro | Post, Termine, Telefon | Rundschreiben | Generator fragt Objekt, Betreff und Text über prompt() ab – Modal mit Objektauswahl wäre besser |
| ☑ | Büro | Post, Termine, Telefon | Schlüssel |  |
| ☑ | Büro | Post, Termine, Telefon | Zähler | Karte „Ablesung anfordern“ fehlte (Funktionsname kollidierte mit der Ablage-Karte, die dafür in den Einstellungen doppelt stand) – behoben |
| ☑ | Büro | Post, Termine, Telefon | Jahresende |  |
| ☑ | Büro | Post, Termine, Telefon | Datensicherung | Download (2,3 MB JSON) und Einspielen mit Rückfrage geprüft |
| ☑ | Büro | Post, Termine, Telefon | Verwalter-Pflichten |  |
| ☑ | Büro | Post, Termine, Telefon | Mieter-Schreiben |  |
| ☑ | Büro | Post, Termine, Telefon | DATEV-Export | EXTF-Buchungsstapel mit Berater- und Mandantennummer erzeugt |
| ☑ | Büro | Post, Termine, Telefon | Begehung |  |
| ☑ | Büro | Post, Termine, Telefon | Forderungen |  |
| ☑ | Büro | Post, Termine, Telefon | Posteingang |  |
| ☑ | Büro | Post, Termine, Telefon | Fristen & Verträge |  |
| ☑ | Büro | Post, Termine, Telefon | Änderungen | Objektwerte erschienen als [object Object] – behoben |
| ☑ | Büro | Post, Termine, Telefon | Rechtsfälle |  |
| ☑ | Büro | Post, Termine, Telefon | Eichfristen |  |
| ☑ | Büro | Post, Termine, Telefon | Objektübernahme |  |
| ☑ | Büro | Post, Termine, Telefon | Jahresplaner |  |
| ☑ | Büro | Post, Termine, Telefon | Eigentümerbericht |  |
| ☑ | Büro | Textvorlagen | Vorlagen |  |
| ☐ | Vorlagen | Vertragsbausteine | Wohnraum/Gewerbe umschalten, Baustein bearbeiten, eigenen anlegen, Textdatei hochladen, Muster ansehen; „Mietvertrag erstellen“ in der Vertragsliste als Text und PDF | Nr. 16 Schritt 1 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Mietverträge | „Mietvertrag erstellen“ in drei Schritten (Bausteine, Werte, Text): Werte landen im Mietvertrag, PDF auf dem Briefbogen, Entwurf in der Akte und in der Entwürfe-Liste mit Knopf „Vertragsablauf“; Anruf-Assistent „Speichern und Werte abfragen“ | Nr. 16 Schritt 2 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Mietverträge | „Bestandteile / USt“: Kaltmiete und Nebenkosten mit USt-Häkchen, weitere Zeilen; Spalte Gesamtmiete; Sollstellung mit Netto und USt; Objekt › Buchhaltung: Karte Umsatzsteuer mit internen Konten „Mieterlöse mit Umsatzsteuer“ und „Umsatzsteuer“; Vertragstext nennt die Bestandteile | Nr. 16 Schritt 3 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Objekte | Stammdaten | Karte „Vermieter (Rechnungssteller)“: Privatperson, Unternehmen oder eigene Verwaltung (Daten aus der Firma); fehlende Angaben werden gemeldet | Nr. 16 Schritt 3 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Mietverträge | Dauermietrechnung im Fenster „Bestandteile / USt“: erstellen (Nummer DMR-JJJJ-NNNN je Vermieter), ansehen (lesbares PDF, XML), per E-Mail oder ins Mieterportal, beenden zum Datum mit Korrekturrechnung (Original bleibt „storniert zum …“); Glocke bei USt-Vertrag ohne Dauermietrechnung oder geänderter Miete; Format XRechnung/ZUGFeRD aus der Ersteinrichtung bzw. Einstellungen › E-Rechnung | Nr. 16 Schritt 3 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Mieterhöhung | Tabelle „Indexmietverträge“ und Knopf „Index anpassen“: Rechenweg, Stichtag (Gewerbe Folgemonat, Wohnraum übernächster Monat), Vormerken legt das Schreiben in die Akte, Versand per E-Mail, Portal (Hinweis-Mail) oder Post; Schriftform sperrt E-Mail und Portal; Aussetzen; Buchung der neuen Miete ab dem Stichtag durch die Fristen-Automatik („Jetzt prüfen“), Historie; Form der Mitteilung im Vertragsablauf Schritt 2 | Nr. 16 Schritt 4 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Fristen | Verträge & Versicherungen | Karte „Vertragsfristen Gewerbe“ und Zeilen „Gewerbemietvertrag“ (Laufzeitende mit „Kündigen bis“, letzter Kündigungstermin, Optionsausübung); Erinnerungen 12 und 6 Monate vorher als Vorgang und Glocke (Einstellungen › Gewerbemiete); Vertragsablauf Schritt 2: Kündigungsfrist als Monate + Termin, Optionen als Zeilen | Nr. 16 Schritt 5 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Kautionen | Karte „Kaution: Eingang und Bürgschaften“: Barkaution am Kontoauszug erkannt (Teilzahlungen, Glocke), Eingang von Hand, Bankbürgschaft mit Urkunde (Datei in der Objektablage), Rückgabe der Urkunde nach Mietende; Einzugs-Checkliste warnt bei offener Kaution; Fremdgeld-Sicht und Kautionskonto ohne Konto-Warnung bei Bürgschaft; Gewerbe ohne 3-Monats-Warnung | Nr. 16 Schritt 6 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Zahlungen | Mahnwesen | Mahnung an Gewerbemieter: Zinsen mit den Prozentpunkten des Vertrags (Vorgabe 9), Pauschale 40 € als Position, wenn vereinbart; Mahnvorlage mit Positionen und Summe (Kurzvorlage überschreibt sie nicht mehr) | Nr. 16 Schritt 7 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Vermietung | Mietverträge | Vertragsablauf Schritt 2 (Gewerbe): Prozentpunkte und Pauschale, Warnung „Konkurrenzschutz prüfen“ bei ähnlichem Nutzungszweck im Objekt, Vorgang und Glocke beim Speichern; Mieterhöhung: Gewerbe ohne § 558 (Hinweis, Knopf „Vertragsablauf“, nicht im Erhöhungs-Radar) | Nr. 16 Schritt 7 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☐ | Büro | DATEV-Export | Kontenrahmen SKR04/SKR03, Konten „Erlöskonto Miete mit USt“ und „Umsatzsteuer-Konto“; zugeordnete Mieteingänge mit USt als zwei Zeilen (netto, Steuer); Auswertung › USt-Optierung: Monatsübersicht Netto, Umsatzsteuer, Brutto | Nr. 16 Schritt 7 vom 27.12.2026 – Rundgang Claude 27.12.2026 im Browser geprüft |
| ☑ | Firma | Verwaltungsverträge | WEG |  |
| ☑ | Firma | Verwaltungsverträge | Mietverwaltung |  |
| ☑ | Firma | Verwaltungsverträge | Klauseln |  |
| ☑ | Firma | Verwaltungsverträge | Warteliste |  |
| ☑ | Firma | Verwaltungsverträge | Laufende Verträge |  |
| ☑ | Firma | Verwaltungsverträge | Archiv |  |
| ☑ | Firma | Verwaltungsverträge | Honorarrechnungen | Neu am 22.12.2026: Nummern vom Server (keine Dubletten bei mehreren Browsern), Stand je Rechnung, Storno-Knopf (Stornorechnung mit eigener Nummer, XRechnung-Typ 384) |
| ☑ | Firma | Verwaltungsverträge | Offene Posten | Neu am 22.12.2026: alle Ausgangsrechnungen mit Fälligkeit, Stand und Mahnstufe; Vorschläge aus dem Kontoauszug des Geschäftskontos, Bezahlt, Erinnern/Mahnen, Storno; Cockpit-Kachel bei Überfälligkeit. Fachtest (App-Test 23) und Browser (lokal): Vorschlag übernommen, Rechnung storniert |
| ☑ | Firma | Auswertung & Personal | Kosten & Erlöse | Beträge ohne Tausenderpunkt und Komma – behoben |
| ☑ | Firma | Auswertung & Personal | Verträge & Honorare | Beträge ohne Tausenderpunkt und Komma – behoben |
| ☑ | Firma | Auswertung & Personal | Organigramm |  |
| ☑ | Firma | Auswertung & Personal | Sitzplan |  |
| ☑ | Firma | Auswertung & Personal | Personal |  |
| ☑ | Firma | Auswertung & Personal | Mitarbeiter |  |
| ☑ | Firma | Auswertung & Personal | Checkliste |  |
| ☑ | Firma | Auswertung & Personal | Anlage V |  |
| ☑ | Firma | Auswertung & Personal | USt-Optierung |  |
| ☑ | Firma | Auswertung & Personal | Mietprognose | WEG-Einheiten wurden als Leerstand gezählt – behoben |
| ☑ | Firma | Auswertung & Personal | Portfolio | Leerstandsquote rechnete WEG-Einheiten mit – behoben |
| ☑ | Firma | Auswertung & Personal | Darlehen |  |
| ☑ | Firma | Auswertung & Personal | Grundbuch |  |
| ☑ | Firma | Auswertung & Personal | Steuer & Heizung |  |
| ☑ | Firma | Arbeitszeit | Arbeitszeit |  |
| ☑ | Firma | Arbeitszeit | Urlaub |  |
| ✎ | Firma | Arbeitszeit | Lohn-Export | Feiertage fest für Baden-Württemberg – Bundesland einstellbar machen |
| ☑ | Wissen | Wissen | Nachschlagen |  |
| ☑ | Wissen | Wissen | Rechner |  |
| ☑ | Wissen | Wissen | Lernen |  |
| ☑ | Objekte | Objekt-Akte | Stammdaten *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Technische Anlagen *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Buchhaltung *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Verteilerschlüssel *(Registerkarte im Objekt)* | MEA-Summe 1000.0000000000001 – behoben (Rundung) |
| ☑ | Objekte | Objekt-Akte | Unterlagen *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Eigentümer *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Schwarzes Brett *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Rundschreiben *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | ETV *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Zahlungsverkehr *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Versicherungen *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Zähler *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Heizkosten *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Hausmeister *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Schlüssel *(Registerkarte im Objekt)* |  |
| ☑ | Objekte | Objekt-Akte | Wirtschaftsplan *(Registerkarte im Objekt)* | Tabelle zeigte 16 leere Zeilen „2026“; jetzt Spalten Konto und Soll, der Generator legt Planansätze je Konto an (Grundlage des Hausgeld-Solls) |
| ☑ | Objekte | Objekt-Akte | Vermögensbericht *(Registerkarte im Objekt)* |  |

Abläufe von Anfang bis Ende (zusätzlich zu den Unterpunkten):

| ☑ | Ablauf | 1 | Objekt mit Einheiten, Eigentümern bzw. Mietern anlegen | Objekt „Testweg 7“ (Mietverwaltung) mit Einheit WE 1 und Mieter über die Oberfläche angelegt |
| ☑ | Ablauf | 2 | Anruf-Assistent: Einheit wählen, Vertrag als Entwurf, Neuvermietungs-Kette bis Einzug | Lief erst nach zwei Korrekturen: Kette startete nicht, wenn der neue Vertrag schon als Entwurf da war; Schritt „Mietvertrag“ legte einen zweiten Vertrag an – beides behoben |
| ☑ | Ablauf | 3 | Ticket › Schadensmeldung › Handwerkerauftrag › Rechnung prüfen › Freigabe › Zahlung | Ticket → Auftrag A-2026-0001 → UBL-E-Rechnung automatisch zugeordnet, IBAN-Abweichung gewarnt, Prüfung und Freigabe → SEPA-Lauf mit XML |
| ☑ | Ablauf | 4 | Sollstellung › Kontoauszug einlesen › Abgleich › Mahnlauf › Ratenzahlung | CSV-Kontoauszug: 2 Buchungen, Rechnung bezahlt, Zahllauf gebucht, Eingang dem ältesten offenen Soll vorgeschlagen; Mahnlauf und Ratenzahlung (3 × 188,84 €) mit Schreiben |
| ☑ | Ablauf | 5 | Nebenkostenabrechnung (Mietobjekt) und Hausgeldabrechnung mit Wirtschaftsplan (WEG) | Betriebskosten: Import aus Buchungen zunächst leer (negative Beträge) – behoben; 11 Abrechnungsschreiben; Wirtschaftsplan Lindenweg 2026 mit Planansätzen je Konto, Hausgeld-Beschluss |
| ☑ | Ablauf | 6 | Eigentümerversammlung: Einladung, Tagesordnung, Beschlüsse, Protokoll, Umlaufbeschluss | TOP, Einladung, Anwesenheit, Beschluss 9/2/1, Niederschrift, Beschluss-Sammlung; Umlaufbeschluss über Abstimmungen geprüft (Karte „Umlaufbeschluss starten“ nutzt prompt(), siehe oben); Handstimme ohne gewählten Eigentümer wird jetzt ignoriert |
| ☑ | Ablauf | 7 | Kündigung › Übergabe › Kaution › Inserat › Interessent | Kündigung Karin Vogel: Kette mit 9 Schritten, Bestätigung und Eigentümer-Info als Entwurf, Inserat, Übergabe (Auszug), Kautionsabrechnung mit offenen Forderungen, Interessentin erfasst |
| ☑ | Ablauf | 8 | Schreiben, Rundschreiben, Postausgang, E-Mail | Schreiben freigegeben, PDF, E-Mail-Vorbereitung (ohne Mailserver über das Mailprogramm); Rundschreiben je Objekt mit Empfängerwahl, Versand (BCC) und Aushang (im Portal sichtbar) |
| ☑ | Ablauf | 9 | Fristen-Automatik über Nacht (fa) und Prüfserien | Standardserien (10) angelegt; die Fristen-Automatik erzeugt bei überfälliger Prüfung ein Ticket |
| ☑ | Ablauf | 10 | Mitarbeiter, Rechte, Login, Portal für Eigentümer und Mieter | Mitarbeiter und Zugänge mit Rechtevorlagen; Portal: Registrierung mit Zugangscode, Anliegen, Schwarzes Brett, Schadensmeldung kommt als Ticket (Quelle Portal) an. Hinweis: Portal-Anmeldung im selben Browser ersetzt die Admin-Sitzung (ein Cookie je Browser) |
| ☑ | Ablauf | 11 | Datensicherung, Export, Import, Datenqualität | Sicherung (JSON) herunterladen und einspielen (Rückfrage vor dem Ersetzen), DATEV-Buchungsstapel, Datenqualität listet Eigentümer ohne E-Mail |
| ☑ | Server | Transaktionsjournal | Paketschreiben, Wiederanlauf nach Absturz, Idempotenz beim Bankimport | 22.12.2026: im Browser gegen den lokalen Testserver geprüft (Erstupload in zwei Paketen, Journalordner danach leer, erledigt.json); tests/leserechte-test.js Block „Transaktionsjournal“, app-test Block 24 |
| ☑ | Finanzen | Honorare / Provision | E-Rechnung komplett: Prüfbericht, CII, ZUGFeRD-PDF, Versand mit Anhang, Versandprotokoll | 22.12.2026: app-test Block 25, tests/erechnung-test.js; Sichtprüfung im Browser gegen den lokalen Testserver: Vertrag anlegen → „Jetzt erzeugen“ → Rechnungsansicht, XRechnung und CII, Prüfbericht „kein Befund“, ZUGFeRD-PDF, E-Mail-Dialog mit beiden Anhängen, Ablage als Entwurf unter Büro › Schreiben. Probeversand über SMTP steht aus (kein Mailserver eingerichtet) |
| ☑ | Finanzen | Rechnungseingang | Original-XML mit Prüfsumme, Prüfbericht, Zurückweisen, Trotzdem annehmen | 22.12.2026: app-test Block 25; Sichtprüfung im Browser: gültige XRechnung („geprüft, Original mit Prüfsumme gesichert“), fehlerhafte mit drei Regelverstößen (BR-DE-15, BR-DE-2, BR-CO-16) im Prüfbericht, „Trotzdem annehmen“ mit Vermerk, „Zurückweisen“ mit Grund, Status „Zurückgewiesen“ und E-Mail-Entwurf. Dabei behoben: Prüfbericht blieb nach „Trotzdem annehmen“ offen; bei reinen XML-Rechnungen wurde das Objekt nicht an der Anschrift erkannt, weil der Text der Datei nicht ausgewertet wurde |
| ☑ | Finanzen | Kontoauszug / Mahnwesen / Mandate | Rücklastschrift-Prozess: Erkennung im CAMT, Sperre, Gebührenforderung, Schreiben, Wieder zulassen | 22.12.2026: app-test Block 26; Sichtprüfung im Browser mit einer CAMT.053-Datei (Einzug 250 € gebucht, Rückgabe 253,50 € mit AM04): Meldung beim Einlesen, Zeile im Kontoauszug, Karte „Rücklastschriften (1)“ im Mahnwesen, Mandat „Einzug ausgesetzt“, Hinweis im Lastschrift-Einzug, Lauf „gebucht“, Schreiben als Entwurf, „Wieder zulassen“. Dabei behoben: Gebührenforderung stand im Monat der Ursprungsforderung statt im Monat der Rückgabe; Betreff des Schreibens zeigte „[Einheit]“, wenn der Zahler keine Einheit hat. Ein Auszug einer echten Bank steht weiter aus |
| ☐ | Server | Datenexport | Vollständiger Export als Ordner (`node server.js export`) und als ZIP (Benutzer und Server › Datenexport, Einstellungen › Datensicherung): CSV und JSON je Liste, Texte, Dateien mit Zuordnung, INHALT.md mit Prüfsummen | 22.12.2026: durch tests/export-test.js geprüft (58 Prüfungen); Öffnen der ZIP-Datei im Windows-Explorer und der CSV-Dateien in Excel steht aus |
| ☐ | Server | Datensicherung | Nächtliche Sicherung mit Einstellungsdateien, verschlüsselte Zweitkopie (`backupKey`, auch Änderungsprotokoll), Überwachung von Alter, Platz und Fehlern auf der Benutzerseite, in der App, im Änderungsprotokoll und im Eingang, `node server.js wiederherstellen` mit Rückfrage und Ist-Stand-Sicherung, auch auf einem leeren Server aus der verschlüsselten Kopie | 22.12.2026: durch tests/sicherung-test.js geprüft (74 Prüfungen); offen: Lauf auf dem Testserver mit eingehängtem Laufwerk als Zweitkopie und eine Wiederherstellung von Hand nach Anleitung (LIESMICH Abschnitt 28) |
| ☐ | Fristen | Übersicht, Jahresplaner, Verträge & Versicherungen, Fristen-Automatik, Gesetzliche Fristen | Matrix Objekte × Themen mit Stufen und Ampel (6/4 Wochen), Versammlung als Drehscheibe, Zuständige mit Vertretung, Glocke mit rotem Punkt, Tagesmail je Person | Neu am 23.12.2026 (Schritt 1); automatisch geprüft in tests/app-test.js; im Browser noch nicht durchgegangen (kein Testserver, Entscheidung des Auftraggebers) |
| ☐ | Objekte | Eigentümerversammlungen | Protokoll: Tablet-Unterschriften für Anwesenheit und Einwilligung, Tonaufnahme mit Zustimmung aller, Live-Mitschrift (whisper.cpp), Schließen mit Unterschriftstermin, Versand mit Verteilerprüfung, Löschung nach zwei Monaten, Sperre bei Anfechtung | Neu am 23.12.2026 (Schritt 2); tests/ton-test.js mit nachgebautem und echtem whisper; im Browser noch nicht durchgegangen |
| ☐ | Vermietung | Vermarktung | Inserate: Recht „Inserate veröffentlichen“, Kostenbestätigung, zur Veröffentlichung vorlegen, Pausieren, Deaktivieren nach Vertrag, Portale IS24 / Immowelt / Kleinanzeigen / eigene Website, Anfragen gestaffelt mit Postfach | Neu am 23.12.2026 (Schritt 3); tests/inserate-test.js; Live-Portale ohne Kundenzugänge ungeprüft |
| ☐ | Büro | Dokumentenablage (Objektablage) | Einrichtung je Verwaltungsart, Eingang mit Regeln, Texterkennung (Tesseract), Leserecht je Datei und Vertraulichkeit, jährliche Löschliste, Ablagejournal mit Rückgängig, Überführung alter Ordner nach Vorschau | Neu am 23.12.2026 (Schritt 4); tests/ablage-test.js; echte Texterkennung auf Beispielbild geprüft; im Browser noch nicht durchgegangen |
| ☐ | Firma | Zeiterfassung | Stempeluhr, Regel- und Kernarbeitszeit, Feiertage je Bundesland, ArbZG-Hinweise, Urlaubskonto mit Genehmigung, Krankmeldungen, Vertretung, Monatsabschluss, Lohnexport LODAS / Lohn und Gehalt, Microsoft 365, Leserecht je Datensatz | Neu am 23.12.2026 (Schritt 5); tests/zeit-test.js; Lohnexport gegen DATEV ungeprüft; im Browser noch nicht durchgegangen |
| ☐ | Einstellungen | Tutorial-Modus | Übungsdaten 🎓 an/aus, Tour je Reiter, fünf Verbindungen als Touren, Anleitung lesen und drucken (ANLEITUNG.md) | Neu am 23.12.2026 (Schritt 6); app-test Abschnitt 35 |
| ☐ | Ablauf | 12 | Neues Objekt → Ordner, Fristen, Zuständige | Tour „Verbindung 1“ im Tutorial-Modus; im Browser noch nicht durchgespielt |
| ☐ | Ablauf | 13 | Heizkostenabrechnung gescannt → Eingang, Ablage, Fristenstand | Tour „Verbindung 2“; im Browser noch nicht durchgespielt |
| ☐ | Ablauf | 14 | Versammlung beendet → Unterschriftstermin, Ablage, Versand, Frist erledigt | Tour „Verbindung 3“; im Browser noch nicht durchgespielt |
| ☐ | Ablauf | 15 | Kündigung erfasst → Kette, Inserat, Veröffentlichung, Deaktivierung | Tour „Verbindung 4“; im Browser noch nicht durchgespielt |
| ☐ | Ablauf | 16 | Mitarbeiter abwesend → Meldung, Vertretung, Fristen gehen über, Outlook | Tour „Verbindung 5“; im Browser noch nicht durchgespielt |
| ☐ | Einstellungen | Bausteine | Fünf Bausteine mit Lizenzstand und Ein/Aus; Lizenz der Zentrale als Obergrenze; Aus verbirgt Reiter, Unterpunkte, Einstellungskarten, Automatiken, Server-Routen und Touren gemeinsam, alte Plätze kehren zurück | Neu am 23.12.2026 (Schritt 7); app-test Abschnitt 36, tests/modul-test.js; im Browser noch nicht durchgegangen |
| ☐ | Büro | GoBD | Festschreiben sperrt die Dateien der Belege auf dem Server bis 31.12. des letzten Aufbewahrungsjahres (Löschen 423, auch Admin); Ablegen in einen Ordner mit Aufbewahrung ebenso (🔒 in der Zeile); Verfahrensdokumentation Abschnitt 5 nennt Sperre und Dateiprüfung | A2 vom 24.12.2026; Server: tests/belege-test.js |
| ☐ | Einstellungen | Gesetzliche Fristen | „Aufbewahrung Belege“ (Vorgabe 8 Jahre, § 147 AO) wirkt auf die Löschsperre | A2 vom 24.12.2026 |
| ☐ | Zahlungen | Lastschriften | Karte „Vorankündigung“: Zahler mit geändertem oder nie angekündigtem Betrag, Schreiben erzeugen (Einzugstag ≥ Frist), „Schon angekündigt“; Zeile warnt ⚠, SEPA-Datei fragt nach; Monatslauf Schritt 2 | A3 vom 24.12.2026 |
| ☐ | Zahlungen | Mandate | Spalte Vorankündigung; „Einzug aussetzen“ von Hand mit Grund, „Wieder zulassen“; Sollstellung und Lastschriften nennen den Grund | A3 vom 24.12.2026 |
| ☐ | Zahlungen | Überweisungen | Vier-Augen-Prinzip für Überweisungsläufe: Lauf über der Grenze steht auf „wartet auf zweite Freigabe“, Rechnungen gesperrt, Datei erst nach Freigabe durch eine andere Person mit dem Recht „Zahlungen freigeben“; Glocke der zweiten Person, Cockpit und Übersicht zählen wartende Läufe; Einstellung ab Betrag / immer / nie unter Einstellungen › Regeln; ohne Personenauswahl kein wartender Lauf | Nr. 9 vom 27.12.2026 |
| ☐ | Zahlungen | Fremdgeld | Objektkonten, Rücklagenkonten und Kautionen gegen das Konto der Verwaltung geprüft: gleiches Konto (Vermischung), Sammelkonto, Konto auf den Namen der Verwaltung bei WEG, Kaution ohne oder auf dem falschen Konto; Kautionskonto in der Tabelle eintragbar; Treffer im Cockpit | Nr. 9 vom 27.12.2026 |
| ☐ | Einstellungen | Firmendaten | Ersteinrichtung beim ersten Start (Firmendaten, Admin, Logo, Briefbogen, „Später“), danach nur Admin; Knopf „Einrichtungsdialog öffnen“; Briefbogen als Hintergrund der ersten Seite im Schreiben-PDF, ohne eigenen Briefkopf und ohne Fußzeile auf Seite 1 | Nr. 9 vom 27.12.2026 |
| ☐ | Einstellungen | Gesetzliche Fristen | „Lastschrift-Vorankündigung“ (Vorgabe 14 Tage) | A3 vom 24.12.2026 |
| ☐ | Einstellungen | Gesetzliche Fristen | „Löschfrist abgelehnte Bewerber“ (Vorgabe 90 Tage): mit 30 Tagen erscheint eine 40 Tage alte Absage in der Karte „Datenqualität und Datenschutz“ und im Dialog „Daten löschen“ | A4 vom 24.12.2026 |
