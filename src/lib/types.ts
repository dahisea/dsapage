/** 一条待发送的图片附件（页面内使用，包含本地预览地址）。 */
export type Attachment = {
	id: string;
	file: File;
	name: string;
	url: string;
	size: number;
	width: number;
	height: number;
};

/** 后端随文字一起返回的图片（base64 或 URL），转成可直接展示的地址。 */
export type AssistantImage = {
	url: string;
	alt: string;
};

/** 服务端保存的附件元数据；data 仅用于当前页面临时展示 / 再次上传。 */
export type StoredAttachment = {
	name: string;
	mime_type: string;
	size?: number;
	url?: string;
	/** base64 内容（不带 data: 前缀）。 */
	data?: string;
};

export type ChatRole = 'user' | 'assistant';

export type ChatMessage = {
	id: string;
	role: ChatRole;
	text: string;
	at: number;
	attachments?: Attachment[];
	images?: AssistantImage[];
	/** 服务端消息的附件（云端历史 / 回答生成的附件）。 */
	files?: StoredAttachment[];
	/** DeepSeek 思考过程；只在后端开启 includeThinking 时有内容。 */
	thinking?: string;
	model?: string;
	/** 这条消息来自服务端历史，而不是当前页面刚发出的。 */
	cloud?: boolean;
	/** 云端消息所属对话，用于拼附件地址。 */
	conversationId?: string;
	streaming?: boolean;
	stopped?: boolean;
	error?: string;
	elapsed?: number;
	modes?: { deepthink: boolean; search: boolean };
};

/** localStorage 里只存纯文本，最多 20 条。 */
export type HistoryEntry = {
	id: string;
	at: number;
	prompt: string;
	answer: string;
	deepthink: boolean;
	search: boolean;
	stopped?: boolean;
	truncated?: boolean;
};
