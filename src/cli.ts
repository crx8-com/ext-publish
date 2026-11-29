#!/usr/bin/env node
import { parseArgs } from "node:util";
import { loadEnv } from "./env.js";
import { publishToChrome } from "./stores/chrome.js";
import { publishToEdge } from "./stores/edge.js";
import { publishToFirefox } from "./stores/firefox.js";
import { inspectExtensionZip } from "./zip.js";

const VERSION = "0.1.1";

function printHelp(): void {
  console.log(`
ext-publish v${VERSION} — 浏览器扩展多商店统一发布 CLI（仅负责发布已有 ZIP）

用法:
  ext-publish <目标> --zip <ZIP路径> [选项]

目标:
  chrome               发布至 Google Chrome Web Store
  edge                 发布至 Microsoft Edge Add-ons
  firefox              发布至 Mozilla Firefox (AMO)
  all                  依次发布至 Chrome、Edge、Firefox
  check                仅校验 ZIP 结构与三端凭据，不发起真实提交

选项:
  -z, --zip <path>           待发布的扩展 ZIP 包路径（必填）
  -e, --env <path>           指定 .env 文件路径（多账号切换用，默认读取当前目录 .env）
  -n, --notes <text>         版本更新说明（用于 Edge / Firefox 审核说明）
      --upload-only          仅上传草稿，不提交审核（Chrome / Edge 生效）
      --check                只检查 ZIP 与凭据，不发起 API 调用
      --chrome-id <id>       覆盖 CHROME_EXTENSION_ID
      --edge-id <id>         覆盖 EDGE_PRODUCT_ID
      --firefox-channel <ch> Firefox 渠道：listed（默认）或 unlisted
      --no-firefox-patch     跳过 Firefox MV3 manifest 自动补丁
  -v, --version              显示版本号
  -h, --help                 显示帮助信息

示例:
  ext-publish check --zip /tmp/my-ext-v1.2.0.zip
  ext-publish chrome --zip /tmp/my-ext-v1.2.0.zip --env ./.env
  ext-publish edge --zip /tmp/my-ext-v1.2.0.zip --env ~/.envs/company.env -n "修复已知问题"
  ext-publish all --zip /tmp/my-ext-v1.2.0.zip -n "v1.2.0 功能更新"
`.trim());
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      zip: { type: "string", short: "z" },
      env: { type: "string", short: "e" },
      notes: { type: "string", short: "n" },
      "upload-only": { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      "chrome-id": { type: "string" },
      "edge-id": { type: "string" },
      "firefox-channel": { type: "string", default: "listed" },
      "no-firefox-patch": { type: "boolean", default: false },
      version: { type: "boolean", short: "v", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.version) {
    console.log(VERSION);
    return;
  }

  const target = positionals[0];
  if (values.help || !target || target === "help") {
    printHelp();
    return;
  }

  const validTargets = ["chrome", "edge", "firefox", "all", "check"] as const;
  if (!validTargets.includes(target as (typeof validTargets)[number])) {
    throw new Error(`未知目标 "${target}"，可选: ${validTargets.join(" | ")}`);
  }

  if (!values.zip) {
    throw new Error("缺少必填参数 --zip <ZIP路径>");
  }

  const channel = values["firefox-channel"];
  if (channel !== "listed" && channel !== "unlisted") {
    throw new Error(`无效的 --firefox-channel: "${channel}"，仅支持 listed 或 unlisted`);
  }

  const { loadedFrom } = loadEnv(values.env);
  if (loadedFrom) {
    console.log(`📄 已加载凭据文件: ${loadedFrom}`);
  }

  // 1. 校验 ZIP 包基础结构
  const info = inspectExtensionZip(values.zip);
  const sizeKb = (info.sizeBytes / 1024).toFixed(1);
  console.log(
    `📦 ZIP 校验通过: ${info.zipPath} (${sizeKb} KB | v${info.version} | MV${info.manifestVersion}${info.defaultLocale ? ` | locale:${info.defaultLocale}` : ""})`
  );
  for (const warn of info.warnings) {
    console.warn(`⚠️ ${warn}`);
  }

  const checkOnly = target === "check" || Boolean(values.check);
  const uploadOnly = Boolean(values["upload-only"]);
  const stores =
    target === "all" || target === "check" ? ["chrome", "edge", "firefox"] : [target];

  const failures: string[] = [];

  for (const store of stores) {
    try {
      if (store === "chrome") {
        await publishToChrome({
          zipPath: info.zipPath,
          extensionId: values["chrome-id"],
          uploadOnly,
          checkOnly,
          envSource: loadedFrom,
        });
      } else if (store === "edge") {
        await publishToEdge({
          zipPath: info.zipPath,
          productId: values["edge-id"],
          notes: values.notes,
          uploadOnly,
          checkOnly,
          envSource: loadedFrom,
        });
      } else if (store === "firefox") {
        await publishToFirefox({
          zipPath: info.zipPath,
          notes: values.notes,
          channel,
          patchManifest: !values["no-firefox-patch"],
          checkOnly,
          envSource: loadedFrom,
        });
      }
    } catch (err) {
      const msg = (err as Error).message;
      console.error(`❌ ${msg}`);
      failures.push(store);
      // 单目标直接抛出，all/check 模式继续检查其余商店后统一汇总退出码
      if (stores.length === 1) {
        process.exitCode = 1;
        return;
      }
    }
  }

  if (failures.length > 0) {
    console.error(`\n❌ 以下商店执行失败: ${failures.join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(`❌ ${(err as Error).message}`);
  process.exit(1);
});
