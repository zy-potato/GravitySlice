/**
 * 帖子视频的展示计算（DATA §23.2）：时长展示支持 60 分钟封顶 60:00、读屏时长、canPanVideo。
 */
import { describe, expect, it } from 'vitest'

import { canPanVideo, formatDuration, formatElapsed, formatFrameTime, spokenDuration, spokenProgress } from '@/app/plaza/postLayout'

describe('formatDuration / spokenDuration', () => {
  it('普通时长：四舍五入到整秒，不到半秒也记 1 秒，支持多分钟显示', () => {
    expect(formatDuration(1)).toBe('0:01')
    expect(formatDuration(400)).toBe('0:01')
    expect(formatDuration(3_000)).toBe('0:03')
    expect(formatDuration(3_499)).toBe('0:03')
    expect(formatDuration(3_500)).toBe('0:04')
    expect(formatDuration(45_000)).toBe('0:45')
    expect(formatDuration(59_400)).toBe('0:59')
    expect(formatDuration(60_000)).toBe('1:00')
    expect(formatDuration(75_000)).toBe('1:15')
    expect(formatDuration(1_830_000)).toBe('30:30')
    expect(spokenDuration(1)).toBe('1 秒')
    expect(spokenDuration(45_000)).toBe('45 秒')
    expect(spokenDuration(60_000)).toBe('1 分钟')
    expect(spokenDuration(75_000)).toBe('1 分 15 秒')
  })

  it('60 分钟及容差内（3600–3601 秒）封顶显示 60:00 与「60 分钟」，不出现 60:01', () => {
    for (const ms of [3_599_500, 3_600_000, 3_600_500, 3_601_000]) {
      expect(formatDuration(ms), String(ms)).toBe('60:00')
      expect(spokenDuration(ms), String(ms)).toBe('60 分钟')
    }
  })

  it('超出数据层上限的值也不会显示超过 60:00', () => {
    expect(formatDuration(4_500_000)).toBe('60:00')
    expect(spokenDuration(4_500_000)).toBe('60 分钟')
  })
})

describe('formatFrameTime', () => {
  it('精确到 0.1 秒、向下取整', () => {
    expect(formatFrameTime(0)).toBe('0:00.0')
    expect(formatFrameTime(100)).toBe('0:00.1')
    expect(formatFrameTime(199)).toBe('0:00.1')
    expect(formatFrameTime(65_300)).toBe('1:05.3')
    expect(formatFrameTime(3_599_000)).toBe('59:59.0')
    expect(formatFrameTime(-5)).toBe('0:00.0')
  })
})

describe('canPanVideo', () => {
  it('画面比例与框一致：不能拖', () => {
    expect(canPanVideo(1080, 1440, '3:4')).toBe(false)
    expect(canPanVideo(1000, 1000, '1:1')).toBe(false)
    expect(canPanVideo(1920, 1440, '4:3')).toBe(false)
    expect(canPanVideo(1080.2, 1440, '3:4')).toBe(false) // 差不到半个像素
  })

  it('比例不同：能拖（竖拍进 1:1、横拍进 3:4、方形进 4:3 等）', () => {
    expect(canPanVideo(1080, 1920, '3:4')).toBe(true)
    expect(canPanVideo(1080, 1920, '1:1')).toBe(true)
    expect(canPanVideo(1920, 1080, '3:4')).toBe(true)
    expect(canPanVideo(1920, 1080, '4:3')).toBe(true)
    expect(canPanVideo(1000, 1000, '4:3')).toBe(true)
    expect(canPanVideo(1000, 1000, '3:4')).toBe(true)
  })
})

describe('formatElapsed / spokenProgress（DATA §24.2）', () => {
  it('已播按秒向下取整（与时长的四舍五入不同口径）', () => {
    expect(formatElapsed(0, 6_000)).toBe('0:00')
    expect(formatElapsed(999, 6_000)).toBe('0:00')
    expect(formatElapsed(1_000, 6_000)).toBe('0:01')
    expect(formatElapsed(2_999, 6_000)).toBe('0:02')
    expect(formatElapsed(59_000, 75_000)).toBe('0:59')
    expect(formatElapsed(60_000, 75_000)).toBe('1:00')
    expect(formatElapsed(75_000, 75_000)).toBe('1:15')
  })

  it('不超过总时长的显示值：负数与超出都被夹住，60 分钟封顶', () => {
    expect(formatElapsed(-500, 6_000)).toBe('0:00')
    expect(formatElapsed(9_000, 6_000)).toBe('0:06')
    expect(formatElapsed(6_400, 5_600)).toBe('0:06') // 总时长显示 0:06，已播不会显示成 0:06 以上
    expect(formatElapsed(3_601_000, 3_600_500)).toBe('60:00') // 容差内不显示成 60:01
    expect(formatElapsed(4_000_000, 4_500_000)).toBe('60:00')
  })

  it('总时长极短（不到半秒）按 1 秒计', () => {
    expect(formatElapsed(0, 100)).toBe('0:00')
    expect(formatElapsed(5_000, 100)).toBe('0:01')
  })

  it('读屏文字：「已播 x 秒，共 y 秒」，满分钟与分加秒', () => {
    expect(spokenProgress(0, 6_000)).toBe('已播 0 秒，共 6 秒')
    expect(spokenProgress(3_400, 6_000)).toBe('已播 3 秒，共 6 秒')
    expect(spokenProgress(60_000, 75_000)).toBe('已播 1 分钟，共 1 分 15 秒')
    expect(spokenProgress(59_900, 60_000)).toBe('已播 59 秒，共 1 分钟')
    expect(spokenProgress(3_700_000, 4_000_000)).toBe('已播 60 分钟，共 60 分钟') // 封顶 60 分钟
    expect(spokenProgress(-1, 6_000)).toBe('已播 0 秒，共 6 秒')
  })

  it('与 formatDuration 同一口径：读屏里的「共」等于 spokenDuration', () => {
    for (const ms of [1, 5_600, 6_000, 45_000, 59_500, 75_000, 3_601_000]) {
      expect(spokenProgress(0, ms).endsWith(`共 ${spokenDuration(ms)}`)).toBe(true)
    }
  })
})
