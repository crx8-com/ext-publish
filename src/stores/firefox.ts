import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requireEnvVars } from "../env.js";

export interface FirefoxPublishOptions {
  zipPath: string;
  notes?: string;
  channel?: "listed" | "unlisted";
  patchManifest?: boolean;
  checkOnly?: boolean;
  envSource?: string;
}

/**
 * 自动修补 Firefox MV3 常见兼容属性
 */
export function patchFirefoxManifest(manifest: Record<string, any>): Record<string, any> {
  const patched = structuredClone(manifest);

  // AMO 禁止在 manifest 中包含 Chrome 的 update_url
  delete patched.update_url;

  // Firefox MV3 兼容 background.scripts
  if (patched.background?.service_worker && !patched.background.scripts) {
    patched.background.scripts = [patched.background.service_worker];
  }

  // 若配置了 data_collection_permissions，Firefox 要求 strict_min_version >= 140.0
  if (patched.browser_specific_settings?.gecko?.data_collection_permissions) {
    const currentMin = parseFloat(patched.browser_specific_settings.gecko.strict_min_version || "0");
    if (Number.isNaN(currentMin) || currentMin < 140) {
      patched.browser_specific_settings.gecko.strict_min_version = "140.0";
    }
  }

  return patched;
}

/**
 * 发布扩展至 Mozilla Firefox (AMO)，基于官方 CLI web-ext sign
 */
export async function publishToFirefox(options: FirefoxPublishOptions): Promise<void> {
  const env = requireEnvVars(["AMO_JWT_ISSUER", "AMO_JWT_SECRET"], {}, options.envSource);
  const channel = options.channel ?? "listed";

  if (options.checkOnly) {
    console.log(`✅ [Firefox] 凭据检查通过 (Channel: ${channel})`);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-publish-fx-"));
  const stageDir = path.join(tmpDir, "addon");
  const artifactsDir = path.join(tmpDir, "artifacts");
  fs.mkdirSync(stageDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });

  try {
    execFileSync("unzip", ["-q", options.zipPath, "-d", stageDir], { stdio: "inherit" });

    if (options.patchManifest !== false) {
      const manifestPath = path.join(stageDir, "manifest.json");
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, any>;
      const patched = patchFirefoxManifest(raw);
      fs.writeFileSync(manifestPath, JSON.stringify(patched, null, 2) + "\n", "utf8");
    }

    const args = [
      "--yes",
      "web-ext",
      "sign",
      `--channel=${channel}`,
      `--source-dir=${stageDir}`,
      `--artifacts-dir=${artifactsDir}`,
      `--api-key=${env.AMO_JWT_ISSUER}`,
      `--api-secret=${env.AMO_JWT_SECRET}`,
    ];

    if (options.notes) {
      const metaPath = path.join(tmpDir, "metadata.json");
      fs.writeFileSync(
        metaPath,
        JSON.stringify({ version: { release_notes: { "zh-CN": options.notes, "en-US": options.notes } } }),
        "utf8"
      );
      args.push(`--amo-metadata=${metaPath}`);
    }

    console.log(`🚀 [Firefox] 正在提交至 AMO 审核 (Channel: ${channel})...`);
    execFileSync("npx", args, { stdio: "inherit" });
    console.log("🎉 [Firefox] 新版本已成功提交 Firefox (AMO)！");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
