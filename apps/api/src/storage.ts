import { S3Client } from "bun";
import type { Config } from "./config";

/**
 * Object storage behind a minimal adapter: MinIO locally, any S3-compatible service in
 * production (credentials swap only). Keys are stored in the DB; public URLs are built
 * at the edge (the local bucket has anonymous read enabled by the minio-init sidecar).
 */
export interface Storage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  publicUrl(key: string): string;
}

export function createStorage(config: Config): Storage {
  const s3 = new S3Client({
    endpoint: config.S3_ENDPOINT,
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
    bucket: config.S3_BUCKET,
  });
  return {
    async put(key, bytes, contentType) {
      await s3.write(key, bytes, { type: contentType });
    },
    publicUrl(key) {
      return `${config.S3_PUBLIC_URL}/${key}`;
    },
  };
}
