/* eslint-disable no-undef -- 浏览器里执行的绘制脚本，由 make-videos.mjs 注入页面，不参与构建 */
/**
 * 广场演示视频的四段代码动画（DATA §24.1）。每段是时间 t（秒）的纯函数：同一个 t 永远画出同一帧，
 * 所有运动都以时长 D 为周期（视差层的位移是图案宽度的整数倍、步态与热气的周期整除 D），所以 draw(0) 与 draw(D) 一致，循环不跳。
 * 画风与 public/demo/plaza/*.svg 一致：平涂色块 + 粗墨线描边 + 错位投影（贴纸感），色板见 SOURCES.md「插画」。
 * 不用随机数；文字只用等宽字体的英文（系统字体，不引网络字体）。
 */
;(() => {
  const C = {
    ink: '#1D1B19',
    inkSoft: '#7A2E0B',
    orange: '#FB8C3C',
    orangeDeep: '#E8590C',
    yellow: '#FFD23F',
    mint: '#5ED3B0',
    sky: '#7CC6F2',
    coral: '#FF6B5B',
    cream: '#FFF6E8',
    white: '#FFFFFF',
    gray: '#9C9C9C',
    text: '#F5F5F4',
  }
  const TAU = Math.PI * 2
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
  const frac = (v) => v - Math.floor(v)
  const lerp = (a, b, s) => a + (b - a) * s
  const easeOut = (s) => 1 - (1 - s) ** 3
  /** 区间 [a, b] 上的进度 0–1 */
  const span = (t, a, b) => clamp((t - a) / (b - a))

  /** 贴纸：先画错位投影，再填色描墨线 */
  function sticker(ctx, path, { fill, stroke = C.ink, width = 6, shadow = null, dx = 12, dy = 12 }) {
    if (shadow) {
      ctx.save()
      ctx.translate(dx, dy)
      ctx.fillStyle = shadow
      path()
      ctx.fill()
      ctx.restore()
    }
    path()
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (width > 0) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
  }
  const rrect = (ctx, x, y, w, h, r) => () => {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
  }
  const circle = (ctx, x, y, r) => () => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
  }
  const ellipse = (ctx, x, y, rx, ry) => () => {
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU)
  }
  /** 四角星（与 vibecoding-2.svg 右下角的星同形） */
  const star = (ctx, x, y, r) => () => {
    const k = r * 0.28
    ctx.beginPath()
    ctx.moveTo(x, y - r)
    ctx.lineTo(x + k, y - k)
    ctx.lineTo(x + r, y)
    ctx.lineTo(x + k, y + k)
    ctx.lineTo(x, y + r)
    ctx.lineTo(x - k, y + k)
    ctx.lineTo(x - r, y)
    ctx.lineTo(x - k, y - k)
    ctx.closePath()
  }
  /** 横向无缝平铺：图案宽 period，位移 offset；draw(x0) 画一份图案 */
  function tile(width, period, offset, draw) {
    const start = -frac(offset / period) * period
    for (let x = start - period; x < width + period; x += period) draw(x)
  }

  // ---------- 1. 傍晚散步（720×1280，6 秒）----------
  const WALK = (() => {
    const W = 720
    const H = 1280
    const D = 6
    const HORIZON = 930
    const far = [
      [0, 120, 250],
      [110, 90, 330],
      [190, 140, 210],
      [320, 80, 380],
      [390, 130, 270],
      [510, 100, 340],
      [600, 120, 230],
    ]
    const mid = [
      { x: 20, w: 150, h: 300, fill: C.mint },
      { x: 200, w: 120, h: 400, fill: C.sky },
      { x: 350, w: 170, h: 260, fill: C.coral },
      { x: 550, w: 130, h: 360, fill: C.cream },
    ]
    // 亮着的窗（每栋楼固定一组），不随机
    const lit = (i, r, c) => (i * 7 + r * 3 + c * 5) % 4 !== 0
    const stars = [
      [80, 120],
      [230, 70],
      [400, 150],
      [560, 90],
      [660, 200],
      [150, 250],
      [330, 300],
    ]

    function person(ctx, x, y, phase, jacket, pants, scale) {
      const swing = Math.sin(phase)
      const bob = Math.abs(Math.cos(phase)) * 6
      ctx.save()
      ctx.translate(x, y - bob)
      ctx.scale(scale, scale)
      ctx.lineCap = 'round'
      // 后腿、后臂（深一点）
      const limb = (px, py, len, angle, width, color) => {
        ctx.lineWidth = width + 10
        ctx.strokeStyle = C.ink
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(px + Math.sin(angle) * len, py + Math.cos(angle) * len)
        ctx.stroke()
        ctx.lineWidth = width
        ctx.strokeStyle = color
        ctx.stroke()
      }
      limb(0, -150, 150, -swing * 0.45, 22, pants)
      limb(0, -290, 110, swing * 0.5, 16, jacket)
      // 身体
      sticker(ctx, rrect(ctx, -40, -310, 80, 170, 34), { fill: jacket, width: 6 })
      // 前腿、前臂
      limb(0, -150, 150, swing * 0.45, 22, pants)
      // 头与头发（不画五官）
      sticker(ctx, circle(ctx, 4, -360, 40), { fill: '#F6C9A0', width: 6 })
      ctx.fillStyle = C.ink
      ctx.beginPath()
      ctx.arc(4, -364, 40, Math.PI * 1.05, Math.PI * 1.95)
      ctx.closePath()
      ctx.fill()
      limb(0, -290, 110, -swing * 0.5, 16, jacket)
      ctx.restore()
    }

    function draw(ctx, t) {
      const p = t / D
      // 天空
      ctx.fillStyle = '#FFD9A8'
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#FFC48A'
      ctx.fillRect(0, 0, W, 260)
      // 星星：以 D 为周期闪
      stars.forEach(([x, y], i) => {
        const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * (p * 2 + i / stars.length)))
        ctx.globalAlpha = a
        sticker(ctx, star(ctx, x, y, 12), { fill: C.cream, width: 0 })
      })
      ctx.globalAlpha = 1
      // 落日 + 横条
      ctx.fillStyle = C.yellow
      ctx.beginPath()
      ctx.arc(470, 690, 190, 0, TAU)
      ctx.fill()
      ctx.fillStyle = '#FFD9A8'
      for (let i = 0; i < 4; i += 1) ctx.fillRect(250, 640 + i * 46, 440, 12 + i * 4)
      // 远景：一个周期挪一个图案宽（120px/s）
      ctx.fillStyle = '#F4A27A'
      tile(W, W, p * W, (x0) => {
        for (const [x, w, h] of far) ctx.fillRect(x0 + x, HORIZON - h, w + 1, h)
      })
      // 中景楼：一个周期挪两个图案宽（240px/s）
      tile(W, W, p * W * 2, (x0) => {
        mid.forEach((b, i) => {
          const top = HORIZON - b.h
          sticker(ctx, rrect(ctx, x0 + b.x, top, b.w, b.h + 20, 10), { fill: b.fill, width: 6, shadow: C.inkSoft, dx: 10, dy: 0 })
          const cols = Math.floor((b.w - 24) / 36)
          const rows = Math.floor((b.h - 40) / 56)
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              ctx.fillStyle = lit(i, r, c) ? C.yellow : C.ink
              ctx.beginPath()
              ctx.roundRect(x0 + b.x + 20 + c * 36, top + 28 + r * 56, 20, 30, 4)
              ctx.fill()
            }
          }
        })
      })
      // 人行道
      ctx.fillStyle = C.cream
      ctx.fillRect(0, HORIZON, W, 150)
      ctx.fillStyle = C.ink
      ctx.fillRect(0, HORIZON - 3, W, 6)
      // 近景：路灯与灌木，一个周期挪 6 个图案宽（360px/s）
      const near = p * 360 * 6
      tile(W, 360, near, (x0) => {
        // 地砖缝
        ctx.fillStyle = 'rgba(29,27,25,0.18)'
        ctx.fillRect(x0 + 60, HORIZON + 8, 4, 140)
        ctx.fillRect(x0 + 240, HORIZON + 8, 4, 140)
        // 灌木
        sticker(ctx, () => {
          ctx.beginPath()
          ctx.arc(x0 + 150, HORIZON + 4, 46, Math.PI, 0)
          ctx.arc(x0 + 210, HORIZON + 4, 36, Math.PI, 0)
          ctx.closePath()
        }, { fill: C.mint, width: 6 })
        // 路灯
        ctx.fillStyle = C.ink
        ctx.beginPath()
        ctx.roundRect(x0 + 296, 560, 14, HORIZON + 40 - 560, 7)
        ctx.fill()
        ctx.globalAlpha = 0.35
        ctx.fillStyle = C.yellow
        ctx.beginPath()
        ctx.arc(x0 + 303, 556, 64, 0, TAU)
        ctx.fill()
        ctx.globalAlpha = 1
        sticker(ctx, circle(ctx, x0 + 303, 556, 26), { fill: C.yellow, width: 6 })
      })
      // 地面阴影与两个人：一秒一个完整步态
      const phase = TAU * p * 6
      ctx.fillStyle = 'rgba(29,27,25,0.16)'
      ctx.beginPath()
      ctx.ellipse(280, 1062, 70, 12, 0, 0, TAU)
      ctx.ellipse(450, 1048, 62, 11, 0, 0, TAU)
      ctx.fill()
      person(ctx, 450, 1046, phase + Math.PI * 0.5, C.mint, '#3B3A5C', 0.88)
      person(ctx, 280, 1060, phase, C.coral, C.ink, 1)
      // 马路
      ctx.fillStyle = C.ink
      ctx.fillRect(0, HORIZON + 150, W, H - HORIZON - 150)
      tile(W, 240, near, (x0) => {
        ctx.fillStyle = C.yellow
        ctx.beginPath()
        ctx.roundRect(x0 + 40, 1170, 120, 16, 8)
        ctx.fill()
      })
    }
    return { width: W, height: H, duration: D, posterAt: 1.2, draw }
  })()

  // ---------- 2. 咖啡与热气（720×960，6 秒）----------
  const COFFEE = (() => {
    const W = 720
    const H = 960
    const D = 6
    const TABLE = 720
    function steam(ctx, t, k) {
      // 每缕 2 秒一个周期（6 秒里 3 个），三缕错开 1/3
      const s = frac(t / 2 + k / 3)
      const cx = 290 + k * 70
      const bottom = 400 - s * 220
      const len = 170
      const alpha = Math.sin(Math.PI * s)
      const pts = []
      for (let i = 0; i <= 24; i += 1) {
        const y = bottom - (i / 24) * len
        const x = cx + Math.sin(y / 46 + TAU * (t / 2) + k * 2) * (10 + (i / 24) * 14)
        pts.push([x, y])
      }
      const line = () => {
        ctx.beginPath()
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      }
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      line()
      ctx.lineWidth = 26
      ctx.strokeStyle = C.ink
      ctx.stroke()
      ctx.lineWidth = 14
      ctx.strokeStyle = C.white
      ctx.stroke()
      ctx.restore()
    }
    function draw(ctx, t) {
      ctx.fillStyle = C.cream
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.mint
      ctx.beginPath()
      ctx.arc(150, 210, 200, 0, TAU)
      ctx.fill()
      ctx.fillStyle = C.yellow
      ctx.beginPath()
      ctx.arc(640, 640, 170, 0, TAU)
      ctx.fill()
      // 桌面
      ctx.fillStyle = C.coral
      ctx.fillRect(0, TABLE, W, H - TABLE)
      ctx.fillStyle = C.ink
      ctx.fillRect(0, TABLE - 4, W, 8)
      // 曲奇
      sticker(ctx, ellipse(ctx, 128, 800, 70, 30), { fill: '#E9A65A', width: 6, shadow: C.inkSoft, dx: 0, dy: 10 })
      ctx.fillStyle = C.ink
      for (const [x, y] of [
        [100, 792],
        [140, 808],
        [160, 788],
        [118, 812],
      ])
        ctx.fillRect(x, y, 10, 8)
      // 碟子
      sticker(ctx, ellipse(ctx, 370, 726, 230, 44), { fill: C.cream, width: 7, shadow: C.ink, dx: 0, dy: 14 })
      // 杯把
      ctx.lineWidth = 46
      ctx.strokeStyle = C.ink
      ctx.beginPath()
      ctx.arc(520, 540, 66, -Math.PI / 2.2, Math.PI / 2.2)
      ctx.stroke()
      ctx.lineWidth = 30
      ctx.strokeStyle = C.sky
      ctx.stroke()
      // 杯身（投影 + 平涂 + 墨线）
      const cup = () => {
        ctx.beginPath()
        ctx.moveTo(200, 440)
        ctx.lineTo(540, 440)
        ctx.lineTo(520, 650)
        ctx.quadraticCurveTo(516, 712, 456, 712)
        ctx.lineTo(284, 712)
        ctx.quadraticCurveTo(224, 712, 220, 650)
        ctx.closePath()
      }
      sticker(ctx, cup, { fill: C.sky, width: 8, shadow: C.ink, dx: 14, dy: 10 })
      // 杯身上一道橙色腰线（小块点缀）
      ctx.fillStyle = C.orange
      ctx.fillRect(212, 540, 316, 22)
      ctx.lineWidth = 5
      ctx.strokeStyle = C.ink
      ctx.strokeRect(212, 540, 316, 22)
      // 杯口与咖啡、拉花
      sticker(ctx, ellipse(ctx, 370, 440, 170, 36), { fill: C.cream, width: 8 })
      sticker(ctx, ellipse(ctx, 370, 444, 140, 24), { fill: C.inkSoft, width: 0 })
      ctx.fillStyle = C.cream
      ctx.beginPath()
      ctx.moveTo(370, 460)
      ctx.bezierCurveTo(330, 444, 330, 426, 352, 428)
      ctx.bezierCurveTo(362, 428, 368, 434, 370, 440)
      ctx.bezierCurveTo(372, 434, 378, 428, 388, 428)
      ctx.bezierCurveTo(410, 426, 410, 444, 370, 460)
      ctx.fill()
      // 热气
      for (let k = 0; k < 3; k += 1) steam(ctx, t, k)
      // 一颗闪的星（3 秒一个周期）
      const pulse = 0.8 + 0.25 * Math.sin(TAU * (t / 3))
      sticker(ctx, star(ctx, 600, 300, 34 * pulse), { fill: C.coral, width: 6 })
      sticker(ctx, star(ctx, 112, 520, 20 * (1.85 - pulse)), { fill: C.yellow, width: 5 })
    }
    return { width: W, height: H, duration: D, posterAt: 0.35, draw }
  })()

  // ---------- 3. 投篮入筐（1280×720，5 秒）----------
  const HOOP = (() => {
    const W = 1280
    const H = 720
    const D = 5
    const FLOOR = 610
    const R = 44
    const RIM = { x: 1010, y: 300, rx: 74, ry: 16 }
    const P0 = [-90, 640]
    const P1 = [470, -250]
    const P2 = [RIM.x, RIM.y - 6]
    const bez = (s) => [
      (1 - s) ** 2 * P0[0] + 2 * s * (1 - s) * P1[0] + s * s * P2[0],
      (1 - s) ** 2 * P0[1] + 2 * s * (1 - s) * P1[1] + s * s * P2[1],
    ]
    const SHOOT = [0.3, 1.9]
    /** 球心位置与转角；没在画面里返回 null */
    function ball(t) {
      if (t < SHOOT[0]) return null
      if (t < SHOOT[1]) {
        const s = span(t, ...SHOOT)
        const [x, y] = bez(s)
        return { x, y, angle: s * 5, through: false }
      }
      if (t < 2.3) {
        // 穿网：从筐口落到网底
        const s = span(t, 1.9, 2.3)
        return { x: RIM.x, y: lerp(P2[1], 430, s * s), angle: 5 + s, through: true }
      }
      const groundY = FLOOR - R
      if (t < 2.75) {
        const s = span(t, 2.3, 2.75)
        return { x: RIM.x + s * 30, y: lerp(430, groundY, s * s), angle: 6 + s }
      }
      // 两次弹跳后滚出右边
      const x = RIM.x + 30 + (t - 2.75) * 300
      if (x > W + R + 10) return null
      let y = groundY
      if (t < 3.35) y = groundY - Math.sin(Math.PI * span(t, 2.75, 3.35)) * 120
      else if (t < 3.7) y = groundY - Math.sin(Math.PI * span(t, 3.35, 3.7)) * 40
      return { x, y, angle: 7 + (t - 2.75) * 7 }
    }
    function drawBall(ctx, b) {
      // 地面影子
      const h = clamp((FLOOR - R - b.y) / 500)
      ctx.fillStyle = `rgba(29,27,25,${0.2 * (1 - h)})`
      ctx.beginPath()
      ctx.ellipse(b.x, FLOOR + 6, R * (1.1 - h * 0.5), 9, 0, 0, TAU)
      ctx.fill()
      sticker(ctx, circle(ctx, b.x, b.y, R), { fill: C.orange, width: 6 })
      ctx.save()
      ctx.beginPath()
      ctx.arc(b.x, b.y, R - 3, 0, TAU)
      ctx.clip()
      ctx.translate(b.x, b.y)
      ctx.rotate(b.angle * TAU * 0.25)
      ctx.strokeStyle = C.ink
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(-R, 0)
      ctx.lineTo(R, 0)
      ctx.moveTo(0, -R)
      ctx.lineTo(0, R)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(-R * 1.15, 0, R * 0.8, -Math.PI / 2.6, Math.PI / 2.6)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(R * 1.15, 0, R * 0.8, Math.PI - Math.PI / 2.6, Math.PI + Math.PI / 2.6)
      ctx.stroke()
      ctx.restore()
    }
    /** 网：球穿过时往下拉长、左右晃，之后衰减回静止（3.6 秒后完全静止，循环接缝处一致） */
    function drawNet(ctx, t) {
      const pull = t > 1.85 && t < 3.6 ? Math.sin(Math.PI * span(t, 1.85, 2.45)) * 26 * (t < 2.45 ? 1 : 0) : 0
      const sway = t > 2.1 && t < 3.6 ? Math.sin(TAU * (t - 2.1) * 2.2) * 10 * (1 - span(t, 2.1, 3.6)) : 0
      const top = RIM.y
      const bottom = RIM.y + 104 + pull
      const n = 7
      ctx.strokeStyle = C.white
      ctx.lineCap = 'round'
      const pts = (i, row) => {
        const s = i / (n - 1)
        const w = lerp(RIM.rx - 4, 44, row)
        return [RIM.x + sway * row + lerp(-w, w, s), lerp(top, bottom, row)]
      }
      for (const [width, color] of [
        [9, C.ink],
        [4, C.white],
      ]) {
        ctx.lineWidth = width
        ctx.strokeStyle = color
        for (let i = 0; i < n - 1; i += 1) {
          ctx.beginPath()
          for (let r = 0; r <= 3; r += 1) {
            const [x, y] = pts(r % 2 ? i + 1 : i, r / 3)
            if (r === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.stroke()
          ctx.beginPath()
          for (let r = 0; r <= 3; r += 1) {
            const [x, y] = pts(r % 2 ? i : i + 1, r / 3)
            if (r === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.stroke()
        }
      }
    }
    function rim(ctx, front) {
      ctx.lineWidth = 12
      ctx.strokeStyle = C.ink
      ctx.beginPath()
      ctx.ellipse(RIM.x, RIM.y, RIM.rx, RIM.ry, 0, front ? 0 : Math.PI, front ? Math.PI : TAU)
      ctx.stroke()
      ctx.lineWidth = 6
      ctx.strokeStyle = C.orangeDeep
      ctx.stroke()
    }
    function draw(ctx, t) {
      ctx.fillStyle = C.cream
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.sky
      ctx.beginPath()
      ctx.arc(1030, 250, 280, 0, TAU)
      ctx.fill()
      ctx.fillStyle = C.mint
      ctx.beginPath()
      ctx.arc(170, 140, 120, 0, TAU)
      ctx.fill()
      // 地板与场地线
      ctx.fillStyle = C.yellow
      ctx.fillRect(0, FLOOR, W, H - FLOOR)
      ctx.fillStyle = C.ink
      ctx.fillRect(0, FLOOR - 3, W, 6)
      ctx.lineWidth = 6
      ctx.strokeStyle = C.ink
      ctx.beginPath()
      ctx.moveTo(380, H)
      ctx.lineTo(470, FLOOR)
      ctx.stroke()
      ctx.beginPath()
      ctx.ellipse(1060, H + 30, 300, 80, 0, Math.PI, TAU)
      ctx.stroke()
      // 篮架：立柱、横臂、篮板
      sticker(ctx, rrect(ctx, 1170, 150, 26, FLOOR - 150 + 4, 8), { fill: C.ink, width: 0 })
      sticker(ctx, rrect(ctx, 1096, 196, 90, 20, 8), { fill: C.ink, width: 0 })
      sticker(ctx, rrect(ctx, 900, 110, 220, 158, 14), { fill: C.white, width: 8, shadow: C.inkSoft, dx: 12, dy: 12 })
      ctx.lineWidth = 6
      ctx.strokeStyle = C.coral
      ctx.strokeRect(966, 186, 88, 66)
      // 投篮轨迹：虚线拖尾
      const b = ball(t)
      if (t > SHOOT[0] && t < SHOOT[1] + 0.35) {
        const head = span(t, ...SHOOT)
        const fade = 1 - span(t, SHOOT[1], SHOOT[1] + 0.35)
        ctx.fillStyle = C.ink
        for (let s = Math.max(0, head - 0.42); s < head - 0.04; s += 0.03) {
          const [x, y] = bez(s)
          ctx.globalAlpha = fade * clamp((s - (head - 0.42)) / 0.42) * 0.55
          ctx.beginPath()
          ctx.arc(x, y, 6, 0, TAU)
          ctx.fill()
        }
        ctx.globalAlpha = 1
      }
      rim(ctx, false)
      if (b && b.through) {
        drawBall(ctx, b)
        drawNet(ctx, t)
      } else {
        drawNet(ctx, t)
      }
      rim(ctx, true)
      if (b && !b.through) drawBall(ctx, b)
      // 进球时筐边冒出几颗星
      if (t > 1.9 && t < 2.6) {
        const s = span(t, 1.9, 2.6)
        ctx.globalAlpha = 1 - s
        ;[
          [-1, -1, C.coral],
          [1, -1.2, C.yellow],
          [1.3, 0.2, C.mint],
          [-1.3, 0.1, C.yellow],
        ].forEach(([dx, dy, fill]) => {
          const d = easeOut(s) * 110
          sticker(ctx, star(ctx, RIM.x + dx * d, RIM.y - 20 + dy * d * 0.8, 22 * (0.6 + 0.6 * easeOut(s))), { fill, width: 5 })
        })
        ctx.globalAlpha = 1
      }
    }
    return { width: W, height: H, duration: D, posterAt: 1.6, draw }
  })()

  // ---------- 4. 编辑器里逐行出现代码（720×720，8 秒）----------
  const CODE = (() => {
    const W = 720
    const H = 720
    const D = 8
    const FONT = '600 24px Menlo, "SF Mono", ui-monospace, monospace'
    const LINE_H = 44
    // 每行是若干 [文字, 颜色]
    const LINES = [
      [['const ', C.mint], ['slice', C.text], [' = ', C.gray], ["'coffee'", C.yellow]],
      [['const ', C.mint], ['near', C.text], [' = ', C.gray], ['await ', C.mint], ['find', C.sky], ['(slice)', C.text]],
      [],
      [['// someone is 300m away', C.gray]],
      [['if ', C.mint], ['(near.length) {', C.text]],
      [['  signal', C.text], ['.', C.gray], ['emit', C.sky], ['({ ttl: ', C.text], ['30', C.orange], [' })', C.text]],
      [['}', C.text]],
    ]
    const START = 0.5
    const PER_CHAR = 0.036
    const PER_LINE = 0.18
    // 每个字出现的时刻（累加）
    const timeline = []
    let clock = START
    LINES.forEach((segs, li) => {
      const row = []
      segs.forEach(([text, color]) => {
        for (const ch of text) {
          row.push({ ch, color, at: clock })
          clock += ch === ' ' ? PER_CHAR * 0.5 : PER_CHAR
        }
      })
      timeline.push(row)
      if (li < LINES.length - 1) clock += PER_LINE
    })
    const TYPED = clock
    const DONE = TYPED + 0.35
    const FADE = [7.35, 7.95]

    function draw(ctx, t) {
      ctx.fillStyle = C.cream
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.coral
      ctx.beginPath()
      ctx.arc(620, 110, 210, 0, TAU)
      ctx.fill()
      ctx.fillStyle = C.mint
      ctx.beginPath()
      ctx.arc(90, 650, 150, 0, TAU)
      ctx.fill()
      // 编辑器窗口
      sticker(ctx, rrect(ctx, 70, 110, 580, 500, 32), { fill: C.ink, width: 0, shadow: C.inkSoft, dx: 16, dy: 16 })
      ;[C.coral, C.yellow, C.mint].forEach((fill, i) => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.arc(116 + i * 40, 156, 12, 0, TAU)
        ctx.fill()
      })
      ctx.font = '500 20px Menlo, "SF Mono", ui-monospace, monospace'
      ctx.fillStyle = C.gray
      ctx.fillText('slice.ts', 470, 163)
      ctx.fillStyle = 'rgba(255,255,255,0.08)'
      ctx.fillRect(70, 194, 580, 2)
      // 行号（常在，空编辑器也不空）
      ctx.font = FONT
      const x0 = 150
      const y0 = 256
      LINES.forEach((_, i) => {
        ctx.fillStyle = 'rgba(156,156,156,0.55)'
        ctx.fillText(String(i + 1), 104, y0 + i * LINE_H)
      })
      // 代码：逐字出现，结尾整体淡出
      const fade = 1 - span(t, ...FADE)
      ctx.globalAlpha = fade
      const charW = ctx.measureText('m').width
      let cursor = { x: x0, y: y0 }
      timeline.forEach((row, li) => {
        let col = 0
        for (const c of row) {
          if (t < c.at) break
          ctx.fillStyle = c.color
          ctx.fillText(c.ch, x0 + col * charW, y0 + li * LINE_H)
          col += 1
          cursor = { x: x0 + col * charW, y: y0 + li * LINE_H }
        }
        if (row.length === 0 && t >= (timeline[li - 1]?.at(-1)?.at ?? 0) + PER_LINE) cursor = { x: x0, y: y0 + li * LINE_H }
      })
      ctx.globalAlpha = 1
      // 光标：打字时常亮，空闲时以 1 秒为周期闪；淡出后回到第一行行首（与 t=0 一致）
      if (t >= FADE[1] || t < START) cursor = { x: x0, y: y0 }
      const typing = t >= START && t < TYPED + 0.1
      if (typing || frac(t) < 0.5) {
        ctx.fillStyle = C.orange
        ctx.fillRect(cursor.x + 2, cursor.y - 22, 12, 28)
      }
      // 完成后的「ready」小胶囊
      if (t > DONE && t < FADE[1]) {
        const s = easeOut(span(t, DONE, DONE + 0.25))
        ctx.save()
        ctx.globalAlpha = s * fade
        ctx.translate(460, 560)
        ctx.scale(0.9 + 0.1 * s, 0.9 + 0.1 * s)
        sticker(ctx, rrect(ctx, -70, -26, 170, 52, 26), { fill: C.mint, width: 5, stroke: C.ink })
        ctx.fillStyle = C.ink
        ctx.font = '700 22px Menlo, "SF Mono", ui-monospace, monospace'
        ctx.fillText('✓ ready', -44, 8)
        ctx.restore()
      }
    }
    return { width: W, height: H, duration: D, posterAt: 7.1, draw }
  })()

  window.SCENES = {
    'walk-dusk': WALK,
    'coffee-pour': COFFEE,
    'basketball-shot': HOOP,
    'vibecoding-typing': CODE,
  }
})()
