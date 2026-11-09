import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const bucketName = process.env.S3_BUCKET ?? 'filekit-private';
const configuredAccessKey = process.env.S3_ACCESS_KEY;
const configuredSecretKey = process.env.S3_SECRET_KEY;
if (process.env.NODE_ENV === 'production' && (!configuredAccessKey || !configuredSecretKey)) {
  throw new Error('S3_ACCESS_KEY and S3_SECRET_KEY must be configured in production');
}

export const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  region: process.env.S3_REGION ?? 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: configuredAccessKey ?? 'filekit-local',
    secretAccessKey: configuredSecretKey ?? 'filekit-local-secret-change-me',
  },
});

export async function ensureBucket(): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucketName }));
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 404 && status !== 400) throw error;
    await s3.send(new CreateBucketCommand({ Bucket: bucketName }));
  }
}

export async function deleteObject(key: string | null | undefined): Promise<void> {
  if (key) await s3.send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }));
}

export async function storePdf(key: string, body: Buffer): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: body,
    ContentLength: body.length,
    ContentType: 'application/pdf',
  }));
}

export async function getPdf(key: string) {
  return s3.send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
}
