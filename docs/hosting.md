# Hosting Fleet on an always-on computer, reachable from your phone

The hub listens on `127.0.0.1` only. Tailscale's `serve` publishes it to **your tailnet** over HTTPS (443) and HTTP (80),
never to the LAN or the internet. On Windows a logon task starts the hub and this computer's node as you. On the phone,
Chrome installs the page as an app (`docs/spec.md`: «The web UI is an installable app»).

```
phone, laptop (tailnet) ──https :443 / http :80──▶ tailscale serve ──▶ 127.0.0.1:7300  fleet-hub
                                                                              ▲
                                                           ws://127.0.0.1:7300│  fleet-node (same computer, as you)
```

Requirements: Node 24+ and Claude Code on the computer (README «Run it»); Tailscale on the computer and the phone,
with **MagicDNS** and **HTTPS certificates** enabled in the tailnet's admin console.

## 1. Publish the hub to the tailnet
```bash
tailscale serve --bg --https=443 http://127.0.0.1:7300
tailscale serve --bg --http=80   http://127.0.0.1:7300
tailscale serve status            # https://<computer>.<tailnet>.ts.net and http://<computer> (tailnet only)
```
The configuration survives reboots. To undo it: `tailscale serve --https=443 off` and `tailscale serve --http=80 off`.

Why this shape:
- **Not `FLEET_HUB_HOST=0.0.0.0`:** that puts the login page on the LAN in plain HTTP, which the README forbids.
- **Not `FLEET_HUB_HOST=<tailscale IP>`:** `tailscale serve` cannot proxy to the computer's own tailnet address (502),
  and browsers install apps only from HTTPS.
- **Not a reverse proxy with certificate files from `tailscale cert`:** those files expire after about 90 days.
  `tailscale serve` renews its own.

Another server already bound to `0.0.0.0:80` or `:443` (Caddy, IIS) does not stop `tailscale serve`: Tailscale answers
tailnet traffic itself. Stop the other server if it should not still answer on the LAN.

## 2. Start Fleet at logon (Windows)
The node must run **as you**, with your `claude`, its login and your `PATH`. That rules out a Windows service, which
would run as LocalSystem, so Fleet starts from a scheduled task at logon.

Keep the script **outside the repository**, because it holds the node token. Use a random one, for example
`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. The hub reads the same variable, so the hub
and the node agree on it, while the owner password stays in the hub's `secrets.json`.

`<home>\fleet-autostart\start-fleet.ps1`:
```powershell
$ErrorActionPreference = 'Stop'
$repo = '<home>\Repositories\fleet'
$logs = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$env:FLEET_NODE_TOKEN = '<random token>'
$env:FLEET_HUB_URL = 'ws://127.0.0.1:7300'
$env:FLEET_NODE_NAME = '<computer>'
$env:FLEET_ROOTS = '<home>\Repositories'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$hub = Start-Process npm.cmd -ArgumentList 'run', 'hub' -WorkingDirectory $repo -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$logs\hub-$stamp.log" -RedirectStandardError "$logs\hub-$stamp.err.log"
$up = $false
for ($i = 0; $i -lt 60 -and -not $up; $i++) {
  try { Invoke-WebRequest http://127.0.0.1:7300/ -UseBasicParsing -TimeoutSec 2 | Out-Null; $up = $true } catch { Start-Sleep 1 }
}
if (-not $up) { throw 'the hub did not answer on 127.0.0.1:7300 within 60 s' }
$node = Start-Process npm.cmd -ArgumentList 'run', 'node' -WorkingDirectory $repo -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$logs\node-$stamp.log" -RedirectStandardError "$logs\node-$stamp.err.log"
Wait-Process -Id $hub.Id, $node.Id   # the task runs as long as Fleet does
```

Register it once, from an elevated PowerShell:
```powershell
$user = "$env:COMPUTERNAME\<you>"
Register-ScheduledTask -TaskName Fleet -Force `
  -Action (New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<home>\fleet-autostart\start-fleet.ps1"') `
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) `
  -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited) `
  -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1))
```

Day to day: `Start-ScheduledTask Fleet` and `Stop-ScheduledTask Fleet` (no elevation needed); logs are in
`<home>\fleet-autostart\logs\`. Stopping the task ends the node without its Ctrl-C cleanup. Its sessions resume on the
next start, as after a crash (README).

**Not covered yet:** macOS and Linux. A launchd agent or a `systemd --user` unit would play the same part; neither is
written down here because neither has been run.

## 3. Install it on the phone
In Chrome on Android, open `https://<computer>.<tailnet>.ts.net/`, sign in, then choose **Install app** from the ⋮
menu. An installed app belongs to the exact address it came from, so install it again if the address changes. When the
computer is asleep or off the tailnet, the app opens and says "Can't reach the hub", then reconnects on its own.

## 4. Update
```powershell
cd <home>\Repositories\fleet
git pull --ff-only; npm install; npm run build:web
Stop-ScheduledTask Fleet; Start-ScheduledTask Fleet
```
A new build changes the service worker, so the phone picks up the new version the next time the app opens.

## When something is off
| You see | Why | Do |
|---|---|---|
| 502 at the tailnet address | The hub is not running. | `Start-ScheduledTask Fleet`, then read the newest `hub-*.err.log`. |
| `hub refused connection: HTTP 401` in the node's log | The hub and node use different node tokens. | Give both the same `FLEET_NODE_TOKEN`, as the script does. |
| "Can't reach the hub" in the app | The computer is asleep, off, or off the tailnet. | Wake it. The app retries every 3 s. |
| No **Install app** in Chrome | The page came over `http://`. | Use the `https://` address. |
| Gates red on a Windows clone (`[header]`, `no front matter`) | The clone was checked out with CRLF line endings, before `.gitattributes`. | Commit or stash your work, then `git rm -r -q --cached . && git reset --hard`. |

**Wrong if:** after a reboot and logon, `https://<computer>.<tailnet>.ts.net/` does not show Fleet's login within a
minute, or the hub answers on any address other than `127.0.0.1` (`netstat -ano | findstr :7300`).
