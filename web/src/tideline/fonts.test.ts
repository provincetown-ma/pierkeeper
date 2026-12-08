import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const tidelineDir = __dirname;
const fontsCssPath = resolve(tidelineDir, "fonts.css");
const fontsCss = readFileSync(fontsCssPath, "utf8");
const cssWithoutComments = fontsCss.replace(/\/\*[\s\S]*?\*\//g, "");

describe("tideline fonts", () => {
  it("contains zero external CDN URLs", () => {
    expect(fontsCss).not.toMatch(/https?:\/\//i);
  });

  it("references only local woff2 files that exist and carry the wOF2 header", () => {
    const urls = [...cssWithoutComments.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThanOrEqual(2);

    for (const relPath of urls) {
      expect(relPath).toMatch(/^\.\/fonts\/[^/]+\.woff2$/);
      const fontFile = resolve(tidelineDir, relPath);
      expect(existsSync(fontFile)).toBe(true);

      const bytes = readFileSync(fontFile);
      expect(bytes.length).toBeGreaterThan(10 * 1024);
      expect(bytes.subarray(0, 4).toString("ascii")).toBe("wOF2");
    }
  });

  it("defines @font-face rules for Geist and Geist Mono", () => {
    const fontFaces = [...cssWithoutComments.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
    expect(fontFaces).toHaveLength(2);

    const geist = fontFaces.find((block) => /font-family:\s*"Geist"/.test(block));
    const geistMono = fontFaces.find((block) => /font-family:\s*"Geist Mono"/.test(block));

    for (const block of [geist, geistMono]) {
      expect(block).toBeDefined();
      expect(block).toMatch(/font-weight:\s*100\s+900;/);
      expect(block).toMatch(/font-style:\s*normal;/);
      expect(block).toMatch(/font-display:\s*swap;/);
    }
  });

  it("declares Tailwind v4 @theme font tokens", () => {
    const themeBlock = cssWithoutComments.match(/@theme\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(themeBlock).toContain('--font-tideline-sans: "Geist", ui-sans-serif, system-ui, -apple-system, sans-serif;');
    expect(themeBlock).toContain('--font-tideline-mono: "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace;');
  });

  it("defines scoped opt-in typography classes without global selectors", () => {
    const typeBlock = cssWithoutComments.match(/\.tideline-type\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(typeBlock).toMatch(/font-family:\s*var\(--font-tideline-sans\);/);
    expect(typeBlock).toMatch(/font-size:\s*13\.5px;/);
    expect(typeBlock).toMatch(/line-height:\s*1\.45;/);

    const monoBlock = cssWithoutComments.match(/\.tideline-mono\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(monoBlock).toMatch(/font-family:\s*var\(--font-tideline-mono\);/);

    const tabularBlock = cssWithoutComments.match(/\.tideline-tabular\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(tabularBlock).toMatch(/font-variant-numeric:\s*tabular-nums;/);

    expect(cssWithoutComments).not.toMatch(/\b(body|html)\b\s*[,{]/);
    expect(cssWithoutComments).not.toMatch(/:root\b/);
  });
});
