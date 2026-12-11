import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

// Renders public/icons/icon.svg to the PNG sizes that iOS and Android need. Run after changing the SVG.
const svg = readFileSync(new URL("../public/icons/icon.svg", import.meta.url), "utf8");
const browser = await chromium.launch();
for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  writeFileSync(new URL(`../public/icons/${name}`, import.meta.url), await page.screenshot({ type: "png" }));
  await page.close();
}
await browser.close();
console.log("Icons written.");
