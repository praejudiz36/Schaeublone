# Nachweise mit Zeitstempel

Zeitstempel nach RFC 3161 von FreeTSA (https://freetsa.org), Hashverfahren SHA-512. FreeTSA ist kein qualifizierter Vertrauensdiensteanbieter im Sinne der eIDAS-Verordnung.

| Datei | Inhalt | Zeitstempel (UTC) | Serien-Nr. |
|---|---|---|---|
| `schaeublone-projekt.zip` | alle Projektdateien (Stand Commit `ff79eb7`) | 2026-12-20 11:02:04.454 | 0x0AFD25E8 |
| `chatverlauf.zip` | Kopie des Chatverlaufs als Markdown (Nachrichten und Antworten, ohne Werkzeugausgaben) | 2026-12-20 11:02:04.697 | 0x0AFD25EB |

Zu jeder ZIP gehören die Anfrage (`.tsq`) und die Antwort der TSA (`.tsr`). `cacert.pem` und `tsa.crt` sind die Zertifikate von FreeTSA.

SHA-512:

```
138faf9cd6132c8d001ad779e4e2799b7d779a606d122bfd1790ff60d438a4a038da0db8674e21cfd8ea30674869ac5b124343f3745f41bf51d88f76b34cad8f  schaeublone-projekt.zip
f3004ebb29b049f84c48dcdb22f4bfc2066ffba4fd9d807a5e24b54b2a8fcf168919f5b06180ad85d8fee4ad59e223a503a9abc19a2ab1bf823ec82856fd14dd  chatverlauf.zip
```

## Prüfen

```bash
openssl ts -verify -in schaeublone-projekt.tsr -data schaeublone-projekt.zip -CAfile cacert.pem -untrusted tsa.crt
```

```bash
openssl ts -verify -in chatverlauf.tsr -data chatverlauf.zip -CAfile cacert.pem -untrusted tsa.crt
```

Erwartete Ausgabe jeweils: `Verification: OK`. Den Zeitpunkt zeigt:

```bash
openssl ts -reply -in schaeublone-projekt.tsr -text
```
