# 生成变异版 routes.mjs：python3 mutate.py <输出目录>；每个变体一个子目录（整份 sites/functions 拷过去再改一处）
import shutil, sys, os
SRC = '/Users/zy/Personal/引力切片GravitySlice/sites/functions'
out = sys.argv[1]
MUTANTS = {
  # A：同感数只写一次、不再核对
  'like_no_verify': [(
    """    let count = await store.likeCount(postId)
    for (let round = 0; round < LIKE_SETTLE_ROUNDS; round += 1) {""",
    """    let count = await store.likeCount(postId)
    await store.updatePost(postId, { like_count: count })
    if (count >= 0) return count
    for (let round = 0; round < LIKE_SETTLE_ROUNDS; round += 1) {""")],
  # B：先数总量、后写本行（读后写）
  'bytes_read_before_insert': [(
    """    try {
      await sweepImages(nowMs)
      await store.insertImage(row)""",
    """    let preRows
    try {
      await sweepImages(nowMs)
      preRows = await store.imageByteRows()
      await store.insertImage(row)"""), (
    """      const rows = await store.imageByteRows()
      const others""",
    """      const rows = preRows
      const others""")],
  # C：每日发帖只预判、不做写后复核
  'post_no_recheck': [(
    "claimVisitorBucket('post', postExceeded, postOver, me, nowMs)",
    "claimVisitorBucket('post', postExceeded, () => false, me, nowMs)")],
  # D：认领不带 status 条件
  'claim_no_status': [(
    "upload.uploadId, { status: 'ready', uploader_id: me.id }",
    "upload.uploadId, { uploader_id: me.id }")],
}
for name, reps in MUTANTS.items():
  d = os.path.join(out, name)
  shutil.rmtree(d, ignore_errors=True)
  shutil.copytree(SRC, d)
  p = os.path.join(d, 'routes.mjs')
  s = open(p, encoding='utf-8').read()
  for a, b in reps:
    assert a in s, (name, a[:60])
    s = s.replace(a, b, 1)
  open(p, 'w', encoding='utf-8').write(s)
  print(name)
