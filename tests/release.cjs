'use strict';
// Release 0.4.0: the downloads built into dist/ are the ones release/releases.json describes, they were
// built from this tree, they carry the license files, and the third-party notices name exactly
// what the desktop build bundles (Python version, cloudflared hashes, pywinpty's license).
//
// The zips are build output and are not committed (.gitignore): the public site serves no
// binary, and a release is published on GitHub. So in a source checkout there is nothing here
// to check and this says so and stops, after the version and CHANGELOG checks that do not need
// a build. The invariant that replaces it runs on every commit, in tests/site.cjs: dist/
// carries no committed artifact, and no public page names a version that is not released.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const LICENSE_FILES = ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE', 'THIRD_PARTY_NOTICES.md'];

// A small reader for the zip central directory (no dependencies). Returns name -> entry.
function readZip(file) {
  const data = fs.readFileSync(file);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  assert(end >= 0, file + ' is a zip');
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  const entries = new Map();
  for (let index = 0; index < count; index++) {
    assert.equal(data.readUInt32LE(offset), 0x02014b50, 'central directory entry');
    const method = data.readUInt16LE(offset + 10), size = data.readUInt32LE(offset + 20);
    const nameLength = data.readUInt16LE(offset + 28), extra = data.readUInt16LE(offset + 30), comment = data.readUInt16LE(offset + 32);
    const mode = data.readUInt32LE(offset + 38) >>> 16, local = data.readUInt32LE(offset + 42);
    const name = data.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name, {
      symlink: (mode & 0o170000) === 0o120000,
      read() {
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const raw = data.subarray(start, start + size);
        assert(method === 0 || method === 8, name + ': stored or deflated');
        return method === 0 ? raw : zlib.inflateRawSync(raw);
      },
    });
    offset += 46 + nameLength + extra + comment;
  }
  return entries;
}

// ---- Version 0.4.0 and its CHANGELOG entry.
const version = read('host/VERSION').trim();
assert.equal(version, '0.4.0', 'host/VERSION');
const changelog = read('CHANGELOG.md');
assert.match(changelog.match(/^## .*$/m)[0], /^## 0\.4\.0 \(\d{4}-\d{2}-\d{2}\)$/, 'the newest CHANGELOG entry is 0.4.0 with its date');
assert.doesNotMatch(changelog, /^## Unreleased/m, 'nothing is left under Unreleased');

// ---- release/releases.json describes the files in dist/ exactly. It lives outside dist/
// because dist/ is what the public site serves, and this record describes a build nobody
// can download yet.
const releases = JSON.parse(read('release/releases.json'));
assert.equal(releases.host_version, version);
assert.deepEqual(releases.artifacts.map(artifact => artifact.file).sort(), ['Aterus-host.zip', 'Aterus-mac-arm64.zip']);
const missing = releases.artifacts.map(artifact => path.join(root, 'dist', artifact.file)).filter(file => !fs.existsSync(file));
if (missing.length) {
  console.log('SKIP: release ' + version + ': no desktop build in dist/, so there is nothing to check against it. ' +
    'Run the desktop build first; tests/site.cjs checks what holds without one.');
  process.exit(0);
}
for (const artifact of releases.artifacts) {
  const bytes = fs.readFileSync(path.join(root, 'dist', artifact.file));
  assert.equal(artifact.size_bytes, bytes.length, artifact.file + ' size');
  assert.equal(artifact.sha256, sha256(bytes), artifact.file + ' SHA-256');
}
const result = releases.host_test_result;
assert.ok(Number.isInteger(result.total) && result.total >= 236, 'host test total');
assert.equal(result.passed + result.skipped, result.total, 'every host test passed or was skipped');
assert.ok(result.skipped <= 1, 'only the native Windows ConPTY test may be skipped');
assert.match(result.source_revision, /^[0-9a-f]{40}$/);
execFileSync('git', ['merge-base', '--is-ancestor', result.source_revision, 'HEAD'], {cwd: root});
assert.match(result.environment, /isolated Docker/);

// ---- The host download is this tree: every file in it equals its source, and the license files ship.
const hostZip = readZip(path.join(root, 'dist/Aterus-host.zip'));
for (const name of LICENSE_FILES) assert(hostZip.has('Aterus/' + name), 'Aterus-host.zip carries ' + name);
assert(hostZip.has('Aterus/vendor/pywinpty-LICENSE.txt'), 'Aterus-host.zip carries the pywinpty license');
for (const [name, entry] of hostZip) {
  if (name.endsWith('/')) continue;
  const relative = name.replace(/^Aterus\//, '');
  const source = LICENSE_FILES.includes(relative) ? relative : 'host/' + relative;
  assert.ok(entry.read().equals(fs.readFileSync(path.join(root, source))), name + ' matches ' + source);
}
const tracked = execFileSync('git', ['ls-files', 'host/public'], {cwd: root, encoding: 'utf8'}).split('\n').filter(Boolean);
for (const file of tracked) assert(hostZip.has('Aterus/' + file.slice('host/'.length)), 'Aterus-host.zip carries ' + file);

// ---- The Mac app: version, license files and the verified connector.
const macZip = readZip(path.join(root, 'dist/Aterus-mac-arm64.zip'));
const plist = macZip.get('Aterus.app/Contents/Info.plist').read().toString('utf8');
assert.match(plist, new RegExp('<key>CFBundleShortVersionString</key>\\s*<string>' + version.replace(/\./g, '\\.') + '</string>'), 'app version');
const regular = suffix => [...macZip].filter(([name, entry]) => name.endsWith(suffix) && !entry.symlink);
for (const name of LICENSE_FILES) {
  const found = regular('Aterus.app/Contents/Resources/' + name);
  assert.equal(found.length, 1, 'the app carries ' + name);
  assert.ok(found[0][1].read().equals(fs.readFileSync(path.join(root, name))), 'the app\'s ' + name + ' is current');
}
// The app's web files are this tree's host/public, file for file.
const appPublic = 'Aterus.app/Contents/Resources/public/';
for (const [name, entry] of macZip) {
  if (!name.startsWith(appPublic) || name.endsWith('/')) continue;
  assert.ok(!entry.symlink && entry.read().equals(fs.readFileSync(path.join(root, 'host/public', name.slice(appPublic.length)))), name + ' matches host/public');
}
for (const file of tracked) assert(macZip.has(appPublic + file.slice('host/public/'.length)), 'the app carries ' + file);
// The license texts of the libraries built into the bundled Python ship inside the app.
const pythonLicenses = fs.readdirSync(path.join(root, 'host/vendor/python-licenses')).filter(name => name.endsWith('.txt'));
for (const name of ['LICENSE.openssl-3.txt', 'LICENSE.sqlite.txt', 'LICENSE.tcl.txt', 'LICENSE.zlib.txt']) assert.ok(pythonLicenses.includes(name), 'vendored ' + name);
for (const name of pythonLicenses) {
  const found = regular('Aterus.app/Contents/Resources/vendor/python-licenses/' + name);
  assert.equal(found.length, 1, 'the app carries ' + name);
  assert.ok(found[0][1].read().equals(fs.readFileSync(path.join(root, 'host/vendor/python-licenses', name))), name + ' is current');
}
const connector = regular('/vendor/bin/cloudflared');
assert.equal(connector.length, 1, 'the app carries one cloudflared executable');
const connectorHash = sha256(connector[0][1].read());

// ---- The signature's seal over the bundle is intact, checked without codesign.
// Contents/_CodeSignature/CodeResources is what the ad-hoc signature seals: it names every file
// inside Contents/ except Info.plist, the main executable and itself, and records a SHA-256 for
// each ordinary file. Rebuilding the app, or patching a file inside it, without signing again
// leaves those hashes stale -- which is precisely what macOS reports to the customer as
// "damaged". Reading the seal out of the published zip catches that on any machine, Linux
// included, so a release cannot go out with a signature that seals nothing it still contains.
const SEAL = 'Aterus.app/Contents/_CodeSignature/CodeResources';
const UNSEALED = ['Info.plist', 'MacOS/Aterus', '_CodeSignature/CodeResources'];
const sealEntry = macZip.get(SEAL);
assert(sealEntry && !sealEntry.symlink, 'the app carries a resource seal');
const sealText = sealEntry.read().toString('utf8');
assert.ok(sealText.length > 10000, 'the resource seal is not empty: ' + sealText.length + ' bytes');

// The seal is an XML property list. Read its files2 dictionary, entry by entry.
function sealedFiles(plist) {
  const start = plist.indexOf('<key>files2</key>');
  assert(start !== -1, 'the seal has a files2 dictionary');
  const open = plist.indexOf('<dict>', start);
  let depth = 0, end = -1;
  for (const brace of plist.slice(open).matchAll(/<\/?dict>/g)) {
    depth += brace[0] === '<dict>' ? 1 : -1;
    if (depth === 0) { end = open + brace.index; break; }
  }
  assert(end > open, 'the files2 dictionary closes');
  const plain = value => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const files = new Map();
  for (const entry of plist.slice(open + '<dict>'.length, end).matchAll(/<key>([^<]*)<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
    const hash = entry[2].match(/<key>hash2<\/key>\s*<data>([\s\S]*?)<\/data>/);
    const link = entry[2].match(/<key>symlink<\/key>\s*<string>([^<]*)<\/string>/);
    if (hash) files.set(plain(entry[1]), {sha256: Buffer.from(hash[1], 'base64').toString('hex')});
    else if (link) files.set(plain(entry[1]), {symlink: plain(link[1])});
    else {
      assert.match(entry[2], /<key>cdhash<\/key>/, entry[1] + ': sealed by hash2, symlink or cdhash');
      files.set(plain(entry[1]), {nested: true});
    }
  }
  return files;
}
const sealed = sealedFiles(sealText);
assert.ok(sealed.size > 300, 'the seal covers the whole bundle: ' + sealed.size + ' entries');

const bundle = new Map();
for (const [name, entry] of macZip) {
  if (!name.startsWith('Aterus.app/Contents/') || name.endsWith('/')) continue;
  bundle.set(name.slice('Aterus.app/Contents/'.length), entry);
}
assert.deepEqual([...bundle.keys()].filter(name => !sealed.has(name)).sort(), UNSEALED,
  'only Info.plist, the main executable and the seal itself sit outside the seal');
assert.deepEqual([...sealed.keys()].filter(name => !bundle.has(name)), [], 'the seal names no file the app has lost');

// Every sealed file still hashes to what the signature recorded. Nested code is sealed by a
// cdhash instead, which only codesign can recompute; scripts/repack-mac-app.sh checks those
// with `codesign --verify --deep --strict` on the machine that signs.
let hashedFiles = 0;
for (const [name, want] of sealed) {
  const entry = bundle.get(name);
  if (want.symlink !== undefined) {
    assert.ok(entry.symlink, name + ' is sealed as a symlink');
    assert.equal(entry.read().toString('utf8'), want.symlink, name + ' points where the seal says');
  } else if (want.sha256) {
    assert.ok(!entry.symlink, name + ' is sealed as an ordinary file');
    assert.equal(sha256(entry.read()), want.sha256, name + ' no longer matches its sealed SHA-256; sign the app after changing it');
    hashedFiles++;
  }
}
assert.ok(hashedFiles > 250, 'the seal hashes the bundle: ' + hashedFiles + ' files');
// The web files are the ones a rebuild replaces, so require each of them by name.
for (const file of tracked) {
  const name = 'Resources/public/' + file.slice('host/public/'.length);
  assert.ok(sealed.get(name) && sealed.get(name).sha256, name + ' is sealed by SHA-256');
}

// ---- Third-party notices name what was bundled.
const notices = read('THIRD_PARTY_NOTICES.md');
assert.doesNotMatch(notices, /Not pinned|does not pin|No license file|Not yet stored|whichever Python/i, 'no open notice entries');
assert.ok(notices.includes('[host/vendor/python-licenses/](host/vendor/python-licenses/)'), 'notices link the bundled Python libraries\' licenses');
const pythonVersion = read('host/build-desktop.py').match(/^PYTHON_VERSION = '(\d+\.\d+\.\d+)'$/m);
assert(pythonVersion, 'build-desktop.py pins the Python version it builds with');
assert.match(notices, new RegExp('\\| \\[Python\\][^\\n]*\\| ' + pythonVersion[1].replace(/\./g, '\\.') + ' \\(enforced by `host/build-desktop\\.py`\\) \\|'), 'notices name the bundled Python');
const archiveDigest = read('host/download_connector.py').match(/\('cloudflared-darwin-arm64\.tgz','([0-9a-f]{64})'\)/)[1];
const cloudflared = notices.split('\n').find(line => line.startsWith('| [cloudflared]'));
assert.ok(cloudflared.includes('2026.10.7') && cloudflared.includes(archiveDigest), 'notices name the cloudflared release and archive SHA-256');
assert.ok(cloudflared.includes('app executable SHA-256 is `' + connectorHash + '`'), 'notices name the cloudflared executable SHA-256 inside the app');
assert.ok(read('host/vendor/bin/NOTICE.md').includes(connectorHash), 'host/vendor/bin/NOTICE.md names the executable SHA-256');
// The download-verified executable hash is recorded the same way in both notices.
const verified = cloudflared.match(/verified executable SHA-256 `([0-9a-f]{64})`/);
assert(verified, 'notices name the download-verified executable SHA-256');
assert.ok(read('host/vendor/bin/NOTICE.md').includes('Extracted executable SHA-256: ' + verified[1]), 'both notices agree on the verified executable');
const pywinpty = notices.split('\n').find(line => line.startsWith('| [pywinpty]'));
const sdist = pywinpty.match(/`pywinpty-3\.1\.2\.tar\.gz` SHA-256 `([0-9a-f]{64})`/);
assert(sdist, 'notices name the pywinpty sdist and its SHA-256');
assert.ok(pywinpty.includes('[host/vendor/pywinpty-LICENSE.txt](host/vendor/pywinpty-LICENSE.txt)') && pywinpty.includes('Windows desktop build only'));
assert.match(read('host/vendor/pywinpty-LICENSE.txt'), /Permission is hereby granted, free of charge/);

// ---- Build inputs are pinned by SHA-256.
const requirements = read('host/requirements-build.txt');
assert.match(requirements, /^PyInstaller==6\.16\.0 \\\n(?: +--hash=sha256:[0-9a-f]{64} \\\n)* +--hash=sha256:[0-9a-f]{64}$/m, 'PyInstaller 6.16.0 is pinned by hash');
for (const line of requirements.split('\n').filter(line => /^[A-Za-z]/.test(line))) {
  assert.match(line, /^[A-Za-z0-9_.-]+==[0-9][^ ;]*(?: ?; [^\\]+)? \\$/, 'exact pin with hashes: ' + line);
}
assert.ok(requirements.includes('--hash=sha256:' + sdist[1]), 'the pywinpty sdist hash is one of the pinned hashes');

// ---- Push packages: exact pins with hashes, and notices that name the same source packages.
const pushRequirements = read('host/requirements-push.txt');
const pushPins = pushRequirements.split('\n').filter(line => /^[A-Za-z]/.test(line));
assert.deepEqual(pushPins, ['cryptography==51.0.1 \\', 'cffi==2.1.1 \\', 'pycparser==3.12 \\'], 'push needs exactly cryptography, cffi and pycparser, pinned');
assert.doesNotMatch(pushRequirements, /^\s*--hash=(?!sha256:[0-9a-f]{64}( \\)?$)/m, 'every push hash is a SHA-256');
for (const [name, license, file] of [['cryptography', 'Apache-2.0 OR BSD-3-Clause', 'cryptography-LICENSE'], ['cffi', 'MIT-0', 'cffi-LICENSE'], ['pycparser', 'BSD-3-Clause', 'pycparser-LICENSE']]) {
  const row = notices.split('\n').find(line => line.startsWith('| [' + name + ']'));
  assert(row, 'notices list ' + name);
  const digest = row.match(new RegExp('`' + name + '-[0-9.]+\\.tar\\.gz` SHA-256 `([0-9a-f]{64})`'));
  assert(digest && pushRequirements.includes('--hash=sha256:' + digest[1]), name + ': the notices name a pinned source package');
  assert.ok(row.includes('| ' + license + ' ') && row.includes('(host/vendor/push-licenses/' + file + ')'), name + ' license and file');
  assert.ok(read('host/vendor/push-licenses/NOTICE.md').includes(digest[1]), name + ' is in the push licenses notice');
}
const macWheel = notices.match(/`cryptography-51\.0\.1-cp311-abi3-macosx_11_0_arm64\.whl` SHA-256 `([0-9a-f]{64})`/);
assert(macWheel && pushRequirements.includes('--hash=sha256:' + macWheel[1]), 'the Mac cryptography wheel is pinned');
assert.match(read('host/vendor/push-licenses/cryptography-LICENSE.APACHE'), /Apache License\s+Version 2\.0/);
assert.match(read('host/vendor/push-licenses/cffi-LICENSE'), /MIT No Attribution/);
// Portable context: the gitleaks rules the redaction adapts are credited, and their license and
// the context schema ship in the desktop app.
assert.match(read('host/vendor/gitleaks-LICENSE.txt'), /^MIT License\n\nCopyright \(c\) 2019 Zachary Rice\n/);
assert.ok(notices.includes('(host/vendor/gitleaks-LICENSE.txt)'), 'notices link the gitleaks license');
for (const name of ['vendor/gitleaks-LICENSE.txt', 'schemas/aterus.context.v1.json']) {
  const found = regular('Aterus.app/Contents/Resources/' + name);
  assert.equal(found.length, 1, name + ' is in the desktop app');
  assert.ok(found[0][1].read().equals(fs.readFileSync(path.join(root, 'host', name))), name + ' is current');
}
assert.match(read('host/vendor/push-licenses/pycparser-LICENSE'), /Redistribution and use in source and binary forms/);
console.log('PASS: release ' + version + ': releases.json matches the downloads, both are built from this tree with the license files, notices name the bundled Python, cloudflared, pywinpty and the push packages, build inputs pinned by SHA-256');
