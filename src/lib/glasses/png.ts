// 4-bit grayscale PNG encoder. The canvas encoder writes RGBA, which is 4
// identical channels for what the display shows as 16 gray levels, and the
// SDK ships every byte across the bridge as a JSON number. Packing 2 pixels
// per byte here is the difference between a snappy push and a visible wait.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function u32(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const name = new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)])
  const body = concat([name, data])
  return concat([u32(data.length), body, u32(crc32(body))])
}

// zlib stream of stored blocks. Only used where CompressionStream is missing.
function storedZlib(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])]
  const MAX = 0xffff
  if (data.length === 0) {
    parts.push(new Uint8Array([1, 0, 0, 0xff, 0xff]))
  }
  for (let at = 0; at < data.length; at += MAX) {
    const slice = data.subarray(at, Math.min(at + MAX, data.length))
    const last = at + MAX >= data.length ? 1 : 0
    const len = slice.length
    parts.push(new Uint8Array([last, len & 0xff, (len >>> 8) & 0xff, ~len & 0xff, (~len >>> 8) & 0xff]))
    parts.push(slice)
  }
  parts.push(u32(adler32(data)))
  return concat(parts)
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const Stream = (globalThis as any).CompressionStream
  if (typeof Stream !== 'function') return storedZlib(data)
  try {
    const stream = new Stream('deflate')
    const writer = stream.writable.getWriter()
    void writer.write(data)
    void writer.close()
    const buf = await new Response(stream.readable).arrayBuffer()
    return new Uint8Array(buf)
  } catch {
    return storedZlib(data)
  }
}

/** Pack 0-15 levels into PNG scanlines, 2 pixels per byte, filter 0 per row. */
function packScanlines(levels: Uint8Array, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 2)
  const out = new Uint8Array((rowBytes + 1) * height)
  let at = 0
  for (let y = 0; y < height; y++) {
    out[at++] = 0
    for (let x = 0; x < width; x += 2) {
      const hi = levels[y * width + x] & 0x0f
      const lo = x + 1 < width ? levels[y * width + x + 1] & 0x0f : 0
      out[at++] = (hi << 4) | lo
    }
  }
  return out
}

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Encode 0-15 grayscale levels as a 4-bit grayscale PNG. */
export async function encodeGray4Png(
  levels: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const ihdr = concat([u32(width), u32(height), new Uint8Array([4, 0, 0, 0, 0])])
  const idat = await deflate(packScanlines(levels, width, height))
  return concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))])
}
