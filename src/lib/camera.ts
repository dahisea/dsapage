import { canvasToBlob } from './image';
import { JPEG_MAX_EDGE, JPEG_QUALITY } from './constants';

export type CameraSupport = {
	/** 是否可以用 getUserMedia 做实时预览。 */
	live: boolean;
	/** 不可用时给用户看的可操作提示。 */
	reason: string;
};

/**
 * 判断当前环境能否实时预览摄像头。
 *
 * 注意：非 HTTPS（localhost 除外）时浏览器直接不提供 navigator.mediaDevices，
 * 此时不应该弹摄像头面板，而是立刻降级到 <input capture> 调起系统相机。
 */
export function getCameraSupport(): CameraSupport {
	if (typeof window === 'undefined' || typeof navigator === 'undefined') {
		return { live: false, reason: '当前环境不支持摄像头。' };
	}
	if (!window.isSecureContext) {
		return {
			live: false,
			reason: '当前页面不是 HTTPS，浏览器不开放实时摄像头；已改用系统相机。'
		};
	}
	if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
		return {
			live: false,
			reason: '当前浏览器不支持实时摄像头预览；已改用系统相机。'
		};
	}
	return { live: true, reason: '' };
}

export type CameraErrorInfo = {
	title: string;
	message: string;
	hint: string;
};

export function describeCameraError(err: unknown): CameraErrorInfo {
	const name = (err as { name?: string })?.name ?? '';
	switch (name) {
		case 'NotAllowedError':
		case 'PermissionDeniedError':
			return {
				title: '摄像头权限被拒绝',
				message: '浏览器或系统没有允许这个页面使用摄像头。',
				hint: '在地址栏 / 系统设置里允许摄像头，然后点「重试」；也可以直接用「系统相机」拍。'
			};
		case 'NotFoundError':
		case 'DevicesNotFoundError':
			return {
				title: '没有找到摄像头',
				message: '这台设备没有可用的摄像头，或摄像头没有被系统识别。',
				hint: '换一台设备，或点「系统相机」用手机自带的相机拍。'
			};
		case 'NotReadableError':
		case 'TrackStartError':
			return {
				title: '摄像头被占用',
				message: '摄像头正被其他应用使用，浏览器拿不到画面。',
				hint: '关掉正在用摄像头的 App（视频通话、相机等），再点「重试」。'
			};
		case 'OverconstrainedError':
		case 'ConstraintNotSatisfiedError':
			return {
				title: '摄像头不支持这个分辨率',
				message: '当前摄像头无法满足请求的取景参数。',
				hint: '点「重试」会自动放宽参数；仍不行就用「系统相机」。'
			};
		case 'SecurityError':
			return {
				title: '安全限制',
				message: '页面不是安全上下文，浏览器禁止访问摄像头。',
				hint: '请用 https:// 打开页面（EdgeOne 默认就是 HTTPS），或改用系统相机。'
			};
		case 'TimeoutError':
			return {
				title: '摄像头启动超时',
				message: '等待摄像头画面超时，可能是系统权限弹窗没有响应。',
				hint: '检查系统权限弹窗后重试，或改用系统相机。'
			};
		case 'AbortError':
			return {
				title: '摄像头启动被中断',
				message: '打开摄像头的过程中被中断了。',
				hint: '重试一次，或改用系统相机。'
			};
		default:
			return {
				title: '无法打开摄像头',
				message: err instanceof Error && err.message ? err.message : String(err || '未知错误'),
				hint: '重试一次；若仍失败，请用系统相机，或从相册选择图片。'
			};
	}
}

export function stopStream(stream: MediaStream | null | undefined): void {
	if (!stream) return;
	for (const track of stream.getTracks()) {
		try {
			track.stop();
		} catch {
			/* 某些 WebView 会抛错，忽略 */
		}
	}
}

/**
 * 从 <video> 当前画面抓一帧，长边 ≤1920，JPEG 0.92。
 * 前置摄像头会把画面水平翻转，让拍出来的照片和预览一致。
 */
export async function grabVideoFrame(
	video: HTMLVideoElement,
	options: { maxEdge?: number; quality?: number; mirror?: boolean } = {}
): Promise<Blob> {
	const width = video.videoWidth;
	const height = video.videoHeight;
	if (!width || !height) throw new Error('摄像头画面还没准备好，请稍等一秒再拍');

	const maxEdge = options.maxEdge ?? JPEG_MAX_EDGE;
	const quality = options.quality ?? JPEG_QUALITY;
	const scale = Math.min(1, maxEdge / Math.max(width, height));
	const outWidth = Math.max(1, Math.round(width * scale));
	const outHeight = Math.max(1, Math.round(height * scale));

	const canvas = document.createElement('canvas');
	canvas.width = outWidth;
	canvas.height = outHeight;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('当前浏览器无法处理摄像头画面');

	if (options.mirror) {
		ctx.translate(outWidth, 0);
		ctx.scale(-1, 1);
	}
	ctx.drawImage(video, 0, 0, outWidth, outHeight);

	return canvasToBlob(canvas, 'image/jpeg', quality);
}
