import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import test from "node:test";

// Exercise the checked-in callback without loading credentials or contacting Railway.
const source = readFileSync(new URL("../.railway/railway.ts", import.meta.url), "utf8");
const plan = runInNewContext(source.replace(/^import .*;/, "").replaceAll("export const", "const").replace("export default", ""), {
  defineRailway: fn => fn, github: (repo, options) => ({repo, ...options}),
  preserve: () => null, service: (_, config) => config, project: (_, config) => config,
});
function web(env) {
  return plan({isEnvironment: name => name === env}).resources[0];
}
for (const [env, branch] of Object.entries({production:"main", staging:"staging", dev:"dev"})) {
  test(env, () => {
    const config = web(env);
    assert.equal(config.source.branch, branch);
    assert.equal(config.source.repo, "Town-of-Provincetown/pierkeeper");
    assert.equal(config.deploy.healthcheckPath, "/api/v1/health");
    assert.equal(config.env.GITHUB_SYNC_DISABLED, env === "dev" ? "true" : null);
  });
}
test("never overwrite previews or map a typo to production", () => {
  for (const env of ["pr-123", "prod", ""]) assert.throws(() => web(env), /permanent/);
});
