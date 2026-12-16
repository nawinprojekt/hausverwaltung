# Ausbauplan – was noch eingebaut werden sollte

Stand 7.12.2026. Grundlage: Durchsicht der Software auf das, was fehlt oder nur halb automatisch läuft.

## Stand der Umsetzung (7.12.2026)

**Eingebaut:** A1–A13 komplett (A7, A8 und A12 gab es schon: Portal-Meldung → Ticket, Kalender-Abo, Kautions-Erinnerung), B1–B10, C1–C7, C9.
Korrektur zu B8: Die Kette „Kündigung“ (Vermietung › Kündigungen) gab es bereits und deckt den Auszug ab; neu ist nur der automatische Start, sobald im Mietvertrag ein Mietende steht. C7 (Datenimport) gab es ebenfalls; ergänzt wurden die Ziele Einheiten und Mieter/Eigentümer.
Wo zu finden: A1 Finanzen › Kontoauszug (Karte „Gelernte Zuordnungen“) · A2 Mahnwesen (Karte „Automatik“) · A3 Dienstleister › Prüfserien · A4 Vermietung › Erhöhungs-Radar · A5/B4 Portal · A6/A11 Tickets · A9 Fristen-Mail · A13 Büro › Fristen & Verträge · B1 Büro › Änderungen · B2 Finanzen › Abrechnungen › Liquidität · B3 … › Heizung & GEG · B5 … › Instandhaltungsplan · B6 Büro › Rechtsfälle · B7 Vermietung › Absicherung · B9 ETV › Eigentümerwechsel · B10 Vermietung › Anträge · C1/C2 ⚙ Einstellungen › Aufs Handy · C3 🔍 oben (Strg+K) · C4 Tickets › Heute · C5 „☆ merken“ unter jeder Seite · C6 Einstellungen › Mitarbeiter (Vorlage …) · C9 `tests/app-test.js`.

**Offen:** B11 Mandanten (nur bei Bedarf, großer Umbau), C8 automatische Server-Updates (Risiko ohne Rückfall-Test; heute `git pull` + Neustart, siehe LIESMICH), D1–D8 (KI).

**Nachtrag 7.12.2026 – Block „RECHT“ (R1–R9), rein rechtlich getriebene Automatiken ohne KI:**
R1 Eichfristen der Zähler (MessEG/MessEV; Büro › Eichfristen, Übernahme aus der Zählerliste, Ticket 180 Tage vor Ablauf) · R2 Kündigungssperrfrist nach Umwandlung § 577a BGB (Objektfelder „Erster Verkauf nach Umwandlung“, „Sperrfrist Jahre“; Eigenbedarf-Ansicht warnt, Entwurf wird gesperrt) · R3 Vermieterkündigung als Vorgangskette (Vermarktung › Vermieterkündigung: Frist § 573c mit Drei-Werktage-Regel, Schreiben mit Begründung § 573 Abs. 3 und Widerspruchshinweis §§ 568 Abs. 2, 574, 574b; Schritte Zustellung, Widerspruchsfrist, Übergabe, Räumungsklage, Kaution, Nachweis des Eigenbedarfs) · R4 Kautionsabrechnung nach Rückgabe als Ticket (§ 551, 3 Monate, anpassbar) · R5 Modernisierung als Vorgangskette (Abrechnung › Modernisierung: Ankündigung 3 Monate vorher §§ 555c, Härteeinwand § 555d Abs. 3, Sonderkündigung § 555e, Erhöhungserklärung § 559b; Ankündigungsschreiben entsteht als Entwurf) · R6 WEG: Ende der Verwalterbestellung (Ticket 180 Tage vorher + Tagesordnungspunkt in der nächsten geplanten ETV), Höchstdauer § 26 Abs. 2 (5 Jahre, Erstbestellung 3), Zertifikat § 26a, Jahresabrechnung und Vermögensbericht ab Januar, Wirtschaftsplan ab September (§ 28) · R7 neue Prüfserien Blitzschutz, Gasleitung, Heizöltank, Rückstau/Hebeanlage, Elektroanlage, Baumkontrolle, Dach/Rinnen, Feuerstättenschau mit automatischen Tickets 30 Tage vorher und „entfällt“ je Haus · R8 Fristen-Übersicht ergänzt · R9 ⚙ Einstellungen › „Gesetzliche Fristen“ (Eichfristen, Sperrfrist, Kautionsfrist, Bestelldauer anpassbar).
Schon vorhanden und daher nicht neu gebaut: § 558 (Sperrfrist, Kappung, Zustimmungs- und Klagefrist in der Kette Mieterhöhung), Anfechtungsfrist § 45 WEG, Einladungsfrist und jährliche ETV, § 548, Verbrauchsinformation § 6a, GEG, Rauchwarnmelder, Legionellen, Kabelprivileg.

**Nachtrag 7.12.2026 – drei Bausteine für den Alltag (X1–X3):**
X1 DATEV: Der EXTF-Buchungsstapel mit Kopfzeile gab es schon (Büro › DATEV-Export); neu sind die prüfbare Kopfzeile (`dvHead`, 31 Felder), Kontenrahmen SKR 03/04 und Festschreibung als Einstellung, eine Vorschau der Kopfzeile mit Prüfung von Berater-, Mandantennummer, Sachkontenlänge und Wirtschaftsjahr, und die irreführenden Hinweise „Kopfzeile fehlt“ in Finanzen sind berichtigt · X2 Objektübernahme als Vorgangskette (Büro › Objektübernahme): 13 Schritte vom Verwaltervertrag über Unterlagen, Konten, Stammdaten, Zähler, Versicherungen, Dienstleister, Anschreiben an Mieter oder Eigentümer (Entwurf), Prüfserien, Begehung, Portal bis zur ersten Versammlung (WEG) oder Betriebskostenabrechnung (Miete); Schritte mit vorhandenen Daten gelten von selbst als erledigt · X3 Jahresplaner (Büro › Jahresplaner): das Verwaltungsjahr je Objekt in zwölf Monatskarten aus Prüfserien, Ablesung, § 556- und § 28-Abrechnungen, Versammlungen, Wirtschaftsplan, Eichfristen, Versicherungen, Wartungsverträgen, Zinsbindungen, Mietbeginn und -ende, Vorgangsketten, Grundsteuer, Winterdienst, Büro-Pflichten und Terminen; druckbar. Nebenbei: Ticket-Schlüssel der Prüf- und WEG-Automatik nutzen den Objektnamen, wenn ein Objekt keine id hat (importierte Bestände).
**Nachtrag 8.12.2026 – vier weitere Bausteine ohne KI (X4–X7):**
X4 Ratenzahlung bei Rückstand (Mieten & Bank › Ratenzahlung, Knopf „Raten“ im Mahnwesen): offene Posten eines Zahlers in gleiche Monatsraten, Vereinbarung als Entwurf (Anerkenntnis, Ratenplan, Verfallsklausel, Kündigungsvorbehalt § 543), laufender Mahnlauf endet; Zahlungen auf die alten Posten gelten als Raten, überfällige Rate → Ticket, nach Karenz (5 Tage, einstellbar) verfällt die Vereinbarung mit Ticket und die Posten stehen wieder im Mahnwesen · X5 NK-Hochrechnung (Abrechnungen › NK-Hochrechnung): Betriebskosten des laufenden Jahres aus den gebuchten Monaten aufs Jahr gestreckt, am Jahresanfang am Vorjahr (+3 %) gestützt, je Mieter voraussichtliches Ergebnis; ab September Ticket je Objekt mit Nachzahlern über 10 %, Informationsschreiben mit Angebot einer höheren Vorauszahlung (§ 560 Abs. 4 nur mit der Abrechnung) · X6 Reaktionszeiten (Tickets › Reaktionszeiten): Fristen je Klasse (Notfall 0, Dringend 1, Schaden 2, Anfrage 7 Tage, einstellbar), Eskalations-Ticket an den Admin oder eine gewählte Person mit Benachrichtigung beider, Kennzahlen (Ø Reaktionszeit, Quote in der Frist, offen über Frist, eskaliert), Cockpit-Kachel; Tickets ohne Anlagedatum zählen ab der Installation · X7 Eigentümerbericht (Büro › Eigentümerbericht): Monats- oder Quartalsbericht je Mietobjekt aus Sollstellung, Kontoabgleich, bezahlten Rechnungen, Buchungen, Leerstand, Tickets und Verwalterhonorar mit rechnerischem Überschuss, als Schreiben an die Eigentümerakte (Entwurf) oder Druck; automatisch zu jedem Monatsanfang (abschaltbar, wahlweise Quartal) mit Ticket „prüfen und versenden“. Nebenbei: Tickets merken sich Anlage-, Reaktions- und Erledigungsdatum (`am`, `react`, `erl`); der Test benutzt das Ortsdatum statt UTC (sonst kippte er zwischen 0 und 1 Uhr).
X8 Datenqualität für die Automatiken (⚙ Einstellungen › Datenqualität, Cockpit-Kachel „Stammdaten unvollständig“): zusätzlich zu IBAN, MEA und E-Mail werden gemeldet Objekt ohne Kennung (id), Mietobjekt ohne Eigentümer oder Eigentümer ohne Anschrift, Einheit ohne Wohnfläche, laufender Mietvertrag ohne Mietbeginn, Miete oder NK-Vorauszahlung, Mieter ohne Kontakt unter Personen, fehlender Empfänger für Eskalationen; jede Meldung sagt, welche Automatik sonst ins Leere läuft. Die Liste in den Einstellungen zeigt bis zu 60 Einträge. Dabei gefunden und behoben: Im Login-Betrieb gibt es keinen lokalen „Admin“, die Eskalation (X6) hätte dort keinen Empfänger gehabt; jetzt gilt der erste Mitarbeiter mit Admin-Recht als Standard (`eskEmpf`). Nicht gebaut: Wetterwarnung (zu objektabhängig, Winterdienst läuft als Prüfserie).

**Nachtrag 9.12.2026 – neues Grunddesign „C2“ (Leiste links, Untermenü, Farbschemata, Startseite „Verträge“):**
D1 Farbschemata: sechs Schemata (Dunkel als Standard, Nachtblau, Hell, Warm, Grün, Schwarz-weiß) plus eigene Akzentfarbe, wählbar unter ⚙ Einstellungen › Darstellung und über „Farben“ unten links in der Leiste; die Wahl gilt je Gerät und Browser (`localStorage`, Schlüssel `sch`), nicht je Mitarbeiter · D2 Leiste links mit Symbolen für die neun Bereiche (Verträge, Tickets, Objekte, Vermietung, Finanzen, Dienstleister, Büro, Firma, Wissen) mit Zählern, daneben ein Untermenü mit den Unterpunkten des Bereichs (mehrteilige Bereiche zeigen ihre Teile als Überschriften); die Teile-Zeile und die Pillenzeile oben im Inhalt entfallen dafür, Objekt- und Einstellungsansichten behalten ihre eigenen Reiter; am Handy wird die Leiste zur Fußleiste, das Untermenü zur Reihe darüber; Druck ohne Leisten · D3 Bereich „Verträge“ als Startseite mit Anruf-Assistent: links die freien und in 120 Tagen frei werdenden Einheiten der Mietobjekte (Vorbelegung von Miete, NK und Kaution aus Inserat bzw. letztem Vertrag), in der Mitte das Formular (Name, Kontakt, Vertragsart, Beginn, Miete, NK, Kaution ≤ 3 Kaltmieten, Klauseln, besondere Vereinbarungen), rechts die Vorschau des Vertragstexts, die beim Tippen mitläuft; „Entwurf speichern“ legt Mietvertrag, Person (Mieter) und das Schreiben in der Mieterakte an (Vorlage „Mietvertrag (Entwurf)“), erkennt denselben Mieter wieder und lehnt eine Einheit mit laufendem oder schon angelegtem späteren Vertrag ab; dazu die Unterpunkte Entwürfe (mit Zähler in der Leiste), Mietverträge und „Enden bald“ (Miet- und Verwalterverträge der nächsten 6 Monate); „Neuvermietungs-Kette“ übergibt an die bestehende Kette. Umsetzung als Erweiterung: `R()` wird umhüllt, Leiste und Untermenü werden vor den Kopf eingefügt; die alte Kopfnavigation bleibt im Hausmeister-Modus (`#hausmeister`). Hinweis für den Login-Betrieb: Mitarbeiter ohne Admin brauchen für den neuen Teil ein Recht „Verträge“ unter Mitarbeiter und Rechte.

**Nachtrag 9.12.2026 – Vorbereitung des vollständigen Funktionstests (Ziel: Weitergabe der Software):**
Testbestand `tests/testbestand.js` → `tests/testbestand.json` (1,6 MB): Lindenweg 4 (WEG, 12 Einheiten), Parkresidenz Am Stadtgarten (WEG, 100 Einheiten in vier Häusern, Aufzug, KfW-Darlehen), Bahnhofstraße 12 (Mietobjekt, 12 Einheiten, Erbengemeinschaft) und Wohnpark Nordlicht (Mietobjekt, 100 Einheiten in sieben Häusern) mit Eigentümern bzw. Mietern, Mietverträgen (Leerstand, Kündigungen, Staffel- und Indexmiete), zwölf Monaten Hausgeld- bzw. Mietsoll mit Bankumsätzen (Rückstände, unzugeordnete Umsätze), Kontenplan, Buchungen zweier Jahre, Wirtschaftsplänen, Rechnungen in allen Zuständen, Handwerkern, Tickets, Versammlungen mit Beschlüssen und Protokoll, Umlaufbeschluss, Zählern mit zwei Ständen, Anlagen, Prüfserien, Versicherungen, Wartungsverträgen, Bauteilen, Inseraten, Interessenten, Terminen, Mitarbeitern. Alle Daten erfunden, Fristen relativ zum Erzeugungstag. Rundgang `tests/render-test.js`: 231 Ansichten mit diesem Bestand, 0 Fehler, 0 Rohwerte; jede Ansicht unter 100 ms, die Fristen-Automatik unter einer Sekunde. `PRUEFLISTE.md`: 179 Unterpunkte plus elf Abläufe zum Abhaken beim gemeinsamen Durchgang. Dabei geändert: der Anruf-Assistent zeigt in der Einheitenliste nur die Straße des Objekts (statt der ganzen Adresse). Für die Weitergabe noch offen (nicht Technik): juristische Durchsicht der Vertrags- und Schreibenvorlagen, Nutzungsbedingungen, Datenschutzhinweis.

**Nachtrag 16.12.2026 – Wohnberechtigungsschein (WBS) nach Bundesland:** Die Länder regeln den WBS unterschiedlich (Baden-Württemberg eine Grenze, Bayern Stufe I bis III, Nordrhein-Westfalen Einkommensgruppe A/B, Berlin WBS 100 bis 220, Hamburg drei Förderwege usw.). Umgesetzt: (1) Bundesland aus Postleitzahl und Ort des Objektnamens (`plzLand`, mit Ausnahmebereichen an den Landesgrenzen, z. B. Ulm/Neu-Ulm, Norderstedt, Bremerhaven), von Hand überschreibbar; (2) Regelwerk je Land als Startwert (`WBS0`: Stufen mit Grenze für 1 und 2 Personen, je weitere Person, je Kind, Stand und Quelle), unter ⚙ Einstellungen änderbar, mit Probe-Rechner; (3) Karte „Wohnberechtigung (WBS)“ im Reiter Stammdaten, nur für Miet-, Sondereigentums- und Garantiemietverwaltung: je Einheit Belegungsbindung, geforderte Stufe, Bindungsende, Marke im Anruf-Assistenten; (4) Selbstauskunft mit Kindern, WBS, Stufe, Gültigkeit und Spalte „Wohnberechtigung“ (Schein fehlt, abgelaufen, Stufe passt nicht, passt; ohne Schein Schätzung der Stufe nach Einkommen). Die Zahlen stammen aus den Bekanntmachungen der Länder und öffentlichen Übersichten (Stand je Land 2025/2026) und sind vor dem Einsatz abzugleichen; bei Brandenburg, Bremen, Mecklenburg-Vorpommern, Sachsen-Anhalt, Schleswig-Holstein und Thüringen sind einzelne Zuschläge aus den Quellen abgeleitet (im Hinweis je Land vermerkt). Tests W1–W5 (152 gesamt). Noch offen: das öffentliche Bewerbungsformular mit Inseratsseite für den Server-Betrieb; Entwurf zum Durchgehen in `BEWERBUNGSFORMULAR.md`.

Hinweis: Die Intervalle sind Regelwerte aus den genannten Vorschriften (Stand Dezember 2026) und zum Teil Landesrecht. Vor dem ersten Einsatz jede Frist gegen die aktuelle Fassung prüfen; Abweichungen unter ⚙ Einstellungen eintragen.
Priorität: **1** = zuerst (spart jede Woche Zeit oder vermeidet Haftung), **2** = danach, **3** = nice to have.
Aufwand: klein = ein Nachmittag, mittel = ein bis drei Tage, groß = eine Woche und mehr.

## Was es schon gibt (damit nichts doppelt gebaut wird)

Rechnungszuordnung zu Aufträgen, Mahnlauf als Vorgangskette, Index- und Staffelmiete, Wiedervorlagen, Mieter- und Eigentümerportal mit Meldungen und Uploads, nächtliche Prüfung und E-Mail-Abruf auf dem Server, Kontoabruf und Zahlungen (FinTS, EBICS, finAPI, GiroCode), E-Rechnung-Import, Serienbriefe, ETV mit Einladung, Abstimmung, Beschluss-Sammlung und Protokoll, Wirtschaftsplan, Jahres- und Einzelabrechnung, Vermögensbericht, Heizkosten- und Nebenkostenabrechnung, CO2-Aufteilung, Messdienst-Datenaustausch, Übergabeprotokoll mit Unterschrift, OpenImmo-Export, Wohnungsgeberbestätigung, GwG, DSGVO, Aufbewahrung, Schlüssel, Zeiterfassung, Urlaub, Zwei-Faktor-Anmeldung, Datensicherung, DATEV-Export, Anlage V, Jahresend-Check, Bankanbindungs-Anleitungen.

## A. Automatisierung ohne KI

| # | Was | Prio | Aufwand | Warum |
|---|-----|------|---------|-------|
| A1 | **Lernende Bankzuordnung**: Zuordnungsregeln aus IBAN + Verwendungszweck merken, beim nächsten Auszug automatisch anwenden, nur Ausreißer zur Prüfung | 1 | mittel | Größter wöchentlicher Zeitfresser |
| A2 | **Mahnlauf von selbst starten**: nach jedem Kontoabgleich fehlende Mieten erkennen, nach Karenz Zahlungserinnerung als Entwurf, Stufen 2 und 3 mit Verzugszinsen, Freigabe bleibt beim Admin | 1 | mittel | Rückstände werden heute nur bemerkt, wenn jemand nachsieht |
| A3 | **Wiederkehrende Pflichten als Serie**: je Objekt Intervall und letztes Datum (Rauchwarnmelder, Legionellen, Heizungswartung, Aufzug, Begehung, Winterdienst-Bereitschaft); Ticket entsteht automatisch, bei Erledigung nächste Runde | 1 | klein | Verkehrssicherung und Haftung; heute nur Listen ohne Serie |
| A4 | **Mieterhöhung erkennen**: Software meldet, wenn eine Erhöhung möglich ist (15-Monats-Sperre, Kappungsgrenze, Mietspiegel) und legt das Schreiben als Entwurf an; VPI für Indexmieten monatlich vom Statistischen Bundesamt abrufen | 2 | mittel | Heute nur Rechner, der angestoßen werden muss |
| A5 | **Zählerstände über das Portal**: Mieter meldet Stand mit Foto, Plausibilitätsprüfung (nicht kleiner, kein Sprung), Übernahme | 2 | mittel | Spart Ablesetermine |
| A6 | **Jahreslauf im Hintergrund**: Betriebskosten-, Hausgeld- und Jahresabrechnung als Entwurf erzeugen, sobald alle Buchungen des Jahres da sind; Admin gibt frei | 2 | mittel | |
| A7 | **Portal-Meldung → Ticket** mit Objekt, Einheit, Kategorie automatisch, Handwerker-Vorschlag aus der Kartei nach Gewerk | 2 | klein | |
| A8 | **Kalenderabo (ICS-Feed)** vom Server für Termine, Fristen und Wiedervorlagen aufs Handy | 2 | klein | ICS-Export existiert, aber kein Abo |
| A9 | **E-Mail an Hausmeister** bei Ablesung, Begehung, Winterdienst (Text ist vorbereitet, Versand fehlt) | 2 | klein | |
| A10 | **Rechnungsfreigabe-Kette**: Rechnung geht automatisch an den zuständigen Mitarbeiter, Erinnerung nach 5 Tagen, Skonto-Warnung vor Ablauf | 2 | klein | |
| A11 | **Nebenkosten-Vorauszahlung automatisch anpassen** nach Abrechnung (§ 560 Abs. 4 BGB), Schreiben als Entwurf | 2 | klein | Rechner existiert, Anstoß fehlt |
| A12 | **Kautionsrückzahlung-Automatik**: 6 Monate nach Auszug Erinnerung, Abrechnung als Entwurf, Zinsen gerechnet | 3 | klein | |
| A13 | **Versicherungs-Ablauf** und Kündigungsfristen aller Verträge (Wartung, Versicherung, Messdienst, Verwaltervertrag) in einer Liste mit Tickets 60 Tage vorher | 3 | klein | Teils vorhanden, nicht einheitlich |

## B. Fachlich und rechtlich fehlend

| # | Was | Prio | Aufwand | Warum |
|---|-----|------|---------|-------|
| B1 | **Änderungsprotokoll (Audit-Log)**: wer hat wann was geändert, mit Wiederherstellen einzelner Datensätze (Papierkorb) | 1 | mittel | Bei mehreren Nutzern unverzichtbar; Beweis bei Streit; GoBD |
| B2 | **Liquiditätsplanung je Objekt / WEG**: erwartete Einnahmen und Ausgaben der nächsten 12 Monate, Warnung, wenn das Konto ins Minus läuft; Erhaltungsrücklage gegen Instandhaltungsplan | 1 | mittel | Fehlt ganz |
| B3 | **GEG / Heizungstausch-Planung**: je Objekt Heizungsart und Baujahr, 65-%-Pflicht bei Austausch, Fristen der kommunalen Wärmeplanung, Förderprogramme (KfW, BAFA) mit Antragsfristen | 1 | mittel | Jede WEG muss das in den nächsten Jahren entscheiden |
| B4 | **Online-/Hybrid-ETV**: Abstimmung über das Portal, Vollmachten digital, Ergebnis direkt in die Beschluss-Sammlung | 2 | groß | Seit 2024 (§ 23 WEG) zulässig, heute nur Feld „Form“ |
| B5 | **Instandhaltungsplan mit Bauteilen**: Dach, Fenster, Heizung, Fassade mit Baujahr, Lebensdauer, geschätzten Kosten; Zeitstrahl 10 Jahre, speist die Rücklage | 2 | mittel | Bisher nur Rücklagenberechnung ohne Bauteile |
| B6 | **Rechtsfälle**: Akte je Streit (Anwalt, Gericht, Aktenzeichen, Fristen, Kosten, Status) mit Verbindung zu Mieter und Forderung | 2 | klein | Räumungsklage und Mahnbescheid sind nur Hinweise |
| B7 | **Mietausfall- und Kautionsversicherung** je Vertrag erfassen, Mietausfall automatisch melden | 3 | klein | |
| B8 | **Mieterwechsel-Kette**: Kündigung → Nachmieter → Übergabe → Kaution → Abrechnung → Zählerwechsel als eine Vorgangskette (Neuvermietung existiert, der Auszug nicht) | 2 | mittel | |
| B9 | **Eigentümerwechsel-Kette**: Grundbuch, Hausgeld-Abgrenzung, Portal-Zugang, Beschluss-Sammlung informieren | 3 | klein | |
| B10 | **Barrierefreiheit und Ladestationen**: Anspruch des Mieters/Eigentümers (§ 554 BGB, § 20 WEG) als Vorgang mit Musterantwort | 3 | klein | |
| B11 | **Mehrere Verwaltungen (Mandanten)** in einer Installation mit getrennten Daten | 3 | groß | Nur nötig, wenn für andere verwaltet wird |

## C. Bedienung und Technik

| # | Was | Prio | Aufwand | Warum |
|---|-----|------|---------|-------|
| C1 | **Als App aufs Handy (PWA)**: Startbildschirm-Symbol, offline lesen, Fotos direkt aus der Kamera in Ticket oder Begehung | 1 | mittel | Hausmeister und Begehung laufen am Handy |
| C2 | **Push-Benachrichtigung** bei neuer Portal-Meldung, Mahnstufe, Frist (Web-Push vom Server) | 2 | mittel | |
| C3 | **Globale Suche** über alles (Mieter, Objekt, Rechnung, Schreiben, Ticket) mit einem Feld | 1 | klein | Schnellster Weg durch eine so große Software |
| C4 | **Startseite „Heute“ als Cockpit**: offene Freigaben, Rückstände, Fristen, neue Portal-Meldungen, Kontostand auf einen Blick | 1 | klein | Tickets › Heute zeigt nur Vorgänge |
| C5 | **Aufräumen der Menüs**: über 100 Unterreiter; selten Genutztes unter „Mehr“, Favoriten je Nutzer | 2 | mittel | |
| C6 | **Rollen feiner**: Hausmeister sieht nur Tickets und Zähler, Buchhaltung nur Finanzen, Beirat nur seine WEG | 2 | mittel | Rechte je Modul existieren, Rollenvorlagen nicht |
| C7 | **Datenimport aus anderer Software** (CSV-Assistent für Objekte, Einheiten, Mieter, Konten) | 2 | mittel | Für den Umstieg |
| C8 | **Automatische Updates des Servers** mit Rückfallversion | 3 | klein | |
| C9 | **Tests für die Fachlogik** (Abrechnung, Mahnlauf, Fristen) als feste Testdatei, damit Änderungen nichts kaputtmachen | 1 | mittel | Heute nur Bank und QR getestet |

## D. Mit KI (später, braucht Modellschlüssel auf dem Server)

| # | Was | Prio | Warum KI |
|---|-----|------|----------|
| D1 | **Posteingang lesen**: Brief, E-Mail, Portal-Meldung → Ticket mit Objekt, Kategorie, Dringlichkeit, Antwortentwurf; Mängel → Handwerkerauftrag als Entwurf | 1 | Freitext verstehen |
| D2 | **Rechnungen als PDF oder Foto** auslesen und zuordnen (heute nur XRechnung/ZUGFeRD) | 1 | Belege ohne Struktur |
| D3 | **Fragen an die eigenen Daten** („welche Mieter ohne Erhöhung seit 2 Jahren“, „Instandhaltung Haus A 2025“) | 2 | |
| D4 | **Übergabeprotokoll und Begehung per Sprache** diktieren | 2 | |
| D5 | **ETV-Protokoll und Beschlussvorschläge** aus Tagesordnung und Notizen | 2 | |
| D6 | **Plausibilitätsprüfung** von Abrechnungen: Abweichung vom Vorjahr mit Begründung | 2 | |
| D7 | **Schreiben formulieren**: Antwort auf Mieterbeschwerde im Ton der Verwaltung, Mahnung mit Bezug auf die Historie | 3 | |
| D8 | **Telefonnotiz → Ticket**: Gesprächsnotiz eintippen oder diktieren, KI legt Vorgang an | 3 | |

Grundsatz für alle KI-Punkte: Die KI bereitet vor, ein Mensch gibt frei. Rechtswirksame Erklärungen (Kündigung, Mieterhöhung, Zahlung) nie ohne Freigabe.

## Empfohlene Reihenfolge

1. **A1 Bankzuordnung, A2 Mahnlauf, A3 Pflichten-Serie** – sparen sofort Zeit, legen Daten für spätere KI an.
2. **B1 Änderungsprotokoll, C9 Tests** – Sicherheit, bevor mehr Nutzer und Automatik dazukommen.
3. **C3 Suche, C4 Cockpit, C1 PWA** – Bedienung.
4. **B2 Liquidität, B3 GEG-Planung, A4 Mieterhöhung** – fachlich.
5. **A5 bis A13, B4 bis B10, C2, C5 bis C8** – nach Bedarf.
6. **D1 und D2** als erste KI-Funktionen, sobald ein Modellschlüssel da ist.
