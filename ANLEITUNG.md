# Hausverwaltung mit Wissen – Anleitung zu den fünf Bausteinen

Stand 23.12.2026. Diese Anleitung erklärt die Bausteine Fristenübersicht, Versammlungsprotokoll, Inserieren, Objektablage und Zeiterfassung sowie die fünf Verbindungen zwischen ihnen. Sie steht in der Software unter Einstellungen › Tutorial-Modus › „Anleitung lesen“ (druckbar, im Druckdialog „Als PDF speichern“) und als Datei ANLEITUNG.md im Programmordner. Kein Pflichtdurchlauf: Der Tutorial-Modus und die Touren je Reiter sind ein Angebot.

Grundregeln aller Bausteine: Alles baut auf den vorhandenen Daten auf, nichts wird doppelt geführt. Künstliche Intelligenz läuft, wo möglich, auf dem eigenen Server; alles funktioniert auch ohne sie. Die Software schlägt vor, ein Mensch bestätigt. Jede Änderung steht mit Person, Zeit, altem und neuem Wert im Änderungsprotokoll; vor Änderungen am Datenmodell wird gesichert, jeder Schritt ist rückgängig zu machen.

## 1. Fristenübersicht (Reiter „Fristen“)

- **Übersicht**: Matrix Objekte × Themen (Versammlung, Jahresabrechnung WEG, Wirtschaftsplan, Betriebs-/Nebenkosten, Heizkosten) mit Jahr vor/zurück und Objektfilter. Jede Zelle hat Stufen (zum Beispiel Versammlung: offen → geplant → eingeladen → durchgeführt → Protokoll versendet ✓). Ein Klick schaltet eine Stufe weiter, „Rückgängig“ geht zurück; „entfällt“ ist grau ohne Warnung.
- **Ampel**: 6 Wochen vor dem Termin wird die Zelle gelb, 4 Wochen vorher rot, überschritten rot mit orangem Rahmen. Vorlaufzeiten und Fristen stehen unter „Gesetzliche Fristen (anpassbar)“ und je Objekt.
- **Versammlung als Drehscheibe**: Der Soll-Termin wird aus dem Vorjahr abgeleitet (gleiches Datum ein Jahr später, nächster gleicher Wochentag); ohne Vorjahr gilt der 31.12. Die Versammlungszelle zeigt, was noch fehlt (Abrechnung, Wirtschaftsplan, Tagesordnung, Einladung 3 Wochen plus 4 Tage Post). Dafür gibt es keine getrennten Meldungen.
- **Zuständigkeit**: Objektbetreuer, sonst Verwalter, sonst Sammelpostfach. Ist die Person abwesend, geht alles an die Vertretung, sonst an Vorgesetzte – automatisch.
- **Glocke und Tagesmail**: Die Glocke oben rechts zeigt einen roten Punkt mit Zahl für eigene Fristen und Aufgaben (Vorgabe 14 Tage vorher und überfällig, einstellbar). Fristen bleiben, bis sie erledigt sind. Jede Person bekommt morgens eine Mail mit ihren Fristen, wenn etwas ansteht; nur Vorgesetzte oder Admin schalten sie je Person ab.
- **Feiertage**: immer nach dem Bundesland des Objekts, Rückfall Bundesland der Verwaltung.
- **Jahresplaner, Verträge & Versicherungen, Fristen-Automatik**: ziehen aus Büro und Tickets hierher um; die alten Stellen verweisen auf den Reiter.

## 2. Versammlungsprotokoll (Objekte › Eigentümerversammlungen › Protokoll)

- **Vorbereitung**: Planung mit Soll-Termin, Tagesordnung, Einladung; Stufen und Ampel in der Fristenübersicht.
- **Anwesenheit und Einwilligungen auf dem Tablet**: Unterschrift mit Finger oder Stift für Anwesenheit und für die Einwilligung in Mitschrift und Tonaufnahme (getrennte Häkchen). Ohne Einwilligung aller Anwesenden läuft keine Mitschrift und keine Aufnahme; kommt jemand später, pausiert die Aufnahme bis zur Einwilligung.
- **Tonaufnahme und Spracherkennung**: Aufnahme auf dem eigenen Server (verschlüsselt), Spracherkennung mit whisper.cpp lokal; Live-Mitschrift je Tagesordnungspunkt. Die KI schreibt den Entwurf der Niederschrift, erfindet nichts, lässt Zahlen und Uhrzeiten unverändert und markiert Unsicheres mit „[prüfen]“; der Mensch gibt frei.
- **Beschlüsse**: je TOP mit Ja/Nein/Enthaltung, Stimmprinzip je Objekt (Vorgabe Köpfe, § 25 Abs. 2 WEG), Beschluss-Sammlung wird gefüllt.
- **Versammlung schließen**: Das Programm fragt nach dem Unterschriftstermin in den Verwaltungsräumen (§ 24 Abs. 6 WEG: Versammlungsleitung, ein Eigentümer, Beiratsvorsitz). Bereitwillige Eigentümer werden aus der Anwesenheitsliste markiert und per Mail mit Termin (ICS), Portal oder Brief eingeladen; der Termin landet im Outlook der Leitung (Microsoft 365) oder als ICS-Datei.
- **Nach der Unterschrift**: Scan → Objektablage (Ordner Protokolle) → Versand an alle Eigentümer mit Verteilerprüfung → Stufe „Protokoll versendet“ ✓.
- **Löschung**: Tonaufnahme und Mitschrift löscht der Nachtlauf zwei Monate nach der Versammlung automatisch (Einwilligungstexte sagen das); bei einer laufenden Beschlussanfechtung (Rechtsfall zur Versammlung) bleibt alles, bis der Fall geschlossen ist.

## 3. Inserieren (Vermietung › Inserate, Exposé, Portale, Anfragen)

- **Eine Anzeige, alle Kanäle**: Titel, Texte, Lage, Ausstattung, Preis, Bilder, Energieausweis einmal im Exposé pflegen. Ein Klick veröffentlicht auf allen angebundenen Portalen und der eigenen Website (Adresse /mieten) zugleich; Pausieren und Deaktivieren ebenso.
- **Recht „Inserate veröffentlichen“**: Der Admin vergibt es je Mitarbeiter. Wer es nicht hat, bereitet vor und legt „zur Veröffentlichung vor“; die Berechtigten bekommen eine Glocke, bestätigen die Kosten und veröffentlichen. Der Server prüft das Recht.
- **Portale**: ImmoScout24 (Schnittstelle, Zugangsdaten des Verwaltungsvertrags nötig), Immowelt (OpenImmo per FTP), Kleinanzeigen (nur mit gewerblichem Paket, OpenImmo per FTP; Deaktivieren löscht dort die Anzeige – das Programm fragt vorher), eigene Website (ohne Vertrag). Weitere Portale später über die Browser-Erweiterung. Die Anbindung an die echten Portale ist mit den Zugangsdaten des Kunden einzurichten und war ohne diese nicht gegen die Live-Portale geprüft.
- **Energieausweis**: Pflichtangaben werden vor der Veröffentlichung geprüft (einschließlich der Regel ab 1.1.2027); ein ablaufender Ausweis erzeugt ein Ticket.
- **Anfragen**: Eingehende Anfragen aus Portalen, Website und Postfach laufen gestaffelt unter Anfragen zusammen (Besichtigung, Selbstauskunft, Bewerbung).
- **Nach dem Vertrag**: Mit dem unterschriebenen Mietvertrag wird das Inserat überall deaktiviert; die Kette „Kündigung“ (Vermietung › Kündigungen) legt das Inserat vorher als Schritt an.

## 4. Objektablage (Büro › Dokumentenablage; beim Objekt unter Unterlagen)

- **Einrichtung einmalig** (Einstellungen › Objektablage): nummerierter Vorschlag je Verwaltungsart mit vorbelegter Zuordnung Dokumentart → Ordner, eigene Struktur oder Ordner aus einer ZIP-Datei. Objektordner heißen „Nummer Name, PLZ Ort“; der Dateiname entsteht aus wählbaren Bausteinen (Vorgabe „JJJJ-MM-TT Art Absender Betreff“).
- **Eingang**: Datei ziehen, auswählen oder aus dem Posteingang. Regeln erkennen Art, Objekt, Einheit, Datum, Abrechnungsjahr, Absender und Betreff; Scans ohne Textebene liest die Texterkennung (Tesseract, lokal auf dem Server). Einzeln oder gesammelt bestätigen; „Nicht zuordenbar“ geht mit Grund zurück. Nichts wird überschrieben, alles steht im Ablagejournal mit Rückgängig.
- **Beim Objekt**: Die Unterlagen eines Objekts stehen im Reiter Unterlagen des Objekts, nach Ordnern.
- **Vertraulichkeit und Leserecht**: Vorgabe: alle lesen alles. Der Admin kann je Mitarbeiter einschränken (Stufe normal / vertraulich / streng vertraulich, Objekte oder Ordner ausnehmen). Personalakten sind streng vertraulich (Person selbst, Vorgesetzte, Admin, Personalrolle). Der Server prüft das Leserecht je Datei.
- **Aufbewahrung und Löschliste**: Vorgaben je Ordner (Belege 8 Jahre, Abrechnungen/Verträge/Abschlüsse 10 Jahre nach Ende, Schriftverkehr 6 Jahre, Beschlüsse und Protokolle dauerhaft). Einmal im Jahr erstellt der Nachtlauf die Löschliste; nur der Admin gibt frei, abgewählte Einträge kommen im Folgejahr wieder.
- **Bestehende Ordner**: Alte Ablage-Ordner je Objekt werden erst nach Vorschau und Bestätigung in den neuen Baum überführt, mit Rückgängig.

## 5. Zeiterfassung (Firma › Arbeitszeit, Urlaub, Krankmeldungen, Lohn-Export, Überstunden)

- **Stempeluhr**: Start, Pause, Weiter, Ende am PC oder Handy. Ohne Verbindung läuft die Uhr weiter und gleicht sich beim nächsten Kontakt ab. Eine vergessene Uhr schließt der Nachtlauf; die Person trägt die Zeit dann von Hand ein.
- **Regelarbeitszeit**: je Wochentag für die Verwaltung (leer = Wochenstunden ÷ 5), Abweichung je Person im Organigramm. Feiertage immer nach dem Bundesland des Arbeitsorts der Person, sonst der Verwaltung; örtliche Feiertage als Schalter.
- **Arbeitszeitgesetz nur als Hinweis**: zu kurze Pause (ab 6 h 30 Minuten, ab 9 h 45 Minuten), mehr als 10 Stunden, weniger als 11 Stunden Ruhezeit. Nichts wird gesperrt oder geändert; Admin und Vorgesetzte sehen den Hinweis einmal über die Glocke.
- **Kernarbeitszeit**: Schalter mit Zeiten und Kernpause, Abweichung je Wochentag oder Person. Fehlt jemand in der Kernzeit, trägt die Person einen Grund ein; Admin und Vorgesetzte sehen ihn.
- **Urlaub**: Konto je Jahr (Anspruch, Übertrag nur Admin, genommen, beantragt, Rest), halbe Tage, Sonderurlaub und unbezahlte Tage ohne Kontoabzug. Die Person beantragt, Vorgesetzte oder Admin genehmigen – nie die Person selbst, der Server prüft das.
- **Krankmeldung**: Dauer, Attest, „Kind krank“. Vorgesetzte bekommen Glocke und Mail; andere sehen nur „abwesend von–bis“. Krankheitstage mindern das Soll.
- **Leserecht je Datensatz**: Jede Person sieht nur ihre eigenen Zeiten, Vorgesetzte ihr Team, der Admin alles; der Server filtert und prüft dieselbe Regel.
- **Monatsabschluss**: Der Admin schließt einen Monat ab; danach ändern Mitarbeiter dort nichts mehr.
- **Lohnexport**: DATEV LODAS (Bewegungsdaten) und Lohn und Gehalt (ASCII mit Importbeschreibung) mit Berater-, Mandanten- und Lohnartnummern aus den Einstellungen. Beide Formate sind nach den veröffentlichten DATEV-Beschreibungen gebaut und gegen DATEV ungeprüft – vor dem ersten Einsatz mit dem Steuerberater abstimmen.
- **Microsoft 365**: Genehmigter Urlaub und Krankheit lassen sich als Termin „abwesend“ und Abwesenheitsnotiz in das Postfach der Person eintragen, wenn die IT die Postfächer über eine Sicherheitsgruppe freigegeben hat; sonst Verwaltungskalender und Text zum Einfügen.
- **Bonus**: Bonusbudget und Bonusschreiben sind abgeschaltet, bis der Admin bestätigt, dass die Bonusregel rechtlich geprüft ist. Die Kennzahl „Umsatz je Stunde“ bleibt sichtbar.

## 6. Die fünf Verbindungen

1. **Neues Objekt** → Ordner in der Objektablage, Zeilen in der Fristenübersicht, Zuständige mit Vertretung – ohne weiteres Zutun.
2. **Heizkostenabrechnung gescannt** → Eingang erkennt Art, Objekt und Jahr → Ablage im Ordner Abrechnungen → Vorschlag „Abrechnung eingegangen“ in der Fristenübersicht.
3. **Versammlung beendet** → Unterschriftstermin mit Einladungen → Scan ins Protokollordner → Versand an alle Eigentümer → Stufe „Protokoll versendet“ → Löschung von Ton und Mitschrift nach zwei Monaten.
4. **Kündigung erfasst** → Kette „Kündigung“ mit Fristen → Inserat entsteht → Vorlegen und Kostenbestätigung → Veröffentlichung überall → Deaktivierung nach dem Vertrag.
5. **Mitarbeiter abwesend** → Krank- oder Urlaubsmeldung → Glocke und Mail an Vorgesetzte → Aufgaben und Fristen gehen an die Vertretung → Outlook-Kalender und Abwesenheitsnotiz.

Jede Verbindung ist im Tutorial-Modus eine Tour im Reiter, in dem sie beginnt (Objekte, Büro, Objekte, Vermietung, Firma), und steht unter ? › Alle Anleitungen.

## 7. Tutorial-Modus

- Einschalten unter Einstellungen › Tutorial-Modus (Admin). Dann erscheinen Übungsdaten, alle mit 🎓 markiert: zwei Objekte (WEG und Mietobjekt) mit Einheiten, Eigentümern und Mietern, zwei Kolleginnen und Kollegen mit Urlaub und Arbeitszeiten, zwei Aufgaben, eine geplante Versammlung und eine Heizkostenabrechnung im Eingang. Echte Daten bleiben unberührt.
- Oben im Inhalt steht die Tutorial-Leiste. „Tour starten“ führt Schritt für Schritt durch den Reiter, in dem man gerade ist; man wechselt den Reiter ganz normal und startet dort die nächste Tour. Du klickst selbst, „Weiter“ geht einen Schritt vor, Esc beendet.
- Ausschalten entfernt alle Übungsdaten wieder, auch Einträge, die mit ihnen entstanden sind (Tickets der Fristen-Automatik, Journal, Glocke).
- Der Assistent (Taste ? oder Knopf oben) beantwortet jederzeit „Wie mache ich …?“ mit einem Weg durch die Software.

## 8. Vor dem ersten echten Einsatz

Fristen, Arbeitszeit, Tonaufnahme, Mitarbeiterdaten und Bonus müssen vor dem ersten echten Einsatz rechtlich geprüft werden (Datenschutz, Arbeitszeitgesetz, Mitbestimmung, WEG-Recht). Der Lohnexport ist mit dem Steuerberater abzustimmen, die Portalanbindungen sind mit den Zugangsdaten des Kunden einzurichten, Microsoft 365 braucht die Freigabe durch die IT. Fragen beantwortet der Hersteller; Änderungen an den Vorgaben stehen unter Fristen › Gesetzliche Fristen (anpassbar) und Einstellungen.

## 9. Wo finde ich was

| Aufgabe | Weg |
|---|---|
| Fristen aller Objekte | Fristen › Übersicht |
| Vorlaufzeiten und gesetzliche Fristen ändern | Fristen › Gesetzliche Fristen (anpassbar) |
| Versammlung durchführen und schließen | Objekte › Eigentümerversammlungen › Protokoll |
| Inserat anlegen, vorlegen, veröffentlichen | Vermietung › Inserate / Exposé / Portale |
| Scan ablegen | Büro › Dokumentenablage › Eingang |
| Ablage einrichten, Löschliste freigeben | Einstellungen › Objektablage |
| Arbeitszeit stempeln | Firma › Arbeitszeit |
| Urlaub beantragen oder genehmigen | Firma › Urlaub |
| Krank melden | Firma › Krankmeldungen |
| Monat abschließen, Lohnexport | Firma › Lohn-Export |
| Regelarbeitszeit, Kernzeit, Lohnarten, Bonus-Schalter | Einstellungen › Zeiterfassung |
| Übungsdaten und Touren | Einstellungen › Tutorial-Modus |
| Aufbewahrung Belege (Löschsperre der Dateien auf dem Server) | Einstellungen › Gesetzliche Fristen (anpassbar); Festschreiben unter Büro › GoBD |
| Lastschrift-Vorankündigung erzeugen, Einzug eines Zahlers von Hand aussetzen | Zahlungen › Lastschriften (Karte „Vorankündigung“) bzw. Zahlungen › Mandate; Frist unter Einstellungen › Gesetzliche Fristen |
| Löschfrist für abgelehnte Bewerber (Vorgabe 90 Tage, § 21 Abs. 5 AGG) | Einstellungen › Gesetzliche Fristen (anpassbar); Löschvorschläge in den Einstellungen, Karte „Datenqualität und Datenschutz“ |
| Wohnungsübergabe: Checkliste für Ein- und Auszug, Übergabeprotokoll mit Räumen, Zählern, Schlüsseln, Fotos und Unterschriften | Vermietung › Vermarktung › Übergaben (Knöpfe „Checkliste“ und „Protokoll“); aus den Vorgangsketten Ein- und Auszug öffnet sich das Protokoll von selbst |
| Zweite Freigabe für Überweisungsläufe (Vier-Augen-Prinzip): ab Betrag, immer oder nie; Vorgabe ab 5.000 € je Lauf oder Einzelzahlung | Einstellungen › Regeln (Admin-Bereich); Freigabe unter Zahlungen › Überweisungen, Liste „Überweisungsläufe“, Knopf „Zweite Freigabe“; Hinweis in Glocke, Cockpit und Zahlungs-Übersicht |
| Fremdgeld prüfen: Objektkonten, Rücklagenkonten und Kautionen getrennt vom Konto der Verwaltung | Zahlungen › Fremdgeld; Rücklagenkonto im Objekt (Stammdaten), Kautionskonto im Mietvertrag oder direkt in der Tabelle |
| Ersteinrichtung: Firmendaten, Admin, Logo und Briefbogen beim ersten Start; später nur durch den Admin änderbar | Dialog beim ersten Start („Später“ möglich, das Cockpit erinnert); Einstellungen › Firmendaten (Knopf „Einrichtungsdialog öffnen“) und Logo und Rechnungsdaten (Briefbogen) |
| Mietvertrag aus Bausteinen erstellen (Wohnraum oder Gewerbe), als Text kopieren oder als PDF auf dem Briefbogen ausgeben; Bausteine bearbeiten, eigene Klauseln anlegen, Vorlage als Textdatei hochladen | Vermietung › Mietverträge („Mietvertrag erstellen“) und Verträge › Anruf-Assistent; Bausteine unter Vorlagen › Vertragsbausteine (nur Admin) |
| Vertragsablauf in drei Schritten: Bausteine anhaken, Werte abfragen (Miettyp, Umsatzsteuer, Wertsicherung, Laufzeit, Optionen, Kündigungsfrist, Kaution mit Konto und Verwendungszweck, Verzugszins, Konkurrenzschutz mit Nutzungszweck), Text prüfen, PDF, Entwurf in der Akte; die Werte stehen danach im Mietvertrag | Vermietung › Mietverträge („Mietvertrag erstellen“); Verträge › Anruf-Assistent („Speichern und Werte abfragen“); Verträge › Entwürfe („Vertragsablauf“) |
| Mietbestandteile und Umsatzsteuer je Vertrag (Kaltmiete, Nebenkosten und weitere Zeilen mit eigenem USt-Häkchen), Vermieter am Objekt (Privatperson, Unternehmen oder eigene Verwaltung), Dauermietrechnung als E-Rechnung (XRechnung oder ZUGFeRD, Format in der Ersteinrichtung), beenden zum Datum mit Korrekturrechnung | Vermietung › Mietverträge („Bestandteile / USt“); Objekt › Stammdaten (Karte Vermieter) und Buchhaltung (Karte Umsatzsteuer mit internen Konten); Einstellungen › E-Rechnung; die Glocke erinnert an fehlende oder veraltete Dauermietrechnungen |
| Indexanpassung: fällige Verträge, neue Miete mit Rechenweg, Mitteilungsschreiben in der Akte, Versand per E-Mail, Mieterportal oder Post (Textform oder Schriftform je Vertrag), Buchung der neuen Miete durch die Software ab dem Stichtag | Vermietung › Mieterhöhung (Tabelle Indexmietverträge, „Index anpassen“); Form der Mitteilung im Vertragsablauf Schritt 2; die Glocke erinnert an Prüfung, Versand und Buchung |
| Vertragsfristen Gewerbe: Laufzeitende, letzter Kündigungstermin, Optionsausübung; Kündigungsfrist als Monate und Termin, Optionen als Zeilen mit Datum; Erinnerung 12 und 6 Monate vorher | Fristen › Verträge & Versicherungen (Karte „Vertragsfristen Gewerbe“); Vertragsablauf Schritt 2; Erinnerungsmonate unter Einstellungen › Gewerbemiete |
| Kaution: Barkaution am Kontoauszug erkannt (Teilzahlungen, „eingegangen“ erst beim vollen Betrag) oder Bankbürgschaft mit Urkunde in der Objektablage; Eingang von Hand; Rückgabe der Urkunde nach Mietende | Vermietung › Kautionen (Karte „Kaution: Eingang und Bürgschaften“); Form der Kaution im Vertragsablauf Schritt 2; Stand auch in Zahlungen › Fremdgeld, im Mieter-Cockpit und in der Einzugs-Checkliste |
| Gewerbe im Tagesgeschäft: Verzugszins in Prozentpunkten und Pauschale 40 € im Mahnschreiben, Warnung „Konkurrenzschutz prüfen“ beim Nutzungszweck, kein § 558 für Gewerbe, DATEV-Konten für Mieterlöse mit USt und Umsatzsteuer (SKR04 oder SKR03), Umsatzsteuer aus Mieten je Monat | Zahlungen › Mahnwesen; Vertragsablauf Schritt 2; Vermietung › Mieterhöhung; Büro › DATEV-Export; Auswertung › USt-Optierung |
