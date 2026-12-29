import { readFile } from "node:fs/promises";

// Node's fetch can't open file URLs, which is how the bindings load their .wasm outside a browser.
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith("file:")) return original(input, init);
  return new Response(await readFile(new URL(url)), { headers: { "Content-Type": "application/wasm" } });
};
