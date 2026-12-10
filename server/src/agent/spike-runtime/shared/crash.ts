/**
 * 崩溃注入与可拨时钟。
 * SPIKE_CRASH=<点名> 时在该点 SIGKILL 自己：不跑 finally、不 flush，等价于 OOM / 宿主机掉电，
 * PG 连接断开 → 未提交事务由服务端回滚。
 */
export function crashPoint(name: string): void {
  if (process.env.SPIKE_CRASH === name) {
    process.stderr.write(`[spike] crash injected at ${name} (pid ${process.pid})\n`)
    process.kill(process.pid, 'SIGKILL')
  }
}

/** 「人工 2 天后恢复」用：子进程以 SPIKE_CLOCK_OFFSET_MS 启动即可模拟时间流逝 */
export function now(): Date {
  return new Date(Date.now() + Number(process.env.SPIKE_CLOCK_OFFSET_MS ?? 0))
}
