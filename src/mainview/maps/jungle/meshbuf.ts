export interface BoxSpec {
  x: number
  y: number
  z: number
  hx: number
  hy: number
  hz: number
  yaw: number
}

export class MeshBuf {
  pos: number[] = []
  col: number[] = []
  uv: number[] = []
  idx: number[] = []

  get vertexCount() {
    return this.pos.length / 3
  }

  vert(
    x: number,
    y: number,
    z: number,
    c: [number, number, number],
    u = 0,
    v = 0,
  ) {
    this.pos.push(x, y, z)
    this.col.push(c[0], c[1], c[2])
    this.uv.push(u, v)
    return this.pos.length / 3 - 1
  }

  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c)
  }

  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d)
  }

  box(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    c: [number, number, number],
    shade = 0.18,
  ) {
    const cs = Math.cos(yaw)
    const sn = Math.sin(yaw)
    const hx = sx / 2
    const hy = sy / 2
    const hz = sz / 2
    const corner = (
      ix: number,
      iy: number,
      iz: number,
    ): [number, number, number] => {
      const lx = ix * hx
      const lz = iz * hz
      return [cx + lx * cs + lz * sn, cy + iy * hy, cz - lx * sn + lz * cs]
    }
    const faces: [number, number, number][][] = [
      [
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ],
      [
        [1, -1, -1],
        [-1, -1, -1],
        [-1, 1, -1],
        [1, 1, -1],
      ],
      [
        [1, -1, 1],
        [1, -1, -1],
        [1, 1, -1],
        [1, 1, 1],
      ],
      [
        [-1, -1, -1],
        [-1, -1, 1],
        [-1, 1, 1],
        [-1, 1, -1],
      ],
      [
        [-1, 1, 1],
        [1, 1, 1],
        [1, 1, -1],
        [-1, 1, -1],
      ],
      [
        [-1, -1, -1],
        [1, -1, -1],
        [1, -1, 1],
        [-1, -1, 1],
      ],
    ]
    faces.forEach((f, fi) => {
      const k =
        fi === 4
          ? 1 + shade * 0.5
          : fi === 5
            ? 1 - shade
            : fi % 2
              ? 1 - shade * 0.5
              : 1
      const cc: [number, number, number] = [c[0] * k, c[1] * k, c[2] * k]
      const ids = f.map((q) => {
        const p = corner(q[0], q[1], q[2])
        return this.vert(p[0], p[1], p[2], cc)
      })
      this.quad(ids[0], ids[1], ids[2], ids[3])
    })
  }

  gable(
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    roofH: number,
    yaw: number,
    wall: [number, number, number],
    roof: [number, number, number],
  ) {
    this.box(cx, baseY + h / 2, cz, w, h, d, yaw, wall)
    const cs = Math.cos(yaw)
    const sn = Math.sin(yaw)
    const p = (
      lx: number,
      ly: number,
      lz: number,
    ): [number, number, number] => [
      cx + lx * cs + lz * sn,
      baseY + ly,
      cz - lx * sn + lz * cs,
    ]
    const hw = w / 2 + 0.35
    const hd = d / 2 + 0.35
    const a = p(-hw, h, -hd)
    const b = p(-hw, h, hd)
    const c = p(hw, h, hd)
    const dd = p(hw, h, -hd)
    const r0 = p(0, h + roofH, -hd)
    const r1 = p(0, h + roofH, hd)
    const rc: [number, number, number] = roof
    const rd: [number, number, number] = [
      roof[0] * 0.8,
      roof[1] * 0.8,
      roof[2] * 0.8,
    ]
    const v = (q: [number, number, number], cc: [number, number, number]) =>
      this.vert(q[0], q[1], q[2], cc)
    const l = [v(a, rc), v(b, rc), v(r1, rc), v(r0, rc)]
    this.quad(l[0], l[1], l[2], l[3])
    const r = [v(dd, rd), v(r0, rd), v(r1, rd), v(c, rd)]
    this.quad(r[0], r[1], r[2], r[3])
    const g1 = [v(b, wall), v(c, wall), v(r1, wall)]
    this.tri(g1[0], g1[1], g1[2])
    const g2 = [v(dd, wall), v(a, wall), v(r0, wall)]
    this.tri(g2[0], g2[1], g2[2])
  }

  cylinder(
    cx: number,
    baseY: number,
    cz: number,
    r0: number,
    r1: number,
    h: number,
    seg: number,
    c: [number, number, number],
    cap = true,
  ) {
    const bot: number[] = []
    const top: number[] = []
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2
      const k = 0.85 + 0.15 * Math.cos(a - 0.8)
      const cc: [number, number, number] = [c[0] * k, c[1] * k, c[2] * k]
      bot.push(
        this.vert(cx + Math.cos(a) * r0, baseY, cz + Math.sin(a) * r0, cc),
      )
      top.push(
        this.vert(cx + Math.cos(a) * r1, baseY + h, cz + Math.sin(a) * r1, cc),
      )
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg
      this.quad(bot[i], top[i], top[j], bot[j])
    }
    if (cap) {
      const tc = this.vert(cx, baseY + h, cz, [
        c[0] * 1.1,
        c[1] * 1.1,
        c[2] * 1.1,
      ])
      for (let i = 0; i < seg; i++) this.tri(tc, top[(i + 1) % seg], top[i])
    }
  }

  toArrays() {
    return {
      pos: new Float32Array(this.pos),
      col: new Float32Array(this.col),
      uv: new Float32Array(this.uv),
      idx: new Uint32Array(this.idx),
    }
  }
}
