import { AppError } from "../domain/errors";
import { normalizeFingerprint } from "../domain/search";
import { nowSeconds } from "../domain/time";
import type { RequestContext } from "../http/context";
import { readBodyBytes, requestMediaType } from "../http/request";
import { htmlResponse, textResponse, TEXT_CONTENT_TYPE, XML_CONTENT_TYPE } from "../http/response";
import { maxArmoredKeyBytes, toArrayBuffer } from "../opengp";
import { getKeyDetail, processUpload, searchKeys, verifyToken } from "../service";
import { renderRobotsTxt, renderSitemapXml } from "./crawlers";
import {
  renderDocsPage,
  renderKeyPage,
  renderLandingPage,
  renderNotFoundPage,
  renderPublishPage,
  renderSearchPage,
  renderVerifyConfirmPage,
  renderVerifyPage,
} from "./pages";

const FORM_BODY_ALLOWANCE = 128 * 1024;

export async function handleLandingPage(ctx: RequestContext): Promise<Response> {
  const stats = await ctx.store.stats();
  return htmlResponse(renderLandingPage(ctx, stats));
}

export async function handleSearchPage(ctx: RequestContext): Promise<Response> {
  const raw = ctx.url.searchParams.get("q");
  if (raw === null || raw.trim() === "") {
    return htmlResponse(renderSearchPage(ctx, { rawQuery: raw ?? "" }));
  }
  try {
    const results = await searchKeys(ctx.store, raw);
    return htmlResponse(renderSearchPage(ctx, { rawQuery: raw, results }));
  } catch (cause) {
    if (cause instanceof AppError) {
      return htmlResponse(
        renderSearchPage(ctx, { rawQuery: raw, error: { code: cause.code, message: cause.message } }),
        cause.status,
      );
    }
    throw cause;
  }
}

export async function handleKeyPage(ctx: RequestContext): Promise<Response> {
  const detail = await getKeyDetail(ctx.store, ctx.params.fingerprint ?? "");
  if (!detail) {
    return htmlResponse(renderNotFoundPage(ctx), 404);
  }
  return htmlResponse(renderKeyPage(ctx, detail.view, detail.key.uploaded_at, detail.key.updated_at));
}

export function handleKeyAlias(ctx: RequestContext): Response {
  const fingerprint = normalizeFingerprint(ctx.params.fingerprint ?? "");
  if (fingerprint === null) {
    return htmlResponse(renderNotFoundPage(ctx), 404);
  }
  return new Response(null, {
    status: 301,
    headers: { Location: `/keys/${fingerprint}` },
  });
}

export function handlePublishPage(ctx: RequestContext): Response {
  return htmlResponse(renderPublishPage(ctx));
}

export async function handlePublishSubmit(ctx: RequestContext): Promise<Response> {
  const media = requestMediaType(ctx.request);
  if (media !== "multipart/form-data" && media !== "application/x-www-form-urlencoded") {
    return htmlResponse(
      renderPublishPage(ctx, {
        error: { message: "Send the form as multipart/form-data or application/x-www-form-urlencoded." },
      }),
      415,
    );
  }
  const limit = maxArmoredKeyBytes(ctx.config.maxKeyBytes) + FORM_BODY_ALLOWANCE;
  let bytes: Uint8Array;
  try {
    bytes = await readBodyBytes(ctx.request, limit, "key_too_large");
  } catch (cause) {
    if (cause instanceof AppError) {
      return htmlResponse(renderPublishPage(ctx, { error: { message: cause.message } }), cause.status);
    }
    throw cause;
  }

  let input: string | Uint8Array | null = null;
  let submittedText: string | undefined;

  if (media === "multipart/form-data") {
    let form: FormData;
    try {
      const contentType = ctx.request.headers.get("content-type") ?? "";
      const parseRequest = new Request("https://keyserver.invalid/publish", {
        method: "POST",
        headers: { "content-type": contentType },
        body: toArrayBuffer(bytes),
      });
      form = await parseRequest.formData();
    } catch {
      return htmlResponse(
        renderPublishPage(ctx, {
          error: { message: "The uploaded form could not be read. Choose the key file or paste the armored key again." },
        }),
        400,
      );
    }
    const file = form.get("key_file");
    const text = form.get("key_text");
    if (typeof text === "string") submittedText = text;
    if (file !== null && typeof file !== "string") {
      const fileBytes = new Uint8Array(await (file as Blob).arrayBuffer());
      if (fileBytes.length > 0) input = fileBytes;
    }
    if (input === null && typeof text === "string" && text.trim().length > 0) {
      input = text;
    }
  } else {
    const params = new URLSearchParams(new TextDecoder().decode(bytes));
    const text = params.get("key_text") ?? "";
    submittedText = text;
    if (text.trim().length > 0) input = text;
  }

  if (input === null) {
    return htmlResponse(
      renderPublishPage(ctx, {
        error: { message: "Choose a public key file or paste an armored public key." },
        submittedText,
      }),
      400,
    );
  }

  try {
    const result = await processUpload(input, {
      store: ctx.store,
      config: ctx.config,
      origin: ctx.origin,
      now: nowSeconds(),
    });
    return htmlResponse(renderPublishPage(ctx, { result }), result.created ? 201 : 200);
  } catch (cause) {
    if (cause instanceof AppError) {
      return htmlResponse(
        renderPublishPage(ctx, { error: { message: cause.message }, submittedText }),
        cause.status,
      );
    }
    throw cause;
  }
}

export async function handleVerifyPage(ctx: RequestContext): Promise<Response> {
  const method = ctx.request.method.toUpperCase();
  if (method === "POST") {
    const media = requestMediaType(ctx.request);
    let token: string | null = null;
    if (media === "application/x-www-form-urlencoded") {
      let bytes: Uint8Array;
      try {
        bytes = await readBodyBytes(ctx.request, 16 * 1024, "payload_too_large");
      } catch (cause) {
        if (cause instanceof AppError) {
          return htmlResponse(
            renderVerifyPage(ctx, {
              ok: false,
              status: 400,
              code: "invalid_token",
              message: cause.message,
            }),
            400,
            { "Cache-Control": "no-store" },
          );
        }
        throw cause;
      }
      token = new URLSearchParams(new TextDecoder().decode(bytes)).get("token");
    }
    const result = await verifyToken(token, ctx.store, nowSeconds());
    return htmlResponse(renderVerifyPage(ctx, result), result.ok ? 200 : result.status, {
      "Cache-Control": "no-store",
    });
  }

  const token = ctx.url.searchParams.get("token");
  if (token === null || !/^[0-9a-fA-F]{64}$/.test(token)) {
    const result = await verifyToken(null, ctx.store, nowSeconds());
    return htmlResponse(renderVerifyPage(ctx, result), result.ok ? 200 : result.status, {
      "Cache-Control": "no-store",
    });
  }
  return htmlResponse(renderVerifyConfirmPage(ctx, token), 200, {
    "Cache-Control": "no-store",
  });
}

export function handleDocsPage(ctx: RequestContext): Response {
  return htmlResponse(renderDocsPage(ctx));
}

export function handleRobots(ctx: RequestContext): Response {
  return textResponse(renderRobotsTxt(ctx.origin), TEXT_CONTENT_TYPE);
}

export async function handleSitemap(ctx: RequestContext): Promise<Response> {
  const fingerprints = await ctx.store.listVerifiedFingerprints(1000);
  return textResponse(renderSitemapXml(ctx.origin, fingerprints), XML_CONTENT_TYPE);
}
