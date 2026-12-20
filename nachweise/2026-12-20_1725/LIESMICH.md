# Nachweise mit Zeitstempel (Stand 20.12.2026, 17:25 UTC)

Zeitstempel nach RFC 3161 von FreeTSA (https://freetsa.org), Hashverfahren SHA-512. FreeTSA ist kein qualifizierter Vertrauensdiensteanbieter im Sinne der eIDAS-Verordnung.

| Datei | Inhalt | Zeitstempel (UTC) | Serien-Nr. |
|---|---|---|---|
| `schaeublone-projekt.zip` | alle Projektdateien (Stand Commit `9821d90`, ohne den Ordner `nachweise`) | 2026-12-20 17:25:20.226 | 0x0AFF2907 |
| `chatverlauf.zip` | Kopie des Chatverlaufs als Markdown (Nachrichten und Antworten, ohne Werkzeugausgaben), bis zur Anfrage nach diesen Zeitstempeln | 2026-12-20 17:25:20.67 | 0x0AFF290C |

Zu jeder ZIP gehören die Anfrage (`.tsq`) und die Antwort der TSA (`.tsr`). `cacert.pem` und `tsa.crt` sind die Zertifikate von FreeTSA.

SHA-512:

```
20eef53c4482250413fab46f2d4dff00c747b6e402886bf48adb0cfb3c91eb29e77ecbffb84e63f03b915d97adf909c74684c5291f139889d8f6470d2b047957  schaeublone-projekt.zip
0ec1a96c820c2c6f4a2e7ef033becd8d1d68c6d05558d9e673a00818d4f9df947547f68f0e6b606f70c840f00bbb8fbcb7d6ad1df083a2263bbfc82c7cc8f542  chatverlauf.zip
```

## Prüfen

```bash
openssl ts -verify -in schaeublone-projekt.tsr -data schaeublone-projekt.zip -CAfile cacert.pem -untrusted tsa.crt
```

```bash
openssl ts -verify -in chatverlauf.tsr -data chatverlauf.zip -CAfile cacert.pem -untrusted tsa.crt
```

Erwartete Ausgabe jeweils: `Verification: OK`.
