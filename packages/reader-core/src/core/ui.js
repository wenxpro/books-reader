// 轻量界面状态：Toast 与底部抽屉（面板内容由 Ionic IonModal 承载）
import { reactive } from 'vue';

export const toast = reactive({
  show: false,
  message: '',
  hasAction: false,
  action: null,
});

let toastTimer = 0;

export function showToast(msg, action, duration) {
  toast.message = String(msg == null ? '' : msg);
  toast.action = typeof action === 'function' ? action : null;
  toast.hasAction = !!toast.action;
  toast.show = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    toast.show = false;
    toast.hasAction = false;
    toast.action = null;
  }, duration || 2200);
}

export function runToastAction() {
  if (!toast.action) return false;
  const fn = toast.action;
  toast.action = null;
  toast.show = false;
  toast.hasAction = false;
  clearTimeout(toastTimer);
  fn();
  return true;
}

export const sheet = reactive({
  open: false,
  kind: null,
  displayKind: null,
  payload: {},
  sessionId: 0,
  presentCount: 0,
});

export function openSheet(kind, payload) {
  sheet.sessionId += 1;
  sheet.kind = kind;
  sheet.displayKind = kind;
  sheet.payload = payload && typeof payload === 'object' ? payload : {};
  sheet.open = true;
}

export function closeSheet() {
  if (!sheet.open && !sheet.kind) return;
  sheet.open = false;
  sheet.kind = null;
  sheet.payload = {};
}

// IonModal 的 didDismiss（含下滑关闭 / 点击遮罩 / Escape）后清理内容
export function markSheetDismissed() {
  if (sheet.open) {
    sheet.open = false;
  }
  sheet.kind = null;
  sheet.payload = {};
  sheet.displayKind = null;
}

export function markSheetPresented() {
  sheet.presentCount += 1;
}
