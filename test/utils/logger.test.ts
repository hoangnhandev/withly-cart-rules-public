import { describe, it, expect, vi } from "vitest";
import { safeLogger, redactString, sanitizeValue } from "../../app/logger.server";

describe("Safe Runtime Logger & Canary Redaction (REQ-SEC-01 / Red-Team R1)", () => {
  it("redacts synthetic canary tokens in plain strings", () => {
    const raw = "Processing failed for token CANARY_SEC_TOKEN_99812 with error";
    const redacted = redactString(raw);

    expect(redacted).not.toContain("CANARY_SEC_TOKEN_99812");
    expect(redacted).toContain("CANARY_***");
  });

  it("redacts Shopify access tokens and bearer authorization tokens", () => {
    const raw = "Admin call using shpat_1234567890abcdef and Bearer shpat_token_secret_xyz";
    const redacted = redactString(raw);

    expect(redacted).not.toContain("shpat_1234567890abcdef");
    expect(redacted).toContain("shpat_1***");
    expect(redacted).toContain("Bearer [REDACTED]");
  });

  it("sanitizes sensitive object keys and nested objects", () => {
    const sensitivePayload = {
      shop: "test-shop.myshopify.com",
      client_secret: "secret_123456",
      token: "CANARY_SEC_TOKEN_99812",
      nested: {
        api_key: "abc_key_999",
        normalField: "safe value",
        nestedCanary: "Token is CANARY_TOKEN_ABC",
      },
    };

    const sanitized = sanitizeValue(sensitivePayload) as Record<string, unknown>;
    expect(sanitized.shop).toBe("test-shop.myshopify.com");
    expect(sanitized.client_secret).toBe("[REDACTED]");
    expect(sanitized.token).toBe("[REDACTED]");

    const nested = sanitized.nested as Record<string, unknown>;
    expect(nested.api_key).toBe("[REDACTED]");
    expect(nested.normalField).toBe("safe value");
    expect(nested.nestedCanary).not.toContain("CANARY_TOKEN_ABC");
  });

  it("masks canary tokens in error names, messages and stack traces", () => {
    const err = new Error("Database rejected query with canary CANARY_ERR_TOKEN_4455");
    err.name = "CustomCANARY_ERR_TYPE";
    const sanitizedErr = sanitizeValue(err) as { name: string; message: string; stack?: string };

    expect(sanitizedErr.name).not.toContain("CANARY_ERR_TYPE");
    expect(sanitizedErr.name).toContain("CANARY_***");
    expect(sanitizedErr.message).not.toContain("CANARY_ERR_TOKEN_4455");
    expect(sanitizedErr.message).toContain("CANARY_***");
    if (sanitizedErr.stack) {
      expect(sanitizedErr.stack).not.toContain("CANARY_ERR_TOKEN_4455");
    }
  });

  it("redacts keys explicitly containing 'canary'", () => {
    const payload = {
      canary_header: "some_value",
      canaryValue: "123",
      safe: "hello",
    };
    const sanitized = sanitizeValue(payload) as Record<string, unknown>;
    expect(sanitized.canary_header).toBe("[REDACTED]");
    expect(sanitized.canaryValue).toBe("[REDACTED]");
    expect(sanitized.safe).toBe("hello");
  });

  it("safeLogger emits redacted messages to console without plaintext canary leakage", () => {
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    safeLogger.info("Webhook payload received: CANARY_SEC_TOKEN_99812", {
      auth_token: "secret_token_123",
      shop: "tenant.myshopify.com",
    });

    expect(consoleSpy).toHaveBeenCalledTimes(1);
    const [loggedMsg, loggedContext] = consoleSpy.mock.calls[0];

    expect(loggedMsg).not.toContain("CANARY_SEC_TOKEN_99812");
    expect(loggedMsg).toContain("CANARY_***");
    expect((loggedContext as Record<string, unknown>).auth_token).toBe("[REDACTED]");
    expect((loggedContext as Record<string, unknown>).shop).toBe("tenant.myshopify.com");

    consoleSpy.mockRestore();
  });
});
