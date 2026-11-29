export type ImageMime = "image/webp" | "image/jpeg" | "image/png" | "image/avif"

/** Quantos bytes do começo do arquivo bastam para reconhecer os formatos aceitos. */
export const SNIFF_BYTES = 16

const ascii = (b: Uint8Array, start: number, text: string) =>
  text.split("").every((ch, i) => b[start + i] === ch.charCodeAt(0))

/**
 * Descobre o formato real da imagem pelos primeiros bytes (assinatura do
 * arquivo). O `file.type` que chega no upload é só o que o navegador declarou —
 * qualquer um pode mandar "image/png" com outro conteúdo dentro.
 */
export function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => bytes[i] === v))
    return "image/png"

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg"

  if (bytes.length >= 12 && ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP"))
    return "image/webp"

  // AVIF: caixa "ftyp" no byte 4 e marca "avif"/"avis" logo depois.
  if (bytes.length >= 12 && ascii(bytes, 4, "ftyp") && (ascii(bytes, 8, "avif") || ascii(bytes, 8, "avis")))
    return "image/avif"

  return null
}

/**
 * Quantos bytes do começo do arquivo o servidor lê para achar a largura e a altura (o marcador de tamanho do JPEG pode vir depois
 * de uma miniatura EXIF grande; 512 KB cobre o normal).
 */
export const DIMENSION_BYTES = 512 * 1024

/** Teto de largura/altura e de pixels totais. O site já reduz tudo para 1600 px no navegador: acima disto é imagem forjada (bomba de descompressão no otimizador). */
export const MAX_IMAGE_SIDE = 8000
export const MAX_IMAGE_PIXELS = 36_000_000

const be32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0

/**
 * Largura e altura declaradas no CABEÇALHO da imagem, sem decodificar nada (decodificar é justamente o que uma bomba explora).
 * `null` quando o cabeçalho não pôde ser lido: quem chama trata como recusa.
 */
export function imageDimensions(bytes: Uint8Array, mime: ImageMime): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (bytes.length < 24 || !ascii(bytes, 12, "IHDR")) return null
    return { width: be32(bytes, 16), height: be32(bytes, 20) }
  }

  if (mime === "image/webp") {
    if (bytes.length < 30) return null
    if (ascii(bytes, 12, "VP8X")) {
      return { width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) }
    }
    if (ascii(bytes, 12, "VP8L") && bytes[20] === 0x2f) {
      const width = 1 + ((bytes[21] | (bytes[22] << 8)) & 0x3fff)
      const height = 1 + (((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10)) & 0x3fff)
      return { width, height }
    }
    if (ascii(bytes, 12, "VP8 ") && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: (bytes[26] | (bytes[27] << 8)) & 0x3fff, height: (bytes[28] | (bytes[29] << 8)) & 0x3fff }
    }
    return null
  }

  if (mime === "image/jpeg") {
    let i = 2
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++
        continue
      }
      const marker = bytes[i + 1]
      if (marker === 0xff) {
        i++
        continue
      }
      // SOF0..SOF15 (menos DHT 0xC4, JPG 0xC8 e DAC 0xCC) trazem altura e largura.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] }
      }
      i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3])
    }
    return null
  }

  // AVIF: a caixa "ispe" (propriedade de tamanho do item) vem depois de 4 bytes de versão/flags.
  for (let i = 4; i + 16 <= bytes.length; i++) {
    if (ascii(bytes, i, "ispe")) return { width: be32(bytes, i + 8), height: be32(bytes, i + 12) }
  }
  return null
}

/** O tamanho declarado é legível, positivo e dentro dos tetos? */
export function dimensionsAllowed(size: { width: number; height: number } | null): boolean {
  if (!size) return false
  const { width, height } = size
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return false
  return width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE && width * height <= MAX_IMAGE_PIXELS
}
