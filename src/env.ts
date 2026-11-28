import fs from "node:fs";
import path from "node:path";

/**
 * 解析 .env 文件文本内容为键值对
 */
export function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // 兼容 export KEY=VALUE 写法
    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = normalized.slice(0, eqIndex).trim();
    let value = normalized.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      // 未加引号时去除行内注释
      const commentIdx = value.indexOf(" #");
      if (commentIdx !== -1) {
        value = value.slice(0, commentIdx).trim();
      }
    }

    result[key] = value;
  }

  return result;
}

/**
 * 加载环境变量文件（已注入的 process.env 优先级高于文件）
 * @param explicitPath 用户通过 --env 显式指定的路径
 */
export function loadEnv(explicitPath?: string): { loadedFrom?: string } {
  if (explicitPath) {
    const absPath = path.resolve(explicitPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`指定的环境变量文件不存在: ${absPath}`);
    }
    const parsed = parseEnvContent(fs.readFileSync(absPath, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
    return { loadedFrom: absPath };
  }

  const defaultPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(defaultPath)) {
    const parsed = parseEnvContent(fs.readFileSync(defaultPath, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (process.env[k] === undefined) {
        process.env[k] = v;
      }
    }
    return { loadedFrom: defaultPath };
  }

  return {};
}

/**
 * 校验必需的环境变量是否已正确配置（排除空值与 your_* 占位符）
 */
export function requireEnvVars(
  keys: string[],
  overrides: Record<string, string | undefined> = {},
  loadedFrom?: string
): Record<string, string> {
  const values: Record<string, string> = {};
  const missing: string[] = [];

  for (const key of keys) {
    const val = (overrides[key] ?? process.env[key] ?? "").trim();
    if (!val || val.startsWith("your_")) {
      missing.push(key);
    } else {
      values[key] = val;
    }
  }

  if (missing.length > 0) {
    const sourceHint = loadedFrom ? `（当前已加载: ${loadedFrom}）` : "（未检测到 .env 文件，可通过 --env 指定）";
    throw new Error(`缺少或未正确配置环境变量: ${missing.join(", ")} ${sourceHint}`);
  }

  return values;
}
