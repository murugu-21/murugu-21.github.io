import { loadAndParseConfig } from "@cloudflare/config";

import { CloudflareConfigs } from "#test/cloudflare-config-schema.ts";

async function readWorker(file: string) {
  const { config } = await loadAndParseConfig(file, { isPreview: false, mode: "production" });
  return config.worker;
}

// The workers pool runs in workerd, which can't load either config, so the root vite.config.ts
// reads them here in node and hands the result to cloudflare-config.test.ts.
export async function readCloudflareConfigs(
  paths: Record<keyof CloudflareConfigs, string>
): Promise<CloudflareConfigs> {
  const [production, test] = await Promise.all([
    readWorker(paths.production),
    readWorker(paths.test)
  ]);
  const result = CloudflareConfigs.safeParse({ production, test });
  if (result.success) return result.data;
  const issues = result.error.issues.map(({ path: [key, ...path], message }) => {
    const file = key === "production" || key === "test" ? paths[key] : String(key);
    return `  ${file} ${["worker", ...path].join(".")}: ${message}`;
  });
  throw new Error(`cloudflare-config.test.ts can't read these fields:\n${issues.join("\n")}`);
}
