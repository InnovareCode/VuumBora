/** React Native mínimo para montar a árvore de um componente fora do aparelho (`buttonTouchTarget.test.ts`). */
import { createElement } from 'react';
const box = (tag) => ({ children, pointerEvents }) => createElement(tag, pointerEvents === 'none' ? { hidden: true } : {}, children);
export const View = box('div');
export const Text = box('span');
export const ActivityIndicator = box('i');
export const Pressable = ({ children, pointerEvents }) => createElement('button', {}, typeof children === 'function' ? children({ pressed: globalThis.__pressed }) : children);
export const Animated = { View, Value: class { constructor(v) { this.v = v; } }, timing: () => ({ start() {} }) };
export const Easing = { bezier: () => (t) => t };
export const Platform = { OS: 'android', select: (o) => o.android ?? o.default };
export const StyleSheet = { create: (s) => s, absoluteFill: {}, absoluteFillObject: {}, flatten: (s) => s, hairlineWidth: 1 };
export const AccessibilityInfo = { isReduceMotionEnabled: () => Promise.resolve(false), addEventListener: () => ({ remove() {} }) };
export const useWindowDimensions = () => ({ width: 400, height: 900, scale: 2, fontScale: 1 });
export const PixelRatio = { getFontScale: () => 1 };
