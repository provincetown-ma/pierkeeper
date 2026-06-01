export * from "./client";
export type { paths, components } from "./generated/schema";
export type Tenant =
  import("./generated/schema").components["schemas"]["Tenant"];
