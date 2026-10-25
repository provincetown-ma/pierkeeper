// The test server's last handler (server.ts) answers any request no other handler takes, so
// no request in a test ever reaches the real network (where it failed at random).
describe("the test server's catch-all", () => {
  it("answers a request with no handler with a 500 that names it", async () => {
    const res = await fetch("/api/v1/no-such-endpoint");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ message: "No test handler for GET /api/v1/no-such-endpoint" });
  });
});
