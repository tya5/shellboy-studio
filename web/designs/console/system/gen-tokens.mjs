#!/usr/bin/env node
// Generates one token file per theme from tokens.json, the only source of token values.
// Run with `npm run tokens`. A test fails if the generated files drift.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

const numberCss = (token, value = token.value) => token.alias ? `var(--${token.alias})` : `${value}${token.custom.unit}`;

function declarations(tokens, themeId, add, comment) {
  for (const c of tokens.color.tokens) add(c.name, c.value[themeId], { kind: "color", value: c.value.console, digits: c.alpha ? 8 : 6 });
  const families = tokens.type.families;
  add("font-mono", families.mono, { kind: "font" });
  add("font-sans", themeId === "terminal" ? "var(--font-mono)" : families.sans, { kind: "font" });
  for (const group of tokens.type.groups)
    for (const s of group.styles) {
      const family = `font-${group.family}`;
      const size = `size-${s.name}`;
      add(`type-${s.name}`, `${s.fontWeight} ${s.fontSize}${s.customSize.unit}/${s.lineHeight}${s.lineHeightUnit} var(--${family})`, {
        kind: "type", weight: s.fontWeight, lineHeight: s.lineHeight, lineHeightUnit: s.lineHeightUnit,
        family, size, customWeight: tokens.type.customWeight, customLineHeight: tokens.type.customLineHeight,
      });
      add(size, `${s.fontSize}${s.customSize.unit}`, { ...s.customSize, default: s.fontSize });
    }
  for (const group of ["spacing", "letter", "radius", "motion", "layout"])
    for (const token of tokens[group].tokens) {
      if (group === "layout") comment(token.usage);
      add(token.name, numberCss(token, tokens[group][themeId]?.[token.name]), { ...token.custom, default: token.value, alias: token.alias });
    }
  for (const e of tokens.elevation.tokens) add(e.name, e.value[themeId] ?? e.value, e.custom);
}

export function tokenCss(tokens, themeId, isDefault) {
  const lines = [];
  declarations(tokens, themeId, (name, value) => lines.push(`  --${name}: ${value};`), usage => lines.push(`  /* ${usage} */`));
  const scheme = themeId === "light" ? "light" : "dark";
  const selector = isDefault ? `:root, :root[data-ds="${themeId}"]` : `:root[data-ds="${themeId}"]`;
  // Auto starts from the default palette, switching the entire palette together in CSS.
  const auto = themeId === "light"
    ? `@media (prefers-color-scheme: light) { :root[data-ds="auto"] {\n  color-scheme: light;\n${lines.join("\n")}\n} }\n`
    : "";
  return `/* Generated from tokens.json by gen-tokens.mjs. Do not edit. */\n${selector} {\n  color-scheme: ${scheme};\n${lines.join("\n")}\n}\n${auto}`;
}

export function allTokenFiles(tokens) {
  return tokens.color.themes.map((theme, i) => ({ id: theme.id, css: tokenCss(tokens, theme.id, i === 0) }));
}

// Generate the runtime data contract from the same declarations as built-in CSS.
export function themeSchema(tokens) {
  const rules = {};
  declarations(tokens, "console", (name, _css, rule) => { rules[name] = rule; }, () => {});
  const header = tokens.layout.customHeader;
  rules[header.height].max = header.maximum;
  const fonts = { ...tokens.type.families, ...tokens.type.additionalLocalStacks };
  const rows = Object.entries(rules).map(([name, rule]) => `    ${JSON.stringify(name)}: ${JSON.stringify(rule)}`);
  return `{\n  "fonts": ${JSON.stringify(fonts)},\n  "header": ${JSON.stringify(header)},\n  "rail": ${JSON.stringify(tokens.layout.customRail)},\n  "contrast": ${JSON.stringify(tokens.color.contrast)},\n  "tokens": {\n${rows.join(",\n")}\n  }\n}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tokens = JSON.parse(readFileSync(join(here, "tokens.json"), "utf8"));
  writeFileSync(join(here, "theme-schema.json"), themeSchema(tokens));
  for (const f of allTokenFiles(tokens)) writeFileSync(join(here, "tokens", `${f.id}.css`), f.css);
}
