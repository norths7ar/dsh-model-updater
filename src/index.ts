import { randomUUID } from "node:crypto";
import type {
  DshContext,
  DshSettingsMutationOp,
  DshProviderSpec,
  DshSettingsForm,
  DshStoredModel,
  DshUserSetting,
} from "./dsh.js";
import type { ApiProtocol } from "./endpoints.js";
import { resolveModelsUrl } from "./endpoints.js";
import {
  fetchRemoteCatalog,
  normalizeModelValues,
  type ModelValues,
  type RemoteCatalog,
} from "./remote.js";
import { compareCatalog, mergeModels, type SelectedModelInput, type ModelDiffRow } from "./diff.js";

export const name = "model-catalog";
export const inject = ["llm", "settings", "connection"] as const;

const API_PREFIX = "/api/local-model-catalog";

class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string = "INVALID_REQUEST",
    readonly status: number = 400,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
interface ConfiguredTarget {
  spec: DshProviderSpec;
  userSetting: DshUserSetting;
  form: DshSettingsForm;
  settingsPath: string[];
}
interface Listing extends RemoteCatalog {
  endpoint: string;
}
interface PreviewSession extends PreviewResponse {
  originals: DshStoredModel[];
  convertOverrides: boolean;
  defaults: ModelValues[];
  listing?: Listing;
  ns: string;
  path: string[];
}
export type ProviderOption =
  | { id: string; name: string; supported: true; endpoint: string }
  | { id: string; name: string; supported: false; reason: string };
export interface PreviewResponse {
  token: string;
  provider: string;
  name: string;
  endpoint: string;
  offline: boolean;
  diagnostic?: string;
  fetchedAt: string;
  revision: number;
  rows: ModelDiffRow[];
  partial: boolean;
  canRestoreDefaults: boolean;
}

interface SaveRequest {
  token: string;
  models: SelectedModelInput[];
  remove?: string[];
  restoreDefaults?: boolean;
}
function isSaveRequest(body: unknown): body is SaveRequest {
  return (
    !!body &&
    typeof body === "object" &&
    "token" in body &&
    typeof body.token === "string" &&
    "models" in body &&
    Array.isArray(body.models) &&
    body.models.every(
      (m: unknown) => !!m && typeof m === "object" && "id" in m && typeof m.id === "string",
    ) &&
    (!("remove" in body) ||
      (Array.isArray(body.remove) && body.remove.every((id: unknown) => typeof id === "string"))) &&
    (!("restoreDefaults" in body) || typeof body.restoreDefaults === "boolean")
  );
}
class ModelUpdaterController {
  private readonly previewSessions = new Map<string, PreviewSession>();

  constructor(
    private readonly ctx: DshContext,
    private readonly fetcher: typeof fetch = fetch,
  ) {}
  private getConfiguredTargets(): ConfiguredTarget[] {
    const targets: ConfiguredTarget[] = [];
    const forms = this.ctx.settings.describe();

    for (const spec of this.ctx.llm.listConfigurableProviders()) {
      const form = forms.find((item) => item.ns === spec.settingsNs);
      const value = form?.value;
      if (!value || !Array.isArray(spec.settingsPath)) continue;
      // A standalone pi-ai row owns its settings namespace; account adapters also use [].
      const [section, key] = spec.settingsPath;
      const userSetting =
        spec.settingsPath.length === 0 && value.provider === spec.provider
          ? value
          : section === "providers" && key === spec.provider && spec.settingsPath.length === 2
            ? value.providers?.[key]
            : undefined;
      if (!form || !userSetting) {
        continue;
      }
      targets.push({
        spec,
        userSetting,
        form,
        settingsPath: spec.settingsPath,
      });
    }

    return targets;
  }
  providers(): { providers: ProviderOption[] } {
    const providers: ProviderOption[] = [];
    for (const { spec, userSetting } of this.getConfiguredTargets()) {
      const name = userSetting.displayName ?? spec.displayName;
      const result = resolveModelsUrl(spec, userSetting);
      if (result.ok) {
        providers.push({
          id: spec.provider,
          name,
          supported: true,
          endpoint: result.url,
        });
      } else {
        providers.push({
          id: spec.provider,
          name: name,
          supported: false,
          reason: result.reason,
        });
      }
    }
    return { providers };
  }

  private findTargetOrThrow(providerId: string): ConfiguredTarget {
    const target = this.getConfiguredTargets().find((t) => t.spec.provider === providerId);
    if (!target) {
      throw new ApiError(`未找到提供商 ${providerId} 的配置`, "PROVIDER_UNAVAILABLE", 404);
    }
    return target;
  }

  private async buildRequestHeaders(
    spec: DshProviderSpec,
    userSetting: DshUserSetting,
    protocol: ApiProtocol,
    requiresAuth: boolean,
  ): Promise<Headers> {
    const headers = new Headers({
      Accept: "application/json",
    });
    for (const [key, value] of Object.entries(userSetting.headers ?? {})) {
      headers.set(key, value);
    }
    const credentialNames = userSetting.apiKeyEnv
      ? [userSetting.apiKeyEnv]
      : (spec.nativeAuth?.env ?? []).filter((envName) => envName.endsWith("API_KEY"));

    let apiKey: string | undefined;
    for (const envName of credentialNames) {
      const resolved = await this.ctx.get("credentials")?.resolve(envName);
      if (resolved?.value) {
        apiKey = resolved.value;
        break;
      }
    }

    if (!apiKey && userSetting.apiKeyEnv) {
      throw new ApiError(
        "未找到此提供商已配置的 API Key，请先在 DSH 模型设置中检查凭据。",
        "CREDENTIAL_UNAVAILABLE",
        400,
      );
    }

    if (
      !apiKey &&
      spec.nativeAuth?.oauth &&
      !headers.has("authorization") &&
      !headers.has("x-api-key")
    ) {
      throw new ApiError(
        "此提供商使用订阅授权；暂不读取或刷新 OAuth 凭据。",
        "OAUTH_UNSUPPORTED",
        400,
      );
    }

    if (protocol === "anthropic-messages") {
      headers.set("anthropic-version", "2023-06-01");
      if (apiKey) headers.set("x-api-key", apiKey);
    } else if (protocol === "google-generative-ai") {
      if (apiKey) headers.set("x-goog-api-key", apiKey);
    } else if (apiKey) headers.set("authorization", `Bearer ${apiKey}`);
    if (requiresAuth && !headers.get("authorization"))
      throw new ApiError(
        "此提供商需要授权访问，请在 DSH 设置页里先添加 API Key。",
        "CREDENTIAL_UNAVAILABLE",
        400,
      );

    return headers;
  }

  private async fetchListing({ spec, userSetting }: ConfiguredTarget): Promise<Listing> {
    const resolved = resolveModelsUrl(spec, userSetting);
    if (!resolved.ok) {
      throw new ApiError(
        `提供商 ${spec.provider} 不支持模型目录：${resolved.reason}`,
        "UNSUPPORTED_PROVIDER",
        400,
      );
    }
    const headers = await this.buildRequestHeaders(
      spec,
      userSetting,
      resolved.protocol,
      resolved.requiresAuth ?? false,
    );

    let fetched;

    try {
      fetched = await fetchRemoteCatalog(
        resolved.url,
        headers,
        this.fetcher,
        AbortSignal.timeout(20_000),
      );
    } catch (error) {
      throw new ApiError(
        error instanceof Error && /^(模型目录|目录响应)/.test(error.message)
          ? error.message
          : "无法获取模型目录，请检查提供商地址和网络连接。",
        "CATALOG_FAILED",
        502,
      );
    }
    return { ...fetched, endpoint: resolved.url };
  }

  async preview({
    provider,
    offline = false,
  }: {
    provider: string;
    offline?: boolean;
  }): Promise<PreviewResponse> {
    const target = this.findTargetOrThrow(provider);
    const { spec, settingsPath } = target;
    const listing = offline ? undefined : await this.fetchListing(target);
    let defaults: ModelValues[] = [];
    if (!spec.declared) {
      // Provider-only discovery reads the installed pi-ai catalog. Never pass a baseURL here.
      const ns = settingsPath.length === 0 ? "llm-pi-ai" : spec.settingsNs;
      const builtin = await this.ctx.llm.discoverModels(ns, { provider });
      defaults = builtin.map((model) =>
        normalizeModelValues({ ...model, input: model.inputModalities }),
      );
    }
    return this.prepareReview(target, defaults, listing, new Date().toISOString());
  }

  private prepareReview(
    target: ConfiguredTarget,
    defaults: ModelValues[],
    listing: Listing | undefined,
    fetchedAt: string,
  ): PreviewResponse {
    const { spec, userSetting, form, settingsPath } = target;
    const offline = !listing;
    const inherited = !userSetting.models?.length;
    const overrides = userSetting.modelOverrides ?? {};
    const catalog = new Map(defaults.map((model) => [model.id, model]));
    const orphanIds = inherited ? Object.keys(overrides).filter((id) => !catalog.has(id)) : [];
    if (orphanIds.length && (!offline || !catalog.size)) {
      throw new ApiError(
        catalog.size
          ? "存在内置目录已移除的模型参数覆盖，请先使用离线检查清理。"
          : "没有可核对的内置目录，请在 DSH 中检查模型参数覆盖。",
        "UNKNOWN_OVERRIDE",
      );
    }
    const originals: DshStoredModel[] = inherited
      ? defaults.map((item) => ({ ...item, ...structuredClone(overrides[item.id] ?? {}) }))
      : structuredClone(userSetting.models ?? []);
    const current = originals.map((item) => ({
      contextWindow: userSetting.defaultContextWindow,
      maxTokens: userSetting.defaultMaxTokens,
      input: userSetting.defaultInput,
      ...catalog.get(item.id),
      ...item,
    }));
    const canAddUnknown =
      Boolean(userSetting.api) ||
      ["xiaomi", "openai", "anthropic", "google", "deepseek"].includes(spec.provider);
    // The discovery API omits wire protocols. Require positive evidence of a mixed route
    // before proposing removal; an absent catalog entry alone is valid on single-API routes.
    const mixed =
      !userSetting.api &&
      !spec.declared &&
      catalog.size > 0 &&
      (spec.provider === "opencode" ||
        spec.provider === "opencode-go" ||
        spec.error?.includes("models use more than one API protocol") === true);
    const rows = compareCatalog(current, listing?.models ?? [], defaults, canAddUnknown, {
      offline,
      mixed,
    });
    for (const id of orphanIds) {
      const model = normalizeModelValues({ ...overrides[id], id });
      rows.push({
        id,
        status: "configured",
        current: model,
        proposed: model,
        remote: null,
        changedFields: [],
        missingFields: [],
        invalid: true,
        orphanOverride: true,
      });
    }
    const preview: PreviewResponse = {
      token: randomUUID(),
      provider: spec.provider,
      name: userSetting.displayName ?? spec.displayName,
      endpoint: listing?.endpoint ?? "",
      offline,
      diagnostic: spec.error,
      fetchedAt,
      revision: form.revision,
      rows,
      partial: listing?.partial ?? false,
      canRestoreDefaults: defaults.length > 0,
    };
    for (const [key, session] of this.previewSessions) {
      if (session.provider === spec.provider) this.previewSessions.delete(key);
    }
    this.previewSessions.set(preview.token, {
      ...preview,
      originals,
      convertOverrides: inherited && Object.keys(overrides).length > 0,
      defaults,
      listing,
      ns: spec.settingsNs,
      path: settingsPath,
    });
    return preview;
  }

  async apply({ token, models, remove = [], restoreDefaults = false }: SaveRequest) {
    const review = this.previewSessions.get(token);
    if (!review) throw new ApiError("预览已失效，请重新获取模型目录。", "REVIEW_EXPIRED", 409);
    const target = this.findTargetOrThrow(review.provider);
    const { form, spec, settingsPath } = target;
    if (
      form.revision !== review.revision ||
      spec.settingsNs !== review.ns ||
      JSON.stringify(settingsPath) !== JSON.stringify(review.path)
    )
      throw new ApiError("模型配置已变化，请重新获取后确认。", "CONFIG_CONFLICT", 409);
    const invalid = new Set(review.rows.filter((row) => row.invalid).map((row) => row.id));
    const removed = new Set(remove);
    if (
      review.offline &&
      (models.length || !remove.length || remove.some((id) => !invalid.has(id)))
    ) {
      throw new ApiError("离线检查只允许移除已确认失效的配置。");
    }
    if ([...invalid].some((id) => !removed.has(id))) {
      throw new ApiError("仍有失效配置，请取消勾选后再保存。", "INVALID_MODELS");
    }
    const operations: DshSettingsMutationOp[] = [];
    if (review.offline && review.convertOverrides) {
      // Preserve catalog inheritance instead of materializing every built-in model.
      const overrides = target.userSetting.modelOverrides ?? {};
      operations.push({
        op: "set",
        path: [...review.path, "modelOverrides"],
        value: Object.fromEntries(Object.entries(overrides).filter(([id]) => !removed.has(id))),
      });
    } else {
      let next;
      try {
        next = mergeModels(review.originals, review.rows, models, remove);
      } catch (error) {
        throw new ApiError(error instanceof Error ? error.message : "模型选择格式无效。");
      }
      if (next.length === 0) {
        if (!restoreDefaults)
          throw new ApiError("请确认恢复内置模型。", "RESTORE_CONFIRMATION_REQUIRED");
        if (!review.defaults.length)
          throw new ApiError("此提供商没有内置模型可恢复，请保留至少一个模型。");
      } else if (restoreDefaults) throw new ApiError("恢复内置模型时不能保留自定义模型选择。");
      operations.push({ op: "set", path: [...review.path, "models"], value: next });
      if (review.convertOverrides || restoreDefaults)
        operations.push({ op: "set", path: [...review.path, "modelOverrides"], value: {} });
    }
    try {
      await this.ctx.settings.mutate(review.ns, operations, review.revision);
    } catch {
      throw new ApiError(
        "保存未完成，配置可能已变化或模型参数不被 DSH 接受，请重新检查。",
        "SAVE_FAILED",
        409,
      );
    }
    this.previewSessions.delete(token);
    const preview = this.prepareReview(
      this.findTargetOrThrow(review.provider),
      review.defaults,
      review.listing,
      review.fetchedAt,
    );
    return { saved: models.length, removed: removed.size, preview };
  }
  dispose(): void {
    this.previewSessions.clear();
  }
}

export function createController(ctx: DshContext, fetcher: typeof fetch = fetch) {
  return new ModelUpdaterController(ctx, fetcher);
}
export function apply(ctx: DshContext): void {
  const controller = createController(ctx);

  function registerRoute(
    subPath: string,
    method: "GET" | "POST",
    handler: (request: Request) => Promise<unknown> | unknown,
  ): void {
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path: `${API_PREFIX}/${subPath}`,
        methods: [method],
        requestBody: "buffered",
        async fetch(request) {
          try {
            return Response.json(await handler(request));
          } catch (error) {
            if (error instanceof ApiError) {
              return Response.json(
                { error: error.message, code: error.code },
                { status: error.status },
              );
            }
            return Response.json(
              {
                error: "请求未完成，请重新获取模型目录。",
                code: "REQUEST_FAILED",
              },
              { status: 500 },
            );
          }
        },
      }),
    );
  }

  registerRoute("providers", "GET", () => controller.providers());
  registerRoute("preview", "POST", async (request) => {
    const body: unknown = await request.json();
    if (
      !body ||
      typeof body !== "object" ||
      !("provider" in body) ||
      typeof body.provider !== "string" ||
      !body.provider
    ) {
      throw new ApiError("请提供有效的提供商 ID。");
    }
    if ("offline" in body && typeof body.offline !== "boolean")
      throw new ApiError("检查模式无效。");
    return controller.preview({
      provider: body.provider,
      offline: "offline" in body && body.offline === true,
    });
  });

  registerRoute("apply", "POST", async (request) => {
    const body: unknown = await request.json();
    if (!isSaveRequest(body)) throw new ApiError("模型选择格式无效。");
    return controller.apply(body);
  });
  ctx.effect(() => () => controller.dispose());
}
