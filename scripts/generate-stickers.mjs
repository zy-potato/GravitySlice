import { Buffer } from 'node:buffer'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { stdout } from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(ROOT, 'server', 'package.json'))
const sharp = require('sharp')
const OUT_DIR = path.join(ROOT, 'public', 'stickers')
mkdirSync(OUT_DIR, { recursive: true })

// 引力切片「切片精灵」：几何圆角切片徽章 + 高辨识度图形 + 短中文标签，统一 1.5/3px 线宽感与信号橙点缀，非 emoji 仿制
const INK = '#161616'
const CARD = '#FFFFFF'
const PAPER = '#F4F3EF'
const ACCENT = '#C2410C'
const SOFT_ACCENT = '#FDE7DC'
const MUTED = '#666666'

const STICKERS = [
  {
    id: 'slice-hi',
    caption: '出来放风',
    art: `
      <path d="M56 108c18-24 52-24 72 0s54 24 72 0" fill="none" stroke="${ACCENT}" stroke-width="7" stroke-linecap="round"/>
      <path d="M72 78c14-14 36-14 50 0" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <circle cx="176" cy="74" r="10" fill="${ACCENT}"/>
      <path d="M88 134l12-16 14 14 26-26 18 28z" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
    `,
  },
  {
    id: 'slice-coffee',
    caption: '喝杯咖啡',
    art: `
      <path d="M84 64c0-10 8-14 8-22M114 64c0-10 8-14 8-22" fill="none" stroke="${ACCENT}" stroke-width="6" stroke-linecap="round"/>
      <path d="M72 80h74v38a32 32 0 0 1-32 32h-10a32 32 0 0 1-32-32V80z" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
      <path d="M146 90h14a14 14 0 0 1 0 28h-14" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <path d="M64 156h90" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-meal',
    caption: '干饭啦',
    art: `
      <path d="M70 106h116a46 46 0 0 1-46 44h-24a46 46 0 0 1-46-44z" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
      <path d="M98 92c8-16 24-22 30-22s22 6 30 22" fill="${CARD}" stroke="${INK}" stroke-width="5.5" stroke-linejoin="round"/>
      <path d="M146 52l34 40M162 48l28 44" fill="none" stroke="${ACCENT}" stroke-width="6" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-hoop',
    caption: '打球去',
    art: `
      <circle cx="128" cy="102" r="46" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6"/>
      <path d="M82 102h92M128 56v92" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
      <path d="M94 70c18 18 18 46 0 64M162 70c-18 18-18 46 0 64" fill="none" stroke="${ACCENT}" stroke-width="5" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-shuttle',
    caption: '挥一拍',
    art: `
      <path d="M108 118l48-48" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <path d="M90 132l18-18 12 12-18 18a8 8 0 0 1-12-12z" fill="${ACCENT}" stroke="${INK}" stroke-width="5"/>
      <path d="M118 106l12-44 26 26-44 12z" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="5.5" stroke-linejoin="round"/>
      <path d="M74 74l18 6M80 96l14-2" fill="none" stroke="${ACCENT}" stroke-width="5.5" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-game',
    caption: '来一把',
    art: `
      <rect x="64" y="76" width="128" height="66" rx="30" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6"/>
      <path d="M98 96v26M85 109h26" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <circle cx="152" cy="100" r="6" fill="${ACCENT}"/>
      <circle cx="166" cy="116" r="6" fill="${INK}"/>
    `,
  },
  {
    id: 'slice-onway',
    caption: '马上到',
    art: `
      <path d="M62 128h64l24-38h28l18 38" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="96" cy="136" r="14" fill="${CARD}" stroke="${INK}" stroke-width="6"/>
      <circle cx="174" cy="136" r="14" fill="${CARD}" stroke="${INK}" stroke-width="6"/>
      <path d="M68 78h46M82 96h38" fill="none" stroke="${ACCENT}" stroke-width="6" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-here',
    caption: '我到啦',
    art: `
      <path d="M128 52c24 0 42 18 42 42 0 28-42 60-42 60s-42-32-42-60c0-24 18-42 42-42z" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
      <circle cx="128" cy="94" r="14" fill="${ACCENT}"/>
      <path d="M84 156h88" fill="none" stroke="${INK}" stroke-width="5.5" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-ok',
    caption: '没问题',
    art: `
      <circle cx="128" cy="104" r="46" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="6"/>
      <path d="M104 106l17 17 34-36" fill="none" stroke="${ACCENT}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  },
  {
    id: 'slice-thanks',
    caption: '多谢搭子',
    art: `
      <path d="M66 108c18-18 44-18 62 0s44 18 62 0" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <circle cx="102" cy="84" r="14" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="5.5"/>
      <circle cx="154" cy="84" r="14" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="5.5"/>
      <path d="M128 56l5 12 12 5-12 5-5 12-5-12-12-5 12-5z" fill="${ACCENT}"/>
    `,
  },
  {
    id: 'slice-wait',
    caption: '等我一下',
    art: `
      <circle cx="128" cy="104" r="46" fill="${CARD}" stroke="${INK}" stroke-width="6"/>
      <path d="M128 76v30l22 14" fill="none" stroke="${ACCENT}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M114 50h28" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
    `,
  },
  {
    id: 'slice-cheers',
    caption: '下次还约',
    art: `
      <circle cx="128" cy="104" r="44" fill="none" stroke="${INK}" stroke-width="5.5" stroke-dasharray="10 8"/>
      <circle cx="128" cy="104" r="22" fill="${SOFT_ACCENT}" stroke="${INK}" stroke-width="5.5"/>
      <circle cx="164" cy="70" r="10" fill="${ACCENT}"/>
      <path d="M118 104h20M128 94v20" fill="none" stroke="${ACCENT}" stroke-width="5.5" stroke-linecap="round"/>
    `,
  },
]

function buildSvg(caption, art) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect x="20" y="20" width="216" height="216" rx="44" fill="${PAPER}" stroke="${INK}" stroke-width="5"/>
  <rect x="28" y="28" width="200" height="200" rx="38" fill="${CARD}"/>
  <circle cx="204" cy="48" r="6" fill="${ACCENT}"/>
  ${art}
  <rect x="46" y="172" width="164" height="38" rx="19" fill="${SOFT_ACCENT}" stroke="${MUTED}" stroke-width="2"/>
  <text x="128" y="197" text-anchor="middle" font-family="PingFang SC, Noto Sans SC, sans-serif" font-size="22" font-weight="700" fill="${INK}">${caption}</text>
</svg>`
}

for (const sticker of STICKERS) {
  const svg = Buffer.from(buildSvg(sticker.caption, sticker.art), 'utf8')
  const outPath = path.join(OUT_DIR, `gs-${sticker.id}.webp`)
  await sharp(svg)
    .resize(256, 256)
    .webp({ quality: 86, alphaQuality: 100 })
    .toFile(outPath)
}

stdout.write(`Generated ${STICKERS.length} stickers in ${OUT_DIR}\n`)
