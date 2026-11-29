import { describe, expect, it } from "vitest"
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, dimensionsAllowed, imageDimensions, sniffImageMime } from "@/lib/image-sniff"

const bytes = (...v: number[]) => new Uint8Array(v)
const text = (s: string) => Array.from(s).map((c) => c.charCodeAt(0))

describe("sniffImageMime", () => {
  it("reconhece PNG, JPEG, WebP e AVIF pela assinatura", () => {
    expect(sniffImageMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("image/png")
    expect(sniffImageMime(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toBe("image/jpeg")
    expect(sniffImageMime(bytes(...text("RIFF"), 1, 2, 3, 4, ...text("WEBP")))).toBe("image/webp")
    expect(sniffImageMime(bytes(0, 0, 0, 0x1c, ...text("ftyp"), ...text("avif")))).toBe("image/avif")
    expect(sniffImageMime(bytes(0, 0, 0, 0x1c, ...text("ftyp"), ...text("avis")))).toBe("image/avif")
  })

  it("recusa conteúdo que só finge ser imagem (HTML, SVG, executável, vazio)", () => {
    expect(sniffImageMime(bytes(...text("<!doctype html>")))).toBeNull()
    expect(sniffImageMime(bytes(...text("<svg xmlns=")))).toBeNull()
    expect(sniffImageMime(bytes(0x4d, 0x5a, 0x90, 0x00))).toBeNull()
    expect(sniffImageMime(bytes())).toBeNull()
  })

  it("RIFF que não é WebP (ex.: WAV) e ftyp de vídeo não passam", () => {
    expect(sniffImageMime(bytes(...text("RIFF"), 1, 2, 3, 4, ...text("WAVE")))).toBeNull()
    expect(sniffImageMime(bytes(0, 0, 0, 0x18, ...text("ftyp"), ...text("mp42")))).toBeNull()
  })
})

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const pad = (head: number[], to = 64) => {
  const b = new Uint8Array(Math.max(to, head.length))
  b.set(head)
  return b
}

describe("imageDimensions (lê o tamanho do cabeçalho, sem decodificar)", () => {
  it("PNG: largura e altura do IHDR", () => {
    const png = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), ...text("IHDR"), ...u32(1600), ...u32(1200)])
    expect(imageDimensions(png, "image/png")).toEqual({ width: 1600, height: 1200 })
    expect(imageDimensions(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png")).toBeNull()
  })

  it("WebP: as três variantes (VP8X, VP8L e VP8 com perda)", () => {
    const riff = [...text("RIFF"), 1, 2, 3, 4, ...text("WEBP")]
    const vp8x = pad([...riff, ...text("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, 0x3f, 0x06, 0, 0xaf, 0x04, 0]) // 1600 x 1200
    expect(imageDimensions(vp8x, "image/webp")).toEqual({ width: 1600, height: 1200 })

    // VP8L: largura-1 em 14 bits e altura-1 em 14 bits (1600-1 = 0x63f, 1200-1 = 0x4af)
    const w = 1599
    const h = 1199
    const vp8l = pad([...riff, ...text("VP8L"), 9, 0, 0, 0, 0x2f, w & 255, ((w >> 8) & 0x3f) | ((h & 3) << 6), (h >> 2) & 255, (h >> 10) & 0x0f])
    expect(imageDimensions(vp8l, "image/webp")).toEqual({ width: 1600, height: 1200 })

    const vp8 = pad([...riff, ...text("VP8 "), 10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 1600 & 255, 1600 >> 8, 1200 & 255, 1200 >> 8])
    expect(imageDimensions(vp8, "image/webp")).toEqual({ width: 1600, height: 1200 })
    expect(imageDimensions(pad([...riff, ...text("JUNK")]), "image/webp")).toBeNull()
  })

  it("JPEG: acha o marcador de tamanho (SOF) mesmo depois de outros segmentos", () => {
    const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)]
    const sof = [0xff, 0xc2, 0x00, 0x11, 0x08, 1200 >> 8, 1200 & 255, 1600 >> 8, 1600 & 255]
    expect(imageDimensions(pad([0xff, 0xd8, ...app0, ...sof], 80), "image/jpeg")).toEqual({ width: 1600, height: 1200 })
    expect(imageDimensions(pad([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]), "image/jpeg")).toBeNull() // sem SOF
  })

  it("AVIF: lê a caixa ispe", () => {
    const avif = pad([0, 0, 0, 0x1c, ...text("ftyp"), ...text("avif"), 0, 0, 0, 0, 0, 0, 0, 0x14, ...text("ispe"), 0, 0, 0, 0, ...u32(1600), ...u32(1200)])
    expect(imageDimensions(avif, "image/avif")).toEqual({ width: 1600, height: 1200 })
    expect(imageDimensions(pad([0, 0, 0, 0x1c, ...text("ftyp"), ...text("avif")]), "image/avif")).toBeNull()
  })
})

describe("dimensionsAllowed", () => {
  it("aceita do pequeno ao teto e recusa lado, pixels, zero e ilegível", () => {
    expect(dimensionsAllowed({ width: 1, height: 1 })).toBe(true)
    expect(dimensionsAllowed({ width: 1600, height: 1200 })).toBe(true)
    expect(dimensionsAllowed({ width: 6000, height: 6000 })).toBe(true)
    expect(6000 * 6000).toBe(MAX_IMAGE_PIXELS)
    expect(dimensionsAllowed({ width: MAX_IMAGE_SIDE + 1, height: 10 })).toBe(false)
    expect(dimensionsAllowed({ width: 7000, height: 7000 })).toBe(false) // 49 milhões de pixels
    expect(dimensionsAllowed({ width: 0, height: 100 })).toBe(false)
    expect(dimensionsAllowed({ width: 1.5, height: 100 })).toBe(false)
    expect(dimensionsAllowed(null)).toBe(false)
  })
})
