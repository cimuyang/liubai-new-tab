export const MAX_SLOT = 99_999;
export const validSlot = (slot) => Number.isInteger(slot) && slot >= 0 && slot <= MAX_SLOT;

export function linkSlots(links) {
  const slots = new Map();
  const occupied = new Set();
  for (const link of links) {
    if (!validSlot(link.slot) || occupied.has(link.slot)) continue;
    slots.set(link, link.slot);
    occupied.add(link.slot);
  }
  let next = 0;
  for (const link of links) {
    if (slots.has(link)) continue;
    while (occupied.has(next)) next++;
    slots.set(link, next);
    occupied.add(next++);
  }
  return slots;
}

export function saveSlots(links) {
  for (const [link, slot] of linkSlots(links)) link.slot = slot;
}

// 固定位置模式下：同组拖到已有图标上互换位置；跨组拖到已有图标上自动落入最近空位，绝不把对方分组的图标反向换回原组。
export function placeLink(link, from, to, destination, fixed) {
  const oldIndex = from.links.indexOf(link);
  if (oldIndex < 0) return;
  if (fixed) {
    saveSlots(from.links);
    if (from !== to) saveSlots(to.links);
    if (validSlot(destination)) {
      const occupant = to.links.find((item) => item !== link && item.slot === destination);
      if (occupant && from === to) {
        occupant.slot = link.slot;
        link.slot = destination;
        return;
      }
      if (!occupant) {
        link.slot = destination;
      } else {
        delete link.slot;
      }
    } else if (from !== to) {
      delete link.slot;
    }
    if (from !== to) {
      from.links.splice(oldIndex, 1);
      to.links.push(link);
      saveSlots(to.links);
    }
    return;
  }

  from.links.splice(oldIndex, 1);
  if (from !== to) {
    if (from.links.some((item) => validSlot(item.slot))) saveSlots(from.links);
    delete link.slot;
  }
  to.links.splice(destination ?? to.links.length, 0, link);
}
