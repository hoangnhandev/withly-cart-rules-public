import { describe, expect, it } from "vitest";
import { applyCrispContentSecurityPolicy } from "../../app/utils/content-security-policy";

function directive(policy: string, name: string): string {
  return (
    policy
      .split(";")
      .map((part) => part.trim())
      .find((part) => part === name || part.startsWith(`${name} `)) ?? ""
  );
}

describe("applyCrispContentSecurityPolicy", () => {
  it("leaves Shopify frame-ancestors unchanged when no fetch directives are set", () => {
    const policy =
      "frame-ancestors https://demo.myshopify.com https://admin.shopify.com https://*.spin.dev https://admin.myshopify.io https://admin.shop.dev;";
    const headers = new Headers({ "Content-Security-Policy": policy });

    applyCrispContentSecurityPolicy(headers);

    expect(headers.get("Content-Security-Policy")).toBe(policy);
    expect(headers.get("Content-Security-Policy")).not.toContain("script-src");
  });

  it("does not invent a content security policy", () => {
    const headers = new Headers();

    applyCrispContentSecurityPolicy(headers);

    expect(headers.has("Content-Security-Policy")).toBe(false);
  });

  it("appends Crisp hosts to existing fetch directives and keeps frame-ancestors", () => {
    const headers = new Headers({
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors https://demo.myshopify.com https://admin.shopify.com;",
    });

    applyCrispContentSecurityPolicy(headers);
    applyCrispContentSecurityPolicy(headers);

    const policy = headers.get("Content-Security-Policy") ?? "";
    expect(directive(policy, "frame-ancestors")).toBe(
      "frame-ancestors https://demo.myshopify.com https://admin.shopify.com",
    );
    expect(directive(policy, "script-src")).toContain("https://client.crisp.chat");
    expect(directive(policy, "script-src")).toContain("https://*.crisp.chat");
    expect(directive(policy, "script-src")).not.toContain("wss://");
    expect(directive(policy, "connect-src")).toContain("wss://client.relay.crisp.chat");
    expect(directive(policy, "connect-src")).toContain("https://*.crisp.chat");
    expect(directive(policy, "img-src")).toContain("https://image.crisp.chat");
    expect(directive(policy, "img-src")).toContain("https://storage.crisp.chat");
    expect(directive(policy, "default-src")).toContain("https://client.crisp.chat");
    expect(policy.match(/https:\/\/client\.crisp\.chat/g)?.length).toBe(4);
  });
});
