# Browser-Erweiterung „Hausverwaltung mit Wissen – Portale“

Für Verwaltungen ohne Portalvertrag (oder zusätzlich dazu): Die Erweiterung läuft in Chrome oder Edge, spricht mit dem Server der eigenen Verwaltung und hilft auf den Seiten von ImmoScout24, Immowelt und Kleinanzeigen.

**Was sie tut**

1. **Einfüllen:** Auf der Seite „Inserat anlegen“ des Portals holt sie das Exposé vom Server und füllt das Formular in deiner angemeldeten Sitzung aus. Du prüfst, lädst Fotos hoch und klickst selbst auf „Veröffentlichen“ (automatisches Einstellen erlauben die Portale nicht). Danach meldest du Inserats-Nr. und Link zurück; die Software zeigt das Inserat als online und kann es später über denselben Weg als deaktiviert führen.
2. **Zuordnung:** Welches Formularfeld des Portals zu welchem Exposé-Feld gehört, liegt als Datei mit Versionen auf dem Server (`data/ext-zuordnung.json`). Die Erweiterung erfasst nur die Struktur der Seite (Beschriftungen, Namen, Pflicht), nie Inhalte. Ändert das Portal sein Formular, holst du einen neuen Vorschlag (Heuristik über die Beschriftungen oder KI, wenn der Server eine KI-Stufe hat), prüfst ihn und speicherst eine neue Version mit Grund. Alte Versionen bleiben erhalten.
3. **Einrichten:** Bist du beim Portal auf der Seite mit den Zugangsdaten für die Anbindung (Entwicklerportal, FTP-Zugang, Partner-Zugang), liest die Erweiterung die Werte ab und legt den Zugang verschlüsselt auf dem Server an, statt dass jemand sie abtippt. Nur Admins. Der Zugang startet im Testmodus.

**Installieren** (ohne Store, in jedem Browser der Verwaltung)

1. Ordner `extension` auf den Rechner kopieren.
2. Chrome oder Edge: `chrome://extensions` bzw. `edge://extensions` öffnen, „Entwicklermodus“ einschalten, „Entpackte Erweiterung laden“, den Ordner wählen.
3. In der Software unter `…/benutzer` › **Browser-Erweiterung** einen Erweiterungsschlüssel erzeugen (wird einmal angezeigt).
4. Erweiterung öffnen › Reiter „Server“: Adresse des Servers und den Schlüssel eintragen, „Speichern und prüfen“.

Der Schlüssel gehört zu deinem Benutzerkonto, gilt bis du ihn unter Benutzer erneuerst oder löschst, und bleibt im Speicher der Erweiterung. Mit ihm sieht die Erweiterung Exposés und Zuordnungen und meldet Inserate; Zugänge anlegen darf nur der Schlüssel eines Admins. Für größere Verwaltungen lässt sich die Erweiterung per Gruppenrichtlinie (ExtensionInstallForcelist) verteilen.

**Server**

Der Server stellt die Routen `/api/ext/…` bereit (Ping, Exposés, Zuordnung lesen und speichern, Vorschlag, Status, Zugang). Sie werden mit dem Kopf `X-HV-Ext` statt der Sitzung angemeldet und sind für Aufrufe aus Erweiterungen (`chrome-extension://`, `moz-extension://`) per CORS freigegeben. Alles andere bleibt wie bisher.
