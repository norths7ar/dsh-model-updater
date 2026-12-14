type CatalogReact = typeof import("react");
type CatalogNode = import("react").ReactNode;
type CatalogField = "name" | "contextWindow" | "maxTokens" | "input";
type CatalogNumericField = "contextWindow" | "maxTokens";
type CatalogInputKind = "text" | "image";
interface CatalogModel {
  id?: string;
  name?: string;
  contextWindow?: number | "";
  maxTokens?: number | "";
  input?: CatalogInputKind[];
}
interface CatalogRow {
  id: string;
  kind?: "chat" | "unsupported";
  status: string;
  blockedReason?: string;
  invalid?: boolean;
  orphanOverride?: boolean;
  current: CatalogModel | null;
  proposed: CatalogModel;
  remote: (CatalogModel & { shutdown_date?: string }) | null;
}
interface CatalogProvider {
  id: string;
  name: string;
  supported: boolean;
  reason?: string;
}
interface CatalogPreview {
  rows: CatalogRow[];
  token: string;
  endpoint: string;
  partial?: boolean;
  offline?: boolean;
  diagnostic?: string;
  canRestoreDefaults: boolean;
}
interface CatalogChanges {
  add: CatalogRow[];
  modify: CatalogRow[];
  remove: CatalogRow[];
}
interface CatalogState {
  providers: CatalogProvider[];
  provider: string;
  loaded: boolean;
  busy: "providers" | "fetch" | "offline" | "save" | null;
  preview: CatalogPreview | null;
  drafts: Map<string, CatalogModel | undefined>;
  selected: Set<string>;
  initialSelected: Set<string>;
  search: string;
  filter: string;
  expanded: string | null;
  error: string;
  notice: string;
  pending: (() => void | Promise<void>) | null;
  confirmation: (CatalogChanges & { restoreDefaults: boolean }) | null;
}
type CatalogTranslate = (key: string, values?: Record<string, string | number>) => string;
interface CatalogLocale {
  version: number;
  subscribe(listener: () => void): () => void;
  register(entry: string, dictionaries: Record<string, Record<string, string>>): () => void;
  bind(entry: string): CatalogTranslate;
}
type CatalogButtonAttributes = import("react").ButtonHTMLAttributes<HTMLButtonElement>;
interface CatalogButtonProps extends CatalogButtonAttributes {
  variant?: "ghost" | "primary" | "outline";
  size?: "sm";
  icon?: CatalogNode;
}
interface CatalogPrimitives {
  Button: import("react").ComponentType<CatalogButtonProps>;
  Input: import("react").ComponentType<import("react").InputHTMLAttributes<HTMLInputElement>>;
  Checkbox: import("react").ComponentType<{
    checked: boolean;
    disabled?: boolean;
    label: string;
    "aria-label"?: string;
    onChange(checked: boolean): void;
  }>;
  Modal: import("react").ComponentType<{
    open: boolean;
    title: string;
    closeLabel: string;
    className: string;
    onClose(): void;
    footer: CatalogNode;
    children?: CatalogNode;
  }>;
  IconRefreshOutlineRegular: import("react").ComponentType<{
    size: number;
    "aria-hidden": boolean;
  }>;
  IconDataOutlineRegular: import("react").ComponentType<{ size: number; "aria-hidden": boolean }>;
}
interface CatalogContext {
  locale: CatalogLocale;
  effect(effect: () => () => void, label: string): void;
  slots: {
    inject(name: string, register: () => unknown): void;
    register<P extends object>(
      options: {
        name: string;
        key?: string;
        id?: string;
        order?: number;
        label?: () => string;
        locale?: string;
        inject?: () => P;
      },
      component: import("react").ComponentType<P>,
    ): unknown;
  };
}
interface CatalogRequire {
  (name: "react"): CatalogReact;
  (name: "@deepseek-ai/dsh-client-ui-primitives"): CatalogPrimitives;
}
interface Window {
  __ModuleLoader__: {
    load(module: {
      id: string;
      factory(require: CatalogRequire): {
        apply(ctx: CatalogContext): void;
        inject: string[];
      };
    }): void;
  };
}
declare const __DSH_TRANSPORT__: { fetch: typeof fetch } | undefined;
