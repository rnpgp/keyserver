import { describe, expect, it } from "vitest";
import { createHarness } from "./helpers";

describe("security.txt and policy publications", () => {
  it("serves RFC 9116 security.txt at the well-known path", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/.well-known/security.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    const body = await response.text();
    expect(body).toContain("Contact: mailto:security@rnpgp.org");
    expect(body).toContain("Canonical: https://keys.example/.well-known/security.txt");
    expect(body).toContain("Policy: https://github.com/rnpgp/keyserver/blob/main/SECURITY.md");
    expect(body).toContain("Policy: https://github.com/rnpgp/keyserver/blob/main/docs/policy.md");
    expect(body).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/m);

    const alias = await harness.fetch("/security.txt");
    expect(alias.status).toBe(200);
    expect(await alias.text()).toBe(body);
  });

  it("serves the policy from the portal documentation", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/docs");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('id="policy"');
    expect(html).toContain("Policy, abuse handling and federation");
    expect(html).toContain("https://github.com/rnpgp/keyserver/blob/main/docs/policy.md");
  });
});
