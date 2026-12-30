// 测试侧只复用正式绑定模型，避免形成第二套发布后校验语义。
export {
  canonicalReceiptDigest,
  validateArchiveReceipt,
  validateCanonicalReceipt,
  validateConsumerSmokeReceipt,
  validatePackageTarballReadback,
  validatePostPublishEvidence,
} from '../../../scripts/release/lib/post-publish-binding.mjs';
