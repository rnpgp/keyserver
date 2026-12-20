import type { Config, Env } from "../env";
import type { KeyserverStore } from "../store";

export interface RequestContext {
  request: Request;
  url: URL;
  origin: string;
  params: Record<string, string>;
  env: Env;
  config: Config;
  store: KeyserverStore;
}

export type RouteHandler = (ctx: RequestContext) => Promise<Response> | Response;
