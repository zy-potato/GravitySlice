#!/usr/bin/env node
// 子智能体（前端/后端/测试）结束前的质量门禁：typecheck + lint 不通过就把错误发回去继续修。
import { execSync } from 'node:child_process';

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { /* ignore */ }
  // 已经因为本 hook 继续过一次，就放行，避免死循环
  if (input.stop_hook_active) process.exit(0);
  const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  try {
    execSync('pnpm -s typecheck && pnpm -s lint', { cwd, stdio: 'pipe', timeout: 170000 });
    process.exit(0);
  } catch (e) {
    const out = `${e.stdout ?? ''}${e.stderr ?? ''}`.slice(-3000);
    process.stderr.write(`质量门禁未通过（pnpm typecheck && pnpm lint）。只修你负责目录里的问题；不是你目录的问题，在交接里写明交给负责人。\n${out}`);
    process.exit(2);
  }
});
