import type { ProjectArtStyleId } from "@/lib/projects/art-style";

export const filmFilters = ["精选", "古装", "都市", "动画"] as const;
export const styleFilters = ["全部", "真人", "国风", "动画"] as const;
export type Filter = (typeof filmFilters)[number] | (typeof styleFilters)[number];

export type Story = {
  style: ProjectArtStyleId;
  title: string;
  genre: string;
  tags: Filter[];
  focus: number;
  hook: string;
  scene: string;
  script: string[];
};

// Public editorial examples only. The creation link carries the preset ID alone.
export const stories: Story[] = [
  {
    style: "retro-hong-kong-cinema", title: "雾港来电", genre: "都市悬疑", tags: ["真人", "都市"], focus: 35,
    hook: "凌晨两点，车载电台播出了他明天的死讯。",
    scene: "深夜 · 海底隧道入口",
    script: ["雨刷停了一拍。收音机里的杂音突然消失。", "电台　明晨六时，的士司机陈默将死于这条隧道。", "后座的乘客探过身来。", "乘客　你也听见了？"],
  },
  {
    style: "chinese-comic", title: "烬长安", genre: "古装复仇", tags: ["古装", "动画", "国风"], focus: 53,
    hook: "城门落锁前，她要杀的人递来一把家门钥匙。",
    scene: "日暮 · 延平门",
    script: ["最后一声暮鼓敲响，红衣女子拔刀。", "黑衣人　你家那场火，有人活下来了。", "她低头。刀尖上悬着一把熔坏的铜钥匙。"],
  },
  {
    style: "east-asian-youth-film", title: "晴天来信", genre: "青春爱情", tags: ["都市", "真人"], focus: 42,
    hook: "毕业十年，她收到了自己从未寄出的情书。",
    scene: "午后 · 海边公路",
    script: ["夏禾追着一张信纸跑过堤岸。有人替她按住纸角。", "夏禾　你怎么还在这儿？", "男生抬头，穿着十年前那件校服。"],
  },
  {
    style: "cold-court-intrigue", title: "凤台令", genre: "宫廷权谋", tags: ["古装", "真人", "国风"], focus: 50,
    hook: "新后登基第一天，废后坐在帘后听政。",
    scene: "清晨 · 昭明殿",
    script: ["群臣跪拜，御座后的珠帘晃动了一下。", "新后　母亲，您早该入土了。", "一只戴着凤戒的手拨开珠帘。"],
  },
  {
    style: "cyberpunk-sci-fi", title: "第七感官", genre: "未来科幻", tags: ["都市", "真人"], focus: 39,
    hook: "她能看见别人的记忆，却找不到自己的昨天。",
    scene: "雨夜 · 记忆交易所",
    script: ["镜片亮起。街上每个行人头顶，都浮出同一张脸。", "系统　您的记忆已被售出。", "她抄下买家的名字。那是她自己的签名。"],
  },
  {
    style: "realistic-wuxia", title: "听雨楼", genre: "江湖恩仇", tags: ["古装", "真人", "国风"], focus: 56,
    hook: "他封刀七年，今夜却听见了自己的刀声。",
    scene: "子夜 · 竹林",
    script: ["三滴雨落下，第四声却是刀出鞘。", "刀客　这一招，我只教过一个人。", "竹叶分开。来人捧着一只小小的骨灰坛。"],
  },
  {
    style: "fantasy-3d-animation", title: "萤火岛", genre: "奇幻冒险", tags: ["动画"], focus: 45,
    hook: "岛上最后一点光，落在一只怕黑的小龙鼻尖。",
    scene: "黄昏 · 巨菇林",
    script: ["小龙刚要打喷嚏，萤火虫一把捏住它的鼻子。", "萤火虫　忍住！这一口火得留给太阳。", "远处，黑暗正沿着山脊一格格吞掉森林。"],
  },
  {
    style: "chinese-ink", title: "渡江人", genre: "水墨武侠", tags: ["古装", "国风", "动画"], focus: 34,
    hook: "一条不载活人的船，今夜等来了两个故人。",
    scene: "拂晓 · 白芦渡",
    script: ["江上没有风，缆绳却自己解开了。", "船夫　船钱一人一文，回程一条命。", "顾行舟摊开掌心，两枚铜钱还沾着血。"],
  },
  {
    style: "eastern-fantasy-3d", title: "云上九霄", genre: "仙侠奇缘", tags: ["古装", "国风", "动画"], focus: 68,
    hook: "他守了千年的天门，从人间被轻轻敲响。",
    scene: "日出 · 南天门",
    script: ["云瀑倒流。白发守门人把耳朵贴上门缝。", "女孩　爹，我找到回家的路了。", "他手中的天命簿落地，千页皆空。"],
  },
  {
    style: "cool-literary-film", title: "冬日回声", genre: "都市情感", tags: ["都市", "真人"], focus: 68,
    hook: "最后一班慢车上，她听见了故乡的海。",
    scene: "傍晚 · 临海列车",
    script: ["她将额头贴近车窗，玻璃上浮起一行小字。", "广播　下一站，白沙湾。", "她擦去雾气。那座车站在二十年前就拆了。"],
  },
  {
    style: "japanese-anime", title: "蓝色站台", genre: "青春奇幻", tags: ["动画"], focus: 37,
    hook: "每晚六点，站台上会多出一趟开往昨日的车。",
    scene: "夏日 · 海边车站",
    script: ["夕阳碰到海面的瞬间，时钟倒退了一格。", "站务员　今天也只买单程票吗？", "她点头，把一张泛黄的合照收进口袋。"],
  },
  {
    style: "soft-light-costume-romance", title: "桃花契", genre: "古装甜宠", tags: ["古装", "真人", "国风"], focus: 48,
    hook: "明日就要退婚，他却忽然能听见她的心声。",
    scene: "春日 · 侯府花园",
    script: ["她接过婚书，垂下眼帘。", "沈梨　但凭世子做主。", "世子忽然听见另一句。快签啊，马车还等着呢。"],
  },
  {
    style: "chinese-cool-mystery", title: "零点证人", genre: "刑侦悬疑", tags: ["都市", "真人"], focus: 42,
    hook: "监控里唯一的目击者，是三天后的他自己。",
    scene: "凌晨 · 旧医院",
    script: ["屏幕上，一个男人向镜头举起证件。", "警员　师父，这人的警号怎么跟您一样？", "画面中的男人低下头，对着话筒说，快跑。"],
  },
  {
    style: "dark-fantasy-cg", title: "永夜将明", genre: "暗黑奇幻", tags: ["动画"], focus: 57,
    hook: "最后一位守夜人，偷走了王国的月亮。",
    scene: "午夜 · 城堡露台",
    script: ["钟楼停摆，狼群没有发出一声嚎叫。", "守夜人　别出声，它睡着了。", "他解开斗篷，银色的月光从怀中溢出。"],
  },
  {
    style: "classic-hollywood", title: "红丝绒", genre: "年代谍战", tags: ["都市", "真人"], focus: 53,
    hook: "舞会最后一曲，三位客人都自称是她的丈夫。",
    scene: "夜晚 · 酒店大堂",
    script: ["乐队换了舞曲。她把三枚一模一样的戒指放在钢琴上。", "女郎　先生们，谁记得我们的婚礼？", "钢琴师停下了手。"],
  },
  {
    style: "beautiful-chinese-3d", title: "镜中春", genre: "东方奇幻", tags: ["古装", "动画", "国风"], focus: 51,
    hook: "她回头时，水中的倒影还在朝前走。",
    scene: "清晨 · 荷花池",
    script: ["水中人转过身，用口型说了两个字。", "阿月　身后？", "她猛然回头，岸上站满了和她一模一样的人。"],
  },
  {
    style: "urban-realism", title: "人间烟火", genre: "都市生活", tags: ["都市", "真人"], focus: 44,
    hook: "最后一单外卖，收货地址是她拆掉的老家。",
    scene: "上午 · 菜市场",
    script: ["摊主塞给她两只橘子。订单上的电话突然响起。", "电话　回来吃饭吧，别让你妈等急了。", "她停下车，十年没听过这个声音了。"],
  },
  {
    style: "2d-3d-anime", title: "追风少女", genre: "青春冒险", tags: ["都市", "动画"], focus: 44,
    hook: "她接到一份急件，要赶在列车出发前送给自己。",
    scene: "午后 · 城际高架桥",
    script: ["车轮碾过桥缝，包裹里传出熟悉的铃声。", "阿遥　我的手机怎么在里面？", "她低头。车把上那部手机也响了。"],
  },
  {
    style: "american-comic", title: "长空之外", genre: "飞行冒险", tags: ["动画"], focus: 42,
    hook: "飞越世界尽头，她看见了另一座机场。",
    scene: "黄昏 · 驾驶舱",
    script: ["跑道在云层上方亮起。", "塔台　欢迎返航。请确认失踪日期。", "她看了一眼仪表盘上的日历，年份在飞快倒退。"],
  },
  {
    style: "ultra-realistic-3d", title: "无人之巅", genre: "极地探险", tags: ["动画"], focus: 56,
    hook: "首登雪山的队员，在山顶捡到了一张全家福。",
    scene: "清晨 · 顶峰",
    script: ["岳川拔出冰镐，照片从冰缝里滑落。", "岳川　妈？", "照片背面，有他儿时歪歪扭扭写下的三个字。别回头。"],
  },
  {
    style: "classic-chinese-art", title: "纸上神仙", genre: "民间传奇", tags: ["动画", "国风", "古装"], focus: 38,
    hook: "年画里的神仙趁主人午睡，偷偷溜下了墙。",
    scene: "正午 · 书斋",
    script: ["神仙抖掉满身金粉，笛子刚吹响，画里的树也跟着往外爬。", "神仙　说好只放我一天假的！", "树上探出一个小脑袋。"],
  },
  {
    style: "chinese-mural", title: "飞天曲", genre: "丝路传奇", tags: ["动画", "国风", "古装"], focus: 50,
    hook: "她每弹错一个音，壁画上就会少一个人。",
    scene: "夜晚 · 石窟",
    script: ["琵琶断弦，画中舞者化作一捧细沙。", "乐师　师父，谱子最后一页是空的。", "空白处慢慢印出一行金字。"],
  },
  {
    style: "dark-horror", title: "暗室", genre: "惊悚悬疑", tags: ["真人"], focus: 53,
    hook: "这栋房子里，每晚都会多出一扇门。",
    scene: "深夜 · 走廊",
    script: ["灯影掠过墙面，第七扇门微微敞开。", "门内　别吹灯，我还在找你。", "她屏住呼吸，灯芯却自己灭了。"],
  },
  {
    style: "realistic", title: "海风无名", genre: "家庭情感", tags: ["真人"], focus: 49,
    hook: "父亲出海三十年，今天寄回了一把干燥的沙。",
    scene: "日落 · 海崖",
    script: ["她把沙子倒在手心，里面滚出一枚生锈的钥匙。", "母亲　是旧船的。", "山脚下传来一声汽笛。"],
  },
  {
    style: "high-key-studio-advertising", title: "最后一滴", genre: "都市奇幻", tags: ["都市"], focus: 50,
    hook: "这瓶香水只剩一滴，还能让他们重逢一分钟。",
    scene: "清晨 · 香水店",
    script: ["玻璃瓶在柜台上晃了两下。", "店主　这次还是去见他吗？", "她摇摇头。我想见见那年没走的自己。"],
  },
  {
    style: "industrial-texture", title: "钢铁之心", genre: "工业科幻", tags: ["都市"], focus: 53,
    hook: "停工十年的车间，突然交付了第一件订单。",
    scene: "凌晨 · 装配线",
    script: ["传送带上，一颗机械心脏开始跳动。", "值班员　订单是谁签的？", "打印机吐出一张发黄的纸，上面按着一个小小的手印。"],
  },
  {
    style: "stylized-3d", title: "钟表匠", genre: "温情奇幻", tags: ["动画"], focus: 43,
    hook: "老人修好最后一只怀表，镇上的时间停了。",
    scene: "傍晚 · 钟表铺",
    script: ["窗外的雨珠悬在半空。黄铜小鸟跳上桌面。", "小鸟　现在，您总有时间陪我了吧？", "老人摘下眼镜，轻轻点了点头。"],
  },
];

const featuredStyles: ProjectArtStyleId[] = [
  "cyberpunk-sci-fi", "eastern-fantasy-3d", "cool-literary-film",
  "fantasy-3d-animation", "soft-light-costume-romance", "chinese-comic",
];

export function getCollection(filter: Filter) {
  if (filter === "精选") return stories;
  if (filter === "全部") {
    const first = featuredStyles.map(id => stories.find(item => item.style === id)!);
    return [...first, ...stories.filter(item => !first.includes(item))];
  }
  return stories.filter(item => item.tags.includes(filter));
}

export function storyRow(collection: Story[], offset: number) {
  return [...collection.slice(offset), ...collection.slice(0, offset)].slice(0, 6);
}
