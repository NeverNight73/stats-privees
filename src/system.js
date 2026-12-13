// Windows integration: "start with Windows" (per-user Run key) for StatsPrivees.exe.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_NAME = 'StatsPrivees';

/** Default runner: calls reg.exe, resolves with { code, stdout }. Never rejects. */
export function runReg(args) {
  return new Promise((resolve) => {
    execFile('reg', args, { windowsHide: true, timeout: 10000 }, (err, stdout) =>
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? '') }),
    );
  });
}

/**
 * Default network reader: each Windows network (Ethernet, Wi-Fi...) with its type
 * (Private / Public / DomainAuthenticated) and IPv4 addresses, one per line, tab-separated.
 * Read-only. Never rejects (empty text on error).
 */
export function runNetProfiles() {
  const script =
    "Get-NetConnectionProfile | ForEach-Object { $ips = (Get-NetIPAddress -InterfaceIndex $_.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress -join ','; \"$($_.InterfaceAlias)`t$($_.NetworkCategory)`t$ips\" }";
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve(err ? '' : String(stdout ?? '')));
  });
}

/** "Ethernet\tPublic\t192.168.1.19" lines -> [{ alias, category, ips }] */
export function parseNetProfiles(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((p) => p.length >= 2 && p[0].trim())
    .map(([alias, category, ips = '']) => ({ alias: alias.trim(), category: category.trim(), ips: ips.split(',').map((x) => x.trim()).filter(Boolean) }));
}

/**
 * @param {object} o
 * @param {string} o.exePath  absolute path of StatsPrivees.exe
 * @param {(args: string[]) => Promise<{code:number, stdout:string}>} [o.reg]
 * @param {() => Promise<string>} [o.netProfiles]
 */
export function createSystem({ exePath, reg = runReg, platform = process.platform, exists = existsSync, netProfiles = runNetProfiles }) {
  const isWindows = platform === 'win32';
  let trayPingAt = 0;
  let netCache = null;
  return {
    /**
     * Windows networks and their type. A "Public" home network makes the firewall block the
     * phone even when Node.js was allowed on private networks. Cached for a minute.
     */
    async networks() {
      if (!isWindows) return [];
      if (netCache && Date.now() - netCache.at < 60000) return netCache.list;
      const list = parseNetProfiles(await netProfiles());
      netCache = { at: Date.now(), list };
      return list;
    },
    /** The tray app calls the API with a marker header: remember it is alive. */
    trayPing() {
      trayPingAt = Date.now();
    },
    async info() {
      const exe = isWindows && exists(exePath);
      let autostart = false;
      if (isWindows) {
        const r = await reg(['query', RUN_KEY, '/v', RUN_NAME]);
        autostart = r.code === 0 && r.stdout.includes(RUN_NAME);
      }
      return { windows: isWindows, exe, autostart, tray: Date.now() - trayPingAt < 90000 };
    },
    async setAutostart(enabled) {
      if (!isWindows) throw Object.assign(new Error('Disponible uniquement sous Windows.'), { status: 400 });
      if (enabled && !exists(exePath)) throw Object.assign(new Error('StatsPrivees.exe est introuvable dans le dossier de l’app.'), { status: 400 });
      const args = enabled
        ? ['add', RUN_KEY, '/v', RUN_NAME, '/t', 'REG_SZ', '/d', `"${exePath}" --silent`, '/f']
        : ['delete', RUN_KEY, '/v', RUN_NAME, '/f'];
      const r = await reg(args);
      // Deleting a value that does not exist is fine.
      if (r.code !== 0 && enabled) throw Object.assign(new Error('Windows a refusé de modifier le démarrage automatique.'), { status: 500 });
      return this.info();
    },
  };
}
