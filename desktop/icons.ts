// Status dots for the tray icon and the Windows taskbar, drawn into raw bitmaps: no image files
// per state and no image library. Electron's bitmaps are BGRA.
import { nativeImage, type NativeImage } from "electron";

function rgb(hex: string): [number, number, number] {
	const n = Number.parseInt(hex.replace("#", ""), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Paints a filled circle with a white ring into a BGRA buffer, anti-aliased at the edge. */
function circle(buf: Buffer, w: number, cx: number, cy: number, r: number, hex: string): void {
	const [R, G, B] = rgb(hex);
	const ring = Math.max(1, r * 0.22);
	for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
		for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
			if (x < 0 || y < 0 || x >= w || y * w * 4 >= buf.length) continue;
			const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
			const cover = Math.max(0, Math.min(1, r + 0.5 - d));
			if (!cover) continue;
			const inner = d < r - ring;
			const [cr, cg, cb] = inner ? [R, G, B] : [255, 255, 255];
			const i = (y * w + x) * 4;
			const a = cover;
			buf[i] = Math.round(cb * a + buf[i]! * (1 - a));
			buf[i + 1] = Math.round(cg * a + buf[i + 1]! * (1 - a));
			buf[i + 2] = Math.round(cr * a + buf[i + 2]! * (1 - a));
			buf[i + 3] = Math.round(255 * a + buf[i + 3]! * (1 - a));
		}
	}
}

/** The icon with a status dot in the bottom right corner. */
export function withDot(base: NativeImage, hex: string): NativeImage {
	const { width, height } = base.getSize();
	const buf = Buffer.from(base.toBitmap());
	const r = width * 0.24;
	circle(buf, width, width - r - 0.5, height - r - 0.5, r, hex);
	return nativeImage.createFromBitmap(buf, { width, height });
}

/** A lone dot, for the Windows taskbar overlay. */
export function dot(hex: string, size = 16): NativeImage {
	const buf = Buffer.alloc(size * size * 4);
	circle(buf, size, size / 2, size / 2, size / 2 - 0.5, hex);
	return nativeImage.createFromBitmap(buf, { width: size, height: size });
}
