import { createDatabaseClient, createSiteContext, errorResponse, BackendError } from './_qoder/backend.mjs';
import { application } from './routes.mjs';

// 薄壳：全部业务逻辑在 routes.mjs。_qoder/backend.mjs 由 Qoder 部署时提供，本地没有。
// dev 保持 false；排查可信 IP 请求头时（DATA §12.5）临时改成 true，查完改回。
const handle = application({ db: createDatabaseClient(), BackendError, dev: false });

Deno.serve(async request => {
  let context;
  try {
    context = createSiteContext(request);
    return await handle(context);
  } catch (error) {
    return errorResponse(error, context?.requestId);
  }
});
