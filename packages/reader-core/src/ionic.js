// 按需注册 Ionic 组件（IonModal / IonSearchbar / IonTextarea）。
// @ionic/vue 的整包入口会静态引入全部 Ionic 组件的 defineCustomElement，导致未用组件进入 app.js；
// 这里只引入真正使用的三个组件，包装逻辑精简自 @ionic/vue 9.1.1（MIT License）。
// 根节点 <ion-app> 保持普通标签（不定义 ion-app 自定义元素），避免其移动端 user-select:none 影响正文选区。
import {
  defineComponent, h, ref, getCurrentInstance, onMounted, withDirectives,
} from 'vue';
import { initialize } from '@ionic/core/components';
import { defineCustomElement as defineIonModal } from '@ionic/core/components/ion-modal.js';
import { defineCustomElement as defineIonSearchbar } from '@ionic/core/components/ion-searchbar.js';
import { defineCustomElement as defineIonTextarea } from '@ionic/core/components/ion-textarea.js';

export function setupIonic(config = {}) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.add('ion-ce');
  }
  initialize(config);
}

const EMPTY_PROP = Symbol();
const DEFAULT_EMPTY_PROP = { default: EMPTY_PROP };
const UPDATE_VALUE_EVENT = 'update:modelValue';
const MODEL_VALUE = 'modelValue';

function getComponentClasses(classes) {
  return (classes && classes.split(/[ \t\n\f\r]+/) || []).filter(function (c) { return c.length > 0; });
}

// 把 Vue 传入的 class 同步到自定义元素，并保留 Stencil 添加的 hydrated / sc-* 等 class。
function syncElementClasses(elementRef, previousVueClasses, vueClasses) {
  const nextClasses = new Set(getComponentClasses(vueClasses));
  if (elementRef && elementRef.value) {
    const element = elementRef.value;
    previousVueClasses.forEach(function (c) {
      if (!nextClasses.has(c)) element.classList.remove(c);
    });
    nextClasses.forEach(function (c) {
      if (!element.classList.contains(c)) element.classList.add(c);
    });
  }
  previousVueClasses.clear();
  nextClasses.forEach(function (c) { previousVueClasses.add(c); });
  return Array.from((elementRef && elementRef.value && elementRef.value.classList) || [])
    .filter(function (c, i, self) { return !nextClasses.has(c) && self.indexOf(c) === i; });
}

// 对应 @ionic/vue 的 defineContainer（不包含本项目未使用的 routerLink 逻辑）。
function defineContainer(name, defineCustomElement, componentProps = [], emitProps = [], modelProp, modelUpdateEvent) {
  if (defineCustomElement !== undefined) defineCustomElement();
  const emits = emitProps.slice();
  const props = componentProps.reduce(function (acc, prop) {
    acc[prop] = DEFAULT_EMPTY_PROP;
    return acc;
  }, {});
  if (modelProp) {
    emits.push(UPDATE_VALUE_EVENT);
    props[MODEL_VALUE] = DEFAULT_EMPTY_PROP;
  }
  return defineComponent(function (props, { attrs, slots, emit }) {
    let modelPropValue = modelProp ? props[modelProp] : undefined;
    const containerRef = ref();
    const previousVueClasses = new Set();
    const currentInstance = getCurrentInstance();
    if (currentInstance && currentInstance.vnode.el) {
      containerRef.value = currentInstance.vnode.el;
    }
    onMounted(function () {
      emitProps.forEach(function (eventName) {
        if (containerRef.value) {
          containerRef.value.addEventListener(eventName, function (e) { emit(eventName, e); });
        }
      });
    });
    const vModelDirective = {
      created: function (el) {
        const eventsNames = Array.isArray(modelUpdateEvent) ? modelUpdateEvent : [modelUpdateEvent];
        eventsNames.forEach(function (eventName) {
          el.addEventListener(eventName, function (e) {
            if (e.target.tagName === el.tagName && modelProp) {
              const value = e.target[modelProp];
              emit(UPDATE_VALUE_EVENT, value);
            }
          });
        });
      },
    };
    return function () {
      modelPropValue = props[modelProp];
      const propsToAdd = {
        ref: containerRef,
        class: syncElementClasses(containerRef, previousVueClasses, attrs.class),
      };
      for (const key in props) {
        const value = props[key];
        if ((Object.prototype.hasOwnProperty.call(props, key) && value !== EMPTY_PROP) || key.startsWith('aria')) {
          propsToAdd[key] = value;
        }
        const eventHandlerKey = 'on' + key.slice(0, 1).toUpperCase() + key.slice(1);
        const eventHandler = attrs[eventHandlerKey];
        if (containerRef.value && Object.prototype.hasOwnProperty.call(attrs, eventHandlerKey) &&
            'addEventListener' in containerRef.value) {
          containerRef.value.addEventListener(key, eventHandler);
        }
      }
      if (modelProp) {
        if (props[MODEL_VALUE] !== EMPTY_PROP) {
          propsToAdd[modelProp] = props[MODEL_VALUE];
        } else if (modelPropValue !== EMPTY_PROP) {
          propsToAdd[modelProp] = modelPropValue;
        }
      }
      const node = h(name, propsToAdd, slots.default && slots.default());
      return modelProp === undefined ? node : withDirectives(node, [[vModelDirective]]);
    };
  }, { name, props, emits });
}

// 对应 @ionic/vue 的 defineOverlayContainer：IonModal 需要在挂载后转发 overlay 事件，
// 并让子内容包在 .ion-delegate-host.ion-page 中；isOpen 随 ionMount / willPresent / didDismiss 同步。
function defineOverlayContainer(name, defineCustomElement, componentProps = [], hasDelegateHost) {
  const options = {
    name,
    props: {
      isOpen: DEFAULT_EMPTY_PROP,
      ...componentProps.reduce(function (acc, prop) {
        acc[prop] = DEFAULT_EMPTY_PROP;
        return acc;
      }, {}),
    },
    emits: undefined,
  };
  return defineComponent(function (props, { slots, emit }) {
    if (defineCustomElement !== undefined) defineCustomElement();
    const isOpen = ref(false);
    const elementRef = ref();
    onMounted(function () {
      const componentName = name.replace(/-([a-z])/g, function (_, letter) { return letter.toUpperCase(); });
      const el = elementRef.value;
      el.addEventListener('ionMount', function (ev) {
        emit('ionMount', ev);
        emit(componentName + 'IonMount', ev);
        isOpen.value = true;
      });
      el.addEventListener('willPresent', function (ev) {
        emit('willPresent', ev);
        emit(componentName + 'WillPresent', ev);
        isOpen.value = true;
      });
      el.addEventListener('didDismiss', function (ev) {
        emit('didDismiss', ev);
        emit(componentName + 'DidDismiss', ev);
        isOpen.value = false;
      });
      el.addEventListener('willDismiss', function (ev) {
        emit('willDismiss', ev);
        emit(componentName + 'WillDismiss', ev);
      });
      el.addEventListener('didPresent', function (ev) {
        emit('didPresent', ev);
        emit(componentName + 'DidPresent', ev);
      });
      if (name === 'ion-modal') {
        el.addEventListener('ionDragStart', function (ev) { emit('ionDragStart', ev); });
        el.addEventListener('ionDragMove', function (ev) { emit('ionDragMove', ev); });
        el.addEventListener('ionDragEnd', function (ev) { emit('ionDragEnd', ev); });
      }
    });
    return function () {
      const restOfProps = {};
      for (const key in props) {
        const value = props[key];
        if (Object.prototype.hasOwnProperty.call(props, key) && value !== EMPTY_PROP) {
          restOfProps[key] = value;
        }
      }
      const renderChildren = function () {
        if (hasDelegateHost) {
          return h('div', { className: 'ion-delegate-host ion-page' }, slots);
        }
        return slots;
      };
      return h(name, { ...restOfProps, ref: elementRef },
        isOpen.value || restOfProps.keepContentsMounted || restOfProps.keepContentsMounted === ''
          ? renderChildren()
          : undefined);
    };
  }, options);
}

export const IonModal = defineOverlayContainer('ion-modal', defineIonModal, [
  'animated', 'backdropBreakpoint', 'backdropDismiss', 'breakpoints', 'canDismiss', 'enterAnimation',
  'expandToScroll', 'focusTrap', 'handle', 'handleBehavior', 'htmlAttributes', 'initialBreakpoint', 'isOpen',
  'keepContentsMounted', 'keyboardClose', 'leaveAnimation', 'mode', 'presentingElement', 'showBackdrop', 'trigger',
], true);

export const IonSearchbar = defineContainer('ion-searchbar', defineIonSearchbar, [
  'color', 'animated', 'autocapitalize', 'autocomplete', 'autocorrect', 'cancelButtonIcon', 'cancelButtonText',
  'clearIcon', 'debounce', 'disabled', 'inputmode', 'enterkeyhint', 'maxlength', 'minlength', 'name', 'placeholder',
  'searchIcon', 'showCancelButton', 'showClearButton', 'spellcheck', 'type', 'value', 'ionInput', 'ionChange',
  'ionCancel', 'ionClear', 'ionBlur', 'ionFocus', 'ionStyle',
], [
  'ionInput', 'ionChange', 'ionCancel', 'ionClear', 'ionBlur', 'ionFocus', 'ionStyle',
], 'value', 'ionInput');

export const IonTextarea = defineContainer('ion-textarea', defineIonTextarea, [
  'color', 'autocapitalize', 'autofocus', 'clearOnEdit', 'debounce', 'disabled', 'fill', 'inputmode', 'enterkeyhint',
  'maxlength', 'minlength', 'name', 'placeholder', 'readonly', 'required', 'spellcheck', 'cols', 'rows', 'wrap',
  'autoGrow', 'value', 'counter', 'counterFormatter', 'errorText', 'helperText', 'label', 'labelPlacement', 'shape',
  'ionChange', 'ionInput', 'ionBlur', 'ionFocus',
], [
  'ionChange', 'ionInput', 'ionBlur', 'ionFocus',
], 'value', 'ionInput');
