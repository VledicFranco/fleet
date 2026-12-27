# Hosting Fleet on an always-on computer, reachable from your phone

The hub listens on `127.0.0.1` only, and Tailscale's `serve` publishes it to **your tailnet** over HTTPS, never to the LAN
or the internet. On Windows, a logon task runs a small supervisor that starts the hub and this computer's node as you and
restarts them if either exits. On the phone, Chrome installs the page as an app (`docs/spec.md`: «The web UI is an
installable app»).

**Windows is outside v1's scope.** The hub and the node run on Windows, and stopping a session, or the node, ends its `claude` there and what
shares its console (`packages/terminal/src/winstop.ts`), but not what was started in it detached or with a console of its own (a dev server,
say): the node's process cleanup does nothing there (`packages/terminal/src/proctree.ts`), and a restarted node does not clean up after the
previous run either. Before Windows 11 24H2 what shares a stopped session's console can live on too. A session that ended by itself, or was stopped before 24H2, also
leaves one `conhost.exe` (some 8 MB) until the node ends: node-pty can no longer close it. Check for such leftovers yourself. Making Windows supported is an owner
decision (an ADR); this guide does not make it.

```
phone, laptop (tailnet) ──https :443──▶ tailscale serve ──▶ 127.0.0.1:7300  fleet-hub
                                                                   ▲
                                                ws://127.0.0.1:7300│  fleet-node (same computer, as you)
```

Requirements: Node 24+ and Claude Code on the computer (README «Run it»); Tailscale on the computer and the phone,
with **MagicDNS** and **HTTPS certificates** enabled in the tailnet's admin console.

## 1. Publish the hub to the tailnet
```bash
tailscale serve --bg --https=443 http://127.0.0.1:7300
tailscale serve status     # https://<computer>.<tailnet>.ts.net (tailnet only)
```
The configuration survives reboots; `tailscale serve --https=443 off` undoes it. Keep **one** address: an installed app,
its cookie and its offline copy all belong to the exact address. If an earlier setup also published another port
(`--https=7443`, `--http=80`), turn it off the same way once the phone has the app from the new address.

On the owner's computer port 80 answers too, only to redirect to the https address (`tailscale serve` has no flag for it;
set with `tailscale debug localapi POST serve-config`, a `Redirect` handler).

Why this shape:
- **HTTPS only, never Fleet itself on `--http=80`:** the owner's cookie has no `Secure` flag. Over `http://<computer>`, a device that later
  resolves that name on the LAN (Tailscale off) would send it in clear to whatever answers there.
- **Not `FLEET_HUB_HOST=0.0.0.0`, a port forward or `tailscale funnel`:** there is no password (ADR-013), so whoever
  reaches the hub is the owner, vault included. The VPN is the only wall; keep the hub on `127.0.0.1` behind it. The hub
  answers a browser only by an IP address, `localhost`, a `*.ts.net` name or its `FLEET_HUB_PUBLIC_URL`'s host (DNS
  rebinding); another name of yours goes in `FLEET_HUB_ALLOWED_HOSTS`, or the page says it can't open there.
- **Not `FLEET_HUB_HOST=<tailscale IP>`:** `tailscale serve` could not proxy to the computer's own tailnet address here
  (it answered 502), and plain HTTP cannot install the app either.
- **Not a reverse proxy with files from `tailscale cert`:** those certificates expire after about 90 days.
  `tailscale serve` renews its own.

## 2. Start Fleet at logon (Windows)
The node must run **as you**, with your `claude`, its login and your `PATH`. That rules out a Windows service, which
would run as LocalSystem, so Fleet starts from a scheduled task at logon.

Keep both scripts in one folder **outside the repository**, because the start script holds the node token. Use a random
one, for example `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. The hub reads the same
variable, so the hub and the node agree on it.

`<home>\fleet-autostart\start-fleet.ps1` refuses to start if the port is taken. It records the exact process ids it
starts, and if the hub or the node exits it ends the other and starts both again, waiting 10, 30, 60, then 300 s
between attempts that keep failing. Every start, exit and failure goes to `logs\supervisor.log`:
```powershell
$ErrorActionPreference = 'Stop'
$repo = '<home>\Repositories\fleet'
$port = 7300
$env:FLEET_NODE_TOKEN = '<random token>'
$env:FLEET_NODE_NAME = '<computer>'
$env:FLEET_ROOTS = '<home>\Repositories'

$env:FLEET_HUB_PORT = "$port"
$env:FLEET_HUB_URL = "ws://127.0.0.1:$port"
$logs = Join-Path $PSScriptRoot 'logs'
$pidFile = Join-Path $PSScriptRoot 'fleet.pids.json'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
# A log that cannot be written (file locked, disk full) must never stop the supervisor.
function Log($msg) { try { Add-Content (Join-Path $logs 'supervisor.log') ('{0} {1}' -f (Get-Date -Format s), $msg) } catch { } }
function Listening { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function Run($script, $stamp) {
  Start-Process npm.cmd -ArgumentList 'run', $script -WorkingDirectory $repo -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logs "$script-$stamp.log") -RedirectStandardError (Join-Path $logs "$script-$stamp.err.log")
}
# Exact pids with their start times (UTC ticks, the same text in every PowerShell): stop-fleet.ps1 ends only these.
function Record($procs) {
  $procs | Where-Object { $_ } | ForEach-Object { @{ id = $_.Id; started = [string]$_.StartTime.ToUniversalTime().Ticks } } |
    ConvertTo-Json | Set-Content $pidFile
}
if (Listening) { Log "not started: port $port is already in use (run stop-fleet.ps1, or end whatever holds it)"; exit 1 }
Log "supervisor started (pid $PID)"

$backoff = 10, 30, 60, 300
$failures = 0
while ($true) {
  $hub = $null; $node = $null; $began = Get-Date
  try {
    if (Listening) { throw "port $port is still in use" }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $hub = Run 'hub' $stamp
    Record @($hub)
    for ($i = 0; $i -lt 60 -and -not $hub.HasExited -and -not (Listening); $i++) { Start-Sleep 1 }
    if ($hub.HasExited -or -not (Listening)) { throw "the hub did not start (see hub-$stamp.err.log)" }
    $node = Run 'node' $stamp
    Record @($hub, $node)
    Log "running: hub $($hub.Id), node $($node.Id)"
    while (-not $hub.HasExited -and -not $node.HasExited) { Start-Sleep 5 }
    Log $(if ($hub.HasExited) { 'the hub exited' } else { 'the node exited' })
  } catch { Log "cycle failed: $_" }
  foreach ($p in @($hub, $node)) { if ($p -and -not $p.HasExited) { taskkill.exe /T /F /PID $p.Id | Out-Null } }
  Remove-Item $pidFile -ErrorAction SilentlyContinue
  if (((Get-Date) - $began).TotalMinutes -ge 10) { $failures = 0 }
  $wait = $backoff[[Math]::Min($failures, $backoff.Count - 1)]
  $failures++
  Log "starting again in $wait s"
  Start-Sleep $wait
}
```

`<home>\fleet-autostart\stop-fleet.ps1` stops the task first, so the loop cannot start Fleet again. Then it ends the
hub's and the node's process trees by the recorded pids, each only if it is still the same process. Stopping the task
alone is not enough: the hub and the node are grandchildren of the task and keep running.
```powershell
param([string]$TaskName = 'Fleet')
$ErrorActionPreference = 'Stop'
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$pidFile = Join-Path $PSScriptRoot 'fleet.pids.json'
if (-not (Test-Path $pidFile)) { 'no fleet.pids.json: nothing recorded to stop'; return }
# Assigned first: Windows PowerShell 5.1's ConvertFrom-Json returns the array as one object, which foreach then unrolls.
$records = Get-Content $pidFile -Raw | ConvertFrom-Json
foreach ($p in $records) {
  $proc = Get-Process -Id $p.id -ErrorAction SilentlyContinue
  if ($proc -and [string]$proc.StartTime.ToUniversalTime().Ticks -eq [string]$p.started) { taskkill.exe /T /F /PID $p.id }
  else { "pid $($p.id) is gone or is another process now: left alone" }
}
Remove-Item $pidFile
```

Register the task once, from an elevated PowerShell. The supervisor restarts Fleet itself, so the task needs no restart
settings:
```powershell
$user = "$env:COMPUTERNAME\<you>"
Register-ScheduledTask -TaskName Fleet -Force `
  -Action (New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<home>\fleet-autostart\start-fleet.ps1"') `
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) `
  -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited) `
  -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew)
```

Day to day, with no elevation needed (Windows PowerShell 5.1 or PowerShell 7): start with `Start-ScheduledTask Fleet`,
stop with `powershell -NoProfile -ExecutionPolicy Bypass -File <home>\fleet-autostart\stop-fleet.ps1`. Logs are in
`<home>\fleet-autostart\logs\`. A stop ends
the node without its Ctrl-C cleanup; its sessions resume (`claude --resume`) on the next start.

**Not covered yet:** macOS and Linux. A launchd agent or a `systemd --user` unit would play the same part; neither is
written down here because neither has been run.

## 3. Install it on the phone
In Chrome on Android, open `https://<computer>.<tailnet>.ts.net/`. It opens the fleet with no password (ADR-013). Then
choose **Install app** from the ⋮ menu. On an iPhone (iOS 16.4+, Safari or Chrome) there is no install button: tap
**Share**, then **Add to Home Screen**. The home-screen app keeps its own cookies, apart from the browser's, and gets
one on its own. When the computer is asleep or off the tailnet, the app opens and says "Can't
reach the hub", then reconnects on its own.

## 4. Update
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <home>\fleet-autostart\stop-fleet.ps1
cd <home>\Repositories\fleet
git pull --ff-only; npm ci; npm run build:web
Start-ScheduledTask Fleet
```
Then look at its sessions **a minute after the computer is online**: each must still be ready (or at work), and none may wait at a question. Five
seconds are not enough: a session that Claude Code asks something as it resumes is idle at first, and Fleet tells of such a question only once it has
stood for five seconds. On 2026-12-24 two sessions were idle for a few seconds, then stood at a question for seven hours.

This is the update by hand. Fleet stops first: on Windows npm cannot delete a package that a running node has loaded (`node-pty`),
and `npm ci` then leaves the folder without most of its packages. The **Release** button in the Computers panel needs `fleet-keeper` (`npm run hub:keeper`,
`docs/decisions/ADR-006-canary-releases-through-fleet-keeper.md`), which does not run on Windows: npm links the
workspace packages there with absolute junctions, so a release would run the checkout's code. On Windows the button
does not appear (the hub runs without a keeper; the keeper refuses to start there), and the scripts above run the hub
and node from the checkout. To have the button on a Windows computer, run Fleet in Docker (Docker Desktop's Linux
containers: [`deploy/docker/README.md`](../deploy/docker/README.md)), where the keeper runs. After an update that changed the UI, an app left open says «Fleet was updated» with Reload
once it has reconnected.

A new build changes the service worker, so the phone picks up the new version the next time the app opens. The
home-screen **icon** is the exception on an iPhone, which keeps the one it got when the app was added: remove the app
and add it again to see a new one. Chrome on Android picks up a new icon by itself, which can take a day and asks first.

## 5. Back it up
**Fleet in the cluster:** `npm run k8s -- prod backup <folder>`, while it runs, to a folder on another disk; with `FLEET_BACKUP_DIR`
set, before every `prod release` and `prod deploy` too. What is in it, what is not, and how to restore:
[`kubernetes.md`](standards/kubernetes.md), «Back up and restore». In Docker Compose: [its README](../deploy/docker/README.md), «Back up».

**The hub of this guide** (section 2) must be stopped first: its databases, copied while it writes, can come out broken.
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <home>\fleet-autostart\stop-fleet.ps1
robocopy <home>\.fleet\hub D:\fleet-backups\$(Get-Date -Format yyyyMMdd-HHmm) /E /XF vault.key* /XD models
Start-ScheduledTask Fleet
```
It holds the hub's tokens and all you wrote, in clear: keep it where only you can open it. The file of the vault's key is not in it; nothing
looks for the key in the rest. The key is in Windows' credential store (or in `vault.key`, with `FLEET_VAULT_KEY=file`), and the
vault in the copy opens only with it: keep the values in your vault somewhere else too. To restore, with Fleet stopped: rename `<home>\.fleet\hub`, copy the backup to a new
`<home>\.fleet\hub`, and put `vault.key` in it when the key is a file. Never copy over the old folder: a `-wal` left in it breaks
the restored database.
⛔ Never copy `<home>\.fleet\node`: it holds the accounts' Claude logins (P-3).

## When something is off
| You see | Why | Do |
|---|---|---|
| 502 at the tailnet address | The hub is not running. | `Start-ScheduledTask Fleet`, then read the newest `hub-*.err.log`. |
| `not started: port 7300 is already in use` in `supervisor.log` | An old hub still holds the port. | Run `stop-fleet.ps1`; if the port is still taken, find the holder with `netstat -ano \| findstr :7300`. |
| `starting again in 300 s` repeating in `supervisor.log` | The hub or node exits at once on every start. | Read the newest `hub-*.err.log` and `node-*.err.log`. |
| `hub refused connection: HTTP 401` in the node's log | The hub and node use different node tokens. | Give both the same `FLEET_NODE_TOKEN`, as the script does. |
| "Can't reach the hub" in the app | The computer is asleep, off, or off the tailnet. | Wake it. The app retries every 3 s. |
| No **Install app** in Chrome | The page came over `http://`. | Use the `https://` address. |

**Checked** on a throwaway hub and node (port 7399, temporary data), with these exact scripts:
- The supervisor starts both and records their pids.
- After the hub is killed, it starts both again (the log shows the 10 s wait).
- It refuses a second start while the port is taken (exit code 1, logged).
- `stop-fleet.ps1` ends both process trees and frees the port, run from both PowerShell 7 and Windows PowerShell 5.1.
- It leaves alone a recorded pid that now belongs to another process.

**Not checked:** a reboot and logon end to end, and `Stop-ScheduledTask` without elevation on a task registered from
an elevated prompt.

**Wrong if:** after a reboot and logon, `https://<computer>.<tailnet>.ts.net/` does not show the fleet within a
minute; or after `stop-fleet.ps1`, anything still listens on port 7300; or the hub answers on any address other than
`127.0.0.1`.
