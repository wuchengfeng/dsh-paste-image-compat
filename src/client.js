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
const WORKER_SOURCE = __PASTE_REPAIR_WORKER__
__PASTE_REPAIR_LIBRARIES__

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
export function apply(ctx) {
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
export const inject = ['slots', 'locale']
