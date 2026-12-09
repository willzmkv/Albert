// Tests must never touch the real Albert data (%LOCALAPPDATA%\Albert: config, libraries, plates, trays, ui state).
// Several store actions persist through ConfigStore at getDefaultDataDir(), so every test worker gets its own throwaway
// profile: the env vars that location is derived from point into a temp directory before any test code runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-test-profile-'));
const local = path.join(root, 'Local');
const roaming = path.join(root, 'Roaming');
fs.mkdirSync(local, { recursive: true });
fs.mkdirSync(roaming, { recursive: true });
process.env.LOCALAPPDATA = local;
process.env.LocalAppData = local;
process.env.APPDATA = roaming;
process.env.USERPROFILE = root;
process.env.HOME = root;

process.on('exit', () => {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    // best effort
  }
});
