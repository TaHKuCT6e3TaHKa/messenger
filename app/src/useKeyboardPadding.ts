// Отступ под клавиатуру.
//
// Поведение Android зависит от сборки: при adjustResize окно сжимается само, при
// edge-to-edge/adjustPan клавиатура накрывает контент. Гадать по Dimensions
// ненадёжно (RN может обновлять высоту окна и без реального сжатия), поэтому
// измеряем фактическое перекрытие: низ контейнера в координатах экрана минус
// верх клавиатуры. Так учитывается и панель навигации.

import { RefObject, useEffect, useState } from 'react';
import { Keyboard, KeyboardEvent, Platform, ViewInstance } from 'react-native';

export function useKeyboardPadding(containerRef: RefObject<ViewInstance | null>) {
  const [padding, setPadding] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    let timer: ReturnType<typeof setTimeout> | null = null;

    const measure = (keyboardTop: number) => {
      const node = containerRef.current;
      if (!node) return;
      node.measureInWindow((_x, y, _width, height) => {
        const overlap = Math.ceil(y + height - keyboardTop);
        setPadding(overlap > 0 ? overlap : 0);
      });
    };

    const onShow = (event: KeyboardEvent) => {
      setVisible(true);
      // Меряем при нулевом отступе: если оставить прежний, измерение увидит уже
      // поднятую панель и отступ схлопнется до нуля.
      setPadding(0);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => measure(event.endCoordinates.screenY), 60);
    };

    const onHide = () => {
      setVisible(false);
      setPadding(0);
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const showSubscription = Keyboard.addListener(showEvent, onShow);
    const hideSubscription = Keyboard.addListener(hideEvent, onHide);

    return () => {
      if (timer) clearTimeout(timer);
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [containerRef]);

  return { padding, visible };
}
