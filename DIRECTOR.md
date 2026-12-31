# H3 Sequence Director · P6 bis P10

## P10 – Manuelle Takes und automatisches Extending

Öffne die [P10-Vorlage](workflows/H3_obvpm_P10_TimelineDirector.json). Wähle im Director **Browser** oder **Server** und trage dein Drehbuch ein. Der Director schreibt freigegebene Clips direkt in die Timeline. In umgekehrter Richtung erkennt er geänderte Clips und wartet auf deine Bestätigung.

1. Wähle **Manual Mode**. Bei einem laufenden Auftrag wartet der Director auf dessen Abschluss. Beginne erst mit dem manuellen Rendern, wenn **Exit Manual Mode** angezeigt wird und kein Auftrag mehr läuft. Das Ausblenden des Directors allein pausiert keinen Auftrag.
2. Rendere mit den normalen ComfyUI-Einstellungen. Übernimm den gewünschten Take über die Result Preview in die Timeline. Für eine Fortsetzung muss der Take vom letzten passenden Clip per Extend erzeugt worden sein.
3. Wähle **Adopt as Segment …** oder **Sync from Timeline**. Mehrere neue Clips werden in Reihenfolge den nächsten aktiven Segmenten zugeordnet. **Import Settings** übernimmt verfügbare Prompts, Seeds und Dauern. Importierte Prompts werden als vollständiger Prompt behandelt. Ohne Import bleiben die Planwerte bestehen.
4. Prüfe Clips und Schnittmeldungen vor der Bestätigung. Solange die Timeline abweicht, bleibt die Fortsetzung gesperrt. **Restore Director Timeline** setzt nur die Clipauswahl zurück. Dateien bleiben erhalten.
5. **Resume from Timeline** setzt am nächsten offenen Segment fort oder startet die ausstehende Ausgabe. Im Server-Modus wird die neue Variante bei der Übergabe als eigener Lauf angelegt. Warte vor dem Schließen des Browsers auf die Serverbestätigung. Speichere den Workflow nach der Übernahme, solange der neue Stand nur lokal vorliegt.

Für einen Austausch ersetze den Clip direkt in der Timeline oder hänge einen einzelnen Alternativtake an und wähle **Replace Segment …**. Spätere, vom alten Clip abhängige Takes scheiden aus der neuen Sequenz aus. **Load variant** stellt den bisherigen Stand wieder her. Frühere Gesamtexporte bleiben auf der Festplatte.

Für die erste Übernahme ohne laufendes Drehbuch muss ein gültiger Plan vorliegen. **New** ordnet die vorhandenen Clips ab Segment 1 zu. Bei **Timeline** oder **Selected** dienen vorhandene Clips als Ausgangsmaterial. Die Synchronisation unterstützt vollständige, eindeutige MP4-Takes mit passender Motion-Context-Datei. Schnitte, Schleifen und umsortierte Clipketten lassen sich nicht automatisch zuordnen. Das Upscaling benötigt zusätzlich die Conditioning-Dateien.

## P9 und P10 – Director in der Timeline

In der [P10-Vorlage](workflows/H3_obvpm_P10_TimelineDirector.json) sitzt der Director rechts in der H3 Timeline. Über „Hide P10 Director“ erhält die Timeline die volle Breite. Das Ausblenden lässt laufende Aufträge weiterlaufen.

Der Plan liegt in den Eigenschaften der Timeline #1221. Diese lokale Version von comfyui-obvpm-timeline enthält den Director, die Rendersteuerung und den Server-Worker. Das separate Director-Paket muss außerhalb von custom_nodes bleiben. Ältere Workflows können den bisherigen Node H3SequenceDirector weiter verwenden.

## P9 und P10 – Ausführungsmodus

Im Director kannst du vor „Render All“ zwischen **Server** (Standard) und **Browser** wählen. Speichere den Workflow, damit die Auswahl beim nächsten Öffnen erhalten bleibt.

Im Browser-Modus steuert der offene ComfyUI-Tab die Sequenz wie bei P8. Lass den Tab mit diesem Workflow bis zum Abschluss geöffnet. Im Server-Modus kannst du den Tab nach dem Start schließen. ComfyUI muss in beiden Fällen weiterlaufen.

Bei einem vorhandenen Lauf fragt der Director vor dem Wechsel nach. Er legt den bisherigen Stand als Variante ab. Über „Load variant“ kehrst du zum bisherigen Lauf und Modus zurück. Der Wechsel startet keinen Renderauftrag. Während der Ausführung oder bei einem ausstehenden Auftrag ist die Auswahl gesperrt.

### Serverlauf ohne offenen Browser

P9 und P10 nutzen die lokale ComfyUI-Instanz und Node.js 24 im PATH des ComfyUI-Prozesses. Keine npm-Pakete nötig. Die Serversteuerung ist für den lokalen Zugriff über 127.0.0.1 vorgesehen. P6 bis P8 verwenden weiterhin die Steuerung im Browser.

1. Nach der Installation ComfyUI neu starten, den Browser mit Strg+F5 neu laden und `H3_obvpm_P10_TimelineDirector.json` öffnen. Referenzmedien auswählen und ein eigenes Drehbuch eingeben. Den Generationsmodus beibehalten.
2. Segmente, Seeds, Schnittprüfung und Ausgabe wie in P7 und P8 festlegen. Für einen unbeaufsichtigten Lauf **Review every** auf **0** setzen. Die Prüfung hält bei fehlendem Bericht oder nach ausgeschöpften Wiederholungen trotzdem an.
3. **Render All** starten. Warten, bis eine Lauf-ID und die Bestätigung vom Server erscheinen. Dann darf der Browser geschlossen werden. **Prepare only** speichert dieselben Einstellungen ohne GPU-Auftrag. In P10 startet **Resume from Timeline** den vorbereiteten Lauf, in P9 **Resume**.
4. ComfyUI und den Rechner während des Renderns eingeschaltet lassen. Der lokale Worker reicht jeweils nur einen Auftrag ein, prüft dessen Ergebnis und startet die nächsten Schritte mit dem freigegebenen Clip. Die Generierungs- und Upscale-Graphen werden bei der Übergabe gespeichert. Änderungen im Editor ändern den laufenden Auftrag nicht.
5. Zur Rückkehr den passenden Workflow öffnen, **Server runs** anklicken, die ID wählen und **Connect** drücken. Das übernimmt Plan, Varianten und Timeline in den Editor. Bei einem bereits gespeicherten Serverlauf ist auch **Load server state** möglich. Ein aktiver Lauf benötigt kein erneutes Resume. Die Ergebnislinks erscheinen nach dem Export unten im Director.
6. **Pause** wartet den laufenden Auftrag ab. **Stop** fordert dessen gezielten Abbruch an. Ein laufender Originalexport kann noch fertig werden. Manuelle Freigaben, neue Takes und **Resume** sind auch nach dem Wiederverbinden möglich. Pro lokalem ComfyUI-Benutzer läuft eine Serversequenz gleichzeitig.

Unter `ComfyUI/user/__obvpm_director` liegen die lokalen Auftragsdaten mit Prompts, Workflow-Einstellungen und Fortschritt. Videos und zugehörige Dateien liegen bei der P10-Vorlage standardmäßig in `ComfyUI/output/H3/P10`. Änderungen an einem abgeschlossenen Lauf über **New variant** vornehmen. Für eine Variante mit anderen Engine-Einstellungen den zugehörigen Workflow öffnen und die Einstellungen vor dem Start der Variante prüfen. Die JSON-Sicherung des Directors enthält keine Video- oder Modelldateien.

Bei einem ComfyUI-Neustart ruht der Lauf bis zur erneuten Verbindung und **Resume**. Ist der letzte Auftrag aus der ComfyUI-Historie verschwunden, prüft der Director die Queue und hält bei unbekanntem Ergebnis an. Vor einem erneuten Versuch den Projektordner auf bereits fertiggestellte Takes prüfen.

### Lokale API

Unter `/api/obvpm/director/jobs` liefert GET die Liste. GET auf `/api/obvpm/director/jobs/<id>` liefert den Status. POST auf denselben Pfad mit JSON `{"action":"pause"}` oder `{"action":"stop"}` steuert den Lauf. Zum Start eines vorbereiteten Laufs `{"action":"resume","updated":123}` mit dem aktuellen Zahlenwert von `updated` aus dem Status senden. So lässt sich ein Lauf auch nach dem Schließen des Browsers starten.

Der Test `node tests/server.test.mjs` prüft die Übergabe und den Worker mit einer lokalen simulierten Queue.

## P8 – Automatisches Upscaling und Gesamtexport

Nach dem Update den Browser mit Strg+F5 neu laden und `H3_obvpm_timeline_geiru_v004_light_P8_Sequence.json` öffnen. Im Director das Drehbuch einfügen, die Einstellungen prüfen und **Render All** starten. Die Timeline bleibt im Generationsmodus. Den Tab bis zum Abschluss offen halten und währenddessen weder den Workflow wechseln noch die Engine-Einstellungen ändern.

Unter **After the last segment** stehen drei Möglichkeiten zur Wahl.

- **Upscale + Export** rendert die freigegebene Timeline über H3 Joint Render mit Ton als eine MP4. **Also export original** schreibt zuvor eine zweite MP4 in der ursprünglichen Auflösung. Der Upscale verwendet die gespeicherten Latents und Konditionierungen der Clips.
- **Export only** führt die Originalclips mit den OBVPM-Timeline-Einstellungen zusammen. Hierfür ist keine gespeicherte Konditionierung nötig.
- **Off** beendet den Lauf nach der letzten Freigabe.

**H3 Upscale Options** bestimmt die Zielgröße in Megapixeln und die Refine-Stärke. Die P8-Vorgaben sind 2 MP und 0,3 bei 0,98 MP Ausgangsgröße. Das Ziel muss größer sein als das Original. Das Modell rundet auf das unterstützte Pixelraster. Die im Director angezeigte Segmentdauer enthält beim Extending auch den überlappenden Kontext.

**New** ist voreingestellt. Für einen Upscale ab **Timeline** oder **Selected** brauchen alle übernommenen Clips neben der MP4 ihre eigenen Dateien `.mctx.safetensors` und `.cond.safetensors`. Ältere Clips ohne Konditionierung lassen sich mit **Export only** zusammenführen. Für einen echten Upscale müssen sie mit gespeicherter Konditionierung neu generiert werden.

Nach der letzten Freigabe startet die Ausgabe automatisch. Die Links **Original** und **Upscale** erscheinen unten im Director. Im Projektordner `ComfyUI/output/H3OBVGEIRU/P8` kennzeichnen `P8_<Lauf-ID>_Base` und `P8_<Lauf-ID>_Final` die fertigen Videos. **Save JSON** speichert auch die Ausgabepfade. Neue Varianten erhalten eigene Dateinamen.

Bei Problemen den Fehler beheben und **Resume** drücken. Ein bekannter Upscale-Auftrag wird zuerst in der ComfyUI-Historie gesucht. Fertige Segmente bleiben erhalten. **Pause** wartet den laufenden Auftrag ab. **Stop** kann den GPU-Auftrag abbrechen. Ein bereits gestarteter Originalexport auf dem Server kann noch fertig werden.

Tests im Erweiterungsordner mit `node tests/delivery.test.mjs` starten.

## P7 – Prüfung, Wiederholungen und Varianten

Den Browser nach dem Update mit Strg+F5 neu laden und `H3_obvpm_timeline_geiru_v004_light_P7_Sequence.json` öffnen. P7 schreibt unter `ComfyUI/output/H3OBVGEIRU/P7`. Für P6 bleiben die bisherigen Bedienelemente und der bisherige Speicherplatz im Browser erhalten.

1. Wie in P6 Start, Segmente, Dauer und Seeds setzen. Bei aktivierter **Check for cuts** Geiru Custom oder Geiru Default und die Fensteroption Standard verwenden. Auf **Render All** klicken.
2. Der Director liest den OBVPM-Schnittbericht des jeweiligen Extends aus der passenden Motion-Context-Datei. Geprüft werden sprunghafte Bildänderungen innerhalb des getrimmten Clips. Das ist keine Prüfung von Identität, Ton oder der Naht zwischen den Clips. Ein neuer Ausgangsclip ohne Vorgänger erhält keinen Bericht.
3. **Retries** zählt zusätzliche Versuche pro Segment (0–5, Standard 2). Bei Schnittverdacht bleibt der letzte freigegebene Clip die Quelle. Jeder neue Versuch erhöht den Seed um eins. Bei fehlendem oder unzureichendem Bericht sowie nach dem letzten erfolglosen Versuch hält P7 an. Renderfehler führen ebenfalls zur Pause. Sie lösen keine automatischen Wiederholungen aus.
4. **Review every** steht für automatisch (0), jedes Segment (1) oder jedes fünfte aktive Segment (5). In der Take-Liste einen Versuch auswählen und mit **Preview** prüfen. **Approve & continue** übernimmt den ausgewählten Take des aktuellen Segments. **New take (seed +1)** erzeugt einen weiteren Versuch. Ein Häkchen kennzeichnet den übernommenen Take. Bei deaktivierter Schnittprüfung bleiben die manuellen Freigaben verfügbar.
5. **From segment …** wählen und **New variant** klicken. Die Timeline endet jetzt beim letzten übernommenen Vorgänger. Die Prompts ab der gewählten Stelle bearbeiten und **Render variant** klicken. Frühere Clips bleiben erhalten. Die ursprüngliche Fassung lässt sich über **Load variant** wieder aufrufen. Ein unveränderter Prompt mit unverändertem Seed kann das gleiche Ergebnis liefern.
6. **Save JSON** speichert alle Varianten, Takes und Seeds einschließlich des aktuellen Prüfstands. Die Dateien selbst müssen am ursprünglichen Ort bleiben. Die Varianten teilen sich die Modelle und Einstellungen des geöffneten Workflows. Vor einem Projektwechsel JSON oder Workflow sichern.

P7-Tests im Erweiterungsordner mit `node tests/quality.test.mjs` starten.

## P6

Der Workflow `H3_obvpm_timeline_geiru_v004_light_P6_Sequence.json` verwendet den separaten Director-Node aus diesem Timeline-Paket sowie die P5-Nodes. Keine zusätzlichen Python-Pakete nötig.

## Bedienung

1. P6 öffnen und im Generation-Modus belassen. Der Director steht links vom bisherigen Eingabebereich. Sein JSON-Ausgang bleibt frei. Die normale ComfyUI-Schaltfläche rendert weiterhin den manuellen Workflow.
2. Start wählen. **Timeline** setzt am letzten Clip fort. **Selected** setzt am Extend-Pin fort und übernimmt die Timeline bis zu diesem Clip. **New** startet ohne Pin mit REF2VA. Der erste erfolgreiche Take ersetzt bei New die bisherige Timeline. Bestehende Dateien bleiben erhalten. Für einen Extend einen eindeutigen, ungeschnittenen MP4-Eintrag mit passendem Motion Context wählen.
3. Global Prompt und Segmente eingeben oder unter **Import script or JSON** einfügen und **Replace plan** drücken.

```text
[GLOBAL]
A red wooden sailboat on a calm lake, morning light.
[SEGMENT 01 | 7s]
The boat glides to the right. A wide shot from the shore.
[SEGMENT 02 | 5s]
The camera moves closer and follows the boat.
```

Der globale Text wird mit einer Leerzeile vor den Segmenttext gesetzt. **Full prompt** überspringt ihn pro Segment. Den ursprünglichen REF2VA-Prompt fügt der Director nicht automatisch hinzu. Leere Dauer und Auto-Fenster übernehmen die Vorgaben. Die angezeigte Dauer ist ein Sollwert, OBVPM rundet auf das Frame-Raster. Manual benötigt für jedes aktive Segment einen ganzzahligen Seed. Increment zählt nur aktive Segmente. Random legt die Seeds einmal beim Start fest.

4. **Render All** einmal anklicken. Workflow und Tab während des Laufs geöffnet lassen. Keine zweite Serie parallel starten. Der Director sendet nur den Generationszweig mit Ergebnisvorschau, prüft die Auftragshistorie und die Motion-Context-Metadaten und fügt erfolgreiche Takes automatisch hinzu. Manuelles Hinzufügen ist nicht nötig. Das Geiru-Referenzbild bleibt bei einer gültigen Auswahl fest, sonst gilt Auto. Die Extend-Quelle wandert mit jedem Take weiter.
5. **Pause** wartet auf den aktuellen Take. **Stop** fordert dessen gezielten Abbruch an. **Resume** prüft einen noch offenen Auftrag und setzt den gespeicherten Plan fort. Nach einem Neustart denselben Workflow mit denselben Engine-Einstellungen öffnen und bei Bedarf **Load last save** wählen. Falls die Auftragshistorie verloren ging, zuerst die Dateien prüfen. **Detach run** gibt den Plan zum Bearbeiten frei und entfernt den Fortschritt aus dem Editor. Es löscht keine Clips und beendet keine bereits eingereihten Jobs.

## Speicherung und Grenzen

- Neuer Ausgabeordner `ComfyUI/output/H3OBVGEIRU/P6`. Dateipräfix `Sequence_<Lauf-ID>_S<Segmentnummer>`. P5 bleibt unverändert.
- Plan und Fortschritt stehen im gespeicherten Workflow und als letzter Stand im lokalen Browserspeicher für diese Node-ID. Vor Änderungen an einem anderen Projekt **Save JSON** verwenden. Das JSON enthält Prompts, Seeds und Pfade, keine Videodaten. Nur eigene P6-Dateien importieren. Für die Wiederherstellung den Dateiinhalt einfügen.
- Die Zuordnung ist auf die IDs des kopierten P5-Graphen abgestimmt. Bestehende Nodes nicht neu nummerieren. Keine automatische Schnittbewertung, kein Upscale und kein abschließender Export in P6. Die fertige Timeline wie gewohnt exportieren.
- Tests aus dem Erweiterungsordner mit `node --test tests/sequence.test.mjs` ausführen. Die Tests simulieren die Queue und benötigen keine GPU.
