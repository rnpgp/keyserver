import * as api from "./api/handlers";
import * as lookup from "./api/lookup";
import { AppError } from "./domain/errors";
import { loadConfig, type Env } from "./env";
import type { RequestContext, RouteHandler } from "./http/context";
import { errorResponse, htmlResponse, withSecurityHeaders } from "./http/response";
import { KeyserverStore } from "./store";
import * as web from "./web/handlers";
import { renderNotFoundPage, renderProblemPage } from "./web/pages";

export interface App {
  fetch(request: Request): Promise<Response>;
}

interface RouteDef {
  pattern: RegExp;
  methods: Partial<Record<string, RouteHandler>>;
  paramNames?: string[];
}

const ROUTES: RouteDef[] = [
  { pattern: /^\/api\/health$/, methods: { GET: api.handleHealth } },
  { pattern: /^\/api\/stats$/, methods: { GET: api.handleStats } },
  { pattern: /^\/api\/keys\/search$/, methods: { GET: api.handleSearchApi } },
  { pattern: /^\/api\/keys$/, methods: { POST: api.handleUploadApi } },
  {
    pattern: /^\/api\/keys\/([^/]+)$/,
    methods: { GET: api.handleKeyDetailApi, DELETE: api.handleDeleteApi },
    paramNames: ["fingerprint"],
  },
  { pattern: /^\/api\/verify$/, methods: { POST: api.handleVerifyApi } },
  { pattern: /^\/pks\/lookup$/, methods: { GET: lookup.handleHkpLookup } },
  { pattern: /^\/pks\/add$/, methods: { POST: lookup.handleHkpAdd } },
  {
    pattern: /^\/vks\/v1\/by-fingerprint\/([^/]+)$/,
    methods: { GET: (ctx) => lookup.handleVksLookup(ctx, "fingerprint", ctx.params.fingerprint ?? "") },
    paramNames: ["fingerprint"],
  },
  {
    pattern: /^\/vks\/v1\/by-keyid\/([^/]+)$/,
    methods: { GET: (ctx) => lookup.handleVksLookup(ctx, "keyid", ctx.params.keyid ?? "") },
    paramNames: ["keyid"],
  },
  {
    pattern: /^\/vks\/v1\/by-email\/([^/]+)$/,
    methods: { GET: (ctx) => lookup.handleVksLookup(ctx, "email", ctx.params.email ?? "") },
    paramNames: ["email"],
  },
  {
    pattern: /^\/keys\/([0-9A-Fa-f]+)\.(asc|gpg)$/,
    methods: { GET: api.handleDownload },
    paramNames: ["fingerprint", "format"],
  },
  {
    pattern: /^\/keys\/([^/]+)$/,
    methods: { GET: web.handleKeyPage },
    paramNames: ["fingerprint"],
  },
  {
    pattern: /^\/key\/([^/]+)$/,
    methods: { GET: web.handleKeyAlias },
    paramNames: ["fingerprint"],
  },
  { pattern: /^\/$/, methods: { GET: web.handleLandingPage } },
  { pattern: /^\/search$/, methods: { GET: web.handleSearchPage } },
  {
    pattern: /^\/publish$/,
    methods: { GET: web.handlePublishPage, POST: web.handlePublishSubmit },
  },
  {
    pattern: /^\/verify$/,
    methods: { GET: web.handleVerifyPage, POST: web.handleVerifyPage },
  },
  { pattern: /^\/docs$/, methods: { GET: web.handleDocsPage } },
  { pattern: /^\/robots\.txt$/, methods: { GET: web.handleRobots } },
  { pattern: /^\/sitemap\.xml$/, methods: { GET: web.handleSitemap } },
];

function allowedMethods(methods: RouteDef["methods"]): string[] {
  const allowed: string[] = [];
  for (const method of Object.keys(methods)) {
    allowed.push(method);
    if (method === "GET") allowed.push("HEAD");
  }
  return allowed;
}

async function dispatch(
  routes: RouteDef[],
  base: RequestContext,
  pathname: string,
  method: string,
): Promise<Response> {
  for (const route of routes) {
    const match = route.pattern.exec(pathname);
    if (!match) continue;
    const handler = route.methods[method];
    if (handler === undefined) {
      const allowed = allowedMethods(route.methods);
      const headers = { Allow: allowed.join(", ") };
      if (pathname.startsWith("/api/")) {
        return errorResponse(
          405,
          "method_not_allowed",
          `${method} is not supported for this path. Use ${allowed.join(", ")}.`,
          headers,
        );
      }
      return htmlResponse(
        renderProblemPage(base, {
          eyebrow: "405 · METHOD NOT ALLOWED",
          title: "That method is not supported here.",
          message: `Use ${allowed.join(", ")} for this address.`,
        }),
        405,
        headers,
      );
    }
    const params: Record<string, string> = {};
    const names = route.paramNames ?? [];
    for (let i = 0; i < names.length; i++) {
      params[names[i]!] = match[i + 1] ?? "";
    }
    return handler({ ...base, params });
  }
  if (pathname.startsWith("/api/")) {
    return errorResponse(404, "not_found", "No API endpoint matches that path.");
  }
  return htmlResponse(renderNotFoundPage(base), 404);
}

export function createApp(env: Env): App {
  const config = loadConfig(env);
  const store = new KeyserverStore(env.DB);

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();
      const effectiveMethod = method === "HEAD" ? "GET" : method;
      const base: RequestContext = {
        request,
        url,
        origin: config.publicOrigin ?? url.origin,
        params: {},
        env,
        config,
        store,
      };
      let response: Response;
      try {
        response = await dispatch(ROUTES, base, url.pathname, effectiveMethod);
      } catch (cause) {
        if (cause instanceof AppError) {
          if (url.pathname.startsWith("/api/")) {
            response = errorResponse(cause.status, cause.code, cause.message);
          } else {
            response = htmlResponse(
              renderProblemPage(base, {
                eyebrow: `${cause.status} · REQUEST REJECTED`,
                title: "That request could not be completed.",
                message: cause.message,
              }),
              cause.status,
            );
          }
        } else {
          console.error("Unhandled keyserver error:", cause);
          if (url.pathname.startsWith("/api/")) {
            response = errorResponse(500, "internal_error", "An unexpected error occurred.");
          } else {
            response = htmlResponse(
              renderProblemPage(base, {
                eyebrow: "500 · SERVER ERROR",
                title: "Something went wrong.",
                message: "The keyserver could not finish that request. Wait a moment and try again.",
              }),
              500,
            );
          }
        }
      }
      if (method === "HEAD") {
        response = new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }
      return withSecurityHeaders(response);
    },
  };
}
