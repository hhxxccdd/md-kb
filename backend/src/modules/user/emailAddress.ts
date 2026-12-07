import { throwBusinessError } from "../../utils/throwError";

const localPart = /^[a-z\d!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-z\d!#$%&'*+/=?^_\x60{|}~-]+)*$/i;
const domainLabel = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
// Match the existing MySQL email column.
const MAX_EMAIL_LENGTH = 191;

export function requireEmailAddress(value: unknown): string {
  if (typeof value !== "string") return throwBusinessError("请输入有效的邮箱地址");

  const address = value.trim();
  const parts = address.split("@");
  if (address.length > MAX_EMAIL_LENGTH || parts.length !== 2) {
    return throwBusinessError("请输入有效的邮箱地址");
  }

  const [local, domain] = parts;
  const labels = domain.split(".");
  if (local.length > 64 || !localPart.test(local)
    || labels.length < 2 || !labels.every((label) => domainLabel.test(label))) {
    return throwBusinessError("请输入有效的邮箱地址");
  }

  return local + "@" + domain.toLowerCase();
}
