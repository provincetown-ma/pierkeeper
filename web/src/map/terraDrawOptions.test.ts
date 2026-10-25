// The editor's tests use a fake Terra Draw (useMapEditor.test.tsx), so they cannot see a
// Terra Draw upgrade that rejects our options. This builds the REAL modes with the editor's
// real options: Terra Draw validates mode options in the constructor (1.33+).
import { TerraDrawPointMode, TerraDrawPolygonMode, TerraDrawSelectMode } from "terra-draw";
import { selectModeOptions } from "./featureStyles";

describe("Terra Draw accepts the editor's options", () => {
  it("builds the polygon, point and select modes", () => {
    expect(() => new TerraDrawPolygonMode()).not.toThrow();
    expect(() => new TerraDrawPointMode()).not.toThrow();
    const select = new TerraDrawSelectMode(selectModeOptions("#2563eb") as never);
    expect(select.mode).toBe("select");
  });
});
