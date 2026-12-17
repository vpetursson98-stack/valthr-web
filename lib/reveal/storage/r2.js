'use strict';
// Cloudflare R2 (or any S3-compatible bucket). The bucket must be private:
// every read goes through a short-lived presigned URL.
const config = require('../config');

const c = config.storage.r2;
let client, sdk, presigner;
function s3() {
  if (!client) {
    sdk = require('@aws-sdk/client-s3');
    presigner = require('@aws-sdk/s3-request-presigner');
    client = new sdk.S3Client({
      region: 'auto',
      endpoint: c.endpoint || `https://${c.accountId}${c.jurisdiction === 'eu' ? '.eu' : ''}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    });
  }
  return client;
}
const presign = (cmd, expiresIn) => presigner.getSignedUrl(s3(), cmd, { expiresIn });

module.exports = {
  name: 'r2',
  supportsMultipart: true,

  async put(key, buffer, contentType) {
    await s3().send(new sdk.PutObjectCommand({ Bucket: c.bucket, Key: key, Body: buffer, ContentType: contentType }));
    return { key, bytes: buffer.length, contentType };
  },
  async get(key) {
    const r = await s3().send(new sdk.GetObjectCommand({ Bucket: c.bucket, Key: key }));
    return Buffer.from(await r.Body.transformToByteArray());
  },
  stream(key) {
    const { PassThrough } = require('stream');
    const pass = new PassThrough();
    s3().send(new sdk.GetObjectCommand({ Bucket: c.bucket, Key: key }))
      .then((r) => r.Body.pipe(pass))
      .catch((e) => pass.destroy(e));
    return pass;
  },
  async head(key) {
    try {
      const r = await s3().send(new sdk.HeadObjectCommand({ Bucket: c.bucket, Key: key }));
      return { bytes: r.ContentLength };
    } catch { return null; }
  },
  async remove(key) {
    await s3().send(new sdk.DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
  },
  async removePrefix(prefix) {
    let token;
    do {
      const list = await s3().send(new sdk.ListObjectsV2Command({ Bucket: c.bucket, Prefix: prefix, ContinuationToken: token }));
      const objs = (list.Contents || []).map((o) => ({ Key: o.Key }));
      if (objs.length) await s3().send(new sdk.DeleteObjectsCommand({ Bucket: c.bucket, Delete: { Objects: objs } }));
      token = list.IsTruncated ? list.NextContinuationToken : null;
    } while (token);
  },
  async uploadUrl(key, contentType) {
    s3();
    return presign(new sdk.PutObjectCommand({ Bucket: c.bucket, Key: key, ContentType: contentType }), 3600);
  },
  async readUrl(key, { ttl = config.signedUrlTtl, filename } = {}) {
    s3();
    // Round the signing time so repeated requests inside one window get the
    // same URL and the browser cache can hit.
    const window = ttl * 1000;
    const signingDate = new Date(Math.floor(Date.now() / window) * window);
    const cmd = new sdk.GetObjectCommand({
      Bucket: c.bucket, Key: key,
      ResponseContentDisposition: filename ? `attachment; filename="${filename.replace(/"/g, '')}"` : undefined,
      ResponseCacheControl: `private, max-age=${ttl}`,
    });
    return presigner.getSignedUrl(s3(), cmd, { expiresIn: ttl * 2, signingDate });
  },

  // ---- Multipart (large files) ----
  async createMultipart(key, contentType) {
    const r = await s3().send(new sdk.CreateMultipartUploadCommand({ Bucket: c.bucket, Key: key, ContentType: contentType }));
    return r.UploadId;
  },
  async partUrl(key, uploadId, partNumber) {
    s3();
    return presign(new sdk.UploadPartCommand({ Bucket: c.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), 3600);
  },
  async completeMultipart(key, uploadId, parts) {
    await s3().send(new sdk.CompleteMultipartUploadCommand({
      Bucket: c.bucket, Key: key, UploadId: uploadId,
      MultipartUpload: { Parts: parts.map((p) => ({ ETag: p.etag, PartNumber: p.partNumber })) },
    }));
  },
  async abortMultipart(key, uploadId) {
    await s3().send(new sdk.AbortMultipartUploadCommand({ Bucket: c.bucket, Key: key, UploadId: uploadId }));
  },

  mount() {},
};
