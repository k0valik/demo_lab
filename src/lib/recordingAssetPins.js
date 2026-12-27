// Pure loader/validator for the single DemoLab vetted recording-asset manifest
// (`vendor/recording-assets/PIN.json`). HLAE and FFmpeg are downloaded at runtime by the
// FragLight sidecar only on explicit user Install/Update; this manifest is the single source of
// truth for their exact versions, official URLs, sizes, SHA-256 hashes and FFmpeg platform layout.
const fs = require('fs');
const path = require('path');

const MANIFEST_PATH = path.join(__dirname, '..', '..', 'vendor', 'recording-assets', 'PIN.json');
const HLAE_SOURCE_PREFIX = 'https://github.com/advancedfx/advancedfx/releases/tag/';
const HLAE_DOWNLOAD_PREFIX = 'https://github.com/advancedfx/advancedfx/releases/download/';
const FFMPEG_SOURCE_PREFIX = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/';
const FFMPEG_DOWNLOAD_PREFIX = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/';
const FFMPEG_PLATFORMS = ['win32', 'linux'];
const FFMPEG_EXECUTABLES = { win32: 'bin/ffmpeg.exe', linux: 'bin/ffmpeg' };
const FFMPEG_ARCHIVE_SUFFIX = { win32: '.zip', linux: '.tar.xz' };
const HLAE_REQUIRED_FILES = ['HLAE.exe', 'x64/AfxHookSource2.dll'];
const FFMPEG_REQUIRED_FILES = ['LICENSE.txt'];
const SHA256_RE = /^[0-9a-f]{64}$/;

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const isPositiveInt = value => Number.isSafeInteger(value) && value > 0;

function hasPlaceholder(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    !trimmed ||
    /[<>]/.test(trimmed) ||
    /placeholder|example\.com|change_me|changeme|todo/i.test(trimmed) ||
    /^todo$/i.test(trimmed)
  );
}

function validSha256(value) {
  return typeof value === 'string' && SHA256_RE.test(value) && !/^0+$/.test(value);
}

function safeRelative(value) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) return false;
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value) || value.includes('\0')) return false;
  if (hasPlaceholder(value)) return false;
  return value.split(/[\\/]/).every(part => part.length > 0 && part !== '.' && part !== '..');
}

function scanPlaceholders(value, label, errors) {
  if (typeof value === 'string') {
    if (hasPlaceholder(value)) errors.push(`${label} contains a placeholder/empty value`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanPlaceholders(item, `${label}[${index}]`, errors));
    return;
  }
  if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) scanPlaceholders(item, `${label}.${key}`, errors);
  }
}

function validateHlae(hlae, errors) {
  if (!isObject(hlae)) {
    errors.push('hlae must be an object');
    return;
  }
  if (typeof hlae.version !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(hlae.version) || hasPlaceholder(hlae.version)) {
    errors.push('hlae.version must be an exact version like v2.193.2');
  } else if (hlae.source !== `${HLAE_SOURCE_PREFIX}${hlae.version}`) {
    errors.push('hlae.source must be the official advancedfx/advancedfx release tag URL for hlae.version');
  }
  if (typeof hlae.license !== 'string' || hasPlaceholder(hlae.license)) {
    errors.push('hlae.license must be a non-empty license label');
  }
  if (typeof hlae.url !== 'string' || !hlae.url.startsWith(`${HLAE_DOWNLOAD_PREFIX}${hlae.version}/`)) {
    errors.push('hlae.url must be the official advancedfx/advancedfx release download URL for hlae.version');
  } else {
    if (hlae.url.includes('releases/latest') || hasPlaceholder(hlae.url)) {
      errors.push('hlae.url must be an exact pinned release URL (no latest/placeholder)');
    }
    const expectedArchive =
      typeof hlae.version === 'string'
        ? `hlae_${hlae.version.replace(/^v/i, '').replace(/\./g, '_')}.zip`
        : null;
    if (!/\.zip$/.test(hlae.url)) errors.push('hlae.url must point to the HLAE .zip archive');
    else if (expectedArchive && !hlae.url.endsWith(`/${expectedArchive}`)) {
      errors.push(`hlae.url archive must be ${expectedArchive} for hlae.version ${hlae.version}`);
    }
  }
  if (!isPositiveInt(hlae.size)) errors.push('hlae.size must be a positive integer');
  if (!validSha256(hlae.sha256)) errors.push('hlae.sha256 must be a non-zero lowercase 64-character hex digest');
  if (!Array.isArray(hlae.files) || hlae.files.length === 0) {
    errors.push('hlae.files must list the required extracted files');
  } else {
    for (const file of hlae.files) {
      if (!safeRelative(file)) errors.push(`hlae.files contains an unsafe/invalid path: ${JSON.stringify(file)}`);
    }
    for (const required of HLAE_REQUIRED_FILES) {
      if (!hlae.files.includes(required)) errors.push(`hlae.files must include ${required}`);
    }
  }
}

function validateFfmpeg(ffmpeg, errors) {
  if (!isObject(ffmpeg)) {
    errors.push('ffmpeg must be an object');
    return;
  }
  if (typeof ffmpeg.version !== 'string' || hasPlaceholder(ffmpeg.version)) {
    errors.push('ffmpeg.version must be a non-empty pinned FFmpeg-Builds version');
  }
  if (ffmpeg.commit !== ffmpeg.version) {
    errors.push('ffmpeg.commit must equal ffmpeg.version');
  }
  if (typeof ffmpeg.license !== 'string' || hasPlaceholder(ffmpeg.license)) {
    errors.push('ffmpeg.license must be a non-empty license label');
  }
  let releaseTag = '';
  if (
    typeof ffmpeg.source !== 'string' ||
    !ffmpeg.source.startsWith(FFMPEG_SOURCE_PREFIX) ||
    ffmpeg.source.length <= FFMPEG_SOURCE_PREFIX.length ||
    ffmpeg.source.includes('releases/latest')
  ) {
    errors.push('ffmpeg.source must be an official FFmpeg-Builds release tag URL');
  } else {
    releaseTag = ffmpeg.source.slice(FFMPEG_SOURCE_PREFIX.length);
    if (!/^autobuild-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}$/.test(releaseTag) || hasPlaceholder(releaseTag)) {
      errors.push('ffmpeg.source release tag must be an exact autobuild timestamp tag');
    }
  }
  if (!isObject(ffmpeg.assets)) {
    errors.push('ffmpeg.assets must be an object keyed by platform');
    return;
  }
  for (const platform of FFMPEG_PLATFORMS) {
    const asset = ffmpeg.assets[platform];
    const label = `ffmpeg.assets.${platform}`;
    if (!isObject(asset)) {
      errors.push(`${label} is required`);
      continue;
    }
    if (typeof asset.archive !== 'string' || !asset.archive || asset.archive.includes('/') || asset.archive.includes('\\')) {
      errors.push(`${label}.archive must be a plain file name`);
    } else {
      if (hasPlaceholder(asset.archive)) errors.push(`${label}.archive contains a placeholder`);
      if (!asset.archive.endsWith(FFMPEG_ARCHIVE_SUFFIX[platform])) {
        errors.push(`${label}.archive must end with ${FFMPEG_ARCHIVE_SUFFIX[platform]}`);
      }
    }
    if (
      typeof asset.url !== 'string' ||
      !asset.url.startsWith(`${FFMPEG_DOWNLOAD_PREFIX}${releaseTag || 'autobuild-'}/`) ||
      asset.url.includes('releases/latest') ||
      hasPlaceholder(asset.url)
    ) {
      errors.push(`${label}.url must be the official FFmpeg-Builds release download URL for the pinned release tag`);
    } else if (typeof asset.archive === 'string' && !asset.url.endsWith(`/${asset.archive}`)) {
      errors.push(`${label}.url must end with /${asset.archive}`);
    }
    if (!isPositiveInt(asset.size)) errors.push(`${label}.size must be a positive integer`);
    if (!validSha256(asset.sha256)) errors.push(`${label}.sha256 must be a non-zero lowercase 64-character hex digest`);
    if (!safeRelative(asset.root)) errors.push(`${label}.root must be a safe relative directory name`);
    if (asset.executable !== FFMPEG_EXECUTABLES[platform]) {
      errors.push(`${label}.executable must be ${FFMPEG_EXECUTABLES[platform]}`);
    }
    if (!Array.isArray(asset.files) || asset.files.length === 0) {
      errors.push(`${label}.files must list the required extracted files`);
    } else {
      for (const file of asset.files) {
        if (!safeRelative(file)) errors.push(`${label}.files contains an unsafe/invalid path: ${JSON.stringify(file)}`);
      }
      if (!asset.files.includes(FFMPEG_EXECUTABLES[platform])) {
        errors.push(`${label}.files must include ${FFMPEG_EXECUTABLES[platform]}`);
      }
      for (const required of FFMPEG_REQUIRED_FILES) {
        if (!asset.files.includes(required)) errors.push(`${label}.files must include ${required}`);
      }
      if (platform === 'win32' && !asset.files.some(file => /^bin\/.+\.dll$/.test(file))) {
        errors.push(`${label}.files must include the FFmpeg shared-build DLLs`);
      }
    }
  }
}

// Returns a list of human-readable validation errors (empty when valid). Never mutates the input.
function validateManifest(manifest) {
  const errors = [];
  if (!isObject(manifest)) return ['manifest must be a JSON object'];
  scanPlaceholders(manifest, 'manifest', errors);
  if (manifest.schema !== 1) errors.push('manifest.schema must be 1');
  if (Object.prototype.hasOwnProperty.call(manifest, 'hlae')) validateHlae(manifest.hlae, errors);
  else errors.push('hlae section is required');
  if (Object.prototype.hasOwnProperty.call(manifest, 'ffmpeg')) validateFfmpeg(manifest.ffmpeg, errors);
  else errors.push('ffmpeg section is required');
  return [...new Set(errors)];
}

function assertManifest(manifest) {
  const errors = validateManifest(manifest);
  if (errors.length) throw new Error(`Invalid recording asset manifest: ${errors.join('; ')}`);
  return manifest;
}

function loadManifest(file = MANIFEST_PATH) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read recording asset manifest ${file}: ${error.message}`);
  }
  return assertManifest(parsed);
}

function targetForAsset(asset, platform = process.platform, manifest = loadManifest()) {
  assertManifest(manifest);
  if (asset === 'hlae') {
    if (platform !== 'win32') throw new Error('HLAE is only supported on Windows.');
    const hlae = manifest.hlae;
    return {
      version: hlae.version,
      url: hlae.url,
      size: hlae.size,
      sha256: hlae.sha256,
      platform: 'win32',
      files: [...hlae.files]
    };
  }
  if (asset === 'ffmpeg') {
    if (!FFMPEG_PLATFORMS.includes(platform)) throw new Error(`No pinned FFmpeg target for platform ${platform}.`);
    const entry = manifest.ffmpeg.assets[platform];
    return {
      version: manifest.ffmpeg.version,
      url: entry.url,
      size: entry.size,
      sha256: entry.sha256,
      platform,
      archive: entry.archive,
      root: entry.root,
      executable: entry.executable,
      files: [...entry.files]
    };
  }
  throw new Error(`Unsupported recording asset: ${asset}`);
}

function targetsForAsset(asset, platform = process.platform, manifest = loadManifest()) {
  if (asset === 'all') {
    return {
      targets: {
        hlae: targetForAsset('hlae', platform, manifest),
        ffmpeg: targetForAsset('ffmpeg', platform, manifest)
      }
    };
  }
  return { target: targetForAsset(asset, platform, manifest) };
}

function pinsSummary(manifest = loadManifest()) {
  return {
    hlae: {
      version: manifest.hlae.version,
      size: manifest.hlae.size,
      sha256: manifest.hlae.sha256
    },
    ffmpeg: {
      version: manifest.ffmpeg.version,
      license: manifest.ffmpeg.license,
      assets: Object.fromEntries(
        Object.entries(manifest.ffmpeg.assets).map(([platform, entry]) => [
          platform,
          { size: entry.size, sha256: entry.sha256 }
        ])
      )
    }
  };
}

module.exports = {
  MANIFEST_PATH,
  HLAE_SOURCE_PREFIX,
  HLAE_DOWNLOAD_PREFIX,
  FFMPEG_SOURCE_PREFIX,
  FFMPEG_DOWNLOAD_PREFIX,
  FFMPEG_PLATFORMS,
  FFMPEG_EXECUTABLES,
  HLAE_REQUIRED_FILES,
  FFMPEG_REQUIRED_FILES,
  validateManifest,
  assertManifest,
  loadManifest,
  targetForAsset,
  targetsForAsset,
  pinsSummary
};
