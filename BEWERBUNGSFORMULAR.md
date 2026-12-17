# Öffentliches Bewerbungsformular für Mietinteressenten

Stand 17.12.2026, nach dem Durchgehen mit dem Auftraggeber. Grundlage ist die Orientierungshilfe der Datenschutzkonferenz „Einholung von Selbstauskünften bei Mietinteressent:innen“, Version 2.0, Stand Januar 2026 (im Folgenden „OH“). Alle Punkte sind entschieden.

> **Umgesetzt am 17.12.2026.** Server-Seite `/mieten`, Annahme mit Upload, Eingang in Anfragen und Selbstauskunft, Prüfung, Bestätigungsmail, Löschung bei Vergabe, Suchprofile, statische Seite für die Browser-Version. Einzelheiten im AUSBAUPLAN (Nachtrag 17.12.2026) und in `server/LIESMICH.md`.

## Grundsatz: drei Zeitpunkte, zwei Einstiege auf der Website


Die OH unterscheidet (A) Besichtigungstermin, (B) Erklärung, eine konkrete Wohnung anmieten zu wollen, und (C) Entscheidung für einen Bewerber (Erstplatzierter). Was wann gefragt werden darf:

| Zeitpunkt | Zulässig laut OH | Nicht zulässig |
|---|---|---|
| A Besichtigung | Name, Vorname, Anschrift; bei geförderten Wohnungen: Schein vorhanden, genehmigte Wohnfläche und Zahl der Wohnräume | Wirtschaftliche Verhältnisse, Kopie des Scheins |
| B Anmietwunsch | Personen im Haushalt (Erwachsene/Kinder), Nettoeinkommen **oder** Bestätigung einer Betragsgrenze, Beruf und Arbeitgeber, offenes Insolvenzverfahren, Räumungstitel wegen Mietrückstand (5 Jahre), Haustiere (nur zustimmungspflichtige), Kopie des WBS | Dauer der Beschäftigung, Familienstand, Gründe für monatliche Belastungen, Mietschuldenfreiheitsbescheinigung |
| C Erstplatzierter | Einkommensnachweis (Gehaltsabrechnung, Kontoauszug, Steuerbescheid, geschwärzt), Mietbonitätsauskunft, die der Bewerber selbst bei der Auskunftei holt; erhebliche Pflichtverletzungen aus dem Vormietverhältnis | Ausweiskopie, Kontaktdaten früherer Vermieter, Auskunftei-Selbstauskunft nach Art. 15 DSGVO, Einwilligung in eine Bonitätsabfrage |

Daraus folgt für die Website **zwei Einstiege je Inserat**:

1. **„Besichtigung anfragen“** (Zeitpunkt A): wenige Pflichtfelder, keine Einkommensfrage.
2. **„Diese Wohnung möchte ich mieten“** (Zeitpunkt B): der Bewerber erklärt den Anmietwunsch, damit sind Einkommens-Betragsgrenze und WBS-Upload zulässig und Pflicht. Wer die Wohnung noch nicht gesehen hat, kann trotzdem diesen Weg wählen; die Besichtigung folgt dann.

Antwort auf die Frage „Einkommensspanne“: Die OH nennt ausdrücklich, dass statt des genauen Nettoeinkommens „die Angabe einer bestimmten Betragsgrenze“ mit dem Hinweis, dass sie überschritten wird, ausreicht (OH S. 6). Das ist genau die Spanne, allerdings erst ab Zeitpunkt B, nicht bei der reinen Besichtigungsanfrage. Entscheidung des Auftraggebers: Die Einkommensangabe ist auf beiden Wegen **freiwillig** und wird als **Spanne** abgefragt (Auswahl: unter 1.500 €, 1.500 bis 2.500 €, 2.500 bis 3.500 €, 3.500 bis 5.000 €, über 5.000 € Haushaltsnetto im Monat). Die Verwaltung trägt je Inserat eine Betragsgrenze von Hand ein (die Software schlägt das 3-fache der Warmmiete vor); die Software vergleicht die gewählte Spanne damit und zeigt der Sachbearbeitung „über der Grenze“, „unter der Grenze“ oder „Spanne umfasst die Grenze“. Weil das Feld freiwillig ist, darf es auch schon bei der Besichtigungsanfrage stehen; es ist deutlich als freiwillig gekennzeichnet und ohne Nachteil für die Terminvergabe.

## Einstieg 1: Besichtigung anfragen (Zeitpunkt A)

| Feld | Art | Pflicht | Grundlage / Anmerkung |
|---|---|---|---|
| Wohnung | vorbelegt aus dem Inserat | ja | |
| Vorname, Nachname | Text | ja | OH A.1 |
| Anschrift | Straße, PLZ, Ort | nein | Laut OH A.1 zulässig; Entscheidung des Auftraggebers: freiwillig |
| E-Mail | Text | ja | Für Bestätigung und Termin |
| Telefon | Text | ja | Entscheidung des Auftraggebers; für die Terminabsprache vertretbar (Art. 6 Abs. 1 f DSGVO), die OH nennt Telefon nicht ausdrücklich |
| Wunschtermine | 2 bis 3 Zeitfenster | nein | |
| Barrierefreier Zugang nötig | ja / nein | nein | Ohne Frage nach dem Grund |
| Nur bei WBS-Wohnungen: Wohnberechtigungsschein | vorhanden / beantragt / noch nicht | ja | OH A.2: erforderlich, weil sonst kein Termin sinnvoll |
| Nur bei WBS-Wohnungen: genehmigte Wohnfläche und Zahl der Wohnräume laut Schein | Zahl, Zahl | wenn vorhanden | OH A.2; die Software vergleicht sofort mit der Wohnung und sagt, ob der Termin Sinn hat |
| Haushaltsnetto-Spanne (freiwillig) | Auswahl | nein | Entscheidung des Auftraggebers; deutlich als freiwillig gekennzeichnet, kein Einfluss auf den Besichtigungstermin |
| Nachricht | Freitext | nein | |
| Datenschutzhinweis zur Kenntnis genommen | Haken | ja | Information nach Art. 13 DSGVO, keine Einwilligung |

## Einstieg 2: Diese Wohnung möchte ich mieten (Zeitpunkt B)

Alle Felder aus Einstieg 1 (Anschrift hier Pflicht, weil sie für den Vertrag gebraucht wird), dazu:

| Feld | Art | Pflicht | Grundlage / Anmerkung |
|---|---|---|---|
| Gewünschter Einzug | Datum oder „ab sofort“ | ja | |
| Personen im Haushalt: Erwachsene, Kinder | Zahl, Zahl | ja | OH B.1; keine weiteren Angaben zu diesen Personen |
| Haushaltsnetto-Spanne | Auswahl | nein | OH B.8 lässt eine Betragsgrenze zu; Entscheidung des Auftraggebers: freiwillig, als Spanne. Die Software vergleicht mit der im Inserat eingetragenen Grenze |
| Genaues Haushaltsnetto | Zahl | nein | Freiwillig; verbessert den Score |
| Miete wird vollständig von einer öffentlichen Stelle direkt gezahlt | ja / nein | nein | Dann entfällt die Einkommensfrage (OH B.8), Nachweis später (OH C.5) |
| Beruf | Text | nein | OH B.7 zulässig; freiwillig. Arbeitgeber wird nicht gefragt (erst mit dem Einkommensnachweis beim Erstplatzierten); „beschäftigt seit“ ist unzulässig und entfällt |
| Offenes Verbraucherinsolvenzverfahren | ja / nein | ja | OH B.2 |
| Räumungstitel wegen Mietrückstand in den letzten 5 Jahren | ja / nein | ja | OH B.2 |
| Haustiere (zustimmungspflichtige, keine Kleintiere) | nein / Hund / Katze / andere | nein | OH B.9; nur eingeblendet, wenn im Objekt „Tierhaltung zustimmungspflichtig“ gesetzt ist |
| Nur bei WBS-Wohnungen: Schein hochladen | PDF oder Foto, max. 10 MB | ja | OH A.2: Kopie erst ab Zeitpunkt B zulässig; Ablage verschlüsselt im Datenordner des Servers, Löschung mit der Bewerbung |
| Nur bei WBS-Wohnungen: Stufe laut Schein, gültig bis, Personen laut Schein | Auswahl, Datum, Zahl | ja | Stufen aus dem Regelwerk des Bundeslands; Software prüft Stufe, Fläche, Zimmer, Personen und Gültigkeit und zeigt „passt“ oder woran es hängt; wo die KI-Anbindung verfügbar ist, liest sie den Schein vor und der Bewerber bestätigt |
| Angaben sind richtig und vollständig | Haken | ja | Falschangaben berechtigen zur Anfechtung |
| Über weitere passende Wohnungen informieren | Haken | nein | Einwilligung nach OH D, jederzeit widerrufbar; einziger Einwilligungs-Haken im Formular |

Kein Einwilligungs-Haken für die Verarbeitung selbst: Die OH hält Einwilligungserklärungen in Selbstauskunftsformularen für das falsche Mittel (OH S. 2); Rechtsgrundlage sind Art. 6 Abs. 1 b und f DSGVO, der Bewerber wird nach Art. 13 informiert.

## Zeitpunkt C: nach der Entscheidung für einen Bewerber

Nicht auf der Website, sondern per persönlichem Link oder Termin, nur für den Erstplatzierten: Einkommensnachweis (geschwärzt), Mietbonitätsauskunft (vom Bewerber selbst bei der Auskunftei angefordert), Vorlage des Original-Scheins, Ausweis nur zur Einsicht. Die Software erzeugt die Anforderungsmail mit Liste und Hinweis, was geschwärzt werden darf.

## Was bewusst nicht gefragt wird

Staatsangehörigkeit, Herkunft, Religion, Familienstand, Heiratsabsicht, Schwangerschaft, Kinderwunsch, Gesundheit, Vorstrafen und Ermittlungsverfahren, Partei- oder Mietvereinsmitgliedschaft, Dauer der Beschäftigung, Gründe für monatliche Belastungen, Mietschuldenfreiheitsbescheinigung, Kontaktdaten früherer Vermieter, bisherige Miethöhe, Kontoverbindung, Ausweisnummer oder -kopie, Rauchen, Musikinstrumente, Hobbys.

## Nach dem Absenden

1. Sofort automatische Eingangsbestätigung per E-Mail mit Datenschutzhinweis, den gemachten Angaben und den nächsten Schritten.
2. Einstieg 1 erscheint in der Software unter Vermarktung › Anfragen (Status „neu“); Einstieg 2 zusätzlich unter Selbstauskunft mit Score, WBS-Prüfung und dem hochgeladenen Schein.
3. Die Sachbearbeitung vergibt Termine (Vorlage), sagt ab (Vorlage) oder setzt den Erstplatzierten und löst damit die Anforderung für Zeitpunkt C aus.
4. **Löschung**: Mit dem Mietvertrag werden die Daten aller anderen Bewerber gelöscht (OH D: bei Hausverwaltungen „spätestens dann“). Die Software löscht automatisch und schreibt einen anonymen Vergabevermerk (Zahl der Bewerber, Auswahlkriterium, Datum), weil nach der Löschung eine Beschwerde nach dem AGG nicht mehr mit Daten belegt werden kann; die OH ließe dafür bis zu 6 Monate zu, der Auftraggeber wählt die sofortige Löschung.
5. **Suchprofil** nur mit dem Einwilligungs-Haken: bleibt 3 Monate, dann Erinnerungsmail mit Verlängerungs- und Abmeldelink, ohne Antwort Löschung. Inhalt: Name, E-Mail, Telefon, Personenzahl, WBS ja/nein mit Stufe und gewünschte Zimmerzahl; die Einwilligung nennt genau diese Daten. Einkommen und Bonität werden in keinem Fall behalten.

## Technik

- Inseratsseite und Formulare laufen im Server-Betrieb unter einer eigenen Adresse (z. B. `/mieten`): Liste der Inserate mit Status „online“ beim Portal „Eigene Website“, je Inserat die zwei Einstiege. Für die Browser-Version ohne Server erzeugt die Software eine statische Inseratsseite zum Hochladen; die Formulare gehen dann per E-Mail-Vorlage an die Verwaltung (ohne Upload).
- Der WBS-Upload nimmt PDF, JPG, PNG bis 10 MB entgegen (bestehender Upload-Mechanismus des Servers), speichert verschlüsselt im Datenordner, nie im Posteingang.
- Betragsgrenze: Feld im Inserat, von der Verwaltung von Hand eingetragen; Vorschlag der Software 3 × Warmmiete, gerundet auf 50 €. Ohne Eintrag entfällt der Vergleich.
- Spam-Schutz ohne Captcha-Dienst: verstecktes Feld, Zeitprüfung, Begrenzung je Adresse; Upload nur nach bestandener Prüfung.
- Einheiten bekommen das Feld „Zimmer“ (bisher nur Wohnfläche), Objekte das Kennzeichen „Tierhaltung zustimmungspflichtig“.
- Die Software zeigt in den Formularen zu jedem Feld die Rechtsgrundlage als Kurzhinweis an, damit sich Bewerber nicht ausgefragt fühlen.

## Entschieden

- Name und Telefon Pflicht; Anschrift bei der Besichtigungsanfrage freiwillig, beim Anmietwunsch Pflicht.
- Einkommen immer freiwillig, als Spanne, auf beiden Wegen; Vergleich mit der je Inserat von Hand eingetragenen Betragsgrenze. Beruf freiwillig, Arbeitgeber nicht.
- WBS-Wohnungen: Schein-Angaben schon bei der Besichtigungsanfrage, Upload und automatische Prüfung beim Anmietwunsch.
- Eingangsbestätigung sofort automatisch.
- Löschung mit dem Mietvertrag; Suchprofil nur mit Einwilligung, 3 Monate.
- Zusatzfrage nur „barrierefreier Zugang nötig“; keine Wunschgegend (Bewerbung gilt einer konkreten Wohnung), keine Haustierfrage außer bei zustimmungspflichtiger Tierhaltung im Objekt.

## Noch offen

Keine. Der Entwurf ist abgestimmt und kann gebaut werden.
