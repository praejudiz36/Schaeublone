# Schäublone-Generator

Eine Web-App in **einer einzigen HTML-Datei**: Sie macht aus einem Porträtfoto eine Schablonengrafik im Stil der „Stasi 2.0“-Schäublone. Das Gesicht wird zur reinen Schwarzweiß-Fläche, darunter oder darüber steht ein Schriftzug in Schablonenschrift.

**Benutzen:** `schaeublone.html` herunterladen und im Browser öffnen. Das geht auch offline. Für die Weitergabe genügt diese eine Datei: Sie enthält alle Bibliotheken, Schriften und Lizenztexte.

## Datenschutz

- Die gesamte Verarbeitung läuft lokal im Browser. Es gibt keinen Upload, kein Backend und kein Tracking.
- Schriften und Bibliotheken sind eingebettet. Zur Laufzeit gibt es keine Netzwerkanfragen; zusätzlich sperrt eine Content-Security-Policy (`connect-src 'none'` u. a.) jedes Nachladen.
- Das Foto wird nie gespeichert. Nur wenn „Einstellungen merken“ aktiviert ist, landen Reglerwerte und Text im `localStorage`.

## Funktionen

- Foto per Dateiauswahl, Drag & Drop oder Einfügen (JPG, PNG, WebP)
- Ausschnitt: Verschieben (Ziehen bzw. Pfeiltasten), Zoomen (Mausrad, Zwei-Finger-Geste, Regler, +/−), Drehen
- Schwellwert (auch automatisch nach Otsu), Helligkeit, Kontrast, Glättung vor dem Schwellwert, Flecken entfernen, Detailgrad, Kurvenglättung, Invertieren
- Live-Vorschau: sofort als Raster, nach kurzer Pause als Vektor (entspricht dem Export)
- Text: 1 bis 3 Zeilen, drei OFL-Schablonenschriften, an Bildgröße einpassen oder feste Größe, Zeilenabstand, Laufweite
- Textposition: unter oder über dem Bild, oder links bzw. rechts daneben – dort wahlweise um 90° gedreht (im oder gegen den Uhrzeigersinn) oder mit Buchstaben untereinander
- Formate: Hochformat 3:4, A4, quadratisch; Rand einstellbar
- Export:
  - **PNG** von 1000 bis 6000 px Breite, optional als reine Flächen ohne Kantenglättung
  - **SVG**: Vektorisierung mit eigenem Tracer, Text als Pfade, Bild und Text als getrennte Inkscape-Ebenen
  - **Druckansicht A4**
- Nice-to-have:
  - automatische **Stege** für eingeschlossene Inseln (kürzester Weg zum Rand), damit sich die Vorlage als Sprühschablone schneiden lässt
  - **Tonstufen** für Graustufen-Poster mit 2 oder 3 Tönen (gestapelte Ebenen)

## Entwicklung

Die Quellen liegen in `src/`, `vendor/` und `fonts/`. `build.mjs` fügt sie zu `schaeublone.html` zusammen:

```bash
node build.mjs
```

## Lizenzen

- Generator: eigene Lizenz mit Zweckbindung (`LICENSE`). Sie schließt u. a. rechtsextreme, völkische, konservative und verschwörungsideologische Zwecke aus. Der Lizenztext ist auch in `schaeublone.html` eingebettet.
- Eingebettete Fremdkomponenten (deren Hinweise müssen erhalten bleiben):
  - opentype.js © Frederik De Bleser, MIT-Lizenz (`vendor/opentype.LICENSE`)
  - Schriften Allerta Stencil, Stardos Stencil, Saira Stencil One: SIL Open Font License 1.1 (`fonts/OFL-*.txt`)

**Recht am eigenen Bild beachten – Fotos anderer Personen nur mit Einwilligung bzw. im Rahmen von Satire/Zeitgeschichte veröffentlichen.**
