# Zentrale: Relay für den Tunnel

Das Relay ist der Teil der Zentrale, über den Verwaltungen ohne eigene Adresse erreichbar werden: Anschlüsse mit DS-Lite oder Anbieter-NAT, Router ohne Zugriff, Büros, die keine Portfreigabe wollen. Der Server der Verwaltung baut selbst eine ausgehende Verbindung zum Relay auf. Im Kundennetz ist nichts freizugeben.

**Was das Relay sieht:** nur den Servernamen, an den eine Verbindung geht, die Adresse des Besuchers und die Datenmenge. Die Verschlüsselung (https) endet erst auf dem Server der Verwaltung, denn nur dort liegt der Schlüssel des Zertifikats. Inhalte, Passwörter und Daten der Verwaltung kann das Relay nicht lesen. Trotzdem gehört ein Vertrag zur Auftragsverarbeitung dazu, weil Verbindungsdaten anfallen.

## Einrichten (Linux-Server, z. B. Hetzner CX22)

1. Node.js 20 oder neuer installieren, Ordner `/opt/hv-relay` anlegen, `relay.js` hineinkopieren.
2. Zertifikat für die Steuerverbindung: ein Name wie `relay.hv-zentrale.de` mit A-Eintrag auf den Server, Zertifikat mit certbot holen und als `relay.crt` / `relay.key` ablegen (oder die Pfade in `relay.json` auf `/etc/letsencrypt/live/…/fullchain.pem` und `privkey.pem` setzen).
3. `relay.json`:

   ```json
   { "steuerPort": 7443, "httpsPort": 443, "httpPort": 80, "bind": "0.0.0.0",
     "tlsKey": "relay.key", "tlsCert": "relay.crt", "kunden": [] }
   ```

4. Für die Namen der Kunden einen Platzhalter-Eintrag beim Domain-Anbieter setzen: `*.hv-zentrale.de` als A-Eintrag auf das Relay. Jeder Kunde bekommt dann `<kurzname>.hv-zentrale.de`. Eine Verwaltung mit eigener Domain setzt stattdessen einen CNAME, zum Beispiel `verwaltung.musterfirma.de` auf `relay.hv-zentrale.de`.
5. Als Dienst starten (systemd):

   ```ini
   [Unit]
   Description=Hausverwaltung Relay
   After=network-online.target
   [Service]
   WorkingDirectory=/opt/hv-relay
   ExecStart=/usr/bin/node /opt/hv-relay/relay.js
   Restart=always
   AmbientCapabilities=CAP_NET_BIND_SERVICE
   User=hvrelay
   [Install]
   WantedBy=multi-user.target
   ```

   Firewall: 80, 443 und 7443 eingehend öffnen.

## Kunden

```sh
node relay.js kunde-anlegen musterverwaltung musterverwaltung.hv-zentrale.de
node relay.js kunden
node relay.js kunde-sperren musterverwaltung
```

`kunde-anlegen` zeigt den Zugangsschlüssel **einmal** an. Gespeichert wird nur sein Hash. Die Verwaltung trägt beim Server unter „Benutzer und Server › Zugang von außen“ ein: Betriebsart Tunnel, Adresse `musterverwaltung.hv-zentrale.de`, Relay `relay.hv-zentrale.de:7443`, den Zugangsschlüssel. Der Server verbindet sich, holt über das Relay sein Zertifikat von Let's Encrypt und ist danach unter `https://musterverwaltung.hv-zentrale.de` erreichbar. Ein laufendes Relay liest Änderungen an `relay.json` selbst nach. Gesperrte Kunden werden getrennt.

## Ablauf einer Verbindung

1. Der Server der Verwaltung öffnet eine TLS-Verbindung zum Steuerport und meldet sich mit `HV-TUNNEL 1 <Schlüssel>` an. Das Relay antwortet `OK <Name>`. Beide Seiten senden alle 30 Sekunden ein Lebenszeichen, und bei Abbruch verbindet sich der Server mit wachsender Pause neu.
2. Ein Besucher öffnet `https://<Name>`. Das Relay liest aus der ersten TLS-Nachricht nur den Servernamen und meldet dem Server `NEU <id> <Adresse> https`.
3. Der Server öffnet eine zweite Verbindung `HV-DATEN <id>`. Das Relay reicht ab dann die Bytes in beide Richtungen durch.
4. Port 80 läuft genauso, gesteuert über die Host-Zeile. Er dient nur der Prüfung durch Let's Encrypt und der Umleitung auf https.

Auf dem Server der Verwaltung gelten alle Verbindungen über den Tunnel als „von außen“. Dafür ist die zweite Anmeldestufe Pflicht, unabhängig von der Adresse, die das Relay meldet.
