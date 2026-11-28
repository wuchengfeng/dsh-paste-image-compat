window.__ModuleLoader__.load({
  id: "dsh-paste-image-compat",
  factory(require) {
    const React = require('react');
    /**
     * Paste-image compatibility for a DSH build that decides an image's format
     * from the media type the browser declares.
     *
     * Several clipboard producers label a picture in a way that build refuses —
     * macOS screenshot tools write TIFF, some apps declare nothing at all, and at
     * least one desktop client hands over a genuine PNG that still gets reported
     * as an unsupported format. Claiming the paste before the composer sees it,
     * asking the payload's own bytes what the image is, and handing back a file
     * whose type and name match those bytes makes the shipped composer treat it
     * like any other image paste.
     */

    // The shipped Client bundle format is a single factory with no imports: every
    // dependency is either injected here at build time or obtained from the page.
    /**
     * Set at build time so the browser bundle can host its decoder as a worker and
     * the shipped paste gesture can be answered before it is dispatched. Without
     * it the contract is the same, only slower for very large screenshots.
     */
    const WORKER_SOURCE = "\"use strict\";\n/** Media-type checks for clipboard payloads the page can hand over. */\n\n/** PNG signature (the eight bytes every PNG starts with). */\nfunction isPNG(bytes) {\n  return bytes.length > 8\n    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47\n    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;\n}\n\n/** GIF87a / GIF89a signature. */\nfunction isGIF(bytes) {\n  return bytes.length > 6\n    && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;\n}\n\n/** JPEG start-of-image marker. */\nfunction isJPEG(bytes) {\n  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;\n}\n\n/** Home of a classic TIFF document inside a payload: its byte order and IFD offset. */\nfunction tiffHeaderAt(bytes, offset) {\n  const first = bytes[offset]\n  const classic = bytes[offset + 2] === 42 || bytes[offset + 3] === 42\n  if (classic && first === 0x49 && bytes[offset + 1] === 0x49) return { start: offset, little: true }\n  if (classic && first === 0x4d && bytes[offset + 1] === 0x4d) return { start: offset, little: false }\n  return undefined\n}\n\n/** Unsigned big-endian 32-bit integer. */\nfunction readU32(bytes, offset) {\n  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;\n}\n/**\n * Classic TIFF decoding for clipboard payloads.\n *\n * macOS screenshot tools hand copied screenshots to the pasteboard as TIFF,\n * and one screenshot spanning several displays can be several TIFF documents\n * back to back, so this walks every document in the payload instead of\n * trusting the first one. Only the layouts those writers emit are decoded:\n * 8-bit gray, RGB, RGBA with or without an alpha plane, chunky or planar,\n * uncompressed strips, with or without a horizontal predictor.\n */\n\n\n\n/** Tile width accepted for a single decoded raster. */\nconst MAX_SIDE = 4096\n\n/**\n * Every classic TIFF image inside a payload, in payload order.\n * @param bytes - the clipboard payload.\n * @returns the decodable images; decoding stops at the first layout it does not support.\n */\nfunction tiffImages(bytes) {\n  const images = []\n  let offset = 0\n  for (;;) {\n    if (offset + 8 > bytes.length) break\n    const header = tiffHeaderAt(bytes, offset)\n    if (header === undefined) break\n    const image = tiffImage(bytes, header)\n    if (image === undefined) break\n    images.push(image)\n    offset = image.end\n  }\n  return images\n}\n\n/**\n * Decode one classic TIFF document.\n * @param bytes - the clipboard payload.\n * @param header - the document's byte order and header offset.\n * @returns the RGBA raster and the offset just past the document, or undefined when the layout is unsupported.\n */\nfunction tiffImage(bytes, header) {\n  const { start, little } = header\n  const u16 = offset => (little ? bytes[offset] | (bytes[offset + 1] << 8) : (bytes[offset] << 8) | bytes[offset + 1])\n  const u32 = offset => (little\n    ? (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0\n    : readU32(bytes, offset))\n  // A BigTIFF (version 43) or a document whose header points outside the\n  // payload is not something this decoder can walk safely.\n  if (u16(start + 2) !== 42) return undefined\n\n  const tags = new Map()\n  const ifd = start + u32(start + 4)\n  if (ifd + 2 > bytes.length) return undefined\n  const count = u16(ifd)\n  if (ifd + 2 + count * 12 > bytes.length) return undefined\n  for (let index = 0; index < count; index += 1) {\n    const entry = ifd + 2 + index * 12\n    tags.set(u16(entry), { type: u16(entry + 2), count: u32(entry + 4), field: entry + 8 })\n  }\n\n  const scalar = (tag) => {\n    if (tag === undefined || tag.count !== 1) return undefined\n    if (tag.type === 3) return u16(tag.field)\n    if (tag.type === 4) return u32(tag.field)\n    return undefined\n  }\n  const values = (tag) => {\n    if (tag === undefined) return []\n    const wide = tag.type === 4\n    const size = wide ? 4 : 2\n    const base = tag.count * size > 4 ? start + u32(tag.field) : tag.field\n    const out = []\n    for (let index = 0; index < tag.count; index += 1) out.push(wide ? u32(base + index * 4) : u16(base + index * 2))\n    return out\n  }\n\n  const width = scalar(tags.get(256))\n  const height = scalar(tags.get(257))\n  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) return undefined\n  const bits = values(tags.get(258))\n  const compression = scalar(tags.get(259)) ?? 1\n  const photometric = scalar(tags.get(262)) ?? 2\n  const samples = scalar(tags.get(277)) ?? 1\n  const rowsPerStrip = scalar(tags.get(278)) ?? height\n  const planar = scalar(tags.get(284)) ?? 1\n  const predictor = scalar(tags.get(317)) ?? 1\n  const offsets = values(tags.get(273))\n  const byteCounts = values(tags.get(279))\n  if (offsets.length === 0 || offsets.length !== byteCounts.length) return undefined\n  if (bits.some(value => value !== 8)) return undefined\n  if (compression !== 1 && compression !== 8 && compression !== 32946 && compression !== 32773) return undefined\n  if (planar !== 1 && planar !== 2) return undefined\n  if (predictor < 1 || predictor > 2) return undefined\n  if (photometric === 2) {\n    if (samples !== 3 && samples !== 4) return undefined\n  } else if (photometric === 0 || photometric === 1) {\n    if (samples !== 1) return undefined\n  } else {\n    return undefined\n  }\n  const planes = planar === 2 ? samples : 1\n  if (offsets.length % planes !== 0) return undefined\n\n  // The document ends where its metadata tables and strip data end; a\n  // multi-display screenshot puts the next TIFF document right after it.\n  let end = start + 8\n  for (const tag of tags.values()) {\n    const size = tag.type === 4 ? 4 : 2\n    const base = tag.count * size > 4 ? start + u32(tag.field) : tag.field\n    end = Math.max(end, base + (tag.count * size > 4 ? tag.count * size : 0))\n  }\n  for (let index = 0; index < offsets.length; index += 1) {\n    end = Math.max(end, start + offsets[index] + byteCounts[index])\n  }\n\n  const pixels = new Uint8ClampedArray(width * height * 4)\n  const stripsPerPlane = offsets.length / planes\n  // Plane-major sample storage (planar 2) needs every plane's rows in place\n  // before a pixel can be composed, so decoded rows land here first.\n  const planeData = planes === 2 ? Array.from({ length: planes }, () => new Uint8Array(width * height)) : []\n\n  for (let plane = 0; plane < planes; plane += 1) {\n    for (let strip = 0; strip < stripsPerPlane; strip += 1) {\n      const source = start + offsets[plane * stripsPerPlane + strip]\n      const stored = Math.max(0, Math.min(byteCounts[plane * stripsPerPlane + strip], bytes.length - source))\n      const firstRow = strip * rowsPerStrip\n      if (firstRow >= height) break\n      const rows = Math.min(rowsPerStrip, height - firstRow)\n      const expected = width * rows\n      let data = bytes.subarray(source, source + stored)\n      if (compression !== 1) {\n        // PackBits and Deflate need a decoder step this synchronous strip\n        // loop does not carry; browser-written clipboard TIFF is uncompressed.\n        return undefined\n      }\n      if (data === undefined || data.length < expected) return undefined\n      if (predictor === 2) {\n        const step = planes === 2 ? 1 : samples\n        for (let row = 0; row < rows; row += 1) {\n          const base = row * width\n          for (let index = step; index < width; index += 1) {\n            data[base + index] = (data[base + index] + data[base + index - step]) & 0xff\n          }\n        }\n      }\n      if (planes === 2) {\n        planeData[plane].set(data.subarray(0, expected), firstRow * width)\n        continue\n      }\n      for (let row = 0; row < rows; row += 1) {\n        for (let x = 0; x < width; x += 1) {\n          const target = ((firstRow + row) * width + x) * 4\n          const index = row * width + x\n          if (samples === 1) {\n            const value = photometric === 0 ? 255 - data[index] : data[index]\n            pixels[target] = value\n            pixels[target + 1] = value\n            pixels[target + 2] = value\n            pixels[target + 3] = 255\n            continue\n          }\n          for (let channel = 0; channel < 3; channel += 1) {\n            const value = data[index * samples + channel]\n            pixels[target + channel] = photometric === 0 ? 255 - value : value\n          }\n          pixels[target + 3] = samples === 4 ? data[index * samples + 3] : 255\n        }\n      }\n    }\n  }\n\n  if (planes === 2) {\n    for (let index = 0; index < width * height; index += 1) {\n      const target = index * 4\n      for (let channel = 0; channel < 3; channel += 1) pixels[target + channel] = planeData[channel][index]\n      pixels[target + 3] = samples === 4 ? planeData[3][index] : 255\n    }\n  }\n\n  const subIFDs = tags.has(330) ? values(tags.get(330)) : []\n  const next = subIFDs.length > 0 && subIFDs[0] !== 0 ? start + subIFDs[0] : 0\n  return { width, height, pixels, end: Math.max(end, next) }\n}\nself.onmessage = (event) => {\n  const image = tiffImages(new Uint8Array(event.data.bytes))\n    .find((candidate) => candidate.width >= 2 && candidate.height >= 2);\n  self.postMessage(image === undefined ? undefined : { width: image.width, height: image.height, pixels: image.pixels });\n};"
    /** Media-type checks for clipboard payloads the page can hand over. */

    /** PNG signature (the eight bytes every PNG starts with). */
    function isPNG(bytes) {
      return bytes.length > 8
        && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
    }

    /** GIF87a / GIF89a signature. */
    function isGIF(bytes) {
      return bytes.length > 6
        && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
    }

    /** JPEG start-of-image marker. */
    function isJPEG(bytes) {
      return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
    }

    /** Home of a classic TIFF document inside a payload: its byte order and IFD offset. */
    function tiffHeaderAt(bytes, offset) {
      const first = bytes[offset]
      const classic = bytes[offset + 2] === 42 || bytes[offset + 3] === 42
      if (classic && first === 0x49 && bytes[offset + 1] === 0x49) return { start: offset, little: true }
      if (classic && first === 0x4d && bytes[offset + 1] === 0x4d) return { start: offset, little: false }
      return undefined
    }

    /** Unsigned big-endian 32-bit integer. */
    function readU32(bytes, offset) {
      return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
    }
    /**
     * Classic TIFF decoding for clipboard payloads.
     *
     * macOS screenshot tools hand copied screenshots to the pasteboard as TIFF,
     * and one screenshot spanning several displays can be several TIFF documents
     * back to back, so this walks every document in the payload instead of
     * trusting the first one. Only the layouts those writers emit are decoded:
     * 8-bit gray, RGB, RGBA with or without an alpha plane, chunky or planar,
     * uncompressed strips, with or without a horizontal predictor.
     */



    /** Tile width accepted for a single decoded raster. */
    const MAX_SIDE = 4096

    /**
     * Every classic TIFF image inside a payload, in payload order.
     * @param bytes - the clipboard payload.
     * @returns the decodable images; decoding stops at the first layout it does not support.
     */
    function tiffImages(bytes) {
      const images = []
      let offset = 0
      for (;;) {
        if (offset + 8 > bytes.length) break
        const header = tiffHeaderAt(bytes, offset)
        if (header === undefined) break
        const image = tiffImage(bytes, header)
        if (image === undefined) break
        images.push(image)
        offset = image.end
      }
      return images
    }

    /**
     * Decode one classic TIFF document.
     * @param bytes - the clipboard payload.
     * @param header - the document's byte order and header offset.
     * @returns the RGBA raster and the offset just past the document, or undefined when the layout is unsupported.
     */
    function tiffImage(bytes, header) {
      const { start, little } = header
      const u16 = offset => (little ? bytes[offset] | (bytes[offset + 1] << 8) : (bytes[offset] << 8) | bytes[offset + 1])
      const u32 = offset => (little
        ? (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
        : readU32(bytes, offset))
      // A BigTIFF (version 43) or a document whose header points outside the
      // payload is not something this decoder can walk safely.
      if (u16(start + 2) !== 42) return undefined

      const tags = new Map()
      const ifd = start + u32(start + 4)
      if (ifd + 2 > bytes.length) return undefined
      const count = u16(ifd)
      if (ifd + 2 + count * 12 > bytes.length) return undefined
      for (let index = 0; index < count; index += 1) {
        const entry = ifd + 2 + index * 12
        tags.set(u16(entry), { type: u16(entry + 2), count: u32(entry + 4), field: entry + 8 })
      }

      const scalar = (tag) => {
        if (tag === undefined || tag.count !== 1) return undefined
        if (tag.type === 3) return u16(tag.field)
        if (tag.type === 4) return u32(tag.field)
        return undefined
      }
      const values = (tag) => {
        if (tag === undefined) return []
        const wide = tag.type === 4
        const size = wide ? 4 : 2
        const base = tag.count * size > 4 ? start + u32(tag.field) : tag.field
        const out = []
        for (let index = 0; index < tag.count; index += 1) out.push(wide ? u32(base + index * 4) : u16(base + index * 2))
        return out
      }

      const width = scalar(tags.get(256))
      const height = scalar(tags.get(257))
      if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) return undefined
      const bits = values(tags.get(258))
      const compression = scalar(tags.get(259)) ?? 1
      const photometric = scalar(tags.get(262)) ?? 2
      const samples = scalar(tags.get(277)) ?? 1
      const rowsPerStrip = scalar(tags.get(278)) ?? height
      const planar = scalar(tags.get(284)) ?? 1
      const predictor = scalar(tags.get(317)) ?? 1
      const offsets = values(tags.get(273))
      const byteCounts = values(tags.get(279))
      if (offsets.length === 0 || offsets.length !== byteCounts.length) return undefined
      if (bits.some(value => value !== 8)) return undefined
      if (compression !== 1 && compression !== 8 && compression !== 32946 && compression !== 32773) return undefined
      if (planar !== 1 && planar !== 2) return undefined
      if (predictor < 1 || predictor > 2) return undefined
      if (photometric === 2) {
        if (samples !== 3 && samples !== 4) return undefined
      } else if (photometric === 0 || photometric === 1) {
        if (samples !== 1) return undefined
      } else {
        return undefined
      }
      const planes = planar === 2 ? samples : 1
      if (offsets.length % planes !== 0) return undefined

      // The document ends where its metadata tables and strip data end; a
      // multi-display screenshot puts the next TIFF document right after it.
      let end = start + 8
      for (const tag of tags.values()) {
        const size = tag.type === 4 ? 4 : 2
        const base = tag.count * size > 4 ? start + u32(tag.field) : tag.field
        end = Math.max(end, base + (tag.count * size > 4 ? tag.count * size : 0))
      }
      for (let index = 0; index < offsets.length; index += 1) {
        end = Math.max(end, start + offsets[index] + byteCounts[index])
      }

      const pixels = new Uint8ClampedArray(width * height * 4)
      const stripsPerPlane = offsets.length / planes
      // Plane-major sample storage (planar 2) needs every plane's rows in place
      // before a pixel can be composed, so decoded rows land here first.
      const planeData = planes === 2 ? Array.from({ length: planes }, () => new Uint8Array(width * height)) : []

      for (let plane = 0; plane < planes; plane += 1) {
        for (let strip = 0; strip < stripsPerPlane; strip += 1) {
          const source = start + offsets[plane * stripsPerPlane + strip]
          const stored = Math.max(0, Math.min(byteCounts[plane * stripsPerPlane + strip], bytes.length - source))
          const firstRow = strip * rowsPerStrip
          if (firstRow >= height) break
          const rows = Math.min(rowsPerStrip, height - firstRow)
          const expected = width * rows
          let data = bytes.subarray(source, source + stored)
          if (compression !== 1) {
            // PackBits and Deflate need a decoder step this synchronous strip
            // loop does not carry; browser-written clipboard TIFF is uncompressed.
            return undefined
          }
          if (data === undefined || data.length < expected) return undefined
          if (predictor === 2) {
            const step = planes === 2 ? 1 : samples
            for (let row = 0; row < rows; row += 1) {
              const base = row * width
              for (let index = step; index < width; index += 1) {
                data[base + index] = (data[base + index] + data[base + index - step]) & 0xff
              }
            }
          }
          if (planes === 2) {
            planeData[plane].set(data.subarray(0, expected), firstRow * width)
            continue
          }
          for (let row = 0; row < rows; row += 1) {
            for (let x = 0; x < width; x += 1) {
              const target = ((firstRow + row) * width + x) * 4
              const index = row * width + x
              if (samples === 1) {
                const value = photometric === 0 ? 255 - data[index] : data[index]
                pixels[target] = value
                pixels[target + 1] = value
                pixels[target + 2] = value
                pixels[target + 3] = 255
                continue
              }
              for (let channel = 0; channel < 3; channel += 1) {
                const value = data[index * samples + channel]
                pixels[target + channel] = photometric === 0 ? 255 - value : value
              }
              pixels[target + 3] = samples === 4 ? data[index * samples + 3] : 255
            }
          }
        }
      }

      if (planes === 2) {
        for (let index = 0; index < width * height; index += 1) {
          const target = index * 4
          for (let channel = 0; channel < 3; channel += 1) pixels[target + channel] = planeData[channel][index]
          pixels[target + 3] = samples === 4 ? planeData[3][index] : 255
        }
      }

      const subIFDs = tags.has(330) ? values(tags.get(330)) : []
      const next = subIFDs.length > 0 && subIFDs[0] !== 0 ? start + subIFDs[0] : 0
      return { width, height, pixels, end: Math.max(end, next) }
    }
    /**
     * Minimal PNG encoder for the clipboard repair: arbitrary RGBA pixels become
     * a valid PNG without a compressor. Rasters land on the page's canvas as
     * ImageData, so the encoder is only the canvas fallback and stays dependency
     * free by emitting stored (uncompressed) Deflate blocks inside a zlib stream.
     */

    const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
    const CRC_TABLE = (() => {
      const table = new Uint32Array(256)
      for (let index = 0; index < 256; index += 1) {
        let value = index
        for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
        table[index] = value >>> 0
      }
      return table
    })()

    /**
     * Encode an RGBA raster as PNG bytes.
     * @param width - pixel width.
     * @param height - pixel height.
     * @param pixels - RGBA bytes, `width * height * 4` long.
     * @returns the PNG file bytes.
     */
    function encodePNG(width, height, pixels) {
      const stride = width * 4
      // Every scanline is prefixed with filter type 0 (None).
      const raw = new Uint8Array((stride + 1) * height)
      for (let row = 0; row < height; row += 1) {
        raw.set(pixels.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1)
      }
      const ihdr = new Uint8Array(13)
      const view = new DataView(ihdr.buffer)
      view.setUint32(0, width)
      view.setUint32(4, height)
      ihdr[8] = 8
      ihdr[9] = 6
      return concat([
        SIGNATURE,
        chunk('IHDR', ihdr),
        chunk('IDAT', zlibStored(raw)),
        chunk('IEND', new Uint8Array(0)),
      ])
    }

    function concat(parts) {
      const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
      let offset = 0
      for (const part of parts) {
        out.set(part, offset)
        offset += part.length
      }
      return out
    }

    function chunk(type, data) {
      const out = new Uint8Array(12 + data.length)
      const view = new DataView(out.buffer)
      view.setUint32(0, data.length)
      for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index)
      out.set(data, 8)
      view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
      return out
    }

    function crc32(bytes) {
      let crc = 0xffffffff
      for (let index = 0; index < bytes.length; index += 1) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
      return (crc ^ 0xffffffff) >>> 0
    }

    /** A zlib stream of stored Deflate blocks (adler32 trailer included). */
    function zlibStored(data) {
      const blocks = Math.max(1, Math.ceil(data.length / 65535))
      const out = new Uint8Array(2 + blocks * 5 + data.length + 4)
      out[0] = 0x78
      out[1] = 0x01
      let write = 2
      let read = 0
      for (let block = 0; block < blocks; block += 1) {
        const size = Math.min(65535, data.length - read)
        out[write] = block === blocks - 1 ? 1 : 0
        out[write + 1] = size & 0xff
        out[write + 2] = (size >>> 8) & 0xff
        out[write + 3] = ~size & 0xff
        out[write + 4] = (~size >>> 8) & 0xff
        write += 5
        out.set(data.subarray(read, read + size), write)
        write += size
        read += size
      }
      let low = 1
      let high = 0
      for (let index = 0; index < data.length; index += 1) {
        low = (low + data[index]) % 65521
        high = (high + low) % 65521
      }
      out[write] = (high >>> 8) & 0xff
      out[write + 1] = high & 0xff
      out[write + 2] = (low >>> 8) & 0xff
      out[write + 3] = low & 0xff
      return out
    }

    const PNG = 'image/png'
    /** The names a browser gives a pasted bitmap when the source declared none. */
    const GENERATED_NAME = /^image\.[a-z0-9]+$/
    /** Browsers report tiny placeholder bitmaps for some clipboard flavors. */
    const MIN_SIDE = 2

    /** How long a very large payload may keep the paste gesture waiting. */
    const WORKER_TIMEOUT_MS = 4000

    /** Localized notice keys this plugin raises besides the composer's own rejection copy. */
    const NOTICES = {
      unsupported: 'pasteImageCompat.unsupported',
      composerUnavailable: 'pasteImageCompat.composerUnavailable',
      failed: 'pasteImageCompat.failed',
    }

    function bytesOf(value) {
      return value instanceof Uint8Array ? value : new Uint8Array(value)
    }

    /** Media type of bytes this build handles itself, if any. */
    function displayableType(bytes) {
      if (isPNG(bytes)) return PNG
      if (isJPEG(bytes)) return 'image/jpeg'
      if (isGIF(bytes)) return 'image/gif'
      return undefined
    }

    /** Draw an RGBA raster on a canvas and read it back as PNG bytes. */
    function canvasToPNG(width, height, pixels) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob === null) reject(new Error('canvas.toBlob returned null'))
          else blob.arrayBuffer().then(buffer => resolve(bytesOf(buffer)), reject)
        }, PNG)
      })
    }

    /**
     * PNG bytes for a clipboard payload this build cannot handle as is.
     * @param bytes - the clipboard payload.
     * @returns PNG bytes, or undefined when the payload cannot be repaired.
     */
    async function convertToPNG(bytes) {
      const raster = tiffImages(bytes).find(image => image.width >= MIN_SIDE && image.height >= MIN_SIDE) ?? await repairInWorker({ bytes })
      if (raster === undefined) return undefined
      try {
        const encoded = await canvasToPNG(raster.width, raster.height, raster.pixels)
        if (isPNG(encoded)) return encoded
      } catch {
        // The stored-block encoder below is the fallback for a canvas that will
        // not hand back a PNG; a canvas refusal is no reason to drop the image.
      }
      return encodePNG(raster.width, raster.height, raster.pixels)
    }

    /**
     * Name for the file handed back to the composer, with the extension of the
     * type it actually carries: the Host names image uploads after that type.
     * @param file - the clipboard file.
     * @param mediaType - the displayable type the returned bytes carry.
     * @returns the file name.
     */
    function repairedName(file, mediaType) {
      const base = file.name === '' || GENERATED_NAME.test(file.name) ? 'pasted-image' : file.name.replace(/\.[^.]*$/, '')
      return `${base}.${mediaType.slice('image/'.length).replace('jpeg', 'jpg')}`
    }

    /**
     * The PNG the composer should receive in place of one clipboard file.
     * @param file - one clipboard file.
     * @returns the repaired file, or undefined when the reader keeps it.
     * @throws PasteImageUnsupported when the reader cannot use the payload either.
     */
    async function repairedFile(file) {
      const bytes = bytesOf(await file.arrayBuffer())
      const own = displayableType(bytes)
      // A file whose bytes already carry an accepted format is handed back as is;
      // the composer still gets it through the replay, with its type taken from
      // those bytes rather than from whatever the clipboard declared.
      if (own !== undefined) return new File([bytes], repairedName(file, own), { type: own })
      const converted = await convertToPNG(bytes)
      if (converted === undefined || !isPNG(converted)) throw new PasteImageUnsupported()
      return new File([converted], repairedName(file, PNG), { type: PNG })
    }

    /**
     * Run the repair off the main thread, so a large screenshot never blocks
     * typing and the paste gesture can wait for its result.
     * @param message - one clipboard file as plain data.
     * @returns the decoded raster, or undefined when the payload is not a usable TIFF.
     */
    async function repairInWorker(message) {
      if (WORKER_SOURCE === undefined) return undefined
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))
      const worker = new Worker(url)
      try {
        return await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(undefined), WORKER_TIMEOUT_MS)
          worker.onmessage = (event) => {
            clearTimeout(timer)
            resolve(event.data)
          }
          worker.onerror = () => {
            clearTimeout(timer)
            resolve(undefined)
          }
          worker.postMessage(message)
        })
      } finally {
        worker.terminate()
        URL.revokeObjectURL(url)
      }
    }

    /**
     * Whether a paste landed inside the message composer: its target is (or sits
     * inside) the composer card, the draft textarea, or an editable region. This
     * reads the live DOM at paste time, so it needs no slot marker and no
     * registered occupant.
     * @param event - the paste event.
     * @returns whether the target is the composer.
     */
    function inComposer(event) {
      const target = event.target
      if (target === null || target === undefined) return false
      const element = typeof target.closest === 'function' ? target : target.parentElement
      if (element === null || element === undefined || typeof element.closest !== 'function') return false
      return element.closest('[data-composer-card]') !== null
        || element.closest('textarea') !== null
        || element.closest('[contenteditable]') !== null
    }

    /** Symbol stamped on a replayed paste, so this plugin never claims its own event. */
    const REPLAYED = Symbol.for('dsh.paste-image-compat.replayed')

    /** Whether this paste is one this plugin dispatched. */
    function isReplay(event) {
      return event !== null && typeof event === 'object' && event[REPLAYED] === true
    }

    /** Clipboard files of one paste, in clipboard order. */
    function clipboardFiles(data) {
      const files = []
      for (const item of data.items) {
        if (item.kind !== 'file') continue
        const file = item.getAsFile()
        if (file !== null) files.push(file)
      }
      return files
    }

    /**
     * Whether this paste may contain a TIFF this build refuses: the format is
     * either declared as TIFF or not declared at all. A WebP is a format the
     * composer already takes, so it keeps the shipped path untouched.
     * @param files - the paste's clipboard files.
     * @returns whether the payload has to be inspected before the composer sees it.
     */
    function mayCarryTIFF(files) {
      return files.some(file => file.type === 'image/tiff' || file.type === '')
    }

    /**
     * Install the paste repair for one apply lifetime.
     * @param onNotice - reports one localized notice.
     * @returns the cleanup.
     */
    function installPasteRepair(onNotice) {
      const onPaste = (event) => {
        if (isReplay(event)) return
        const data = event.clipboardData
        if (data === null) {
          return
        }
        if (event.defaultPrevented) {
          // In the capture phase nothing has run yet, so this means an earlier
          // capture listener already claimed the gesture; respect it.
          return
        }
        const files = clipboardFiles(data)
        if (files.length === 0) {
          return
        }
        if (!inComposer(event)) {
          return
        }
        // Claim every image paste, not only the TIFF-shaped ones: the composer in
        // this build refuses payloads it should accept (a genuine PNG arrives as
        // image/png and is still reported as an unsupported format), so the bytes
        // decide here and a displayable image is handed back exactly as it came.
        const candidate = mayCarryTIFF(files) || files.some(file => file.type.startsWith('image/'))
        if (!candidate) {
          return
        }
        // Cancelling must happen synchronously in this capture phase: once the
        // event finishes dispatching, preventDefault has no effect. The repair
        // needs the bytes first, so the replacement is dispatched as a new paste.
        event.preventDefault()
        event.stopImmediatePropagation()
        // The composer's own paste handling sits on a child node this document
        // listener runs after, so claiming the gesture here cancels it before it
        // sees the payload. The repair needs the file bytes first, which no paste
        // handler can wait for, so the payload is repaired and the same gesture is
        // dispatched again with the repaired files; every shipped handler then
        // behaves as it would have for an ordinary PNG paste.
        void (async () => {
          const outcomes = []
          let repairedAny = false
          let failed = false
          for (const file of files) {
            try {
              const replacement = await repairedFile(file)
              if (replacement === undefined) outcomes.push(file)
              else {
                outcomes.push(replacement)
                repairedAny = true
              }
            } catch (error) {
              if (error instanceof PasteImageUnsupported) failed = true
              // Bytes the browser would not hand over stay with the shipped path.
              else outcomes.push(file)
            }
          }
          if (!repairedAny || failed) {
            // Nothing was replaced (or only part of the batch could be), so the
            // shipped handlers keep the original gesture and report it their way.
            return
          }
          let replay
          try {
            replay = new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: replayData(outcomes),
            })
            replay[REPLAYED] = true
            event.target.dispatchEvent(replay)
          } catch (error) {
            onNotice(`replay failed: ${error instanceof Error ? error.message : String(error)}`)
            return
          }
          // A dispatch nobody consumes (an engine refusing a synthetic clipboard
          // payload) leaves the draft empty, which is the one failure the user
          // would otherwise read as nothing happening.
          if (!replay.defaultPrevented) onNotice('composerUnavailable')
        })().catch(() => {
          onNotice('failed')
        })
      }
      // Capture phase: the composer subscribes its own paste handling on the
      // document and cancels the event while it works, so a bubble-phase listener
      // only ever sees the gesture already handled. Capturing the event first is
      // what lets this plugin claim a paste the composer would refuse; a gesture
      // it does not claim is left exactly as the composer expects.
      document.addEventListener('paste', onPaste, true)
      return () => document.removeEventListener('paste', onPaste, true)
    }

    /**
     * Clipboard contents carrying only repaired files, so the replayed paste
     * reaches the composer as an ordinary file paste with nothing to repair.
     * @param files - the repaired files.
     * @returns the DataTransfer to dispatch with.
     */
    function replayData(files) {
      const data = new DataTransfer()
      for (const file of files) data.items.add(file)
      return data
    }

    /**
     * The bundle's Client plugin.
     * @param ctx - the Client plugin context, with `slots` and `locale` injected.
     */
    function apply(ctx) {
      const locale = ctx.locale
      const slots = ctx.slots

      ctx.effect(() => [
        locale.register('pasteImageCompat', 'zh', {
          'pasteImageCompat.unsupported': '这张剪贴板图片的格式无法转换，请另存为 PNG 后再粘贴',
          'pasteImageCompat.composerUnavailable': '当前窗口收不到这张图片，请点击输入框后重新粘贴',
          'pasteImageCompat.failed': '这张剪贴板图片处理失败，请另存为 PNG 后再粘贴',
        }),
        locale.register('pasteImageCompat', 'en', {
          'pasteImageCompat.unsupported': 'This clipboard image could not be converted; save it as PNG and paste again',
          'pasteImageCompat.composerUnavailable': 'This window cannot take the image here; click the message box and paste again',
          'pasteImageCompat.failed': 'The clipboard image could not be processed; save it as PNG and paste again',
        }),
      ])
      const t = locale.bind('pasteImageCompat')

      // The paste repair is a document-level listener installed unconditionally.
      // It never depends on a slot occupant or a card marker: the target is read
      // from the live DOM at paste time, so the composer can move, remount, or
      // change markup and the listener keeps working.
      // `slots.notice` is not a service method on this build; a missing notice
      // path must not stop the repair. The localized text is logged instead, which
      // is enough to trace a failure during development.
      const report = (key) => {
        const text = NOTICES[key] === undefined ? key : t(NOTICES[key])
        if (typeof slots.notice === 'function') slots.notice(text)
        else console.warn('[paste-image-compat]', text)
      }
      const removeIntake = installPasteRepair(report)

      ctx.effect(() => () => removeIntake())
    }

    /** Hard dependencies the loader wires into `ctx` before `apply` runs. */
    const inject = ['slots', 'locale']
    return { apply, inject };
  },
});
