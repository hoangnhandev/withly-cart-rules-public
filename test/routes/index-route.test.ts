import { describe, it, expect, vi } from "vitest";
import { loader } from "../../app/routes/_index/route";

describe("_index route loader", () => {
  it("redirects to /app preserving shop param and excludes internal data query parameters when using normalized url", async () => {
    const rawUrl = new URL("http://localhost:3000/?shop=test-store.myshopify.com&index&_routes=root");
    const normalizedUrl = new URL("http://localhost:3000/?shop=test-store.myshopify.com");

    const request = new Request(rawUrl.toString());

    try {
      await loader({
        request,
        url: normalizedUrl,
        params: {},
        context: { get: vi.fn(), set: vi.fn() },
        pattern: "/",
      });
      expect.fail("Expected loader to throw redirect");
    } catch (response: unknown) {
      expect(response).toBeInstanceOf(Response);
      const res = response as Response;
      expect(res.status).toBe(302);
      const location = res.headers.get("Location");
      expect(location).toBe("/app?shop=test-store.myshopify.com");
      expect(location).not.toContain("index");
      expect(location).not.toContain("_routes");
    }
  });

  it("renders the landing page without a shop form when no shop parameter is provided", async () => {
    const url = new URL("http://localhost:3000/");
    const request = new Request(url.toString());

    const result = await loader({
      request,
      url,
      params: {},
      context: { get: vi.fn(), set: vi.fn() },
      pattern: "/",
    });

    expect(result).toBeNull();
  });
});
