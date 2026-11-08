import type { City, Place, PlaceKind } from './types'

/** 城市中心（公开坐标），顺序即界面顺序。id 稳定不可改。 */
export const CITIES: readonly City[] = [
  { id: 'bj', name: '北京', lat: 39.9042, lng: 116.4074 },
  { id: 'sh', name: '上海', lat: 31.2304, lng: 121.4737 },
  { id: 'gz', name: '广州', lat: 23.1291, lng: 113.2644 },
  { id: 'sz', name: '深圳', lat: 22.5431, lng: 114.0579 },
  { id: 'hz', name: '杭州', lat: 30.2741, lng: 120.1551 },
  { id: 'cd', name: '成都', lat: 30.5728, lng: 104.0668 },
  { id: 'wh', name: '武汉', lat: 30.5928, lng: 114.3055 },
  { id: 'nj', name: '南京', lat: 32.0603, lng: 118.7969 },
]

type Row = [id: string, cityId: string, name: string, kind: PlaceKind, lat: number, lng: number, aliases?: string[]]

/**
 * 公开商圈 / 高校 / 地标的大致中心点；不收录住宅小区与门牌。
 * 'sh-peoples-square' 必须是首项（DEFAULT_PLACE）；M1 的 6 个 id 不得改动。
 */
const ROWS: Row[] = [
  // 上海（首项为默认）
  ['sh-peoples-square', 'sh', '人民广场', 'landmark', 31.2304, 121.4737],
  ['sh-lujiazui', 'sh', '陆家嘴', 'district', 31.2397, 121.4998],
  ['sh-xujiahui', 'sh', '徐家汇', 'district', 31.1937, 121.4376],
  ['sh-jingan-temple', 'sh', '静安寺', 'district', 31.2236, 121.4455],
  ['sh-wujiaochang', 'sh', '五角场', 'district', 31.3036, 121.5144, ['复旦', '同济']],
  ['sh-fudan', 'sh', '复旦大学邯郸校区', 'campus', 31.2988, 121.5035, ['复旦']],
  ['sh-sjtu-xuhui', 'sh', '上海交大徐汇校区', 'campus', 31.2020, 121.4300, ['交大']],
  ['sh-bund', 'sh', '外滩', 'landmark', 31.2400, 121.4900],
  ['sh-zhangjiang', 'sh', '张江', 'district', 31.2030, 121.5900, ['张江高科']],
  ['sh-hongqiao', 'sh', '虹桥枢纽', 'landmark', 31.1944, 121.3200, ['虹桥']],
  // 北京
  ['bj-guomao', 'bj', '国贸', 'district', 39.9087, 116.4605, ['CBD']],
  ['bj-zhongguancun', 'bj', '中关村', 'district', 39.9834, 116.3162],
  ['bj-wudaokou', 'bj', '五道口', 'district', 39.9926, 116.3376],
  ['bj-sanlitun', 'bj', '三里屯', 'district', 39.9340, 116.4550],
  ['bj-wangfujing', 'bj', '王府井', 'district', 39.9140, 116.4120],
  ['bj-xidan', 'bj', '西单', 'district', 39.9130, 116.3740],
  ['bj-pku', 'bj', '北京大学', 'campus', 39.9869, 116.3059, ['北大']],
  ['bj-tsinghua', 'bj', '清华大学', 'campus', 40.0000, 116.3260, ['清华']],
  ['bj-olympic-park', 'bj', '奥林匹克公园', 'landmark', 39.9930, 116.3970, ['奥森', '鸟巢']],
  ['bj-wangjing', 'bj', '望京', 'district', 39.9960, 116.4700],
  // 广州
  ['gz-tianhe-sports', 'gz', '天河体育中心', 'landmark', 23.1365, 113.3247, ['天河']],
  ['gz-zhujiang-newtown', 'gz', '珠江新城', 'district', 23.1190, 113.3230, ['花城广场']],
  ['gz-beijing-road', 'gz', '北京路', 'district', 23.1260, 113.2700],
  ['gz-canton-tower', 'gz', '广州塔', 'landmark', 23.1065, 113.3245, ['小蛮腰']],
  ['gz-sysu-south', 'gz', '中山大学南校区', 'campus', 23.0970, 113.2960, ['中大']],
  ['gz-tianhe-city', 'gz', '天河城', 'district', 23.1330, 113.3200, ['体育西']],
  ['gz-shangxiajiu', 'gz', '上下九', 'district', 23.1130, 113.2460],
  ['gz-university-town', 'gz', '大学城', 'campus', 23.0590, 113.3920, ['小谷围']],
  // 深圳
  ['sz-civic-center', 'sz', '市民中心', 'landmark', 22.5431, 114.0596],
  ['sz-coco-park', 'sz', '购物公园', 'district', 22.5390, 114.0270, ['福田', 'CocoPark']],
  ['sz-nanshan-hightech', 'sz', '科技园', 'district', 22.5400, 113.9530, ['南山']],
  ['sz-window-of-world', 'sz', '世界之窗', 'landmark', 22.5340, 113.9740],
  ['sz-luohu', 'sz', '罗湖口岸', 'landmark', 22.5320, 114.1150, ['罗湖']],
  ['sz-szu', 'sz', '深圳大学', 'campus', 22.5340, 113.9340, ['深大']],
  ['sz-shekou', 'sz', '蛇口', 'district', 22.4850, 113.9180],
  ['sz-ocean-city', 'sz', '欢乐海岸', 'district', 22.5260, 113.9860],
  // 杭州
  ['hz-west-lake', 'hz', '西湖', 'landmark', 30.2430, 120.1500],
  ['hz-wulin', 'hz', '武林广场', 'district', 30.2740, 120.1630, ['武林']],
  ['hz-binjiang', 'hz', '滨江', 'district', 30.2090, 120.2100],
  ['hz-zju-zijingang', 'hz', '浙江大学紫金港校区', 'campus', 30.3030, 120.0860, ['浙大', '紫金港']],
  ['hz-future-sci-city', 'hz', '未来科技城', 'district', 30.2900, 119.9900, ['阿里', '余杭']],
  ['hz-qianjiang-newtown', 'hz', '钱江新城', 'district', 30.2500, 120.2100],
  ['hz-hubin-yintai', 'hz', '湖滨银泰', 'district', 30.2570, 120.1640, ['湖滨']],
  ['hz-xixi-wetland', 'hz', '西溪湿地', 'landmark', 30.2700, 120.0550, ['西溪']],
  // 成都
  ['cd-chunxi', 'cd', '春熙路', 'district', 30.6570, 104.0810, ['太古里']],
  ['cd-tianfu-square', 'cd', '天府广场', 'landmark', 30.6570, 104.0660],
  ['cd-jinli', 'cd', '锦里', 'landmark', 30.6450, 104.0480, ['武侯祠']],
  ['cd-software-park', 'cd', '天府软件园', 'district', 30.5400, 104.0640, ['高新']],
  ['cd-uestc', 'cd', '电子科技大学', 'campus', 30.7500, 104.0000, ['电子科大']],
  ['cd-scu', 'cd', '四川大学望江校区', 'campus', 30.6300, 104.0830, ['川大']],
  ['cd-ifs', 'cd', '成都IFS', 'district', 30.6540, 104.0830, ['国金中心']],
  ['cd-dongjiao', 'cd', '东郊记忆', 'landmark', 30.6700, 104.1200],
  // 武汉
  ['wh-guanggu', 'wh', '光谷广场', 'district', 30.5070, 114.3990, ['光谷']],
  ['wh-jianghan-road', 'wh', '江汉路', 'district', 30.5830, 114.2900],
  ['wh-hankou-river', 'wh', '汉口江滩', 'landmark', 30.5900, 114.3000],
  ['wh-whu', 'wh', '武汉大学', 'campus', 30.5410, 114.3650, ['武大']],
  ['wh-hust', 'wh', '华中科技大学', 'campus', 30.5130, 114.4130, ['华科']],
  ['wh-east-lake', 'wh', '东湖', 'landmark', 30.5500, 114.3800],
  ['wh-wuchang-station', 'wh', '武昌火车站', 'landmark', 30.5280, 114.3170],
  ['wh-chuhe-hanjie', 'wh', '楚河汉街', 'district', 30.5570, 114.3400, ['汉街']],
  // 南京
  ['nj-xinjiekou', 'nj', '新街口', 'district', 32.0420, 118.7840],
  ['nj-confucius-temple', 'nj', '夫子庙', 'landmark', 32.0200, 118.7870],
  ['nj-nju-xianlin', 'nj', '南京大学仙林校区', 'campus', 32.1160, 118.9570, ['南大']],
  ['nj-xuanwu-lake', 'nj', '玄武湖', 'landmark', 32.0750, 118.7950],
  ['nj-hexi', 'nj', '河西', 'district', 32.0290, 118.7280, ['奥体']],
  ['nj-seu-jiulong', 'nj', '东南大学九龙湖校区', 'campus', 31.8890, 118.8190, ['东大']],
  ['nj-nanjing-south', 'nj', '南京南站', 'landmark', 31.9690, 118.7980],
  ['nj-jiangning-university-town', 'nj', '江宁大学城', 'campus', 31.9100, 118.8300],
]

export const PLACES: readonly Place[] = ROWS.map(([id, cityId, name, kind, lat, lng, aliases]) => ({
  id,
  cityId,
  name,
  kind,
  lat,
  lng,
  ...(aliases ? { aliases } : {}),
}))
