const SUPPORTED_PROTOCOLS = [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
];
function isApiProtocol(value) {
    return value !== undefined && SUPPORTED_PROTOCOLS.includes(value);
}
const DEFAULT_PROTOCOLS = {
    xiaomi: "openai-completions",
    openai: "openai-responses",
    anthropic: "anthropic-messages",
    google: "google-generative-ai",
    deepseek: "openai-completions",
};
const ENDPOINT_OVERRIDES = {
    opencode: {
        fallbackBaseURL: "https://opencode.ai",
        hostname: "opencode.ai",
        url: "https://opencode.ai/inference/v1/models",
        protocol: "openai-completions",
        requiresAuth: true,
    },
};
export function resolveModelsUrl(spec, userSetting) {
    const override = ENDPOINT_OVERRIDES[spec.provider];
    const baseURL = userSetting.baseURL ?? spec.defaultBaseURL ?? override?.fallbackBaseURL;
    if (!baseURL) {
        return { ok: false, reason: "请先填写此提供商的 API 地址" };
    }
    let url;
    try {
        url = new URL(baseURL);
    }
    catch {
        return { ok: false, reason: "API 地址无效" };
    }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
        return {
            ok: false,
            reason: "目录地址需要使用 HTTP 或 HTTPS, 且不能包含登录凭据。",
        };
    }
    if (override && url.hostname === override.hostname) {
        return {
            ok: true,
            url: override.url,
            protocol: override.protocol,
            requiresAuth: override.requiresAuth,
        };
    }
    const api = userSetting.api ?? DEFAULT_PROTOCOLS[spec.provider];
    if (!isApiProtocol(api)) {
        return { ok: false, reason: "不支持此 API 协议" };
    }
    url.hash = "";
    url.search = "";
    let path = url.pathname.replace(/\/+$/, "");
    if (api === "anthropic-messages" && !path.endsWith("/v1"))
        path += "/v1";
    if (api === "google-generative-ai" && !/\/v1(beta)?$/.test(path))
        path += "/v1beta";
    url.pathname = path + "/models";
    if (api === "anthropic-messages")
        url.searchParams.set("limit", "1000");
    if (api === "google-generative-ai")
        url.searchParams.set("pageSize", "1000");
    return { ok: true, url: url.href, protocol: api };
}
