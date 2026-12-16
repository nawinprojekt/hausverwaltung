# Entwurf: Öffentliches Bewerbungsformular für Mietinteressenten

Stand 16.12.2026. Entwurf zum gemeinsamen Durchgehen, noch nicht gebaut. Jede Zeile lässt sich streichen, ändern oder ergänzen.

## Grundsatz: zwei Stufen

Die Datenschutzkonferenz der Länder (Orientierungshilfe Mieterdaten) und das Gleichbehandlungsgesetz geben vor, was wann gefragt werden darf:

| Stufe | Wann | Was gefragt werden darf |
|---|---|---|
| 1 Interesse / Besichtigung | Bewerber meldet sich über die Website | Name, Kontakt, Haushaltsgröße, Einzugswunsch, bei WBS-Wohnungen der Schein |
| 2 Ernsthaftes Mietinteresse | Nach der Besichtigung, wenn der Bewerber die Wohnung will | Einkommen, Beschäftigung, Bonität, Nachweise |
| 3 Vertragsabschluss | Kurz vor Unterschrift | Ausweiskopie (nur Einsicht), Gehaltsnachweise, Mietschuldenfreiheit |

Vorschlag für die Website: Stufe 1 ist Pflicht, Stufe 2 steht als **freiwilliger Block** darunter („Wer diese Angaben schon jetzt macht, beschleunigt die Vergabe“). So kann jemand „so und so viel verdiene ich“ gleich angeben, ohne dass wir es von allen verlangen.

## Block A: Wohnungswunsch (Stufe 1, Pflicht)

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Wohnung | Auswahl aus den Inseraten oder „allgemeine Bewerbung“ | ja | Vorbelegt, wenn der Bewerber vom Inserat kommt |
| Gewünschter Einzug | Datum oder „ab sofort“ | ja | |
| Personen im Haushalt | Zahl | ja | Zulässig (Belegung, WBS) |
| davon Kinder | Zahl | ja | Zulässig für WBS-Grenze; keine Frage nach Alter oder Kinderwunsch |
| Haustiere | nein / Kleintiere / Hund / Katze / andere | nein | Nur relevant, wenn die Hausordnung etwas regelt |
| Barrierefreier Zugang nötig | ja / nein | nein | Freiwillig, nur zur passenden Wohnungsauswahl; keine Frage nach Gesundheit |

## Block B: Kontakt (Stufe 1, Pflicht)

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Vorname, Nachname | Text | ja | Keine Anrede-Pflicht, Anrede optional (Herr / Frau / keine) |
| E-Mail | Text | ja | Für Bestätigung und Besichtigungstermin |
| Telefon | Text | nein | Empfohlen für kurzfristige Termine |
| Derzeitige Anschrift | Straße, PLZ, Ort | nein | Für das spätere Schreiben; in Stufe 1 freiwillig |
| Bevorzugter Kontaktweg | E-Mail / Telefon / beides | nein | |
| Erreichbarkeit | Text (z. B. „werktags ab 17 Uhr“) | nein | |

## Block C: Wohnberechtigung (nur bei WBS-Wohnungen, Stufe 1)

Erscheint nur, wenn die gewählte Wohnung eine Belegungsbindung hat. Die Stufen kommen aus dem Regelwerk des Bundeslands der Wohnung.

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Wohnberechtigungsschein | vorhanden / beantragt / noch nicht | ja | Ohne Schein kein Mietvertrag, Bewerbung aber möglich |
| Stufe laut Schein | Auswahl (z. B. Bayern: Stufe I, II, III) | wenn vorhanden | Entfällt in Ländern mit nur einer Stufe |
| Gültig bis | Datum | wenn vorhanden | Scheine gelten meist ein Jahr |
| Personen laut Schein | Zahl | wenn vorhanden | Der Schein nennt die zulässige Haushaltsgröße |
| Ausgestellt von | Text (Stadt / Landkreis) | nein | |
| Noch ohne Schein: geschätztes Jahreseinkommen des Haushalts | Zahl | nein | Die Software zeigt dem Bewerber sofort, welche Stufe in Frage käme, mit dem Hinweis, dass nur das Amt entscheidet |

## Block D: Beschäftigung und Einkommen (Stufe 2, freiwillig auf der Website)

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Beschäftigung | unbefristet / befristet / selbständig / Rente / Ausbildung oder Studium / arbeitssuchend / sonstiges | nein | Zulässig, weil für die Zahlungsfähigkeit erheblich |
| Beschäftigt seit | Monat/Jahr | nein | |
| Arbeitgeber | Text | nein | Erst in Stufe 2 fragen, nicht bei der ersten Anfrage |
| Haushaltsnettoeinkommen monatlich | Zahl | nein | Summe aller Haushaltsmitglieder; daraus rechnet die Software den Score (Netto zu Warmmiete) |
| Davon Transferleistungen (Bürgergeld, Wohngeld) | ja / nein | nein | Zulässig; Übernahme der Miete durch das Jobcenter ist für den Vermieter relevant |
| Bürgschaft oder Mietkautionsversicherung vorhanden | ja / nein | nein | |

## Block E: Bonität und Mietverhältnis (Stufe 2, freiwillig auf der Website)

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Bonitätsauskunft kann vorgelegt werden | ja / nein | nein | Nicht hochladen lassen; Vorlage bei der Besichtigung |
| Mietschuldenfreiheitsbescheinigung kann vorgelegt werden | ja / nein / erste eigene Wohnung | nein | |
| Insolvenzverfahren oder Vermögensauskunft in den letzten 5 Jahren | ja / nein | nein | Zulässige Frage laut Rechtsprechung |
| Räumungsklage in den letzten 5 Jahren | ja / nein | nein | Zulässig |
| Derzeitiges Mietverhältnis gekündigt | ja / nein / ungekündigt | nein | |

## Block F: Nachricht und Einwilligungen (Stufe 1)

| Feld | Art | Pflicht | Anmerkung |
|---|---|---|---|
| Nachricht an uns | Freitext | nein | |
| Datenschutzhinweis gelesen | Haken | ja | Verlinkt den Hinweis nach Art. 13 DSGVO: Zweck, Speicherdauer, Löschung nach Vergabe, Verantwortlicher |
| Angaben sind richtig und vollständig | Haken | ja | Falschangaben berechtigen zur Anfechtung des Mietvertrags |
| Benachrichtigung über weitere passende Wohnungen | Haken | nein | Nur mit ausdrücklicher Einwilligung; jederzeit widerrufbar |

## Was bewusst nicht gefragt wird

Staatsangehörigkeit, Geburtsort, Herkunft, Religion, Familienstand, Schwangerschaft oder Kinderwunsch, Gesundheit oder Behinderung, Vorstrafen, Partei- oder Gewerkschaftsmitgliedschaft, Hobbys, Musikinstrumente, Rauchen, bisherige Miethöhe, Kontoverbindung, Ausweisnummer. Diese Fragen sind nach AGG oder Datenschutzrecht unzulässig oder erst zum Vertragsabschluss erlaubt.

## Was nach dem Absenden passiert

1. Der Bewerber bekommt eine Eingangsbestätigung per E-Mail mit Datenschutzhinweis und den nächsten Schritten.
2. In der Software erscheint der Eingang unter Vermarktung › Anfragen (Stufe 1) und, wenn Block D oder E ausgefüllt wurden, zusätzlich unter Selbstauskunft mit Score und WBS-Prüfung.
3. Die Sachbearbeitung lädt zur Besichtigung ein (Vorlage vorhanden) oder sagt ab (Vorlage vorhanden).
4. Nach der Vergabe werden die Daten der abgelehnten Bewerber gelöscht; die Software erinnert daran (Frist 3 Monate nach Vergabe, einstellbar).

## Technik (zur Einordnung)

- Formular und Inseratsseite laufen nur im Server-Betrieb (eigene Adresse, z. B. `/mieten`), weil jemand die Bewerbung entgegennehmen muss. Für die Browser-Version ohne Server erzeugt die Software eine HTML-Inseratsseite zum Hochladen auf die eigene Website; Bewerbungen kommen dann per E-Mail.
- Spam-Schutz ohne Captcha-Dienst: verstecktes Feld, Zeitprüfung, Begrenzung je Adresse.
- Keine Datei-Uploads auf der Website (Ausweis, Gehaltsnachweise): Nachweise werden bei der Besichtigung vorgelegt, so landen keine sensiblen Dokumente ungesichert im Posteingang.

## Offene Fragen zum Durchgehen

1. Stufe 2 (Einkommen, Bonität) auf der Website als freiwilligen Block zeigen oder erst nach der Besichtigung per Link nachreichen lassen?
2. Anschrift in Stufe 1 verlangen oder freiwillig lassen?
3. Haustiere und Barrierefreiheit abfragen?
4. Löschfrist für abgelehnte Bewerber: 3 Monate nach Vergabe oder kürzer?
5. Soll ein Bewerber ohne WBS sich auf eine WBS-Wohnung überhaupt bewerben können (mit Hinweis), oder wird das Formular gesperrt?
6. Eingangsbestätigung automatisch senden oder erst nach Sichtung?
