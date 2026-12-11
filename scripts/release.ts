#!/usr/bin/env bun
/**
 * 版本同步与发版脚本：
 *   bun run release --check [vX.Y.Z]   校验各处版本号是否与 package.json 一致
 *   bun run release 1.0.0 [--dry-run] [--push]
 *   bun run release patch|minor|major [--dry-run] [--push]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

function readText(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

function writeText(rel: string, content: string): void {
  writeFileSync(resolve(ROOT, rel), content, 'utf8');
}

function parseVersion(raw: string): string {
  const v = raw.startsWith('v') ? raw.slice(1) : raw;
  if (!SEMVER_RE.test(v)) {
    throw new Error(`无效版本号: ${raw}（期望 X.Y.Z）`);
  }
  return v;
}

function bumpVersion(current: string, kind: 'patch' | 'minor' | 'major'): string {
  const m = current.match(SEMVER_RE);
  if (!m) throw new Error(`当前 package.json 版本号无效: ${current}`);
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

interface SyncTarget {
  file: string;
  extract: (content: string) => string | null;
  replace: (content: string, version: string) => string;
}

const SYNC_TARGETS: SyncTarget[] = [
  {
    file: 'package.json',
    extract: (c) => JSON.parse(c).version ?? null,
    replace: (c, v) => c.replace(/"version":\s*"[^"]+"/, `"version": "${v}"`),
  },
  {
    file: 'admin/package.json',
    extract: (c) => JSON.parse(c).version ?? null,
    replace: (c, v) => c.replace(/"version":\s*"[^"]+"/, `"version": "${v}"`),
  },
  {
    file: 'assets/cover.html',
    extract: (c) => c.match(/<span>v([^<]+)<\/span>/)?.[1] ?? null,
    replace: (c, v) => c.replace(/<span>v[^<]+<\/span>/, `<span>v${v}</span>`),
  },
  {
    file: 'Dockerfile',
    extract: (c) => c.match(/^ARG APP_VERSION=([^\s]+)/m)?.[1] ?? null,
    replace: (c, v) => c.replace(/^ARG APP_VERSION=[^\s]+/m, `ARG APP_VERSION=${v}`),
  },
  {
    file: 'docker-compose.yml',
    extract: (c) => c.match(/\$\{APP_VERSION:-([^}]+)\}/)?.[1] ?? null,
    replace: (c, v) => c.replace(/\$\{APP_VERSION:-[^}]+\}/g, `\${APP_VERSION:-${v}}`),
  },
];

function checkSync(expectedTag?: string): void {
  const rootPkgVersion = JSON.parse(readText('package.json')).version as string;
  const expected = expectedTag ? parseVersion(expectedTag) : rootPkgVersion;
  const mismatches: string[] = [];

  for (const target of SYNC_TARGETS) {
    const actual = target.extract(readText(target.file));
    if (actual !== expected) {
      mismatches.push(`${target.file}: 实际=${actual ?? '未匹配'}，期望=${expected}`);
    }
  }

  if (mismatches.length > 0) {
    console.error('版本号不一致:\n' + mismatches.map((m) => `  - ${m}`).join('\n'));
    process.exit(1);
  }
  console.log(`版本号校验通过: v${expected}（共 ${SYNC_TARGETS.length} 处同步）`);
}

function runGit(args: string[]): void {
  const proc = Bun.spawnSync(['git', ...args], { cwd: ROOT, stdout: 'inherit', stderr: 'inherit' });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} 失败 (exit=${proc.exitCode})`);
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    console.log('用法: bun run release <version|patch|minor|major> [--dry-run] [--push]');
    console.log('      bun run release --check [vX.Y.Z]');
    process.exit(0);
  }

  if (args[0] === '--check') {
    checkSync(args[1]);
    return;
  }

  const dryRun = args.includes('--dry-run');
  const push = args.includes('--push');
  const targetArg = args.find((a) => !a.startsWith('-'));
  if (!targetArg) {
    console.error('缺少目标版本号（如 1.0.0 或 patch/minor/major）');
    process.exit(1);
  }

  const current = JSON.parse(readText('package.json')).version as string;
  const nextVersion =
    targetArg === 'patch' || targetArg === 'minor' || targetArg === 'major'
      ? bumpVersion(current, targetArg)
      : parseVersion(targetArg);
  const tag = `v${nextVersion}`;

  for (const target of SYNC_TARGETS) {
    const before = readText(target.file);
    const after = target.replace(before, nextVersion);
    if (after === before && target.extract(before) !== nextVersion) {
      throw new Error(`未能替换 ${target.file} 中的版本号`);
    }
    if (!dryRun) {
      writeText(target.file, after);
    }
    console.log(`${dryRun ? '[dry-run] ' : ''}同步 ${target.file} -> ${nextVersion}`);
  }

  if (dryRun) {
    console.log(`[dry-run] 将执行 commit 与 git tag -a ${tag}`);
    return;
  }

  checkSync(nextVersion);

  const files = SYNC_TARGETS.map((t) => t.file);
  runGit(['add', ...files]);
  runGit(['commit', '-m', `chore(release): ${tag}`]);
  runGit(['tag', '-a', tag, '-m', `Release ${tag}`]);
  console.log(`已创建本地提交与标签 ${tag}`);

  if (push) {
    runGit(['push', 'origin', 'HEAD', '--follow-tags']);
    console.log(`已推送到 origin 并触发 GitHub Release Action (${tag})`);
  } else {
    console.log(`下一步执行: git push origin HEAD --follow-tags`);
  }
}

main();
