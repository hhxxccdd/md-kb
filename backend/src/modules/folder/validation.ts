import { throwBusinessError } from "../../utils/throwError";

const MAX_DATABASE_ID = 2_147_483_647;

function isDatabaseId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value > 0 && value <= MAX_DATABASE_ID;
}

export function readResourceId(value: unknown, resource: string) {
  const id = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!isDatabaseId(id)) return throwBusinessError(`无效的${resource} ID`);
  return id;
}

function readField(body: unknown, key: string): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).length !== 1 || !Object.prototype.hasOwnProperty.call(body, key)) {
    throwBusinessError(`请求体必须且只能包含 ${key}`);
  }
  return (body as Record<string, unknown>)[key];
}

export function readFolderName(body: unknown) {
  const value = readField(body, "name");
  if (typeof value !== "string") return throwBusinessError("文件夹名称必须是文本");
  const name = value.trim();
  if (!name || [...name].length > 50) throwBusinessError("文件夹名称须为 1–50 个字符");
  return name;
}

export function readFolderTarget(body: unknown) {
  const value = readField(body, "folder_id");
  if (value !== null && !isDatabaseId(value)) return throwBusinessError("无效的目标文件夹 ID");
  return value;
}

export function requireNoQuery(query: object) {
  if (Object.keys(query).length > 0) throwBusinessError("不支持的查询参数");
}

export function readUnfiledFilter(query: Record<string, unknown>) {
  const keys = Object.keys(query);
  if (keys.length === 0) return false;
  if (keys.length === 1 && query.unfiled === "true") return true;
  return throwBusinessError("仅支持 unfiled=true 查询参数");
}
