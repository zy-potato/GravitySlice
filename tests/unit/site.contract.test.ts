/**
 * 站点实现契约测试（docs/DATA.md §12.5）：routes.mjs + 假数据库 + 走 HTTP 的 DataApi 适配器，
 * 与内存实现跑同一组 DataApi 用例（tests/support/contract-suite.ts）。
 */
import { application } from '../../sites/functions/routes.mjs'
import { defineContractSuite } from '../support/contract-suite'
import { createSiteImpl, type SiteApplication } from '../support/site-impl'

defineContractSuite(createSiteImpl({ application: application as SiteApplication }))
