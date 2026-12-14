import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_BUCKET = 'ielts-fieldbook-vocabulary-resources';
const VALID_RESOURCE_URL = /^\/vocabulary-resources\/([a-zA-Z0-9._/-]+\.([a-f0-9]{16})\.json)$/;
const VALID_BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const REVALIDATE = 'public, max-age=0, must-revalidate';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(scriptDir, '..');

async function loadVocabularyResourcesModule(root) {
  const moduleUrl = pathToFileURL(path.join(scriptDir, 'vocabularyResources.ts')).href;
  try {
    return await import(moduleUrl);
  } catch (error) {
    if (error && typeof error === 'object' && error.code !== 'ERR_UNKNOWN_FILE_EXTENSION') {
      throw error;
    }
    const { createServer } = await import('vite');
    const server = await createServer({
      root,
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
      logLevel: 'silent',
    });
    try {
      return await server.ssrLoadModule('/scripts/vocabularyResources.ts');
    } finally {
      await server.close();
    }
  }
}

export function parseArgs(argv) {
  const options = {
    dryRun: false,
    upload: false,
    all: false,
    exportDir: undefined,
    manifest: undefined,
    bucket: process.env.VOCABULARY_RESOURCES_BUCKET || DEFAULT_BUCKET,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--upload') {
      options.upload = true;
    } else if (arg === '--all') {
      options.all = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg.startsWith('--export-dir=')) {
      options.exportDir = arg.slice('--export-dir='.length);
    } else if (arg === '--export-dir') {
      options.exportDir = argv[++index];
      if (!options.exportDir) throw new Error('--export-dir requires a directory path.');
    } else if (arg.startsWith('--manifest=')) {
      options.manifest = arg.slice('--manifest='.length);
    } else if (arg === '--manifest') {
      options.manifest = argv[++index];
      if (!options.manifest) throw new Error('--manifest requires a file path.');
    } else if (arg.startsWith('--bucket=')) {
      options.bucket = arg.slice('--bucket='.length);
    } else if (arg === '--bucket') {
      options.bucket = argv[++index];
      if (!options.bucket) throw new Error('--bucket requires a bucket name.');
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.upload && !options.exportDir && !options.manifest) {
    options.dryRun = true;
  }
  return options;
}

export function cacheControlForResource(subpath) {
  return subpath.startsWith('manifest.') || subpath.startsWith('teaching-index.')
    ? REVALIDATE
    : IMMUTABLE;
}

export async function collectVocabularyResourceInventory(root = defaultRoot) {
  const { buildVocabularyResources } = await loadVocabularyResourcesModule(root);
  const current = buildVocabularyResources(root, { includeHistory: false });
  const complete = buildVocabularyResources(root, { includeHistory: true });

  const entries = [];
  let currentCount = 0;
  let currentBytes = 0;
  let historicalCount = 0;
  let historicalBytes = 0;

  for (const [url, bytes] of complete.resources.byteEntries()) {
    const match = VALID_RESOURCE_URL.exec(url);
    if (!match || url.includes('..') || url.includes('//') || url.includes('/./')) {
      throw new Error(`Invalid vocabulary resource URL: ${url}`);
    }
    const subpath = match[1];
    const expectedHash = match[2];
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256.slice(0, 16) !== expectedHash) {
      throw new Error(`SHA-256 prefix mismatch for ${url}: expected ${expectedHash}, got ${sha256.slice(0, 16)}`);
    }
    const scope = current.resources.has(url) ? 'current' : 'historical';
    if (scope === 'current') {
      currentCount += 1;
      currentBytes += bytes.byteLength;
    } else {
      historicalCount += 1;
      historicalBytes += bytes.byteLength;
    }
    entries.push({
      url,
      key: url.slice(1),
      subpath,
      bytes,
      byteLength: bytes.byteLength,
      sha256,
      scope,
      cacheControl: cacheControlForResource(subpath),
    });
  }

  entries.sort((left, right) => left.url.localeCompare(right.url));

  return {
    manifestUrl: complete.manifestUrl,
    teachingIndexUrl: complete.teachingIndexUrl,
    entries,
    summary: {
      currentCount,
      currentBytes,
      historicalCount,
      historicalBytes,
      totalCount: currentCount + historicalCount,
      totalBytes: currentBytes + historicalBytes,
    },
  };
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function assertSafeExportDir(root, targetDir) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(targetDir);
  if (resolvedTarget === resolvedRoot) {
    throw new Error(`Refusing to export directly into repository root: ${resolvedTarget}`);
  }
  const protectedDirs = ['src', 'public', 'functions', 'scripts', 'tests', 'docs', 'e2e', '.git'].map(dir => path.join(resolvedRoot, dir));
  for (const protectedDir of protectedDirs) {
    if (resolvedTarget === protectedDir || resolvedTarget.startsWith(protectedDir + path.sep)) {
      throw new Error(`Refusing to export into tracked project directory: ${resolvedTarget}`);
    }
  }
  return resolvedTarget;
}

function exportEntriesToDir(entries, exportDir) {
  fs.mkdirSync(exportDir, { recursive: true });
  for (const entry of entries) {
    const destination = path.join(exportDir, entry.key);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, entry.bytes);
  }
  return entries.length;
}

function writeManifestFile(entries, manifestPath) {
  const resolved = path.resolve(manifestPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const payload = Object.fromEntries(
    entries.map(entry => [
      entry.url,
      { bytes: entry.byteLength, sha256: entry.sha256, scope: entry.scope },
    ]),
  );
  fs.writeFileSync(resolved, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return resolved;
}

function quoteCmdArg(arg) {
  if (/[\r\n\0]/.test(arg)) {
    throw new Error('Invalid control character in wrangler argument.');
  }
  if (arg === '' || /[\s,;^&|<>()%!"]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return arg;
}

function resolveWindowsWrangler(root) {
  const localJs = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (fs.existsSync(localJs)) {
    return { command: process.execPath, prefixArgs: [localJs], shell: false };
  }
  const whereResult = spawnSync('where.exe', ['wrangler'], {
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (whereResult.status === 0 && whereResult.stdout) {
    const candidates = whereResult.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const exeCandidate = candidates.find(candidate => candidate.toLowerCase().endsWith('.exe'));
    if (exeCandidate) {
      return { command: exeCandidate, prefixArgs: [], shell: false };
    }
    const cmdCandidate = candidates.find(candidate => candidate.toLowerCase().endsWith('.cmd'));
    if (cmdCandidate) {
      const siblingJs = path.join(path.dirname(cmdCandidate), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
      if (fs.existsSync(siblingJs)) {
        return { command: process.execPath, prefixArgs: [siblingJs], shell: false };
      }
      return { command: cmdCandidate, prefixArgs: [], shell: true };
    }
  }
  return { command: 'wrangler', prefixArgs: [], shell: true };
}

function createWranglerRunner(root) {
  if (process.platform !== 'win32') {
    return args => spawnSync('wrangler', args, {
      encoding: 'utf8',
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  const resolved = resolveWindowsWrangler(root);
  if (!resolved.shell) {
    return args => spawnSync(resolved.command, [...resolved.prefixArgs, ...args], {
      encoding: 'utf8',
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  return args => spawnSync(
    quoteCmdArg(resolved.command),
    [...resolved.prefixArgs, ...args].map(quoteCmdArg),
    {
      encoding: 'utf8',
      shell: true,
      windowsVerbatimArguments: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

function uploadEntriesToR2(entries, bucket, stagingDir, root = defaultRoot) {
  if (!VALID_BUCKET_NAME.test(bucket)) {
    throw new Error(`Invalid R2 bucket name: ${bucket}`);
  }
  const hasToken = Boolean(process.env.CLOUDFLARE_API_TOKEN);
  const hasAccount = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID);
  if (!hasToken || !hasAccount) {
    throw new Error(
      [
        'Cannot run live R2 upload: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set.',
        `Provision bucket "${bucket}" first, or re-run with --dry-run / --export-dir=<dir-outside-checkout>.`,
      ].join('\n'),
    );
  }
  const runWrangler = createWranglerRunner(root);
  const versionCheck = runWrangler(['--version']);
  if (versionCheck.error || versionCheck.status !== 0) {
    throw new Error(
      [
        'Cannot run live R2 upload: `wrangler` CLI is not available on PATH.',
        'Install Wrangler (`npm i -g wrangler` or run via an environment with Wrangler) or export with --export-dir and upload manually.',
      ].join('\n'),
    );
  }

  let uploaded = 0;
  for (const entry of entries) {
    const filePath = path.join(stagingDir, entry.key);
    const result = runWrangler([
      'r2',
      'object',
      'put',
      `${bucket}/${entry.key}`,
      '--file',
      filePath,
      '--content-type',
      'application/json; charset=utf-8',
      '--cache-control',
      entry.cacheControl,
      '--remote',
    ]);
    if (result.error || result.status !== 0) {
      const detail = (result.stderr || result.stdout || result.error?.message || '').trim();
      throw new Error(`Failed uploading ${entry.key} to ${bucket}: ${detail}`);
    }
    uploaded += 1;
  }
  return uploaded;
}

function printSummary(inventory, bucket) {
  const { summary } = inventory;
  const pct = summary.totalBytes > 0 ? ((summary.historicalBytes / summary.totalBytes) * 100).toFixed(1) : '0.0';
  console.log(`Vocabulary resource inventory (verified ${summary.totalCount} SHA-256 content-addressed packs):`);
  console.log(`  Active (dist/vocabulary-resources): ${summary.currentCount} files (${formatMiB(summary.currentBytes)})`);
  console.log(`  Historical-only (R2 offload savings): ${summary.historicalCount} files (${formatMiB(summary.historicalBytes)}, ${pct}% of full corpus bytes)`);
  console.log(`  Full retained corpus: ${summary.totalCount} files (${formatMiB(summary.totalBytes)})`);
  console.log(`  Target R2 bucket: ${bucket}`);
}

export async function runCli(argv = process.argv.slice(2), root = defaultRoot) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log([
      'Usage: node scripts/offload-vocabulary-resources.mjs [options]',
      '',
      'Options:',
      '  --dry-run            Verify SHA-256 integrity and print active vs historical savings (default)',
      '  --export-dir <dir>   Write historical-only packs under <dir>/vocabulary-resources/ (outside checkout)',
      '  --manifest <path>    Write JSON manifest of URL -> { bytes, sha256, scope }',
      '  --all                Include active current packs in --export-dir / --upload as well as historical',
      '  --bucket <name>      Target R2 bucket name (default: ielts-fieldbook-vocabulary-resources)',
      '  --upload             Upload target packs via `wrangler r2 object put` (requires Cloudflare credentials)',
    ].join('\n'));
    return;
  }

  const inventory = await collectVocabularyResourceInventory(root);
  printSummary(inventory, options.bucket);

  const selectedEntries = options.all
    ? inventory.entries
    : inventory.entries.filter(entry => entry.scope === 'historical');

  if (options.manifest) {
    const written = writeManifestFile(inventory.entries, options.manifest);
    console.log(`Wrote resource manifest (${inventory.entries.length} entries) to ${written}`);
  }

  let exportDir = options.exportDir ? assertSafeExportDir(root, options.exportDir) : undefined;
  let tempStagingDir;
  try {
    if (exportDir) {
      const count = exportEntriesToDir(selectedEntries, exportDir);
      console.log(`Exported ${count} ${options.all ? 'total' : 'historical-only'} resource files to ${exportDir}`);
    }

    if (options.upload && !options.dryRun) {
      if (!exportDir) {
        tempStagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldbook-r2-offload-'));
        exportEntriesToDir(selectedEntries, tempStagingDir);
        exportDir = tempStagingDir;
      }
      const uploaded = uploadEntriesToR2(selectedEntries, options.bucket, exportDir, root);
      console.log(`Uploaded ${uploaded} resource objects to R2 bucket ${options.bucket}.`);
    } else if (!options.exportDir && !options.manifest) {
      console.log('Dry run complete: no files written and no live R2 upload attempted.');
    }
  } finally {
    if (tempStagingDir) {
      fs.rmSync(tempStagingDir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
