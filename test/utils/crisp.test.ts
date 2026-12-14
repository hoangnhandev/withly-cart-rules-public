import { afterEach, describe, expect, it, vi } from "vitest";
import { initCrisp } from "../../app/utils/crisp";

const crispMocks = vi.hoisted(() => ({
  configure: vi.fn(),
  setNickname: vi.fn(),
  setData: vi.fn(),
  setSegments: vi.fn(),
}));

vi.mock("crisp-sdk-web", () => ({
  Crisp: {
    configure: crispMocks.configure,
    user: { setNickname: crispMocks.setNickname },
    session: {
      setData: crispMocks.setData,
      setSegments: crispMocks.setSegments,
    },
  },
}));

describe("initCrisp", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("skips init when the website id is empty", async () => {
    vi.stubGlobal("window", {});

    const result = await initCrisp("", "shop.myshopify.com", "Withly Cart Rules");

    expect(result).toBe(false);
    expect(crispMocks.configure).not.toHaveBeenCalled();
    expect(crispMocks.setNickname).not.toHaveBeenCalled();
    expect(crispMocks.setData).not.toHaveBeenCalled();
    expect(crispMocks.setSegments).not.toHaveBeenCalled();
  });

  it("skips init when rendered without a browser window", async () => {
    const result = await initCrisp(
      "website-id",
      "shop.myshopify.com",
      "Withly Cart Rules",
    );

    expect(result).toBe(false);
    expect(crispMocks.configure).not.toHaveBeenCalled();
  });

  it("configures the shared inbox for this shop and app", async () => {
    vi.stubGlobal("window", {});

    const result = await initCrisp(
      "website-id",
      "shop.myshopify.com",
      "Withly Cart Rules",
    );

    expect(result).toBe(true);
    expect(crispMocks.configure).toHaveBeenCalledWith("website-id", { autoload: true });
    expect(crispMocks.setNickname).toHaveBeenCalledWith(
      "shop.myshopify.com (Withly Cart Rules)",
    );
    expect(crispMocks.setData).toHaveBeenCalledWith({
      shopDomain: "shop.myshopify.com",
      appName: "Withly Cart Rules",
    });
    expect(crispMocks.setSegments).toHaveBeenCalledWith(["Withly Cart Rules"], true);
  });

  it("returns false when Crisp configuration throws", async () => {
    vi.stubGlobal("window", {});
    crispMocks.configure.mockImplementationOnce(() => {
      throw new Error("crisp unavailable");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await initCrisp(
      "website-id",
      "shop.myshopify.com",
      "Withly Cart Rules",
    );

    expect(result).toBe(false);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
