import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseEnvContent } from "../src/env.js";
import { patchFirefoxManifest } from "../src/stores/firefox.js";
import { inspectExtensionZip } from "../src/zip.js";

test("parseEnvContent 支持注释、export、引号和行内注释", () => {
  const raw = `
# 注释行
CHROME_EXTENSION_ID=abcdefg
export EDGE_PRODUCT_ID="prod-123"
AMO_JWT_ISSUER='user:123:456'
EDGE_API_KEY=secret_key # 行内注释
`;
  const parsed = parseEnvContent(raw);
  assert.equal(parsed.CHROME_EXTENSION_ID, "abcdefg");
  assert.equal(parsed.EDGE_PRODUCT_ID, "prod-123");
  assert.equal(parsed.AMO_JWT_ISSUER, "user:123:456");
  assert.equal(parsed.EDGE_API_KEY, "secret_key");
});

test("patchFirefoxManifest 自动修补 MV3 兼容属性", () => {
  const input = {
    manifest_version: 3,
    name: "Demo",
    version: "1.0.0",
    update_url: "https://clients2.google.com/service/update2/crx",
    background: { service_worker: "bg.js" },
    browser_specific_settings: {
      gecko: {
        id: "demo@example.com",
        strict_min_version: "120.0",
        data_collection_permissions: { required: ["none"] },
      },
    },
  };

  const out = patchFirefoxManifest(input);
  assert.equal("update_url" in out, false);
  assert.deepEqual(out.background.scripts, ["bg.js"]);
  assert.equal(out.browser_specific_settings.gecko.strict_min_version, "140.0");
  // 确保不修改原始对象
  assert.equal("update_url" in input, true);
});

test("inspectExtensionZip 正确校验合法 ZIP 与缺失 _locales 报错", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-publish-test-"));
  try {
    const extDir = path.join(tmpDir, "ext");
    fs.mkdirSync(path.join(extDir, "_locales", "zh_CN"), { recursive: true });
    fs.writeFileSync(
      path.join(extDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "__MSG_extName__",
        version: "2.3.4",
        default_locale: "zh_CN",
      })
    );
    fs.writeFileSync(
      path.join(extDir, "_locales", "zh_CN", "messages.json"),
      JSON.stringify({ extName: { message: "测试扩展" } })
    );

    const okZip = path.join(tmpDir, "ok.zip");
    execFileSync("zip", ["-rq", okZip, "."], { cwd: extDir });

    const info = inspectExtensionZip(okZip);
    assert.equal(info.version, "2.3.4");
    assert.equal(info.manifestVersion, 3);
    assert.equal(info.defaultLocale, "zh_CN");

    // 移除 _locales 后应报错
    fs.rmSync(path.join(extDir, "_locales"), { recursive: true, force: true });
    const badZip = path.join(tmpDir, "bad.zip");
    execFileSync("zip", ["-rq", badZip, "."], { cwd: extDir });
    assert.throws(() => inspectExtensionZip(badZip), /缺少 _locales\/zh_CN\/messages\.json/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
