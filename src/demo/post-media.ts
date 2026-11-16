import type { PostImage, PostVideo } from '@/data'

/**
 * 广场演示帖的素材清单（DATA §20.4）：文件在 public/demo/plaza/，尺寸必须与清单一致。
 * 竖 960×1280（3:4），方 1080×1080（1:1），横 1280×960（4:3）；每张图在演示帖里最多用一次，
 * 且一条帖子里只放同比例的图（DATA §21.2）。
 */
const DIR = '/demo/plaza'

const portrait = (file: string): PostImage => ({ ref: `${DIR}/${file}`, width: 960, height: 1280 })
const square = (file: string): PostImage => ({ ref: `${DIR}/${file}`, width: 1080, height: 1080 })
const landscape = (file: string): PostImage => ({ ref: `${DIR}/${file}`, width: 1280, height: 960 })

export const DEMO_POST_MEDIA = {
  coffee1: square('coffee-1.webp'),
  coffee2: square('coffee-2.webp'),
  meal1: portrait('meal-1.webp'),
  meal2: square('meal-2.webp'),
  meal3: portrait('meal-3.webp'),
  basketball1: portrait('basketball-1.webp'),
  basketball2: portrait('basketball-2.webp'),
  badminton1: square('badminton-1.webp'),
  walk1: portrait('walk-1.webp'),
  walk2: portrait('walk-2.webp'),
  walk3: landscape('walk-3.webp'),
  gaming1: landscape('gaming-1.webp'),
  gaming2: square('gaming-2.webp'),
  city1: portrait('city-1.webp'),
  aiStudy1: portrait('ai-study-1.svg'),
  vibecoding2: landscape('vibecoding-2.svg'),
  weekend1: square('weekend-1.svg'),
} as const satisfies Record<string, PostImage>

const video = (name: string, width: number, height: number, seconds: number): PostVideo => ({
  ref: `${DIR}/${name}.mp4`,
  posterRef: `${DIR}/${name}-poster.webp`,
  width,
  height,
  durationMs: seconds * 1000,
  focalX: 0.5,
  focalY: 0.5,
})

/** 演示视频（DATA §24.1）：代码绘制的动画，每段只在一条演示帖里用一次 */
export const DEMO_POST_VIDEOS = {
  walkDusk: video('walk-dusk', 720, 1280, 6),
  coffeePour: video('coffee-pour', 720, 960, 6),
  basketballShot: { ...video('basketball-shot', 1280, 720, 5), focalX: 0.78 },
  vibecodingTyping: video('vibecoding-typing', 720, 720, 8),
} as const satisfies Record<string, PostVideo>
