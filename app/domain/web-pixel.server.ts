import prisma from "../db.server";
import {safeLogger} from "../logger.server";
import {newIngestToken} from "./flow-trigger";

type AdminGraphql = {
  graphql: (
    query: string,
    options?: {variables?: Record<string, unknown>},
  ) => Promise<{json: () => Promise<unknown>}>;
};

const WEB_PIXEL_QUERY = `#graphql
  query webPixel {
    webPixel {
      id
      settings
    }
  }
`;

const WEB_PIXEL_CREATE = `#graphql
  mutation webPixelCreate($webPixel: WebPixelInput!) {
    webPixelCreate(webPixel: $webPixel) {
      userErrors {
        code
        field
        message
      }
      webPixel {
        id
        settings
      }
    }
  }
`;

const WEB_PIXEL_UPDATE = `#graphql
  mutation webPixelUpdate($id: ID!, $webPixel: WebPixelInput!) {
    webPixelUpdate(id: $id, webPixel: $webPixel) {
      userErrors {
        code
        field
        message
      }
      webPixel {
        id
        settings
      }
    }
  }
`;

export function ingestUrlFromAppUrl(appUrl: string | undefined): string | null {
  const base = appUrl?.trim().replace(/\/+$/, "");
  if (!base || !/^https:\/\//i.test(base)) return null;
  return `${base}/api/flow/checkout-blocked`;
}

export function pixelSettings(input: {shop: string; ingestUrl: string; ingestToken: string}) {
  return {
    shopDomain: input.shop,
    ingestUrl: input.ingestUrl,
    ingestToken: input.ingestToken,
  };
}

/**
 * Create or update the app web pixel so checkout alert_displayed events can
 * reach the ingest endpoint. Never throws: afterAuth and the app loader must
 * not fail if pixel activation fails.
 */
export async function ensureShopWebPixel(input: {
  shop: string;
  admin?: AdminGraphql;
  appUrl?: string;
}): Promise<"created" | "updated" | "unchanged" | "skipped"> {
  try {
    if (!input.admin) return "skipped";
    const ingestUrl = ingestUrlFromAppUrl(input.appUrl);
    if (!ingestUrl) return "skipped";

    const existing = await prisma.shopFlowPixel.findUnique({where: {shop: input.shop}});
    const ingestToken = existing?.ingestToken || newIngestToken();
    const settings = pixelSettings({
      shop: input.shop,
      ingestUrl,
      ingestToken,
    });
    const settingsJson = JSON.stringify(settings);

    if (
      existing?.webPixelId &&
      existing.ingestUrl === ingestUrl &&
      existing.ingestToken === ingestToken
    ) {
      return "unchanged";
    }

    let webPixelId = existing?.webPixelId ?? (await readWebPixelId(input.admin));
    if (webPixelId) {
      const updated = await mutatePixel(input.admin, WEB_PIXEL_UPDATE, {
        id: webPixelId,
        webPixel: {settings: settingsJson},
      });
      if (!updated.id) return "skipped";
      webPixelId = updated.id;
    } else {
      const created = await mutatePixel(input.admin, WEB_PIXEL_CREATE, {
        webPixel: {settings: settingsJson},
      });
      if (!created.id) return "skipped";
      webPixelId = created.id;
    }

    await prisma.shopFlowPixel.upsert({
      where: {shop: input.shop},
      create: {shop: input.shop, ingestToken, webPixelId, ingestUrl},
      update: {ingestToken, webPixelId, ingestUrl},
    });
    return existing?.webPixelId ? "updated" : "created";
  } catch (error) {
    safeLogger.warn("[Flow] web pixel ensure failed", {
      shop: input.shop,
      name: error instanceof Error ? error.name : "error",
      message: error instanceof Error ? error.message.slice(0, 200) : undefined,
    });
    return "skipped";
  }
}

type GraphqlErrorLike = {message?: string; extensions?: {code?: string}};

/**
 * Shopify Admin returns RESOURCE_NOT_FOUND ("No web pixel was found for this app.")
 * when the app has no web pixel yet. The official client throws GraphqlQueryError
 * in that case, which used to abort ensureShopWebPixel before webPixelCreate ran.
 */
export function isMissingWebPixelPayload(payload: unknown): boolean {
  return graphQLErrorsFrom(payload).some((error) => {
    const code = error.extensions?.code;
    const message = error.message ?? "";
    return code === "RESOURCE_NOT_FOUND" || /no web pixel was found/i.test(message);
  });
}

export function graphQLErrorsFrom(payload: unknown): GraphqlErrorLike[] {
  if (!payload || typeof payload !== "object") return [];
  const errors = (payload as {errors?: unknown}).errors;
  if (Array.isArray(errors)) return errors as GraphqlErrorLike[];
  if (errors && typeof errors === "object") {
    const nested = (errors as {graphQLErrors?: unknown}).graphQLErrors;
    if (Array.isArray(nested)) return nested as GraphqlErrorLike[];
  }
  return [];
}

function payloadFromThrownGraphql(error: unknown): unknown | null {
  if (!error || typeof error !== "object" || !("body" in error)) return null;
  const body = (error as {body?: unknown}).body;
  return body && typeof body === "object" ? body : null;
}

async function adminGraphqlJson(
  admin: AdminGraphql,
  query: string,
  variables?: Record<string, unknown>,
): Promise<unknown> {
  try {
    const response = await admin.graphql(query, variables ? {variables} : undefined);
    return await response.json();
  } catch (error) {
    const body = payloadFromThrownGraphql(error);
    if (body) return body;
    throw error;
  }
}

async function readWebPixelId(admin: AdminGraphql): Promise<string | null> {
  const json = (await adminGraphqlJson(admin, WEB_PIXEL_QUERY)) as {
    data?: {webPixel?: {id?: string | null} | null};
  };
  if (isMissingWebPixelPayload(json)) return null;
  const id = json.data?.webPixel?.id;
  return typeof id === "string" && id ? id : null;
}

async function mutatePixel(
  admin: AdminGraphql,
  query: string,
  variables: Record<string, unknown>,
): Promise<{id: string | null}> {
  const json = (await adminGraphqlJson(admin, query, variables)) as {
    data?: {
      webPixelCreate?: {userErrors?: {code?: string; message?: string}[]; webPixel?: {id?: string | null} | null};
      webPixelUpdate?: {userErrors?: {code?: string; message?: string}[]; webPixel?: {id?: string | null} | null};
    };
  };
  const payload = json.data?.webPixelCreate ?? json.data?.webPixelUpdate;
  const userErrors = payload?.userErrors ?? [];
  if (Array.isArray(userErrors) && userErrors.length > 0) {
    safeLogger.warn("[Flow] web pixel mutation userErrors", {
      count: userErrors.length,
      codes: userErrors.map((error) => error.code).filter(Boolean),
    });
    return {id: null};
  }
  const id = payload?.webPixel?.id;
  return {id: typeof id === "string" && id ? id : null};
}
