import { createDatabaseClient, createSiteContext, errorResponse, BackendError } from './_qoder/backend.mjs';
import { application } from './routes.mjs';

// 薄壳：全部业务逻辑在 routes.mjs。_qoder/backend.mjs 由 Qoder 部署时提供，本地没有。
// dev 保持 false；排查可信 IP 请求头时（DATA §12.5）临时改成 true，查完改回。
// AMAP_KEY：高德 Web 服务 Key，在站点设置的密钥里填；没填时地点搜索返回 503，其余功能不受影响（DATA §19.2）。
// 模块加载时读一次；读取抛错（平台不允许此时读 env）也只当没填，不能让整个 /api 起不来。
function readAmapKey(): string {
  try {
    return Deno.env.get('AMAP_KEY') ?? '';
  } catch {
    return '';
  }
}
const handle = application({ db: createDatabaseClient(), BackendError, dev: false, amapKey: readAmapKey() });

Deno.serve(async request => {
  let context;
  try {
    context = createSiteContext(request);
    return await handle(context);
  } catch (error) {
    return errorResponse(error, context?.requestId);
  }
});
