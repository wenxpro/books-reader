<template>
  <div id="popover-root" class="popover-root" :hidden="!relPop.open">
    <template v-if="relPop.open">
      <div class="rel-pop-backdrop" data-action="close-rel-pop" @click="closeRelationPopover"></div>
      <div ref="popRef" class="rel-pop" :class="{ 'has-foot': relPop.hasFoot, 'is-below': relPop.below, 'is-above': !relPop.below }"
           id="rel-pop" role="dialog" aria-modal="false" :aria-label="relPop.ariaLabel"
           :style="{ left: relPop.left + 'px', top: relPop.top + 'px', '--arrow-x': relPop.arrowX + 'px' }">
        <div class="rel-pop-arrow" aria-hidden="true"></div>
        <button type="button" class="rel-pop-close" data-action="close-rel-pop" aria-label="关闭" @click="closeRelationPopover"><AppIcon name="close" /></button>
        <div class="rel-pop-view" id="rel-pop-view" ref="viewRef"
             @pointerdown="onPointerDown" @pointerup="onPointerUp" @pointercancel="onPointerCancel">
          <article v-for="(s, idx) in relPop.slides" :key="idx" class="rel-slide"
                   :class="[{ 'is-active': idx === relPop.activeIndex }, idx === relPop.activeIndex ? enterClass : '']"
                   :data-slide="idx" :aria-hidden="idx === relPop.activeIndex ? null : 'true'">
            <div class="rel-slide-meta">
              <span class="rel-kind">{{ s.kind }}</span>
              <span class="rel-slide-from">{{ s.fromBook }} · {{ s.chapName }}</span>
            </div>
            <h3 class="rel-slide-title">{{ s.title }}</h3>
            <p v-if="s.note" class="rel-slide-note">{{ s.note }}</p>
            <div class="rel-slide-text" v-html="s.bodyHtml"></div>
          </article>
        </div>
        <div v-if="relPop.hasFoot" class="rel-pop-foot">
          <div class="rel-pop-dots" role="tablist" aria-label="关联条目">
            <button v-for="(_, i) in relPop.slides" :key="i" type="button" class="rel-dot"
                    :class="{ 'is-active': i === relPop.activeIndex }" data-action="rel-pop-dot" :data-index="i"
                    role="tab" :aria-selected="i === relPop.activeIndex ? 'true' : 'false'"
                    :aria-label="'第 ' + (i + 1) + ' 条'" @click="relationGoTo(i)"></button>
          </div>
          <span class="rel-pop-count" id="rel-pop-count">{{ relPop.activeIndex + 1 }} / {{ relPop.slides.length }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, watch, nextTick } from 'vue';
import { relPop, closeRelationPopover, relationGoTo, relationNext, relationPrev, getRelationAnchor } from '../core/relation-popover.js';
import AppIcon from './AppIcon.vue';

const popRef = ref(null);
const viewRef = ref(null);
const enterClass = ref('');
let enterTimer = 0;

function position() {
  const pop = popRef.value;
  const anchor = getRelationAnchor();
  if (!pop || !anchor) return;
  const rect = anchor.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 10;
  const gap = 9;
  // 用布局尺寸而不是 getBoundingClientRect：弹出动画的 scale 会让测量值偏小，导致底部越界
  const popW = pop.offsetWidth || Math.min(352, vw - margin * 2);
  const popH = pop.offsetHeight;
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(margin, Math.min(vw - margin - popW, left));

  const spaceBelow = vh - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  let below = spaceBelow >= popH || spaceBelow >= spaceAbove;
  let top = below ? rect.bottom + gap : rect.top - gap - popH;
  if (below && top + popH > vh - margin) {
    if (spaceAbove > spaceBelow) {
      below = false;
      top = rect.top - gap - popH;
    } else {
      top = Math.max(margin, vh - margin - popH);
    }
  } else if (!below && top < margin) {
    if (spaceBelow >= popH) {
      below = true;
      top = rect.bottom + gap;
    } else {
      top = margin;
    }
  }
  relPop.below = below;
  relPop.left = Math.round(left);
  relPop.top = Math.round(top);

  let anchorCenter = rect.left + rect.width / 2;
  const rects = anchor.getClientRects ? anchor.getClientRects() : null;
  if (rects && rects.length) {
    const cr = below ? rects[rects.length - 1] : rects[0];
    anchorCenter = cr.left + cr.width / 2;
  }
  relPop.arrowX = Math.round(Math.max(18, Math.min(popW - 18, anchorCenter - left)));
}

watch([function () { return relPop.open; }, function () { return relPop.slides; }], async function (vals) {
  if (!vals[0]) return;
  enterClass.value = '';
  await nextTick();
  position();
});

watch(function () { return relPop.activeIndex; }, async function (nextIdx, prevIdx) {
  if (!relPop.open || nextIdx === prevIdx) return;
  enterClass.value = '';
  await nextTick();
  enterClass.value = nextIdx > prevIdx ? 'enter-from-right' : 'enter-from-left';
  clearTimeout(enterTimer);
  enterTimer = setTimeout(function () { enterClass.value = ''; }, 320);
  await nextTick();
  position();
});

// 自己处理横向轻扫：避免和卡片内部纵向滚动抢手势，触摸/触控笔下都能稳定左右切卡
let swipe = null;
function onPointerDown(e) {
  if (e.pointerType === 'mouse' || relPop.slides.length < 2) return;
  swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
}
function onPointerUp(e) {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.1) {
    if (dx < 0) relationNext();
    else relationPrev();
  }
}
function onPointerCancel() {
  swipe = null;
}
</script>
