// A component may supply one bounded stroke, never markup, a URL or CSS.
const glyphs = {
  timer:['#de5638','M9 3h6M12 6a8 8 0 1 0 .01 0M12 10v4l3 2M18 8l2-2',/番茄|时间|时钟|计时|倒数|timer|clock|focus/i],
  canvas:['#7553d6','M3 4h6v6H3zM15 14h6v6h-6zM9 7h4q3 0 3 3v4M6 10v4q0 3 3 3h6',/连线|画布|工作流|节点|canvas|flow/i],
  gallery:['#228472','M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8h.1',/画廊|图像|图片|相册|绘画|gallery|image/i],
  chart:['#3876bd','M4 4v16h16M8 15v-4m5 4V5m5 10V9',/看板|图表|统计|可视化|数据|chart|dashboard/i],
  calendar:['#c56a15','M4 6h16v14H4zM8 3v5m8-5v5M4 11h16m-11 4 2 2 4-4',/日历|待办|任务|打卡|计划|calendar|task|todo/i],
  notes:['#916444','M5 4h14v16H5zM9 4v16m3-11h4m-4 4h3',/便签|笔记|文档|阅读|日记|文本|notes?|book/i],
  music:['#be4785','M10 17V6l10-2v11m-10 2a3 3 0 1 1-3-3h3m10 1a3 3 0 1 1-3-3h3',/音乐|音频|声音|music|audio/i],
  video:['#b6425e','M3 6h12v12H3zM15 10l6-3v10l-6-3z',/视频|剪辑|动画|video|movie/i],
  code:['#47659d','M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',/编程|代码|开发|终端|code|terminal/i],
  calculator:['#157d93','M4 7h6M7 4v6M14 7h6M5 14l5 5M5 19l5-5m4 1h6m-6 4h6',/计数|计算|账|数学|counter|calc/i],
  panel:['#576bb7','M3 4h18v16H3zM3 10h18m-11 0v10',/$^/],
}
export const presets = Object.keys(glyphs)

export function safeIcon(icon) {
  if (presets.includes(icon?.name)) return {name:icon.name}
  if (icon?.name === 'custom' && typeof icon.path === 'string' && icon.path.length <= 1024 &&
      /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9., +\-]{2,}$/.test(icon.path) &&
      typeof icon.color === 'string' && /^#[a-f0-9]{6}$/i.test(icon.color)) {
    return {name:'custom',color:icon.color,path:icon.path}
  }
  return null
}

export function iconFromHtml(html) {
  const header = html.slice(0,32768).split(/<\/head\s*>|<body\b/i)[0]
  for (const [tag] of header.matchAll(/<meta\s[^>]{1,1400}>/ig)) {
    const attrs = Object.create(null)
    for (const [,k,a,b,c] of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs[k.toLowerCase()] = a ?? b ?? c
    }
    if (attrs.name === 'dsh-icon') return safeIcon({name:attrs.content,path:attrs['data-path'],color:attrs['data-color']})
  }
  return null
}

export function iconFor(item) {
  const icon = safeIcon(item.icon)
  if (icon?.name === 'custom') return icon
  const name = icon?.name || presets.find(key=>glyphs[key][2].test(item.label)) || 'panel'
  const [color,path] = glyphs[name]
  return {name,color,path}
}
