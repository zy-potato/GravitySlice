/**
 * 站点实现契约测试（docs/DATA.md §12.5、§13）：同一组 DataApi 用例跑三份实现之外的两份站点路径：
 * 1) 测试用最小适配器 + routes.mjs + 假数据库；
 * 2) 真实 createSiteApi（注入 fetch → handler）+ routes.mjs + 假数据库。
 */
import { application } from '../../sites/functions/routes.mjs'
import { defineContractSuite } from '../support/contract-suite'
import { createSiteApiImpl, createSiteImpl, type SiteApplication } from '../support/site-impl'

defineContractSuite(createSiteImpl({ application: application as SiteApplication }))
defineContractSuite(createSiteApiImpl({ application: application as SiteApplication }))
