# Rclone Dashboard

A small Node.js dashboard for monitoring an rclone mount and performing basic recovery actions.

## Features

- Status, stats and cache displayed as HTML tables
- Green/red online indicators for rclone API, process, and mount
- Tabs for Movies / Shows
- Searchable logs view
- Watchdog auto-remount + sleep/wake auto-recovery
- File browser (browse remotes/folders)
- WebSocket live updates (bandwidth)
- Optional Basic Auth for LAN exposure

## Quick start

Requirements: Node.js (16+), npm

Install and run:

PowerShell

```powershell
$env:PORT=3002; npm start
```

Linux/macOS

```bash

## Theme

The dashboard includes a small theme selector in the header (Dark, Light, Dim, High Contrast). Use the dropdown to switch themes immediately — your preference is saved in your browser's `localStorage` under the key `rclone_theme` and will persist across reloads.

If you prefer to force a default theme for all users, you can modify `public/style.css` to change the `:root` variables or change the initial theme application in `public/app.js`.

## Troubleshooting

- If the UI fails to start due to a port conflict, pick a free port and start the server with the `PORT` environment variable:

```powershell
$env:PORT=3002; npm start
```

- If the dashboard cannot reach your rclone RC server, verify `RC_URL` in `server.js` and that rclone is running with `--rc` enabled (default `127.0.0.1:5572`).
```

Enable watchdog on startup:

PowerShell

```powershell
$env:WATCHDOG_ENABLED=1; $env:PORT=3002; npm start
```

Enable basic auth (optional):

```powershell
$env:AUTH_USER='admin'; $env:AUTH_PASS='s3cret'; $env:PORT=3002; npm start
```

## Important env variables

- `PORT`: HTTP port to bind (default: `3000`)
- `AUTH_USER` / `AUTH_PASS`: When both are set, the server enables Basic Auth for the UI and API
- `WATCHDOG_ENABLED`: Set to `1` to enable the watchdog on startup
- `WATCHDOG_INTERVAL_MS`: Watchdog polling interval in milliseconds (default: `30000`)
- `WATCHDOG_MIN_RESTART_INTERVAL_MS`: Minimum ms between automatic restarts (default: `120000`)

## Files / settings you may want to edit

- `server.js`: the dashboard's rclone API endpoint is currently hard-coded as `RC_URL = "http://127.0.0.1:5572"` and `LOG_FILE` points to a Windows path. Update these values for your environment.

## API endpoints

- `GET /api/health` — basic health (rc, process, mount, version)
- `GET /api/stats` — rclone stats
- `GET /api/cache` — vfs/cache stats
- `GET /api/latest?remote=movies` — list latest files
- `GET /api/logs` — tail logs
- `POST /api/restart` — trigger manual restart
- `GET /api/watchdog` — watchdog status
- `POST /api/watchdog/enable` — enable watchdog
- `POST /api/watchdog/disable` — disable watchdog
- `GET /api/bandwidth` — bandwidth history samples
- `GET /api/browse?remote=movies&path=sub/dir` — browse remote paths

WebSocket: connect to `ws://<host>:<port>` to receive live `bandwidth` messages.

## Security

If exposing the dashboard on a LAN or public network, run behind a reverse proxy with TLS and strong authentication. The built-in Basic Auth is minimal.

## Notes

This repository is a small utility and assumes a Windows environment for mount commands and paths. Adjust `server.js` commands (tasklist, mountvol, drive letter) if you run on a different OS.

## One-click startup (Windows)

Two helper scripts are included for easy startup on Windows:

- `start-dashboard.bat` — one-click batch file. Double-click to start with defaults (port 3002). You can pass optional arguments:
	- `%1` port (e.g., `3002`)
	- `%2` watchdog (`1` to enable)
	- `%3` auth username
	- `%4` auth password

	Example:

	```powershell
	start-dashboard.bat 3002 1 admin s3cret
	```

- `start-dashboard.ps1` — PowerShell starter with named parameters. From PowerShell:

	```powershell
	.\start-dashboard.ps1 -Port 3002 -Watchdog -AuthUser admin -AuthPass s3cret -Background
	```

Notes:
- The batch file calls the PowerShell script with `-ExecutionPolicy Bypass` for convenience; on some systems you may need to adjust execution policy or run PowerShell as Administrator.
- The `-Background` option opens a new terminal window running `npm start` so logs remain visible.
