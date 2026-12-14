export interface DshStoredModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: string[];
  [extra: string]: unknown;
}
export interface DshUserSetting {
  displayName?: string;
  api?: string;
  baseURL?: string;
  apiKeyEnv?: string;
  headers?: Record<string, string>;
  models?: DshStoredModel[];
  modelOverrides?: Record<string, Partial<DshStoredModel>>;
  defaultContextWindow?: number;
  defaultMaxTokens?: number;
  defaultInput?: string[];
}
export interface DshProviderSpec {
  provider: string;
  displayName: string;
  settingsNs: string;
  settingsPath: string[];
  declared?: boolean;
  error?: string;
  defaultBaseURL?: string;
  nativeAuth?: {
    env?: string[];
    oauth?: boolean;
  };
}
export interface DshBuiltinModel {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  inputModalities?: string[];
}
export interface DshSettingsForm {
  ns: string;
  revision: number;
  value?: DshUserSetting & { provider?: string; providers?: Record<string, DshUserSetting> };
}
export interface DshSettingsMutationOp {
  op: "set";
  path: string[];
  value: unknown;
}
export interface DshHttpRouteSpec {
  path: string;
  methods: Array<"GET" | "POST">;
  requestBody: "buffered";
  fetch: (request: Request) => Promise<Response>;
}
export interface DshContext {
  settings: {
    describe: () => DshSettingsForm[];
    mutate: (ns: string, operations: DshSettingsMutationOp[], revision: number) => Promise<void>;
  };
  llm: {
    listConfigurableProviders: () => DshProviderSpec[];
    discoverModels: (ns: string, options: { provider: string }) => Promise<DshBuiltinModel[]>;
  };
  connection: {
    fetch: {
      register: (route: DshHttpRouteSpec) => () => void;
    };
  };
  get: (service: "credentials") =>
    | {
        resolve: (ref: string) => Promise<{ value?: string } | undefined>;
      }
    | undefined;
  effect: (callback: () => (() => void) | void) => void;
}
