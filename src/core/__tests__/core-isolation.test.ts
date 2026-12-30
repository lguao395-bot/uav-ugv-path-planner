import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (p.endsWith(".ts")) acc.push(p);
  }
  return acc;
}

describe("src/core isolation", () => {
  it("does not import UI, React, Three, or DOM modules", () => {
    const root = join(process.cwd(), "src/core");
    const files = walk(root).filter((f) => !f.includes("__tests__"));
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/from\s+["']react["']/);
      expect(text).not.toMatch(/from\s+["']three["']/);
      expect(text).not.toMatch(/from\s+["']\.\.\/ui/);
      expect(text).not.toMatch(/document\.|window\./);
    }
  });
});
