import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const loginMock = vi.hoisted(() => vi.fn());

vi.mock("../../app/shopify.server", () => ({
  login: loginMock,
}));

import { loader } from "../../app/routes/auth.login/route";

function args(url: string) {
  return {
    request: new Request(url),
    url: new URL(url),
    params: {},
    context: { get: vi.fn(), set: vi.fn() },
    pattern: "/auth/login",
  } as unknown as Parameters<typeof loader>[0];
}

describe("auth.login route", () => {
  it("shows the open-from-Shopify message without calling login when no shop is given", async () => {
    loginMock.mockReset();
    const result = await loader(args("https://app.test/auth/login"));
    expect(result).toEqual({ error: null });
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("hands a shop parameter to Shopify login, which redirects to OAuth", async () => {
    loginMock.mockReset();
    loginMock.mockImplementation(async () => {
      throw new Response(null, {
        status: 302,
        headers: { Location: "https://admin.shopify.com/store/demo/oauth/install?client_id=x" },
      });
    });

    await expect(
      loader(args("https://app.test/auth/login?shop=demo.myshopify.com")),
    ).rejects.toMatchObject({ status: 302 });
    expect(loginMock).toHaveBeenCalledTimes(1);
  });

  it("reports an invalid shop link", async () => {
    loginMock.mockReset();
    loginMock.mockResolvedValue({ shop: "INVALID_SHOP" });
    const result = await loader(args("https://app.test/auth/login?shop=not a shop"));
    expect(result).toEqual({ error: "That shop link is not valid." });
  });

  it("has no shop-domain input in the index or login pages", () => {
    for (const file of ["app/routes/_index/route.tsx", "app/routes/auth.login/route.tsx"]) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      expect(source).not.toMatch(/name="shop"/);
      expect(source).not.toMatch(/<input|s-text-field|<Form/);
    }
  });
});
