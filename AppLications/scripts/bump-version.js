/**
 * bump-version.js — cập nhật version đồng bộ trên toàn bộ dự án Tauri.
 *
 * Cách dùng:
 *   node scripts/bump-version.js 0.2.0            set version = 0.2.0
 *   node scripts/bump-version.js patch            tăng patch (0.1.0 -> 0.1.1)
 *   node scripts/bump-version.js minor --build    tăng minor rồi build ngay
 *   node scripts/bump-version.js 0.2.0 --notes "sửa lỗi cài DLL"
 *
 * Đối tượng:
 *   - src-tauri/Cargo.toml        (Rust backend — env!("CARGO_PKG_VERSION"))
 *   - src-tauri/tauri.conf.json   (Tauri app version + installer)
 *   - package.json                (npm package version)
 *   - version-config.json         (latest_version + release_notes cho client cũ)
 *   - latest.json                 (feed updater Tauri: version, pub_date, url)
 *
 * Signature/URL trong latest.json chỉ đúng khi có artifact của chính version đó,
 * nên script lấy từ .sig do `tauri build` sinh ra. Không có .sig thì để trống và
 * báo rõ: feed trống sẽ làm updater từ chối, tốt hơn phát tán chữ ký sai.
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// version-config.json và latest.json nằm ở gốc repo, không phải trong
// AppLications/ — đó là file phát hành, không phải file dự án.
const REPO_ROOT = path.resolve(ROOT, '..');

const FILES = {
  cargoToml: path.join(ROOT, 'src-tauri', 'Cargo.toml'),
  tauriConf: path.join(ROOT, 'src-tauri', 'tauri.conf.json'),
  packageJson: path.join(ROOT, 'package.json'),
  versionConfig: path.join(REPO_ROOT, 'version-config.json'),
  latestJson: path.join(REPO_ROOT, 'latest.json'),
};

const BUNDLE_DIR = path.join(ROOT, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const RELEASE_URL = 'https://github.com/0xcRachel/Micah_0xC/releases/download';

function readCurrentVersion() {
  const content = fs.readFileSync(FILES.cargoToml, 'utf-8');
  const match = content.match(/^version\s*=\s*"([^"]+)"/m);
  if (!match) throw new Error('Không tìm thấy version trong Cargo.toml');
  return match[1];
}

function bumpSemver(version, type) {
  const parts = version.split('.').map(Number);
  while (parts.length < 3) parts.push(0);

  if (type === 'major') {
    parts[0]++;
    parts[1] = 0;
    parts[2] = 0;
  } else if (type === 'minor') {
    parts[1]++;
    parts[2] = 0;
  } else {
    parts[2]++;
  }
  return parts.join('.');
}

function isValidSemver(version) {
  return /^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$/.test(version);
}

function writeJson(file, json) {
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf-8');
}

function updateCargoToml(newVersion) {
  const content = fs.readFileSync(FILES.cargoToml, 'utf-8');
  // Chỉ thay dòng version đầu tiên (dòng [package] version).
  const updated = content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${newVersion}"`);
  fs.writeFileSync(FILES.cargoToml, updated, 'utf-8');
}

function updateTauriConf(newVersion) {
  const json = JSON.parse(fs.readFileSync(FILES.tauriConf, 'utf-8'));
  json.version = newVersion;
  writeJson(FILES.tauriConf, json);
}

function updatePackageJson(newVersion) {
  const json = JSON.parse(fs.readFileSync(FILES.packageJson, 'utf-8'));
  json.version = newVersion;
  writeJson(FILES.packageJson, json);
}

/** Bản 1.x đọc version-config.json để kiểm tra bản mới. */
function updateVersionConfig(newVersion, notes) {
  const json = JSON.parse(fs.readFileSync(FILES.versionConfig, 'utf-8'));
  json.latest_version = newVersion;
  if (notes) json.release_notes = `${newVersion}: ${notes}`;
  json.download_url = 'https://github.com/0xcRachel/Micah_0xC/releases/latest';
  writeJson(FILES.versionConfig, json);
}

/** Tìm file cài đặt + chữ ký của version vừa build. */
function findArtifacts(newVersion) {
  if (!fs.existsSync(BUNDLE_DIR)) return null;
  const files = fs.readdirSync(BUNDLE_DIR);
  const exe = files.find((f) => f.includes(newVersion) && f.endsWith('-setup.exe'));
  if (!exe) return null;
  const sigPath = path.join(BUNDLE_DIR, `${exe}.sig`);
  const signature = fs.existsSync(sigPath) ? fs.readFileSync(sigPath, 'utf-8').trim() : '';
  return { exe, signature };
}

function updateLatestJson(newVersion, notes, artifacts) {
  const prev = fs.existsSync(FILES.latestJson)
    ? JSON.parse(fs.readFileSync(FILES.latestJson, 'utf-8'))
    : {};

  const platforms = { ...(prev.platforms ?? {}) };
  const entry = { ...(platforms['windows-x86_64'] ?? {}) };

  if (artifacts) {
    entry.url = `${RELEASE_URL}/v${newVersion}/${artifacts.exe}`;
    entry.signature = artifacts.signature;
  }
  // Artifact lệch version thì giữ URL cũ, xoá chữ ký: updater sẽ từ chối thay vì
  // gỡ cài đặt bằng một chữ ký không khớp file.
  if (!artifacts || !entry.signature) {
    entry.signature = '';
    if (!artifacts) entry.url = `${RELEASE_URL}/v${newVersion}/Micah_0xC_${newVersion}_x64-setup.exe`;
  }
  platforms['windows-x86_64'] = entry;

  writeJson(FILES.latestJson, {
    version: newVersion,
    notes: notes ?? prev.notes ?? '',
    pub_date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    platforms,
  });
  return Boolean(artifacts && entry.signature);
}

const args = process.argv.slice(2);
const shouldBuild = args.includes('--build');
const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 ? args[notesIdx + 1] : '';
const positional = args.filter(
  (a, i) => !a.startsWith('--') && i !== notesIdx + 1
);

if (positional.length === 0) {
  console.log('\nℹ️  Current version: ' + readCurrentVersion());
  console.log('\nCách dùng:');
  console.log('  node scripts/bump-version.js 0.2.0              đặt version');
  console.log('  node scripts/bump-version.js patch|minor|major  tăng version');
  console.log('  --build    build ngay sau khi bump');
  console.log('  --notes    ghi chú release (vào version-config.json + latest.json)\n');
  process.exit(0);
}

const input = positional[0];
let newVersion;
if (['patch', 'minor', 'major'].includes(input)) {
  const current = readCurrentVersion();
  newVersion = bumpSemver(current, input);
  console.log(`\n⬆️  Bump ${input}: ${current} -> ${newVersion}`);
} else {
  if (!isValidSemver(input)) {
    console.error(`\n❌ Version không hợp lệ: "${input}"`);
    console.error('   Format: x.y.z (ví dụ 0.2.0)');
    process.exit(1);
  }
  newVersion = input;
  console.log(`\nℹ️  Set version: ${newVersion}`);
}

try {
  updateCargoToml(newVersion);
  console.log('  → src-tauri/Cargo.toml');

  updateTauriConf(newVersion);
  console.log('  → src-tauri/tauri.conf.json');

  updatePackageJson(newVersion);
  console.log('  → package.json');

  updateVersionConfig(newVersion, notes);
  console.log('  → version-config.json');

  if (shouldBuild) {
    console.log('\n🔨 Đang build...');
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
    console.log('✅ Build frontend xong.\n');
  }

  const artifacts = findArtifacts(newVersion);
  const signed = updateLatestJson(newVersion, notes, artifacts);
  console.log('  → latest.json');
  if (!signed) {
    console.log(
      '\n⚠️  Chưa có .exe/.sig của ' +
        newVersion +
        ' trong src-tauri/target/release/bundle/nsis.'
    );
    console.log('   signature để trống. Chạy `npx tauri build` rồi chạy lại:');
    console.log(`     node scripts/bump-version.js ${newVersion}${notes ? ` --notes "${notes}"` : ''}\n`);
  } else {
    console.log(`\n✅ Đã đồng bộ version ${newVersion}, latest.json đã ký.\n`);
  }
} catch (err) {
  console.error('\n❌ Lỗi:', err.message);
  process.exit(1);
}
