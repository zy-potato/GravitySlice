import { createDatabaseClient, createSiteContext, errorResponse, BackendError } from './_qoder/backend.mjs';
import * as qoder from './_qoder/backend.mjs';
import { application } from './routes.mjs';

// 薄壳：全部业务逻辑在 routes.mjs。_qoder/backend.mjs 由 Qoder 部署时提供，本地没有。
// dev 保持 false；排查可信 IP 请求头（DATA §12.5）或跑存储探针 /api/_probe（DATA §28.1）时临时改成 true，查完改回。
// platform：平台模块的命名空间，只给 dev 探针列平台能力用；dev=false 时不会被读取。
// AMAP_KEY：高德 Web 服务 Key，在站点设置的密钥里填；没填时地点搜索返回 503，其余功能不受影响（DATA §19.2）。
// 模块加载时读一次；读取抛错（平台不允许此时读 env）也只当没填，不能让整个 /api 起不来。
function readAmapKey(): string {
  try {
    return Deno.env.get('AMAP_KEY') ?? '';
  } catch {
    return '';
  }
}
const handle = application({ db: createDatabaseClient(), BackendError, dev: false, amapKey: readAmapKey(), platform: qoder });

Deno.serve(async request => {
  let context;
  try {
    context = createSiteContext(request);
    return await handle(context);
  } catch (error) {
    return errorResponse(error, context?.requestId);
  }
});
