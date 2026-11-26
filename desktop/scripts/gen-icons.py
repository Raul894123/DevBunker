"""Generate crisp tactical PNG and multi-resolution ICO assets for DevBunker Desktop."""

from pathlib import Path
import struct
import zlib

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"


def encode_png(width: int, height: int, rgba: bytearray) -> bytes:
    """Encode an RGBA bytearray as a standard PNG file using zlib."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def encode_ico(frames: list[tuple[int, bytes]]) -> bytes:
    """Wrap PNG frames into a standard multi-size Windows ICO container."""
    count = len(frames)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    entries = bytearray()
    payload = bytearray()

    for size, png_bytes in frames:
        dim = 0 if size >= 256 else size
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png_bytes), offset))
        payload.extend(png_bytes)
        offset += len(png_bytes)

    return header + bytes(entries) + bytes(payload)


def set_px(buf: bytearray, size: int, x: int, y: int, rgba: tuple[int, int, int, int]) -> None:
    if 0 <= x < size and 0 <= y < size:
        idx = (y * size + x) * 4
        buf[idx] = rgba[0]
        buf[idx + 1] = rgba[1]
        buf[idx + 2] = rgba[2]
        buf[idx + 3] = rgba[3]


def fill_rect(buf: bytearray, size: int, x0: float, y0: float, x1: float, y1: float, rgba: tuple[int, int, int, int]) -> None:
    ix0 = max(0, int(round(x0 * size)))
    iy0 = max(0, int(round(y0 * size)))
    ix1 = min(size, int(round(x1 * size)))
    iy1 = min(size, int(round(y1 * size)))
    if ix1 <= ix0 and x1 > x0:
        ix1 = min(size, ix0 + 1)
    if iy1 <= iy0 and y1 > y0:
        iy1 = min(size, iy0 + 1)
    for py in range(iy0, iy1):
        for px in range(ix0, ix1):
            set_px(buf, size, px, py, rgba)


def fill_circle(buf: bytearray, size: int, cx: float, cy: float, r: float, rgba: tuple[int, int, int, int]) -> None:
    cpx = cx * size
    cpy = cy * size
    rad = r * size
    r2 = rad * rad
    for py in range(size):
        for px in range(size):
            dx = (px + 0.5) - cpx
            dy = (py + 0.5) - cpy
            if dx * dx + dy * dy <= r2:
                set_px(buf, size, px, py, rgba)


def render_icon(size: int, badge_color: tuple[int, int, int, int] | None) -> bytes:
    buf = bytearray(size * size * 4)

    bg = (9, 9, 11, 255)         # #09090b
    panel = (17, 17, 21, 255)    # #111115
    border = (50, 50, 60, 255)   # #32323c
    green = (34, 197, 94, 255)   # #22c55e
    bright = (237, 237, 240, 255)

    # Outer tactical plate with 1-unit dark margin and crisp border
    fill_rect(buf, size, 0.04, 0.04, 0.96, 0.96, border)
    fill_rect(buf, size, 0.09, 0.09, 0.91, 0.91, bg)
    fill_rect(buf, size, 0.14, 0.14, 0.86, 0.24, panel)

    # Left armor bracket '['
    fill_rect(buf, size, 0.20, 0.24, 0.28, 0.78, green)
    fill_rect(buf, size, 0.20, 0.24, 0.36, 0.32, green)
    fill_rect(buf, size, 0.20, 0.70, 0.36, 0.78, green)

    # Right armor bracket ']'
    fill_rect(buf, size, 0.72, 0.24, 0.80, 0.78, green)
    fill_rect(buf, size, 0.64, 0.24, 0.80, 0.32, green)
    fill_rect(buf, size, 0.64, 0.70, 0.80, 0.78, green)

    # Center '>' chevron + '_' cursor (command bunker symbol)
    fill_rect(buf, size, 0.38, 0.38, 0.48, 0.46, bright)
    fill_rect(buf, size, 0.44, 0.45, 0.54, 0.53, bright)
    fill_rect(buf, size, 0.38, 0.52, 0.48, 0.60, bright)
    fill_rect(buf, size, 0.52, 0.56, 0.64, 0.63, green)

    # Optional glowing status badge in bottom-right for Windows background tray
    if badge_color is not None:
        fill_circle(buf, size, 0.77, 0.77, 0.22, bg)
        fill_circle(buf, size, 0.77, 0.77, 0.16, badge_color)

    return encode_png(size, size, buf)


def main() -> None:
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    # App window & installer icon (512x512 required for macOS ICNS conversion)
    icon_512 = render_icon(512, None)
    (ASSETS_DIR / "icon.png").write_bytes(icon_512)

    app_frames = [(s, render_icon(s, None)) for s in (16, 32, 48, 256)]
    (ASSETS_DIR / "icon.ico").write_bytes(encode_ico(app_frames))

    # Active background tray icon (bright phosphor green indicator)
    green_badge = (34, 197, 94, 255)
    (ASSETS_DIR / "tray-active.png").write_bytes(render_icon(32, green_badge))
    tray_active_frames = [(s, render_icon(s, green_badge)) for s in (16, 32)]
    (ASSETS_DIR / "tray-active.ico").write_bytes(encode_ico(tray_active_frames))

    # Remote client tray icon (amber indicator)
    amber_badge = (234, 179, 8, 255)
    (ASSETS_DIR / "tray-remote.png").write_bytes(render_icon(32, amber_badge))
    tray_remote_frames = [(s, render_icon(s, amber_badge)) for s in (16, 32)]
    (ASSETS_DIR / "tray-remote.ico").write_bytes(encode_ico(tray_remote_frames))

    # macOS Menu Bar tray icons (18pt logical size + @2x Retina)
    (ASSETS_DIR / "tray-mac.png").write_bytes(render_icon(18, green_badge))
    (ASSETS_DIR / "tray-mac@2x.png").write_bytes(render_icon(36, green_badge))
    (ASSETS_DIR / "tray-mac-remote.png").write_bytes(render_icon(18, amber_badge))
    (ASSETS_DIR / "tray-mac-remote@2x.png").write_bytes(render_icon(36, amber_badge))

    print(f"Generated icons in {ASSETS_DIR}")


if __name__ == "__main__":
    main()
