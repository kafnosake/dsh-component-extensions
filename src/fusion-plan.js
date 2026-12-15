// Walk from all direct grants together. A dependency may be reached through
// several parents, but gets one mounted instance at its shallowest depth.
export function fusionPlan(links,owner,grants=[],usable=()=>true) {
  const direct=new Set([owner,...grants])
  const children=new Map()
  for (const [a,b] of links) {
    if (!children.has(a)) children.set(a,new Set())
    children.get(a).add(b)
  }
  const mounted=new Set(direct), tabs=new Set(direct), related=[]
  // Set iteration visits newly added keys once, including in old cyclic catalogs.
  for (const parent of mounted) {
    for (const child of children.get(parent) || []) {
      if (direct.has(parent) && direct.has(child)) continue
      if (!mounted.has(child) && !usable(child)) continue
      mounted.add(child)
      if (direct.has(parent)) tabs.add(child)
      related.push([parent,child])
    }
  }
  return {keys:[...mounted],tabs:[...tabs],direct:[...direct],links:related}
}

export function checkFusion(links,owner,guest) {
  if (fusionPlan(links,guest).keys.includes(owner)) throw Error('这两个组件会形成循环依赖，无法融合。')
}
