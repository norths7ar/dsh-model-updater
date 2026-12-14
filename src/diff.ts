import type { DshStoredModel } from "./dsh.js";
import { normalizeModelValues, type ModelValues, type RemoteModel } from "./remote.js";

export const MODEL_FIELDS = ["name", "contextWindow", "maxTokens", "input"] as const;

export type ModelField = (typeof MODEL_FIELDS)[number];

export const REQUIRED_MODEL_FIELDS = ["contextWindow", "maxTokens", "input"] as const;

export type RequiredModelField = (typeof REQUIRED_MODEL_FIELDS)[number];
export type ModelRowStatus = "new" | "changed" | "unchanged" | "configured" | "missing";
export interface ModelDiffRow {
  id: string;
  status: ModelRowStatus;
  kind?: "chat" | "unsupported";
  category?: "audio";
  unsupportedReason?: string;
  blockedReason?: string;
  invalid?: boolean;
  orphanOverride?: boolean;
  current: ModelValues | null;
  remote: RemoteModel | null;
  proposed: ModelValues;
  changedFields: ModelField[];
  missingFields: RequiredModelField[];
}
export interface SelectedModelInput {
  id: string;
  name?: unknown;
  contextWindow?: unknown;
  maxTokens?: unknown;
  input?: unknown;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function compareCatalog(
  current: DshStoredModel[],
  remote: RemoteModel[],
  defaults: ModelValues[],
  canAddUnknown: boolean,
  { offline = false, mixed = false } = {},
): ModelDiffRow[] {
  const originals = new Map(current.map((m) => [m.id, normalizeModelValues(m)]));
  const inherited = new Map(defaults.map((m) => [m.id, normalizeModelValues(m)]));
  const rows: ModelDiffRow[] = [];
  for (const model of remote) {
    const previous = originals.get(model.id) ?? null;
    const proposed = {
      ...inherited.get(model.id),
      ...normalizeModelValues(model),
      ...previous,
    };
    const comparable = MODEL_FIELDS.some((key) => model[key] !== undefined);
    const changedFields = previous
      ? MODEL_FIELDS.filter(
          (key) => model[key] !== undefined && !sameValue(previous[key], model[key]),
        )
      : [];
    let status: ModelRowStatus;
    if (!previous) {
      status = "new";
    } else if (changedFields.length > 0) {
      status = "changed";
    } else if (comparable) {
      status = "unchanged";
    } else {
      status = "configured";
    }
    const missingFields = REQUIRED_MODEL_FIELDS.filter((key) => proposed[key] === undefined);
    let blockedReason: string | undefined;
    if (!previous && !inherited.has(model.id) && !canAddUnknown) {
      blockedReason = "内置目录尚未提供这个模型的协议信息，请先在 DSH 中配置对应协议的提供商。";
    }
    rows.push({
      id: model.id,
      status,
      kind: model.kind ?? "chat",
      category: model.category,
      unsupportedReason: model.unsupportedReason,
      blockedReason,
      current: previous,
      remote: model,
      proposed,
      changedFields,
      missingFields,
    });
  }
  const returned = new Set(remote.map((m) => m.id));
  for (const [id, previous] of originals) {
    if (!returned.has(id)) {
      rows.push({
        id,
        status: offline ? "configured" : "missing",
        current: previous,
        remote: null,
        proposed: { ...previous },
        changedFields: [],
        missingFields: [],
      });
    }
  }

  if (mixed) {
    for (const row of rows) if (row.current && !inherited.has(row.id)) row.invalid = true;
  }
  const order = new Map(current.map((model, index) => [model.id, index]));
  const natural = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  function parts(row: ModelDiffRow) {
    const base = row.id.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8}|\d{4})$/, "");
    return {
      base,
      snapshot: base !== row.id,
      family:
        row.remote?.family ?? base.match(/^[a-z]+(?:-[a-z]+)*(?=-?\d)/i)?.[0] ?? base.split("-")[0],
    };
  }
  return rows.sort((a: ModelDiffRow, b: ModelDiffRow) => {
    if (order.has(a.id) || order.has(b.id)) {
      return (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity);
    }
    const unsupported = Number(a.kind === "unsupported") - Number(b.kind === "unsupported");
    if (unsupported) return unsupported;
    const left = parts(a);
    const right = parts(b);
    const family = natural.compare(left.family, right.family);
    if (family) return family;
    const version = natural.compare(right.base, left.base);
    if (version) return version;
    if (left.snapshot !== right.snapshot) return Number(left.snapshot) - Number(right.snapshot);
    return natural.compare(b.id, a.id);
  });
}

export function mergeModels(
  originals: DshStoredModel[],
  rows: ModelDiffRow[],
  selected: SelectedModelInput[],
  remove: string[] = [],
): DshStoredModel[] {
  if (!Array.isArray(selected) || !Array.isArray(remove)) throw new Error("模型选择格式无效。");
  const allowed = new Map(rows.map((row) => [row.id, row]));
  const removed = new Set(remove);
  if (
    removed.size !== remove.length ||
    remove.some((id) => !originals.some((model) => model.id === id))
  )
    throw new Error("待移除模型与当前配置不一致，请重新获取。");
  const next = originals
    .filter((model) => !removed.has(model.id))
    .map((model) => structuredClone(model));
  const seen = new Set<string>();
  for (const selection of selected) {
    const row = allowed.get(selection?.id);
    if (!row || row.status === "missing" || seen.has(selection.id) || removed.has(selection.id))
      throw new Error("模型选择与当前预览不一致，请重新获取。");
    if (row.blockedReason) throw new Error(row.blockedReason);
    if (row.kind === "unsupported") throw new Error(row.unsupportedReason);
    seen.add(selection.id);
    const values = normalizeModelValues(selection);
    if (
      !row.current &&
      (!values.contextWindow || !values.maxTokens || !values.input?.includes("text"))
    )
      throw new Error(`请补齐 ${selection.id} 的上下文、输出上限和输入类型。`);
    const index = next.findIndex((model) => model.id === selection.id);
    if (index < 0) next.push({ ...values });
    else {
      const current = row.current;
      // Effective defaults shown in the UI are not needlessly turned into overrides.
      for (const field of MODEL_FIELDS) {
        if (values[field] !== undefined && !sameValue(values[field], current?.[field]))
          Object.assign(next[index], { [field]: values[field] });
      }
    }
  }
  return next;
}
