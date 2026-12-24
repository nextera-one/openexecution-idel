/**
 * Report how the packaged desktop app is really signed, by asking the operating
 * system. With IDEL_REQUIRE_SIGNING=true anything but a trusted signature fails.
 * Usage: node scripts/check-desktop-signature.mjs <label>
 */
import { spawnSync } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const output = resolve(import.meta.dirname, '../dist/installers');
const label = process.argv[2] ?? `${process.platform}-${process.arch}`;
const required = process.env.IDEL_REQUIRE_SIGNING === 'true';

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  return { ok: result.status === 0, text: `${result.stdout}${result.stderr}`.trim() };
}

async function macStatus() {
  const app = join(output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'OpenExecution IDEL.app');
  const seal = run('codesign', ['--verify', '--deep', '--strict', app]);
  if (!seal.ok) return { signed: false, notarized: false, detail: seal.text };
  const authority = /^Authority=(.+)$/m.exec(run('codesign', ['-dvv', app]).text)?.[1];
  const notarized = run('xcrun', ['stapler', 'validate', app]).ok &&
    run('spctl', ['--assess', '--type', 'execute', app]).ok;
  return { signed: authority !== undefined, notarized, detail: authority ?? 'ad-hoc signature, no identity' };
}

async function windowsStatus() {
  const files = [
    join(output, 'win-unpacked', 'OpenExecution IDEL.exe'),
    ...(await readdir(output)).filter(name => name.endsWith('.exe')).map(name => join(output, name)),
  ];
  const results = files.map(file => {
    const quoted = `'${file.replaceAll("'", "''")}'`;
    const { ok, text } = run('powershell', ['-NoProfile', '-Command',
      `$s = Get-AuthenticodeSignature -LiteralPath ${quoted}; "$($s.Status)|$($s.SignerCertificate.Subject)"`]);
    if (!ok) throw new Error(text);
    const [status, subject] = text.split('|');
    return { status, subject };
  });
  const invalid = results.find(({ status }) => status !== 'Valid');
  return { signed: invalid === undefined, detail: invalid?.status ?? results[0].subject };
}

const status = process.platform === 'darwin' ? await macStatus()
  : process.platform === 'win32' ? await windowsStatus()
  : { signed: false, detail: 'Linux packages are verified by checksum' };
console.log(`${label}: ${JSON.stringify(status)}`);
await writeFile(join(output, `signing-${label}.json`), JSON.stringify({ target: label, ...status }, null, 2) + '\n');
if (required && process.platform !== 'linux' && (!status.signed || status.notarized === false)) {
  console.error('This build must be signed, and notarized on macOS.');
  process.exitCode = 1;
}
