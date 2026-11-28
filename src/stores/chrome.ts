import fs from "node:fs";
import { requireEnvVars } from "../env.js";

export interface ChromePublishOptions {
  zipPath: string;
  extensionId?: string;
  uploadOnly?: boolean;
  checkOnly?: boolean;
  envSource?: string;
}

/**
 * 发布扩展至 Google Chrome Web Store (v1.1 API)
 */
export async function publishToChrome(options: ChromePublishOptions): Promise<void> {
  const env = requireEnvVars(
    ["CHROME_EXTENSION_ID", "CHROME_CLIENT_ID", "CHROME_CLIENT_SECRET", "CHROME_REFRESH_TOKEN"],
    { CHROME_EXTENSION_ID: options.extensionId },
    options.envSource
  );

  if (options.checkOnly) {
    console.log(`✅ [Chrome] 凭据检查通过 (Extension ID: ${env.CHROME_EXTENSION_ID})`);
    return;
  }

  console.log("🔑 [Chrome] 正在通过 Google OAuth2 获取 Access Token...");
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.CHROME_CLIENT_ID,
      client_secret: env.CHROME_CLIENT_SECRET,
      refresh_token: env.CHROME_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });

  const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`[Chrome] 获取 Access Token 失败: ${JSON.stringify(tokenData)}`);
  }

  const accessToken = tokenData.access_token;
  const zipBuffer = fs.readFileSync(options.zipPath);

  console.log(`🚀 [Chrome] 正在上传发布包 (Extension ID: ${env.CHROME_EXTENSION_ID})...`);
  const uploadRes = await fetch(
    `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${env.CHROME_EXTENSION_ID}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "x-goog-api-version": "2",
        "Content-Type": "application/zip",
      },
      body: zipBuffer,
    }
  );

  const uploadData = (await uploadRes.json()) as { uploadState?: string; itemError?: unknown };
  if (!uploadRes.ok || uploadData.uploadState !== "SUCCESS") {
    throw new Error(`[Chrome] 发布包上传失败: ${JSON.stringify(uploadData)}`);
  }
  console.log("✅ [Chrome] 发布包上传成功！");

  if (options.uploadOnly) {
    console.log("ℹ️ [Chrome] 已指定 --upload-only，草稿已保存，未提交审核。");
    return;
  }

  console.log("📬 [Chrome] 正在提交至 Chrome Web Store 审核...");
  const publishRes = await fetch(
    `https://www.googleapis.com/chromewebstore/v1.1/items/${env.CHROME_EXTENSION_ID}/publish`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "x-goog-api-version": "2",
        "Content-Length": "0",
      },
    }
  );

  const publishData = (await publishRes.json()) as { status?: string[]; statusDetail?: string[] };
  const statuses = publishData.status ?? [];
  if (!publishRes.ok || !statuses.some((s) => s.toUpperCase().includes("OK"))) {
    throw new Error(`[Chrome] 提交审核返回异常: ${JSON.stringify(publishData)}`);
  }

  console.log("🎉 [Chrome] 新版本已成功提交 Chrome Web Store 审核！");
}
