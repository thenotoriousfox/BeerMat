// Laptop controls for the quiz desk: the quiz Wi-Fi, online mode (a Cloudflare quick tunnel to the players-only port)
// and the one-off setup scripts. Each change runs as a background job; the desk polls status() and shows the job's
// last message.
// The quiz Wi-Fi differs by system. Linux: scripts/hotspot.py (NetworkManager; needs root, so it runs through pkexec
// and the desktop's own password prompt), an open network with a sign-in window. Windows: scripts/hotspot-windows.ps1
// (Windows' Mobile Hotspot, kept off the internet by Windows Filtering Platform filters, so it asks for administrator
// approval once per start), which always has a password.
import {execFile, spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {QuizError, requireValue} from './model.js';

const exec = (file, args, timeout, env) => new Promise(resolve => execFile(file, args, {timeout, maxBuffer: 1 << 20, windowsHide: true, ...(env ? {env} : {})}, (error, stdout, stderr) =>
  resolve({ok: !error, code: error ? error.code ?? 1 : 0, out: `${stdout}\n${stderr}`.trim()})));
const startTunnel = (file, args) => spawn(file, args, {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true});
const winTools = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map(dir => path.join(dir, 'cloudflared'));
const onPath = name => [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local/bin'), ...(process.platform === 'win32' ? winTools : [])]
  .flatMap(dir => process.platform === 'win32' ? [path.join(dir, name + '.exe'), path.join(dir, name)] : [path.join(dir, name)]).find(f => existsSync(f)) || null;
// What a person needs from a script's output: no Python usage line or "hotspot.py: error:" prefix.
const tidy = out => out.split('\n').filter(l => l.trim() && !/^usage: /.test(l)).map(l => l.replace(/^\S+\.py: error: /, '')).slice(-6).join('\n');
// Node scripts run with this same runtime; inside the desktop app that is Electron, which runs them as plain Node with this.
const nodeEnv = () => process.versions.electron ? {...process.env, ELECTRON_RUN_AS_NODE: '1'} : undefined;
// pkexec runs the hotspot script as root, and root can't read inside the AppImage (its files are mounted for this user
// alone): each run gets a copy in a folder of its own (only this user and root can open it), removed afterwards.
function asRoot(run, python, script, args, timeout) {
  let folder = null, file = script;
  try {folder = mkdtempSync(path.join(os.tmpdir(), 'beermat-hotspot-')); file = path.join(folder, path.basename(script)); copyFileSync(script, file);}
  catch {if (folder) rmSync(folder, {recursive: true, force: true}); folder = null; file = script;}
  return Promise.resolve(run('pkexec', [python, file, ...args], timeout)).finally(() => folder && rmSync(folder, {recursive: true, force: true}));
}
export const hotspotAddress = platform => platform === 'win32' ? '192.168.137.1' : '10.42.0.1';
// Windows reports the address its hotspot adapter really has (ICS's ScopeAddress can move it off 192.168.137.1).
const reported = (platform, address) => platform === 'win32' && /^\d{1,3}(\.\d{1,3}){3}$/.test(address || '') ? address : hotspotAddress(platform);

export function createLaptop({root, run = exec, tunnel: launch = startTunnel, cloudflared, python = '/usr/bin/python3', platform = process.platform,
  powershell = 'powershell.exe', ownerPid = process.pid, hotspotState = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'BeerMat', 'hotspot'), packDir = path.join(root, 'soundpack'),
  piper = [path.join(os.homedir(), '.local/opt/piper/bin/python'), path.join(os.homedir(), '.local/share/piper/en_GB-cori-high.onnx')]} = {}) {
  const windows = platform === 'win32';
  const hotspot = path.join(root, 'scripts', windows ? 'hotspot-windows.ps1' : 'hotspot.py'), script = name => path.join(root, 'scripts', name);
  // The state folder is shared with the script's administrator helper; the owner is this process, and the helper
  // switches the hotspot off if it goes away.
  const ps = (...args) => [powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', hotspot, ...args, '-StateDir', hotspotState]];
  const jobs = {};
  // Looked for each time, so installing cloudflared while BeerMat runs is enough (tests pass a path, or null for none).
  // The desk's builds carry their own (runtime/), so the quizmaster link works with nothing to install.
  const bundled = path.join(root, 'runtime', windows ? 'cloudflared.exe' : 'cloudflared');
  const tool = () => cloudflared === undefined ? (existsSync(bundled) ? bundled : onPath('cloudflared')) : cloudflared;
  // Online mode: one cloudflared process while it lasts. The link counts once Cloudflare has registered a connection.
  let tunnel = null, tunnelError = '';
  // The quizmaster link: another cloudflared, to the quizmaster port, while the laptop is signed in to BeerMat Online,
  // so the account's other devices reach this laptop through the internet where the venue's Wi-Fi keeps them apart.
  let link = null;
  process.once('exit', () => {tunnel?.child.kill(); link?.child.kill();});
  const online = () => tunnel ? {url: tunnel.url, ready: tunnel.ready} : null;
  // A quick tunnel to this laptop's `port`; `changed` when it's ready or has ended, `ended(error)` once it has.
  // BeerMat's own cloudflared config: without one, cloudflared reads the laptop's ~/.cloudflared/config.yml, whose
  // ingress rules (a catch-all 404 for a named tunnel of someone's own) then answer every request to the quick tunnel.
  // cloudflared refuses an empty file, hence the one harmless setting.
  function tunnelConfig() {
    const file = path.join(os.tmpdir(), `beermat-cloudflared-${process.pid}.yml`);
    if (!existsSync(file)) writeFileSync(file, 'no-autoupdate: true\n');
    return file;
  }
  function openTunnel(port, changed, ended) {
    const child = launch(tool(), ['tunnel', '--config', tunnelConfig(), '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]), mine = {child, url: '', ready: false, log: ''};
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', text => {
      mine.log = (mine.log + text).slice(-4000);
      mine.url ||= /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(mine.log)?.[0] || '';
      if (mine.url && !mine.ready && /Registered tunnel connection/.test(mine.log)) {mine.ready = true; changed?.();}
    });
    const end = error => {if (mine.over) return; mine.over = true; ended(error || (mine.log.split('\n').filter(l => / ERR /.test(l)).pop()?.replace(/^.* ERR /, '') || 'cloudflared quit')); changed?.();};
    child.on('exit', () => end());
    child.on('error', e => end('Could not start cloudflared: ' + e.message));
    return mine;
  }
  function job(name, work, done) {
    requireValue(!jobs[name]?.running, 'Still working on the last one', 409);
    jobs[name] = {running: true, ok: null, message: ''};
    work().then(result => {
      // pkexec: 126 = the password prompt was dismissed, 127 = not allowed.
      const message = !windows && result.code === 126 ? 'Cancelled at the password prompt.' : !windows && result.code === 127 ? 'Not allowed: this account cannot change the Wi-Fi.' : tidy(result.out);
      jobs[name] = {running: false, ok: result.ok, message};
      done?.(result);
    });
  }
  async function wifi() {
    const result = windows ? await run(...ps('status'), 30000) : await run(python, [hotspot, 'status'], 10000);
    try {
      const status = JSON.parse(result.out.split('\n').find(l => l.startsWith('{')) || '');
      const address = reported(platform, status.address);
      return {available: true, platform: windows ? 'windows' : 'linux', needsPassword: windows, ...status, address,
        running: status.running ? {...status.running, address: reported(platform, status.running.address || address)} : null};
    } catch {return {available: false};}
  }
  return {
    wifi,
    async status() {
      return {wifi: await wifi(), jobs, online: online(), onlineError: tunnelError, cloudflared: !!tool(), platform: windows ? 'windows' : 'linux',
        setup: {piper: piper.every(f => existsSync(f))}};
    },
    // `port` is BeerMat's own port: Linux sends phones that open http://10.42.0.1 there.
    // Windows: Mobile Hotspot chooses its own adapter, so the card is ignored (its names, such as "Wi-Fi 2", have spaces).
    startWifi({card = 'auto', ssid, password = ''}, done, port = 3000) {
      requireValue(windows || card === 'auto' || /^[a-zA-Z0-9_-]{1,15}$/.test(card), 'Pick a Wi-Fi card');
      requireValue(typeof ssid === 'string' && ssid.trim() && Buffer.byteLength(ssid.trim()) <= 32 && !/[\u0000-\u001f]/.test(ssid), 'Wi-Fi name must be 1–32 bytes');
      if (windows) {
        // Windows' Mobile Hotspot is WPA2 only.
        requireValue(typeof password === 'string' && /^[\x20-\x7e]{8,63}$/.test(password), 'Windows needs a Wi-Fi password of 8–63 letters, numbers or symbols');
        const config = Buffer.from(JSON.stringify({ssid: ssid.trim(), password})).toString('base64');
        // Up to 90 seconds of that is the administrator prompt.
        return job('wifi', () => run(...ps('up', config, '-OwnerPid', String(ownerPid)), 180000), done);
      }
      requireValue(Number.isInteger(port) && port > 0 && port < 65536, 'Invalid port');
      job('wifi', () => asRoot(run, python, hotspot, ['up', '--interface', card, '--ssid', ssid.trim(), '--port', String(port), '--apply', '--replace'], 180000), done);
    },
    online,
    goOnline(port, changed) {
      const cloudflaredPath = tool();
      requireValue(cloudflaredPath, windows ? 'Install cloudflared first: winget install Cloudflare.cloudflared' : 'Install cloudflared first: sudo pacman -S cloudflared');
      requireValue(!tunnel, 'Already online');
      tunnelError = '';
      const mine = tunnel = openTunnel(port, changed, error => {
        if (tunnel !== mine) return;
        tunnel = null;
        if (!mine.stopping) tunnelError = error.startsWith('Could not') ? error : 'Online mode stopped: ' + error;
      });
    },
    goOffline() {if (tunnel) {tunnel.stopping = true; tunnel.child.kill();}},
    // The quizmaster link: {url, ready, error}, or null when it isn't wanted. Started again a minute after it ends.
    link: () => link && {url: link.url, ready: link.ready, error: link.error || ''},
    linkUp(port, changed) {
      if (link && !link.over) return;
      if (!tool()) {link = {url: '', ready: false, error: 'cloudflared isn’t on this laptop', over: true, port}; return;}
      const mine = link = openTunnel(port, changed, error => {
        if (link !== mine || mine.stopping) return;
        mine.error = error;
        mine.retry = setTimeout(() => {if (link === mine) {link = null; this.linkUp(port, changed);}}, 60000); mine.retry.unref?.();
      });
    },
    linkDown() {if (link) {link.stopping = true; clearTimeout(link.retry); link.child?.kill(); link = null;}},
    stopWifi(done) {job('wifi', () => windows ? run(...ps('down'), 60000) : asRoot(run, python, hotspot, ['down', '--apply'], 180000), done);},
    async wifiOn() {
      requireValue(!windows, 'Switch Wi-Fi on from the Windows quick settings (the network icon on the taskbar)');
      const result = await run('nmcli', ['radio', 'wifi', 'on'], 10000); if (!result.ok) throw new QuizError(tidy(result.out) || 'Could not switch Wi-Fi on');
    },
    bingoVoice(done) {
      requireValue(piper.every(f => existsSync(f)), 'Piper is not installed (docs/QUIZMASTER.md, "A spoken bingo caller")');
      job('bingoVoice', () => run(process.execPath, [script('bingo-voice.mjs'), '--pack', packDir], 900000, nodeEnv()), done);
    },
  };
}
