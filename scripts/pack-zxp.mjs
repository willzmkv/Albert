import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import {
  addDirToZip,
  buildReleasePayloadZip,
  compileAlbertInstaller,
  computeBufferSha256,
  stageReleaseFiles,
} from './build-installer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/** One note per line from docs/releases/v<version>.updater-notes.txt (shown in the in-app updater); a generic line when absent. */
function readUpdaterNotes(root, version) {
  const file = path.join(root, 'docs', 'releases', `v${version}.updater-notes.txt`);
  if (fs.existsSync(file)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) return lines;
  }
  return [`Albert ${version} release bundle.`];
}

async function main() {
  const skipBuild = process.argv.includes('--skip-build');
  const zipOnly = process.argv.includes('--zip-only');

  if (!skipBuild) {
    console.log('[pack] Running npm run build...');
    execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });
  }

  const releaseDir = path.join(rootDir, 'dist', 'release');
  const stageDir = path.join(releaseDir, 'stage');
  const staged = stageReleaseFiles({
    rootDir,
    releaseDir,
    stageDir,
  });
  const version = staged.version;

  const zip = new JSZip();
  addDirToZip(zip, stageDir);

  const zipName = `Albert-${version}.zip`;
  const zipPath = path.join(releaseDir, zipName);
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  fs.writeFileSync(zipPath, zipBuffer);

  const sha256 = computeBufferSha256(zipBuffer);
  const shaPath = `${zipPath}.sha256`;
  fs.writeFileSync(shaPath, `${sha256}  ${zipName}\n`, 'utf8');

  let installerResult = null;
  if (!zipOnly) {
    const payload = await buildReleasePayloadZip({
      rootDir,
      releaseDir,
      version,
    });
    installerResult = compileAlbertInstaller({
      rootDir,
      releaseDir,
      version,
      payloadZipPath: payload.zipPath,
    });
  }

  const manifestOut = {
    version,
    releasedAt: new Date().toISOString(),
    notes: readUpdaterNotes(rootDir, version),
    minHostVersion: '22.0',
    packageUrl: `https://github.com/willzmkv/Albert/releases/download/v${version}/${zipName}`,
    sha256,
    ...(installerResult
      ? {
          installerUrl: `https://github.com/willzmkv/Albert/releases/download/v${version}/${path.basename(installerResult.exePath)}`,
          installerSha256: installerResult.sha256,
        }
      : {}),
  };
  const updateJsonPath = path.join(releaseDir, 'albert-update.json');
  fs.writeFileSync(updateJsonPath, `${JSON.stringify(manifestOut, null, 2)}\n`, 'utf8');

  console.log(`[pack] Version: ${version}`);
  console.log(`[pack] ZIP: ${zipPath} (${zipBuffer.length} bytes)`);
  console.log(`[pack] SHA-256: ${sha256}`);
  console.log(`[pack] Sidecar: ${shaPath}`);
  if (installerResult) {
    console.log(`[pack] Installer EXE: ${installerResult.exePath} (${installerResult.sizeBytes} bytes)`);
    console.log(`[pack] Installer SHA-256: ${installerResult.sha256}`);
    console.log(`[pack] Installer Sidecar: ${installerResult.shaPath}`);
  }
  console.log(`[pack] Update manifest: ${updateJsonPath}`);
}

main().catch((err) => {
  console.error('[pack] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
