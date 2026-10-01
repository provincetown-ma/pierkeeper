export * from "./client";
export type { paths, components } from "./generated/schema";
export type Tenant =
  import("./generated/schema").components["schemas"]["Tenant"];
type Schemas = import("./generated/schema").components["schemas"];
export type InventoryNode = Schemas["InventoryNode"];
export type InventoryTraitDef = Schemas["InventoryTraitDef"];
export type InventoryHolder = Schemas["InventoryHolder"];
export type InventoryTree = Schemas["InventoryTree"];
export type AvailableInventory = Schemas["AvailableInventory"];
export type InventoryRoot = Schemas["InventoryRoot"];
export type InventoryTraitDefInput = Schemas["InventoryTraitDefInput"];
export type InventoryLinkedType = Schemas["InventoryLinkedType"];
export type InventoryImportRequest = Schemas["InventoryImportRequest"];
export type InventoryImportUnit = Schemas["InventoryImportUnit"];
export type InventoryImportResult = Schemas["InventoryImportResult"];
export type InventoryImportRowError = Schemas["InventoryImportRowError"];
export type InventoryImportError = Schemas["InventoryImportError"];
export type InventoryBulkRow = Schemas["InventoryBulkRow"];
