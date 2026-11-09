import type { SliceKey } from '@/data'

/**
 * 发起抽屉第 ② 步的常用短语与地标示例（界面文案，平台无关）。
 * 短语点一下就填进「一句话」，不超过 40 字；地标示例只做占位提示，提醒写模糊地标、不写门牌号。
 */
export const EMIT_PHRASES: Record<SliceKey, readonly string[]> = {
  'fresh-air': ['下楼走两圈，有人一起吗', '坐太久了，出来透口气', '晚饭后消消食', '楼下转一圈就回'],
  coffee: ['下午犯困，求一杯美式', '第二杯半价，来拼一单', '带电脑一起坐会儿', '聊聊天就好，不聊工作'],
  meal: ['一个人吃饭太无聊', '想吃火锅，两个人才好点', '附近新开的店，一起试试', '吃完就散，不尬聊'],
  basketball: ['半场 3v3 还缺人', '随便投投，水平不限', '打一小时就撤', '来个能防守的'],
  badminton: ['双打缺一个', '场地订好了，来就行', '新手也欢迎，慢慢打', '有拍子可以借'],
  gaming: ['五排缺一，来个辅助', '今晚上分，求稳一点', '娱乐局，输了不骂人', '开黑前先一起吃个饭'],
}

export const EMIT_PLACE_EXAMPLES: Record<SliceKey, string> = {
  'fresh-air': '比如：小区后门那排长椅',
  coffee: '比如：楼下那家咖啡店',
  meal: '比如：园区食堂门口',
  basketball: '比如：学校东门篮球场',
  badminton: '比如：体育馆二楼',
  gaming: '比如：网咖，或者线上',
}

/** 地标胶囊：点一下填进「约在哪」，免得手机上切输入法打字。都是模糊地标，不含门牌号 */
export const EMIT_PLACE_PHRASES: Record<SliceKey, readonly string[]> = {
  'fresh-air': ['楼下便利店门口', '小区后门长椅', '园区南门'],
  coffee: ['楼下那家咖啡店', '写字楼大堂', '书店二楼'],
  meal: ['园区食堂门口', '商场美食区', '地铁站出口'],
  basketball: ['学校东门篮球场', '小区篮球场', '体育公园'],
  badminton: ['体育馆二楼', '社区活动中心', '学校羽毛球馆'],
  gaming: ['线上', '楼下网咖', '宿舍楼大厅'],
}
