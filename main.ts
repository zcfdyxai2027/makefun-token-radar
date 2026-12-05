// token-radar-01 entrypoint: reads a DefiLlama snapshot, computes the pre-token
// launch radar with lib/model.ts, writes board.json and data.js, stages the
// dashboard and screenshots, and emits the dossier for make.fun's scorer.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { computeRadar, buildBoard, renderDataJs, type RadarResult, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

interface Args {
  input: string;
  output: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { input: '/input', output: process.env.MAKEFUN_OUTPUT_DIR ?? '/output' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--input') {
      args.input = argv[++i] ?? args.input;
    } else if (a === '--output') {
      args.output = argv[++i] ?? args.output;
    } else if (a === '--help' || a === '-h') {
      process.stdout.write('usage: node main.ts [--input <file|dir>] [--output <dir>]\n');
      process.exit(0);
    }
  }
  return args;
}

function readSnapshot(input: string): Snapshot {
  const stat = statSync(input);
  const file = stat.isDirectory() ? join(input, 'snapshot.json') : input;
  const raw = readFileSync(file, 'utf8');
  const parsed = JSON.parse(raw) as Snapshot;
  if (!Array.isArray(parsed.protocols) || !Array.isArray(parsed.watchlist) || typeof parsed.as_of !== 'string') {
    throw new Error('snapshot.json is missing protocols, watchlist, or as_of');
  }
  return parsed;
}

function softCheck(cond: boolean, message: string): void {
  if (!cond) {
    process.stderr.write(`[warn] ${message}\n`);
  }
}

function validate(radar: RadarResult): void {
  const { meta, rows, audit } = radar;
  softCheck(rows.length === meta.watchlist_total + meta.early_discovery_total, `rows ${rows.length} != watchlist ${meta.watchlist_total} + early ${meta.early_discovery_total}`);
  softCheck(meta.excluded_total === meta.protocols_total - meta.rows_total, `excluded count ${meta.excluded_total} != ${meta.protocols_total} - ${meta.rows_total}`);
  softCheck(audit.total_excluded === meta.excluded_total, 'audit total does not match excluded count');
  const bucketSum = audit.buckets.reduce((n, b) => n + b.count, 0);
  softCheck(bucketSum === audit.total_excluded, `audit buckets sum ${bucketSum} != ${audit.total_excluded}`);
  rows.forEach((r, i) => {
    softCheck(r.rank === i + 1, `rank at index ${i} is ${r.rank}, expected ${i + 1}`);
  });
  for (let i = 1; i < rows.length; i++) {
    softCheck(rows[i - 1]!.implied_value_usd >= rows[i]!.implied_value_usd, 'implied_value_usd is not monotonically non-increasing');
  }
  for (const r of rows) {
    softCheck(r.farm_steps.length === 5, `row ${r.slug} has ${r.farm_steps.length} farm steps, expected 5`);
    for (const s of r.farm_steps) {
      const len = s.length;
      softCheck(len >= 20 && len <= 600, `farm step length ${len} outside [20, 600]`);
      softCheck(len >= 75 && len <= 260, `farm step length ${len} outside [75, 260]`);
      softCheck(s.includes('Cost:') && s.includes('Time:'), `farm step missing Cost/Time: ${s.slice(0, 60)}`);
    }
    softCheck(r.valuation_breakdown.peers.length >= 1 && r.valuation_breakdown.peers.length <= 4, `row ${r.slug} peers out of range`);
    softCheck(r.valuation_breakdown.implied_value_low <= r.implied_value_usd && r.implied_value_usd <= r.valuation_breakdown.implied_value_high, `row ${r.slug} low<=mid<=high violated`);
  }
}

function copyTree(src: string, dest: string): void {
  if (!existsSync(src)) throw new Error(`cannot copy ${src}: missing`);
  cpSync(src, dest, { recursive: true });
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = resolve(args.input);
  const outPath = resolve(args.output);

  if (!existsSync(inputPath)) {
    process.stderr.write(`input not found: ${inputPath}\n`);
    process.exit(1);
  }

  const snapshot = readSnapshot(inputPath);
  const radar = computeRadar(snapshot);
  validate(radar);

  mkdirSync(outPath, { recursive: true });

  writeFileSync(join(outPath, 'board.json'), `${JSON.stringify(buildBoard(radar), null, 2)}\n`);
  writeFileSync(join(outPath, 'data.js'), `${renderDataJs(radar)}\n`);

  const repoRoot = resolve(import.meta.dirname ?? process.cwd());
  copyTree(join(repoRoot, 'dashboard'), join(outPath, 'dashboard'));
  copyTree(join(repoRoot, 'screenshots'), join(outPath, 'screenshots'));

  const dossier = buildDossier(outPath, {
    text_max_bytes: 65536,
    screenshots: { max: 4, max_bytes: 524288 },
    dashboard: { max_files: 400, max_bytes: 4194304 },
  });
  writeFileSync(join(outPath, 'dossier.json'), dossier);

  process.stdout.write(`rows=${radar.meta.rows_total} watchlist=${radar.meta.watchlist_total} early=${radar.meta.early_discovery_total} excluded=${radar.meta.excluded_total} dossier_bytes=${dossier.length}\n`);
  process.stdout.write(`wrote ${outPath}/board.json, data.js, dashboard/, screenshots/, dossier.json\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
