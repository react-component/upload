---
title: customRequest
nav:
  title: Demo
  path: /demo
---

With `multiple`, `customRequest` is called separately for each file that proceeds to upload, not once with an array of files. Use `onBatchStart` to inspect the batch after file processing and before per-file requests start. Each entry contains the original `file` and its processed `parsedFile`, which is `null` if `beforeUpload` returns `false` or rejects.

<code src="../examples/customRequest.tsx"></code>
