# FollowUp – Reminder · Tickets · Anti-Nuke

Ein Discord-Bot (Node.js, TypeScript, discord.js v14, Prisma + SQLite) mit drei Systemen:

1. **Reminder & Aufgaben** – inkl. automatischer Zusagenerkennung (DE/EN) mit Bestätigung per DM
2. **Tickets** – Panel, Modals, Claim, Transkripte, Auto-Close, Feedback, Statistiken
3. **Anti-Nuke** – Audit-Log-basierte Erkennung von Massenaktionen mit konfigurierbaren Schwellen

## Installation

```bash
npm install
cp .env.example .env        # Token + Client-ID eintragen
npx prisma db push          # legt die SQLite-Datenbank an (prisma/dev.db)
npm run deploy              # registriert die Slash-Commands (DEV_GUILD_ID = sofort, sonst global)
npm run dev                 # Entwicklung   |   npm run build && npm start  # Produktion
```

### Discord Developer Portal
Unter **Bot → Privileged Gateway Intents** aktivieren:
- **Server Members Intent**
- **Message Content Intent** (für die Zusagenerkennung)

Einladungs-Scopes: `bot` + `applications.commands`.
Bot-Rechte (am einfachsten: *Administrator*, oder gezielt): Kanäle verwalten, Rollen verwalten, Mitglieder kicken/bannen, Audit-Log anzeigen, Nachrichten senden/lesen, Embeds, Dateien anhängen, Nachrichten verwalten.
**Wichtig:** Die Rolle des Bots muss in der Rollenliste **über** den Rollen stehen, die er entziehen/bestrafen soll.

## Öffentlicher Betrieb (jeder kann den Bot einladen)
1. Developer Portal → **Bot**: *Public Bot* an, *Requires OAuth2 Code Grant* aus.
2. `DEV_GUILD_ID` in der `.env` **leer** lassen, dann `npm run deploy` (globale Commands).
3. Einladungslink (`DEINE_CLIENT_ID` ersetzen):
```
https://discord.com/oauth2/authorize?client_id=DEINE_CLIENT_ID&permissions=268561558&scope=bot%20applications.commands
```
4. Auf dem neuen Server postet der Bot eine Willkommensnachricht. Ein Admin tippt **`/setup schnell`** – fertig.

`/setup schnell` legt Staff-Rolle, einen privaten Bereich (`ticket-logs`, `wochenbericht`) und die Ticket-Kategorien an und postet das Ticketpanel. Optionen: `staffrolle`, `panelkanal`, `erkennungskanal`, `panel`. Mehrfaches Ausführen ist unkritisch.

## Erste Schritte auf dem Server (manuell, Alternative zu /setup schnell)
```
/setup erkennung-hinzufuegen #kanal     Zusagenerkennung für Kanäle freigeben
/setup teamrolle @Team                  wer Team-Aufgaben verwalten darf
/setup berichtskanal #berichte          Wochenbericht (Mo 09:00 Berlin)
/setup ticket-staffrolle @Support
/setup ticket-log #ticket-logs          Transkripte (Kanal nur für Staff sichtbar!)
/ticket panel                           Ticketpanel posten
/antinuke logkanal #alarme              (nur Server-Owner)
/antinuke aktivieren
```

## Befehle
| Bereich | Befehle |
|---|---|
| Persönlich | `/remind` `/reminders` `/tasks` `/done` `/delete` `/snooze` `/settings` |
| Team | `/team zuweisen \| uebergeben \| offen \| ueberfaellig \| bericht` |
| Tickets | `/ticket panel \| schliessen \| oeffnen \| loeschen \| uebernehmen \| freigeben \| uebertragen \| hinzufuegen \| entfernen \| prioritaet \| nutzer \| info \| statistik \| transkript \| kategorie` |
| Sicherheit | `/antinuke status \| aktivieren \| deaktivieren \| schwelle \| strafe \| logkanal \| whitelist-hinzufuegen \| whitelist-entfernen` |
| Admin | `/setup schnell` · `/setup …` |

## Datenschutz-Design
- Die Erkennung legt **nie** automatisch Aufgaben an – nur ein Vorschlag per **DM an den Verfasser** (Button *Erinnerung erstellen* / *Ignorieren*). Sind DMs aus, passiert nichts (nichts im Kanal).
- Nutzer können die Erkennung mit `/settings erkennung aktiv:false` abschalten. Vorschläge werden nach 24 Std. gelöscht; Nachrichten werden sonst nicht gespeichert.
- `/team …` zeigt ausschließlich **Team-Aufgaben**. Persönliche Erinnerungen sind für Admins nicht abfragbar.
- Transkripte nur für Staff: Logkanal + `/ticket transkript` (Staff-Prüfung pro Kategorie). Dateien liegen unter `data/transcripts/`.

## Architektur
```
src/
  index.ts · events.ts · deploy-commands.ts
  commands/   Slash-Commands (je Datei) + index.ts
  handlers/   Buttons & Modals (commit, reminderButtons, ticketComponents)
  services/   detector · reminders (Scheduler) · teamReport · tickets · ticketActions · transcript · antinuke
  utils/      time · format · guildConfig · perms · users
prisma/schema.prisma
```
Neues Feature = neue Datei in `commands/` + Eintrag in `commands/index.ts`.

## Grenzen / Hinweise
- Anti-Nuke reagiert **nach** dem Überschreiten der Schwelle (Audit-Logs kommen nachträglich). Er stellt gelöschte Channels/Rollen nicht automatisch wieder her. Niedrige Schwellen + hohe Bot-Rolle + wenige Admins sind der beste Schutz.
- Konfigurationsänderungen am Anti-Nuke darf nur der **Server-Owner** machen (ein gekaperter Admin soll ihn nicht ausschalten können).
- Zeitparser: `chrono-node` (DE/EN). Ohne Uhrzeit wird 09:00 Uhr verwendet. Zeitzonen-Offset wird zum Zeitpunkt der Eingabe berechnet.
- SQLite ist für kleine bis mittlere Setups gedacht; für sehr große Server in `schema.prisma` auf PostgreSQL wechseln (der Code nutzt nur Prisma).
