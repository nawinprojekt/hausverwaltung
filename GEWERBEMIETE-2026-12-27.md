# Gewerbemiete (Nr. 16 der Feedbackliste) – Fragerunde vom 27.12.2026

Stand: Fragerunde abgeschlossen, Bau noch nicht freigegeben. Die Fragen wurden auf Wunsch des Auftraggebers einzeln am Telefon gestellt; die Antworten stehen hier in Abschnitt 2, der Bauplan in Abschnitt 3.

## 1. Ausgangslage (was es heute gibt)

- Einheitenarten: Wohnung, Gewerbe, Stellplatz / Garage. Verwaltungsarten mit Gewerbe gibt es seit den fünf Bausteinen vom 22.12.2026.
- Umsatzsteuer: ein Schalter je **Objekt** („Vermietung mit Umsatzsteuer“). Er schlägt 19 % auf alle Mieten des Hauses, nur in der Mietenliste; keine Rechnung an den Mieter, keine Wirkung in Sollstellung, Lastschrift, Mahnung oder Abrechnung.
- Mietvertrag (Datensatz): Einheit, Objekt, Mieter, Beginn, Ende, Kaltmiete, Nebenkostenvorauszahlung, Kaution mit Anlage, Zins und Datum, Staffel- und Indexmiete nach den Wohnraumregeln (§ 557b BGB, Jahresfrist, Schwelle aus den Regeln). Eine Miete je Vertrag, keine Teilbeträge.
- Vertragstext: eingebauter Entwurf „Mietvertrag (Entwurf)“ mit Platzhaltern in den Vorlagen, dort änderbar. Keine Vorlagen je Vertragsart, kein Hochladen eigener Vorlagen, keine anhakbaren Bausteine.
- Kaution: Kautionsarten (Konto, Bankbürgschaft, Kautionsversicherung, verpfändetes Sparbuch, Elternbürgschaft), Kautionskonto-Sicht und seit Nr. 9 die Fremdgeld-Sicht. „Kaution eingegangen“ wird in der Einzugs-Checkliste von Hand gesetzt; kein Abgleich mit dem Kontoauszug.
- Fristen: Versammlung, Jahresabrechnung, Wirtschaftsplan, Betriebskosten, Heizkosten. Keine Vertragsfristen (Laufzeitende, Optionen, Kündigungstermine).
- Mahnwesen: Verzugszinsen einheitlich 5 Prozentpunkte über dem Basiszins; die Wissensseite nennt die 9 Punkte im Geschäftsverkehr nur als Text.
- Mieterhöhung: Werkzeuge nach Mietspiegel und Kappungsgrenze (Radar, Berechnung, Schreiben) für alle Einheiten, auch Gewerbe.
- Nebenkosten: eine Abrechnung nach Betriebskostenverordnung mit Vorwegabzug für einzelne Einheiten; keine eigenen Kostenarten oder Perioden für Gewerbe.
- DATEV: Kontonummer aus dem Konto der Buchung, sonst Standardkonto; Vorgabe SKR04. Keine Trennung steuerpflichtiger Mieten.

## 2. Entscheidungen des Auftraggebers (27.12.2026, am Telefon)

Leitgedanke des Auftraggebers: **Der Vertragstext bleibt individuell.** Die Software liefert keinen eigenen Vertragstext mehr, die Verwaltung stellt ihre Vorlagen ein und schreibt oder ändert den Vertrag frei. Was das System später braucht, fragt die Software am Ende des Vertragsablaufs ab und trägt es in den Mietvertrag-Datensatz ein.

| Nr. | Thema | Entscheidung |
|---|---|---|
| E1 | Umsatzsteuer | Wird **je Einheit** gewählt, nicht je Objekt: Der Benutzer legt im Mietvertrag der Einheit fest, ob dort Umsatzsteuer anfällt. Sollstellung, Lastschrift, Mahnung und Abrechnung rechnen netto plus 19 %. Für diese Verträge erzeugt die Software die **Dauermietrechnung** als PDF bei Vertragsbeginn und bei jeder Änderung. |
| E2 | Mietbestandteile | Ja: Der Mietvertrag bekommt eine Liste von Mietbestandteilen (Bezeichnung, Fläche, Betrag, USt ja/nein je Teil). Sollstellung und Dauermietrechnung weisen sie einzeln aus, die Summe ist die Miete. |
| E3 | Vertragsvorlagen | Kein eingebauter Vertragstext. Die Verwaltung schreibt den Vertrag komplett individuell oder lädt ihre eigene Vorlage hoch, getrennt für Wohnraum- und Geschäftsmietvertrag, und hakt die gewünschten Bausteine einzeln an. Am Ende fragt die Software die Systemwerte ab (Beispiel: Umsatzsteuer ja/nein) und übernimmt sie in den Datensatz. |
| E4 | Wertsicherung | Im Vertragsablauf wird gewählt, ob eine Wertsicherungsklausel enthalten ist. Wenn ja, die Art: die zwei Standardwege **Indexierung** und **Staffelmiete** oder **benutzerdefiniert**. Bei benutzerdefiniert schreibt die Verwaltung die Klausel selbst und trägt später selbst ins System ein, wie sie läuft; die Software rechnet dafür nichts automatisch. |
| E5 | Umsatzmiete | Keine Berechnung in der Software. Wie die Umsatzmiete ausfällt und woran sie sich orientiert, wird in den Vertragstext geschrieben; das System merkt sich nur den Miettyp. |
| E6 | Laufzeit, Optionen, Kündigung | Im Vertrag frei formuliert. Am Ende werden feste Laufzeit, Optionen und Kündigungsfristen eingetragen, damit das System sie kennt. |
| E7 | Nebenkosten | Werden als Vorauszahlung eingetragen. Die Software rechnet die Gesamtmiete immer aus Netto-Kaltmiete, Nebenkosten und, wo gewählt, Umsatzsteuer zusammen. Gewerbe-Sonderformen (Pauschale, eigene Kostenarten, eigene Abrechnungsperiode) bleiben bei der heutigen Abrechnung mit Vorwegabzug, bis eine Verwaltung sie braucht. |
| E8 | Kaution | Höhe frei wählbar. Der Vertrag enthält eine feste Kautionsvereinbarung mit Verwendungszweck und der Bankverbindung, an die zu überweisen ist; Konto und Höhe werden ins System übernommen. **Das System prüft automatisch, ob die Kaution geleistet wurde** (Abgleich mit dem Kontoauszug über den Verwendungszweck). Im Gewerbe gelten die Wohnraumgrenzen nicht: keine Warnung über drei Monatsmieten, keine Zinspflicht. |
| E9 | Verzugszinsen | Bleiben individuell je Vertrag; keine automatischen 9 Punkte. |
| E10 | Mieterhöhung | Die Wohnraum-Mieterhöhung nach Mietspiegel erscheint bei Gewerbeverträgen gar nicht; dort gilt nur der Vertrag. |
| E11 | Konkurrenzschutz | Ein Häkchen im Vertrag: gesetzt = Konkurrenzschutz, nicht gesetzt = keiner. |
| E12 | DATEV | Mieten mit Umsatzsteuer landen auf einem eigenen Konto, getrennt von den steuerfreien Wohnungsmieten; die Kontonummern trägt die Verwaltung einmal ein. |

## 3. Bauplan in kleinen Schritten (Vorschlag, jeder Schritt ein Commit)

1. **Vertragsbausteine der Verwaltung** – *gebaut 27.12.2026.* Je Vertragsart (Wohnraum, Gewerbe) liefert die Software nur Grundbausteine: Vertragskopf und Mietsache (Pflicht), Mietdauer, Miete und Nebenkosten, Kaution mit Verwendungszweck und Konto, Salvatorische Klausel (Vorgabe, abwählbar) sowie die Wahlbausteine Indexmiete, Staffelmiete, Zahlungsverzug und Konkurrenzschutz (Gewerbe). Alle weiteren Klauseln legt die Verwaltung selbst an, bearbeitet und ordnet sie; eine Vorlage lässt sich als Textdatei hochladen (Abschnitte mit „§“ werden Bausteine). Platzhalter in doppelten geschweiften Klammern werden beim Erstellen gefüllt, offene Angaben erscheinen in eckigen Klammern. „Mietvertrag erstellen“ gibt den Text aus oder ein PDF auf dem Briefbogen; der eingebaute Entwurfstext und die festen Klauseln (Kleinreparaturen, Schönheitsreparaturen, Tierhaltung) sind entfernt. Entscheidung vom 27.12.2026: Salvatorische Klausel, Kaution und Mietzahlung mit Nebenkosten standardmäßig, sonst nur die besprochenen Wahlpunkte, der Rest individuell je Wohnraum und Gewerbe. Word-Dateien (.docx) erst später.
2. **Vertragsablauf mit Abfrage der Systemwerte.** Vorlage wählen, Bausteine anhaken, Text frei ändern, dann die Abfrage: Miettyp (Festmiete / Umsatzmiete als Text), Mietbestandteile, Nebenkostenvorauszahlung, Umsatzsteuer ja/nein, Wertsicherung (keine / Index mit Basisindex und Schwelle / Staffel / benutzerdefiniert mit Notiz), Laufzeit (Beginn, Ende oder unbefristet), Optionen (Anzahl, Dauer, Ausübungsfrist), Kündigungsfrist, Kaution (Höhe, Konto, Verwendungszweck), Verzugszins, Konkurrenzschutz mit Nutzungszweck. Werte in den Mietvertrag, Vertrag als PDF in die Objektablage; die bisherigen Felder bleiben für Altverträge.
3. **Umsatzsteuer und Dauermietrechnung.** Netto plus USt je Bestandteil in Sollstellung, Lastschrift, Mahnung, Abrechnung und Mietenliste; Dauermietrechnung mit den Pflichtangaben nach § 14 UStG (beide Parteien, Steuernummer oder USt-IdNr. des Vermieters, Rechnungsnummer, Datum, Leistung und Zeitraum, Netto, Steuersatz, Steuerbetrag, Hinweis auf die Dauer) bei Beginn und Änderung, Ablage beim Vertrag. Übernahme: Objekte mit „Vermietung mit Umsatzsteuer = ja“ setzen den Schalter einmalig bei ihren Gewerbeeinheiten.
4. **Wertsicherung im Gewerbe.** Indexierung mit Basisindex und Schwellenwert in Prozent (ohne Jahresfrist des Wohnraums), Prüfung gegen den gepflegten Verbraucherpreisindex, Meldung in Glocke und Fristen, Anpassungsschreiben mit Rechenweg. Staffel wie bisher. Benutzerdefiniert: Notiz plus Datum der nächsten Prüfung als Erinnerung. Hinweis im Ablauf auf das Preisklauselgesetz (Indexklausel braucht in der Regel mindestens zehn Jahre Bindung oder ein Verlängerungsrecht des Mieters).
5. **Vertragsfristen.** Neue Fristenart „Mietvertrag“: Laufzeitende, Ausübungsfrist jeder Option, letzter Kündigungstermin aus der Kündigungsfrist; Erinnerung zwölf und sechs Monate vorher, in Fristen, Glocke und Cockpit. Hinweis auf die Schriftform (§ 550 BGB) bei jedem Nachtrag.
6. **Kaution.** Verwendungszweck und Konto aus dem Vertrag; der Bankabgleich erkennt den Eingang über Verwendungszweck, Betrag und Name und setzt „Kaution eingegangen“ mit Datum; offene Kautionen erscheinen in Cockpit und Fremdgeld-Sicht. Für Gewerbeeinheiten entfallen Warnungen zur Drei-Monats-Grenze und zur Verzinsung.
7. **Gewerbe-Regeln im Rest der Software.** Mieterhöhungs-Werkzeuge bei Gewerbeeinheiten ausblenden mit Hinweis auf den Vertrag; Verzugszins des Vertrags im Mahnwesen; Konkurrenzschutz-Warnung, wenn im selben Objekt ein weiterer Vertrag mit gleichem Nutzungszweck angelegt wird; DATEV-Konten für steuerpflichtige Miete und Umsatzsteuer in den Export-Einstellungen (Vorgabe SKR04: 4400 Erlöse 19 % USt und 3806 Umsatzsteuer 19 %; SKR03: 8400 und 1776), steuerfreie Mieten wie heute.
8. **Anleitung, Prüfliste, Tests** (app-test, render-test), danach der Rundgang im Browser mit einem Gewerbevertrag.

## 4. Offen und zu beachten

- Vertragstexte sind Sache der Verwaltung; vor der Auslieferung gehört die Platzhalter- und Bausteinmechanik in die Rechtsprüfung, nicht ein Vertragstext der Software (es gibt keinen mehr).
- Umsatzmiete nur als Text (E5); Umsatzmeldung und Nachberechnung erst auf Wunsch.
- Gewerbe-Sonderformen der Nebenkosten erst auf Wunsch (E7).
- Word-Vorlagen (.docx) erst auf Wunsch; Runde 1 arbeitet mit Textvorlagen und PDF auf dem Briefbogen.
- Die Dauermietrechnung ersetzt keine steuerliche Beratung; Kontenrahmen und Konten beim ersten Export mit dem Steuerberater abstimmen (wie heute im DATEV-Hinweis).
