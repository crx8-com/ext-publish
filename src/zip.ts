import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface ZipInspectResult {
  zipPath: string;
  sizeBytes: number;
  name: string;
  version: string;
  manifestVersion: number;
  defaultLocale?: string;
  warnings: string[];
}

/**
 * 校验扩展 ZIP 包的完整性与顶层 manifest.json / _locales 结构
 */
export function inspectExtensionZip(zipFile: string): ZipInspectResult {
  const absPath = path.resolve(zipFile);
  if (!fs.existsSync(absPath)) {
    throw new Error(`发布包不存在: ${absPath}`);
  }

  const stat = fs.statSync(absPath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`发布包不是有效的非空文件: ${absPath}`);
  }

  let fileListRaw: string;
  try {
    fileListRaw = execFileSync("unzip", ["-Z1", absPath], { encoding: "utf8" });
  } catch (err) {
    throw new Error(`无法读取 ZIP 包内容（请确认已安装 unzip 且文件未损坏）: ${(err as Error).message}`);
  }

  const entries = fileListRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!entries.includes("manifest.json")) {
    throw new Error(
      `ZIP 顶层缺少 manifest.json（注意不要把外层项目目录一起打进压缩包）: ${absPath}`
    );
  }

  const manifestRaw = execFileSync("unzip", ["-p", absPath, "manifest.json"], {
    encoding: "utf8",
  });

  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(manifestRaw) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`manifest.json 解析失败: ${(err as Error).message}`);
  }

  const version = String(manifest.version ?? "").trim();
  const name = String(manifest.name ?? "").trim();
  const manifestVersion = Number(manifest.manifest_version ?? 0);
  const defaultLocale =
    typeof manifest.default_locale === "string" ? manifest.default_locale.trim() : undefined;

  if (!version) {
    throw new Error("manifest.json 缺少有效的 version 字段");
  }

  const warnings: string[] = [];

  // Edge 商店对 default_locale 有强校验，缺少对应语言包会导致静默失败
  if (defaultLocale) {
    const localeFile = `_locales/${defaultLocale}/messages.json`;
    if (!entries.includes(localeFile)) {
      throw new Error(
        `manifest.json 声明了 default_locale="${defaultLocale}"，但 ZIP 中缺少 ${localeFile}`
      );
    }
  }

  const suspicious = entries.filter(
    (f) => f.endsWith(".DS_Store") || f.endsWith(".md") || f.startsWith(".git/")
  );
  if (suspicious.length > 0) {
    warnings.push(
      `ZIP 中包含多余文件（共 ${suspicious.length} 个，如 ${suspicious.slice(0, 3).join(", ")}），建议打包时排除`
    );
  }

  return {
    zipPath: absPath,
    sizeBytes: stat.size,
    name,
    version,
    manifestVersion,
    defaultLocale,
    warnings,
  };
}
