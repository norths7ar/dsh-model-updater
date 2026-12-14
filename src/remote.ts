export type InputModality = "text" | "image";
export interface ModelValues {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: InputModality[];
}
export interface RemoteModel extends ModelValues {
  kind: "chat" | "unsupported";
  category?: "audio";
  unsupportedReason?: string;
  created?: unknown;
  shutdown_date?: unknown;
  release_date?: unknown;
  family?: string;
}
export interface RemoteCatalog {
  models: RemoteModel[];
  partial: boolean;
}
function toPositiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
function toNonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
export function normalizeInputModalities(value: unknown): InputModality[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const modalities: InputModality[] = [];
  if (value.includes("text")) {
    modalities.push("text");
  }
  if (value.some((v) => v === "image" || (typeof v === "string" && v.startsWith("image/")))) {
    modalities.push("image");
  }
  return modalities.length > 0 ? modalities : undefined;
}
export function normalizeModelValues(raw: {
  id: string;
  name?: unknown;
  contextWindow?: unknown;
  maxTokens?: unknown;
  input?: unknown;
}): ModelValues {
  const result: ModelValues = { id: raw.id };
  const name = toNonEmptyText(raw.name);
  if (name !== undefined) {
    result.name = name;
  }
  const contextWindow = toPositiveInt(raw.contextWindow);
  if (contextWindow !== undefined) {
    result.contextWindow = contextWindow;
  }
  const maxTokens = toPositiveInt(raw.maxTokens);
  if (maxTokens !== undefined) {
    result.maxTokens = maxTokens;
  }
  const input = normalizeInputModalities(raw.input);
  if (input !== undefined) {
    result.input = input;
  }
  return result;
}
const AUDIO_TYPES = new Set(["asr", "tts", "speech", "audio"]);
const CHAT_TYPES = new Set(["chat", "text", "language", "model"]);

const AUDIO_ID_PATTERNS = [
  /^gpt-live-transcribe(?:-|$)/i,
  /^(?:tts-|whisper-)/i,
  /^(?:gpt-\d[^/]*|gpt)-(?:audio|realtime|transcribe|tts)(?:-|$)/i,
  /^mimo-(?:v\d+(?:\.\d+)*-)?(?:asr|tts)(?:-|$)/i,
];

const NON_CHAT_ID_PATTERNS = [
  /^(?:chatgpt|gpt)-image(?:-|$)/i,
  /^gpt-live(?:-|$)/i,
  /^dall-e-/i,
  /^text-embedding-/i,
  /^(?:omni|text)-moderation-/i,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function parseRemoteCatalog(payload: unknown): RemoteModel[] {
  if (!isRecord(payload)) {
    throw new Error("目录响应不是对象。");
  }

  let entries: unknown[];
  if (Array.isArray(payload.data)) {
    entries = payload.data;
  } else if (Array.isArray(payload.models)) {
    entries = payload.models;
  } else if (isRecord(payload.models)) {
    entries = Object.entries(payload.models).map(([id, item]) =>
      isRecord(item) ? { ...item, id } : { id },
    );
  } else {
    throw new Error("目录响应没有 data 或 models 列表。");
  }

  const rows = new Map<string, RemoteModel>();

  for (const entry of entries) {
    if (!isRecord(entry)) {
      continue;
    }

    const modelId =
      toNonEmptyText(entry.id) ?? toNonEmptyText(entry.name)?.replace(/^models\//, "");
    if (!modelId || rows.has(modelId)) continue;

    const isAudio =
      (typeof entry.type === "string" && AUDIO_TYPES.has(entry.type)) ||
      AUDIO_ID_PATTERNS.some((pattern) => pattern.test(modelId));
    const isUnsupported =
      isAudio ||
      (typeof entry.type === "string" && !CHAT_TYPES.has(entry.type)) ||
      NON_CHAT_ID_PATTERNS.some((pattern) => pattern.test(modelId)) ||
      (Array.isArray(entry.supportedGenerationMethods) &&
        !entry.supportedGenerationMethods.includes("generateContent"));

    const limit = isRecord(entry.limit) ? entry.limit : undefined;
    const modalities = isRecord(entry.modalities) ? entry.modalities : undefined;

    const base = normalizeModelValues({
      id: modelId,
      name: entry.displayName ?? (entry.id ? entry.name : undefined),
      contextWindow:
        limit?.context ?? entry.contextWindow ?? entry.context_window ?? entry.inputTokenLimit,
      maxTokens:
        limit?.output ?? entry.maxTokens ?? entry.max_output_tokens ?? entry.outputTokenLimit,
      input: modalities?.input ?? entry.inputModalities ?? entry.input,
    });

    const row: RemoteModel = {
      ...base,
      kind: isUnsupported ? "unsupported" : "chat",
    };

    if (isAudio) row.category = "audio";
    if (isUnsupported) {
      row.unsupportedReason = /^gpt-live-(?!transcribe)/i.test(modelId)
        ? "此型号的调用接口尚未适配，暂不能加入聊天模型配置。"
        : "此型号不是对话模型，不能加入聊天模型配置。";
    }
    if (entry.created !== undefined) row.created = entry.created;
    if (entry.shutdown_date !== undefined) row.shutdown_date = entry.shutdown_date;
    if (entry.release_date !== undefined) row.release_date = entry.release_date;
    if (typeof entry.family === "string") row.family = entry.family;
    rows.set(modelId, row);
  }

  return [...rows.values()];
}

const MAX_CATALOG_BYTES = 8 * 1024 * 1024;

export async function fetchRemoteCatalog(
  endpoint: string,
  headers: Headers,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RemoteCatalog> {
  const response = await fetcher(endpoint, {
    method: "GET",
    headers,
    redirect: "error",
    signal,
  });

  if (!response.ok) {
    throw new Error(`模型目录返回 HTTP ${response.status}。`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("模型目录响应没有可读的 body。");
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.length;
        if (totalBytes > MAX_CATALOG_BYTES) {
          throw new Error("模型目录响应超过 8 MB。");
        }
        chunks.push(value);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  const text = Buffer.concat(chunks).toString("utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("模型目录没有返回有效 JSON。");
  }

  const models = parseRemoteCatalog(payload);
  const partial = isRecord(payload) && Boolean(payload.has_more || payload.nextPageToken);
  return { models, partial };
}
