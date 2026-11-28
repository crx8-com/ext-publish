import fs from "node:fs";
import { requireEnvVars } from "../env.js";

const EDGE_API_ROOT = "https://api.addons.microsoftedge.microsoft.com/v1";
const POLL_INTERVAL_MS = 3000;
const POLL_LIMIT = 120;

export interface EdgePublishOptions {
  zipPath: string;
  productId?: string;
  notes?: string;
  uploadOnly?: boolean;
  checkOnly?: boolean;
  envSource?: string;
}

function resolveOperationUrl(location: string, fallbackBase: string): string {
  if (location.startsWith("http://") || location.startsWith("https://")) {
    return location;
  }
  if (location.startsWith("/")) {
    return `https://api.addons.microsoftedge.microsoft.com${location}`;
  }
  return `${fallbackBase}/${location}`;
}

async function waitForOperation(
  label: string,
  opUrl: string,
  headers: Record<string, string>
): Promise<void> {
  for (let attempt = 1; attempt <= POLL_LIMIT; attempt++) {
    const res = await fetch(opUrl, { headers });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`[Edge] 查询${label}状态失败 (${res.status}): ${text}`);
    }

    const data = JSON.parse(text) as { status?: string; message?: string };
    const status = (data.status ?? "").toLowerCase();

    if (status === "succeeded") {
      console.log(`✅ [Edge] ${label}成功${data.message ? `：${data.message}` : ""}`);
      return;
    }
    if (status === "failed") {
      throw new Error(`[Edge] ${label}失败: ${text}`);
    }

    console.log(`⏳ [Edge] ${label}处理中（状态: ${data.status ?? "Pending"}，轮询 ${attempt}/${POLL_LIMIT}）...`);
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  throw new Error(`[Edge] 等待${label}超时`);
}

/**
 * 发布扩展至 Microsoft Edge Add-ons (v1 REST API)
 */
export async function publishToEdge(options: EdgePublishOptions): Promise<void> {
  const env = requireEnvVars(
    ["EDGE_PRODUCT_ID", "EDGE_CLIENT_ID", "EDGE_API_KEY"],
    { EDGE_PRODUCT_ID: options.productId },
    options.envSource
  );

  if (options.checkOnly) {
    console.log(`✅ [Edge] 凭据检查通过 (Product ID: ${env.EDGE_PRODUCT_ID})`);
    return;
  }

  const authHeaders: Record<string, string> = {
    Authorization: `ApiKey ${env.EDGE_API_KEY}`,
    "X-ClientID": env.EDGE_CLIENT_ID,
  };

  const zipBuffer = fs.readFileSync(options.zipPath);

  console.log(`🚀 [Edge] 正在上传扩展包 (Product ID: ${env.EDGE_PRODUCT_ID})...`);
  const uploadRes = await fetch(
    `${EDGE_API_ROOT}/products/${env.EDGE_PRODUCT_ID}/submissions/draft/package`,
    {
      method: "POST",
      headers: {
        ...authHeaders,
        "Content-Type": "application/zip",
      },
      body: zipBuffer,
    }
  );

  if (!uploadRes.ok) {
    throw new Error(`[Edge] 上传请求失败 (${uploadRes.status}): ${await uploadRes.text()}`);
  }

  const uploadLocation = uploadRes.headers.get("location");
  if (!uploadLocation) {
    throw new Error("[Edge] 上传响应头缺少 Location 操作地址");
  }

  await waitForOperation(
    "扩展包上传与校验",
    resolveOperationUrl(
      uploadLocation,
      `${EDGE_API_ROOT}/products/${env.EDGE_PRODUCT_ID}/submissions/draft/package/operations`
    ),
    authHeaders
  );

  if (options.uploadOnly) {
    console.log("ℹ️ [Edge] 已指定 --upload-only，草稿包已上传，未提交审核。");
    return;
  }

  console.log("📬 [Edge] 正在提交 Edge 商店审核...");
  const submitRes = await fetch(
    `${EDGE_API_ROOT}/products/${env.EDGE_PRODUCT_ID}/submissions`,
    {
      method: "POST",
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ notes: options.notes || "Version update" }),
    }
  );

  if (!submitRes.ok) {
    throw new Error(`[Edge] 提交审核请求失败 (${submitRes.status}): ${await submitRes.text()}`);
  }

  const submitLocation = submitRes.headers.get("location");
  if (!submitLocation) {
    throw new Error("[Edge] 提交响应头缺少 Location 操作地址");
  }

  await waitForOperation(
    "提交审核",
    resolveOperationUrl(
      submitLocation,
      `${EDGE_API_ROOT}/products/${env.EDGE_PRODUCT_ID}/submissions/operations`
    ),
    authHeaders
  );

  console.log("🎉 [Edge] 新版本已成功提交 Edge 商店审核！");
}
