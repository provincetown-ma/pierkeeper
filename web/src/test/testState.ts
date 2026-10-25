// Whether a test is running right now. setup.ts sets it in beforeEach/afterEach; the test
// server's last handler (server.ts) reads it to tell an unhandled request (a bug in the
// running test) from a late read sent after its test ended.
export const testState = { running: false };
