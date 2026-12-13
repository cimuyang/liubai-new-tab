import { clamp, h } from './dom.js';
import { MAX_SLOT, linkSlots } from './link-positions.js';

const MERGE_HOLD_MS = 420;
const TAB_HOVER_MS = 450;

export function bindLinkDrag(el, { layer, current, hasGroup, layout, fixed, preview, drop, merge }) {
  let cancel;
  el.addEventListener('pointerdown', (event) => {
    const source = event.target.closest('.tile');
    if (cancel || !source || event.button !== 0 || !event.isPrimary
      || document.documentElement.classList.contains('editing')) return;
    const from = current();
    const link = source.link;
    const rect = source.getBoundingClientRect();
    const events = new AbortController();
    const listen = { signal: events.signal, capture: true };
    const marker = h('span', { class: 'link-drop-marker', 'aria-hidden': 'true' });
    let ghost, tab, hover, mergeTimer, mergeTarget, mergeReady, frame, point, destination, accepts, dropTab;
    let indexedGroup, occupied;

    function clearMerge() {
      clearTimeout(mergeTimer);
      mergeTimer = 0;
      mergeTarget?.classList.remove('merge-target');
      mergeTarget = null;
      mergeReady = false;
    }

    function paint() {
      marker.hidden = true;
      accepts = false;
      dropTab = null;
      const { clientX: x, clientY: y } = point;
      const under = document.elementFromPoint(x, y);
      const nextTab = under?.closest('.tab');
      if (nextTab !== tab) {
        clearTimeout(hover);
        tab?.classList.remove('drop');
        tab = nextTab;
        if (tab && tab.group !== current()) {
          tab.classList.add('drop');
          hover = setTimeout(() => {
            if (!hasGroup(tab.group)) return;
            preview(tab.group);
            paint();
          }, TAB_HOVER_MS);
        }
      }
      // 直接拖到分组标签上松手即可移入该分组（保留悬停 450ms 进组精排）
      if (tab && tab.group !== from && hasGroup(tab.group)) {
        clearMerge();
        dropTab = tab.group;
        accepts = true;
        return;
      }
      if (!under || !el.contains(under)) {
        clearMerge();
        return;
      }
      accepts = true;
      const area = el.firstElementChild.getBoundingClientRect();
      marker.classList.remove('swap-marker');
      if (fixed()) {
        clearMerge();
        const { columns } = layout();
        const style = getComputedStyle(el.firstElementChild);
        const width = parseFloat(style.gridTemplateColumns);
        const height = parseFloat(style.gridTemplateRows);
        const dx = width + parseFloat(style.columnGap);
        const dy = height + parseFloat(style.rowGap);
        const col = clamp(Math.floor((x - area.left) / dx), 0, columns - 1);
        const row = Math.max(0, Math.floor((y - area.top) / dy));
        destination = Math.min(MAX_SLOT, row * columns + col);
        if (indexedGroup !== current()) {
          indexedGroup = current();
          occupied = new Map([...linkSlots(indexedGroup.links)].map(([item, slot]) => [slot, item]));
        }
        const occupant = occupied.get(destination);
        marker.classList.toggle('swap-marker', !!occupant && occupant !== link);
        mark(area.left + col * dx, area.top + row * dy, width, height);
      } else {
        const overTile = under.closest('.tile');
        // 自动排列模式下，拖到另一图标中心停顿片刻可合并为多开合集
        if (merge && overTile && overTile.link !== link) {
          const box = overTile.getBoundingClientRect();
          const inCenter = x > box.left + box.width * .24 && x < box.right - box.width * .24
            && y > box.top + box.height * .15 && y < box.bottom - box.height * .2;
          if (inCenter) {
            if (mergeTarget !== overTile) {
              clearMerge();
              mergeTarget = overTile;
              mergeTimer = setTimeout(() => {
                if (mergeTarget === overTile) {
                  mergeReady = true;
                  overTile.classList.add('merge-target');
                  marker.hidden = true;
                }
              }, MERGE_HOLD_MS);
            }
            if (mergeReady) return;
          } else {
            clearMerge();
          }
        } else {
          clearMerge();
        }

        const tiles = [...el.querySelectorAll('.tile')].filter((a) => a.link !== link);
        const target = tiles.find((a) => {
          const box = a.getBoundingClientRect();
          return y < box.top || (y <= box.bottom && x < box.left + box.width / 2);
        });
        destination = target ? tiles.indexOf(target) : tiles.length;
        const anchor = target || tiles.at(-1);
        const box = anchor?.getBoundingClientRect() || area;
        mark(target || !anchor ? box.left : box.right, box.top, 3, box.height);
      }
    }

    function mark(x, y, w, h) {
      const clip = el.getBoundingClientRect();
      const left = Math.max(clip.left, x);
      const top = Math.max(clip.top, y);
      const width = Math.min(clip.right, x + w) - left;
      const height = Math.min(clip.bottom, y + h) - top;
      if (width <= 0 || height <= 0) return;
      marker.hidden = false;
      marker.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
    }

    function scroll() {
      if (!ghost) return;
      const box = el.getBoundingClientRect();
      const { clientX: x, clientY: y } = point;
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        if (fixed() && y > box.bottom - 24) el.classList.add('drag-extend');
        const edge = (value, low, high) => (value < low + 24 ? -10 : value > high - 24 ? 10 : 0);
        const left = el.scrollLeft;
        const top = el.scrollTop;
        el.scrollBy(fixed() ? edge(x, box.left, box.right) : 0, edge(y, box.top, box.bottom));
        if (left !== el.scrollLeft || top !== el.scrollTop) paint();
      }
      frame = requestAnimationFrame(scroll);
    }

    function end(commit) {
      const targetTile = mergeReady ? mergeTarget : null;
      events.abort();
      clearTimeout(hover);
      clearMerge();
      cancelAnimationFrame(frame);
      tab?.classList.remove('drop');
      marker.remove();
      cancel = null;
      if (!ghost) return;
      ghost.remove();
      source.classList.remove('drag-src');
      const to = dropTab || current();
      if (commit && targetTile && merge && hasGroup(from) && hasGroup(to)
        && from.links.includes(link) && to.links.includes(targetTile.link)) {
        merge(link, from, targetTile.link, to);
      } else if (commit && accepts && hasGroup(from) && hasGroup(to) && from.links.includes(link)) {
        drop(link, from, to, dropTab ? null : destination);
      } else {
        preview(null);
      }
      el.classList.remove('drag-extend');
    }

    cancel = () => end(false);
    addEventListener('pointermove', (move) => {
      if (move.pointerId !== event.pointerId) return;
      point = move;
      if (!ghost) {
        if (Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 6) return;
        ghost = source.cloneNode(true);
        ghost.classList.add('ghost');
        ghost.removeAttribute('href');
        if (el.classList.contains('solid-icons')) ghost.classList.add('solid-icons');
        // 仅继承必要的视觉自定义变量，绝不抄录 max-height 导致幽灵节点被裁切
        for (const prop of ['--gap', '--radius', '--icon', '--letter']) {
          const val = el.style.getPropertyValue(prop);
          if (val) ghost.style.setProperty(prop, val);
        }
        Object.assign(ghost.style, {
          left: '0', top: '0', fontSize: getComputedStyle(el).fontSize, width: `${rect.width}px`,
        });
        marker.classList.toggle('slot-marker', fixed());
        layer.append(marker, ghost);
        source.classList.add('drag-src');
        frame = requestAnimationFrame(scroll);
      }
      ghost.style.transform = `translate(${rect.left + move.clientX - event.clientX}px,${rect.top + move.clientY - event.clientY}px)`;
      paint();
    }, listen);
    addEventListener('pointerup', (up) => {
      if (up.pointerId !== event.pointerId) return;
      if (ghost) {
        point = up;
        paint();
        const stop = (click) => { click.preventDefault(); click.stopImmediatePropagation(); };
        addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', stop, true), 0);
      }
      end(true);
    }, listen);
    addEventListener('pointercancel', (e) => { if (e.pointerId === event.pointerId) end(false); }, listen);
    addEventListener('blur', (e) => { if (e.target === window) end(false); }, listen);
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !ghost) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      end(false);
    }, listen);
  });

  return { active: () => !!cancel, cancel: () => cancel?.() };
}
