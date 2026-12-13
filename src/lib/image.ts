import { JPEG_MAX_EDGE, JPEG_QUALITY } from './constants';
import type { Attachment } from './types';

/** 小于这个体积、且尺寸不大的图片保持原样，避免把截图压糊。 */
const KEEP_ORIGINAL_BYTES = 2.5 * 1024 * 1024;
const KEEP_ORIGINAL_EDGE = 2048;

const ALLOWED_ORIGINAL_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export class ImageError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ImageError';
	}
}

export function uid(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type DecodedImage = {
	source: CanvasImageSource;
	width: number;
	height: number;
	close: () => void;
};

async function decodeImage(blob: Blob): Promise<DecodedImage> {
	if (typeof createImageBitmap === 'function') {
		try {
			// imageOrientation: 'from-image' 让手机照片的 EXIF 方向正确。
			const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
			return {
				source: bitmap,
				width: bitmap.width,
				height: bitmap.height,
				close: () => bitmap.close()
			};
		} catch {
			// QQ / 旧版 WebView 可能不支持这个重载，退回到 <img>。
		}
	}

	const url = URL.createObjectURL(blob);
	try {
		const img = new Image();
		img.decoding = 'async';
		img.src = url;
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new ImageError('图片无法解码，请换一张试试'));
		});
		return {
			source: img,
			width: img.naturalWidth || img.width,
			height: img.naturalHeight || img.height,
			close: () => URL.revokeObjectURL(url)
		};
	} catch (err) {
		URL.revokeObjectURL(url);
		throw err instanceof ImageError ? err : new ImageError('图片无法解码，请换一张试试');
	}
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = JPEG_QUALITY): Promise<Blob> {
	return new Promise((resolve, reject) => {
		if (typeof canvas.toBlob !== 'function') {
			try {
				const dataUrl = canvas.toDataURL(type, quality);
				const base64 = dataUrl.split(',')[1] ?? '';
				const binary = atob(base64);
				const bytes = new Uint8Array(binary.length);
				for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
				resolve(new Blob([bytes], { type }));
			} catch (err) {
				reject(err instanceof Error ? err : new ImageError('图片编码失败'));
			}
			return;
		}
		canvas.toBlob(
			(blob) => {
				if (blob) resolve(blob);
				else reject(new ImageError('图片编码失败'));
			},
			type,
			quality
		);
	});
}

function renameToJpeg(name: string): string {
	const base = (name || 'image').replace(/\.[^./\\]+$/, '').slice(0, 60) || 'image';
	return `${base}.jpg`;
}

/**
 * 把用户选择的图片变成可以上传的 File。
 *
 * - 已经是 jpg/png/webp/gif，体积和尺寸都不大：原样保留（截图更清晰，GIF 还能动）；
 * - 其余情况（手机原图、HEIC、超过 2048px、超过 2.5MB）：按长边 1920 / JPEG 0.92 重编码。
 * - 摄像头拍到的图片会先经过 grabVideoFrame()，这里通常直接原样保留。
 */
export async function prepareImageFile(
	file: File,
	options: { forceJpeg?: boolean } = {}
): Promise<{ file: File; width: number; height: number; recompressed: boolean }> {
	const type = (file.type || '').toLowerCase();
	const isImageLike =
		type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name);
	if (!isImageLike) {
		throw new ImageError('只支持图片文件');
	}

	const decoded = await decodeImage(file);
	try {
		if (!decoded.width || !decoded.height) {
			throw new ImageError('图片尺寸异常，请换一张试试');
		}
		const maxEdge = Math.max(decoded.width, decoded.height);
		const keepOriginal =
			!options.forceJpeg &&
			ALLOWED_ORIGINAL_TYPES.has(type) &&
			file.size <= KEEP_ORIGINAL_BYTES &&
			maxEdge <= KEEP_ORIGINAL_EDGE;

		if (keepOriginal && maxEdge > 0) {
			return {
				file,
				width: decoded.width,
				height: decoded.height,
				recompressed: false
			};
		}

		const scale = Math.min(1, JPEG_MAX_EDGE / Math.max(decoded.width, decoded.height || 1));
		const width = Math.max(1, Math.round(decoded.width * scale));
		const height = Math.max(1, Math.round(decoded.height * scale));

		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new ImageError('当前浏览器无法处理图片');

		// JPEG 不支持透明：先铺白底，避免 PNG 透明区域变成黑块。
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, width, height);
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(decoded.source, 0, 0, width, height);

		const blob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
		const out = new File([blob], renameToJpeg(file.name), {
			type: 'image/jpeg',
			lastModified: Date.now()
		});
		return { file: out, width, height, recompressed: true };
	} finally {
		decoded.close();
	}
}

export async function createAttachment(file: File): Promise<Attachment> {
	const prepared = await prepareImageFile(file);
	const url = URL.createObjectURL(prepared.file);
	return {
		id: uid(),
		file: prepared.file,
		name: prepared.file.name,
		url,
		size: prepared.file.size,
		width: prepared.width,
		height: prepared.height
	};
}

export function revokeAttachment(attachment: Attachment): void {
	URL.revokeObjectURL(attachment.url);
}
