# dsh-paste-image-compat

English | [中文](README.zh.md)

Fix **“Only PNG, JPG, WebP, and GIF images are supported”** when pasting a screenshot into [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

A DSH plugin that repairs clipboard images the composer refuses. If you copy a screenshot from an app and paste it into the DSH message box, DSH may reject it with:

```
仅支持 PNG、JPG、WebP、GIF 格式的图片
Only PNG, JPG, WebP, and GIF images are supported
```

…even when the image is a perfectly valid PNG. Saving it to disk and dragging it in works around it, which is a strong hint that the problem is the **clipboard payload**, not the image.

This plugin fixes the paste path. It claims the paste before the composer sees it, asks the payload's own bytes what the image actually is, hands back a file whose type and name match those bytes, and lets the shipped composer handle the result as an ordinary image paste.

## The problem

DSH decides whether an image is acceptable from the media type the browser declares for the pasted `File` (`file.type`), and compares it against a fixed list. Several clipboard producers label an image in a way that list does not accept:

| Producer | What the clipboard delivers |
| --- | --- |
| macOS screenshot tools | `image/tiff` — the picture is TIFF, but nothing in the composer accepts TIFF |
| Some desktop apps | no media type at all (`""`) |
| 知音楼 / Yach desktop client | a genuine PNG, sometimes still reported as unsupported |

DSH's own attachment service, meanwhile, decides the format by reading the encoded bytes. The two disagree, and the paste is refused before it ever reaches the service.

Drag-and-drop and the file picker do not go through this path, which is why “save it as PNG and drag it in” always works.

## What it does

1. A `paste` gesture that carries files and lands inside a DSH composer is **claimed in the capture phase**, before the composer's own handler runs.
2. A file whose bytes are already PNG, JPEG, or GIF is passed through unchanged; only its name is aligned with the real type (`pasted-image.png`).
3. A TIFF payload is decoded and re-encoded as PNG — through the page canvas, with a dependency-free stored-block PNG encoder as the fallback.
4. The repaired files are dispatched as a fresh `paste` event, so the composer bar, the attachment rail, the upload, and the submission are all the **shipped** code paths.
5. Text-only pastes, non-image files, and pastes outside the composer are **never touched**.

A successful repair is completely silent. The plugin only speaks up when a payload genuinely cannot be converted.

## Install

1. Download this repository (or the release zip).
2. In DSH, open **Plugins → Add plugin** and select this folder.
3. **Quit DSH completely and reopen it** (`Cmd+Q` on macOS — closing the window is not enough; DSH loads plugin code at startup).

Verify: paste a screenshot into the message box. A thumbnail appears and no format error is shown.

### Via the DSH plugin market (Discover)

This repository also publishes a plugin-market index, so the plugin can be found and installed from DSH's **Discover** page instead of a local folder:

```
https://raw.githubusercontent.com/wuchengfeng/dsh-paste-image-compat/main/index.json
```

Add that URL as an index source (Discover → manage index sources, or a `plugin-market` row with `config.indexes` in the profile patch), then open Discover and install **Paste image compat**. The index is validated against DSH's `format 1` rules and each version pins an exact commit, so an install is reproducible.

### Updating an installed copy

The profile links this directory, but the browser keeps the module generation it loaded at page boot. After changing `client.js`, raise `version` in `package.json` and reinstall the bundle (Plugin Manager reports `already-installed` otherwise: remove the bundle, then install it again), then reload the page.

## Supported TIFF layouts

- 8-bit grayscale, RGB, RGBA, with or without a separate alpha plane
- chunky (one plane of interleaved samples) or planar (one plane per strip run)
- uncompressed strip data, with or without a horizontal predictor
- several TIFF documents back to back, as a screenshot spanning several displays is written; the first usable image is used

Deflate- and LZW-compressed strips, 16-bit samples, and BigTIFF are reported as unconvertible rather than uploaded wrongly; save such an image as PNG first. A screenshot of up to 4096 px per side is accepted.

## Behaviour notes

- Decoding falls back to a worker for payloads the main-thread decoder cannot read; a decode that takes longer than four seconds is treated as unconvertible rather than freezing the message box.
- The plugin takes the gesture for image pastes into the composer and leaves every other paste, drop, and file-picker interaction to the shipped code.
- Nothing outside the message box changes. There is no settings page and no persistent UI.
- Everything runs locally in the DSH browser process. No image ever leaves the machine.

## Repository layout

| Path | Purpose |
| --- | --- |
| `package.json` | Bundle manifest (`dsh.bundle.patch`, `dsh.client`) |
| `cordis.patch.yml` | Inserts the `paste-image-compat` loader row |
| `index.js` | Host half; the repair lives in the browser, so it registers nothing |
| `src/client.js` | Client source: paste repair, locale strings, composer hook |
| `build.js` | Wraps `src/client.js` into the shipped Client bundle format and inlines the decoder |
| `client.js` | Built browser half (generated; run `node build.js` after editing `src/` or `lib/`) |
| `lib/signature.js` | Clipboard signature matching |
| `lib/tiff.js` | TIFF decoding |
| `lib/png.js` | PNG encoder fallback |
| `locale/en.json`, `locale/zh.json` | Plugin Manager title and description |
| `icon.svg` | Plugin icon |

## Development

```sh
node build.js     # regenerate client.js from src/ and lib/
```

There is no build toolchain and no dependency to install: `client.js` is a single self-contained module in DSH's client bundle format.

## Related

If you have a DSH source checkout, the durable fix belongs upstream: the composer should decide an image's format from its bytes rather than from the declared media type. Until that ships everywhere, this plugin keeps the paste path usable.

Discussion threads in the DSH repository:

- [Plugin announcement](https://github.com/deepseek-ai/deepseek-harness/discussions/14467) — what it does and how to install it
- [The underlying bug](https://github.com/deepseek-ai/deepseek-harness/discussions/14468) — repro, root cause, and a suggested fix

## License

MIT
