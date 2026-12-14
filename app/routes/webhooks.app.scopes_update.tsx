import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { safeLogger } from "../logger.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, topic, shop } = await authenticate.webhook(request);
  safeLogger.info(`Received ${topic} webhook for ${shop}`);

  if (topic !== "APP_SCOPES_UPDATE" && topic !== "app/scopes_update") {
    return new Response("Invalid topic for scopes update webhook", { status: 400 });
  }

  const rawCurrent =
    payload && typeof payload === "object" && "current" in payload
      ? payload.current
      : undefined;

  if (
    !Array.isArray(rawCurrent) ||
    !rawCurrent.every((s): s is string => typeof s === "string")
  ) {
    return new Response("Invalid payload: current must be an array of strings", {
      status: 400,
    });
  }

  const scopeString = rawCurrent.join(",");

  await db.session.updateMany({
    where: { shop },
    data: {
      scope: scopeString,
    },
  });

  return new Response();
};
