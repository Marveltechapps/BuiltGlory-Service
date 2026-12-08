import fs from "node:fs/promises";
import path from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";
import { domainError } from "../modules/error/index.js";
const documentTypes = ["application/pdf", "image/jpeg", "image/jpg", "image/png"];
const imageTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const mediaTypes = [...imageTypes, "video/mp4"];
const clean = (value) => String(value || "").trim();
const bucketName = (value) => {
  const bucket = clean(value);
  const arnMatch = bucket.match(/^arn:aws:s3:::(.+)$/);
  return arnMatch ? arnMatch[1] : bucket;
};
const credentials = () => {
  const accessKeyId = clean(env.AWS_ACCESS_KEY_ID);
  const secretAccessKey = clean(env.AWS_SECRET_ACCESS_KEY);
  return accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined;
};
const client = () => {
  if (!bucketName(env.AWS_S3_BUCKET)) throw domainError("S3 bucket is not configured.");
  return new S3Client({ region: clean(env.AWS_REGION) || "ap-south-1", credentials: credentials() });
};
const bucketFor = (quarantine = false) => bucketName(quarantine && env.QUARANTINE_S3_BUCKET ? env.QUARANTINE_S3_BUCKET : env.AWS_S3_BUCKET);
export const s3ObjectUrl = ({ bucket = bucketFor(false), key }) => `https://${bucket}.s3.${clean(env.AWS_REGION) || "ap-south-1"}.amazonaws.com/${encodeURIComponent(key).replace(/%2F/g, "/")}`;

export const LOCAL_UPLOADS_ROUTE = "/local-uploads";
export const isLocalStorage = () => env.STORAGE_DRIVER === "local";
export const localStorageRoot = () => path.resolve(env.LOCAL_STORAGE_DIR || ".local-uploads");
const localPublicBase = () => (clean(env.LOCAL_STORAGE_PUBLIC_URL) || `http://localhost:${env.PORT}${LOCAL_UPLOADS_ROUTE}`).replace(/\/$/, "");
const localPath = (key) => {
  const root = localStorageRoot();
  const target = path.resolve(root, String(key));
  if (!target.startsWith(root + path.sep)) throw domainError("Invalid storage key.");
  return target;
};
const localUrl = (key) => `${localPublicBase()}/${encodeURIComponent(key).replace(/%2F/g, "/")}`;

export const storageKeyFromUrl = (url) => {
  const value = clean(url);
  if (!value) return "";
  if (isLocalStorage() && value.startsWith(`${localPublicBase()}/`)) return decodeURIComponent(value.slice(localPublicBase().length + 1));
  const bucket = bucketFor(false);
  if (value.startsWith(`s3://${bucket}/`)) return value.slice(`s3://${bucket}/`.length);
  try {
    const parsed = new URL(value);
    const hostPrefix = `${bucket}.s3.`;
    if (parsed.hostname.startsWith(hostPrefix)) return decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
  return "";
};
export const validateUpload = ({ purpose, mimeType, sizeBytes }) => {
  const allowed = purpose === "property_media" ? mediaTypes : purpose === "profile_photo" ? imageTypes : documentTypes;
  if (!allowed.includes(mimeType)) throw domainError("Unsupported file type.");
  if (sizeBytes > 25 * 1024 * 1024) throw domainError("File size exceeds 25MB.");
};
export const scanBuffer = async ({ buffer }) => {
  if (env.MALWARE_SCANNER_MODE === "disabled") return { status: "pending", reason: "Scanner disabled" };
  const sample = buffer?.toString("utf8", 0, Math.min(buffer.length, 2048)) || "";
  if (sample.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")) return { status: "infected", reason: "Malware test signature detected" };
  return { status: "clean" };
};
export const uploadBuffer = async ({ key, mimeType, buffer, quarantine = false }) => {
  if (isLocalStorage()) {
    const target = localPath(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer);
    return localUrl(key);
  }
  const bucket = bucketFor(quarantine);
  await client().send(new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: mimeType, Body: buffer, Metadata: { quarantine: quarantine ? "true" : "false" } }));
  return s3ObjectUrl({ bucket, key });
};
export const deleteObject = async ({ key }) => {
  if (!key) return;
  if (isLocalStorage()) {
    await fs.rm(localPath(key), { force: true });
    return;
  }
  await client().send(new DeleteObjectCommand({ Bucket: bucketFor(false), Key: key }));
};
/** Local storage has no presigned PUT; clients fall back to multipart POST /documents. */
export const createUploadUrl = async ({ key, mimeType }) => (isLocalStorage() ? undefined : getSignedUrl(client(), new PutObjectCommand({ Bucket: bucketFor(false), Key: key, ContentType: mimeType }), { expiresIn: 900 }));
export const createReadUrl = async ({ key, expiresIn = 900 }) => (isLocalStorage() ? localUrl(key) : getSignedUrl(client(), new GetObjectCommand({ Bucket: bucketFor(false), Key: key }), { expiresIn: Math.min(Number(expiresIn) || 900, 900) }));