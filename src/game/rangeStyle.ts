// The LOOK of the range indicator, while the developer picks one: 1 hairline, 2 dashes, 3 a hairline
// fading inward, 4 a faint disc. `?dev&rangestyle=2`, or `openwar3RangeStyle = 2` in the console.
// The picked one stays in the shader (render/uberSplatOverlay.ts) and this file goes.
const g = globalThis as { openwar3RangeStyle?: number; location?: { search: string } };
g.openwar3RangeStyle ??= Number(new URLSearchParams(g.location?.search ?? "").get("rangestyle")) || 1;
export const rangeStyle = (): number => g.openwar3RangeStyle ?? 1;
