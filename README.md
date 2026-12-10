# BigTime Timesheet Helper

A personal, local-only Next.js app that helps fill in a BigTime timesheet. It
gathers Outlook calendar events, GitHub pushes and PR approvals for each day
since the last BigTime entry, spreads them across 8-hour days, lets you assign
them to BigTime project/tasks, and posts the result through the BigTime API.

Status: early. Milestone 1 is the connections panel (GitHub, BigTime, and a
Microsoft placeholder). Day cards, time derivation and submit come next.

## Run it

```sh
cp .env.example .env.local   # fill in the non-secret IDs
npm install
npm run dev                  # binds to 127.0.0.1 only
```

Then open http://127.0.0.1:3000.

## Credentials

- **GitHub:** reuses the `gh` CLI login (`gh auth login`).
- **BigTime:** username and password are read from the macOS Keychain, never
  from a file. Create the entry yourself:
  `security add-generic-password -a "<bigtime login>" -s bigtime-helper -w`
- **Microsoft:** an Entra app registration (public client, delegated
  `Calendars.Read`, `User.Read`, `offline_access`); no client secret.

Tokens live in memory only. The server rejects non-localhost `Host` headers and
cross-origin API requests.

## Notes

This is Next.js 16 (`middleware` is now `proxy`); see
`node_modules/next/dist/docs/` before changing framework-level code.
