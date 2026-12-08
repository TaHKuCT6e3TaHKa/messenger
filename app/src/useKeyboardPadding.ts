// Отступ под клавиатуру.
//
// Высота клавиатуры из события не включает системную панель навигации, поэтому
// поле ввода оставалось частично за ней. Считаем так: высота клавиатуры плюс
// нижний safe-area inset (панель навигации — жесты или три кнопки, значение
// приходит от системы и меняется вместе с ней).

import { useEffect, useState } from 'react';
import { Keyboard, KeyboardEvent, Platform } from 'react-native';

export function useKeyboardPadding(bottomInset: number) {
  const [padding, setPadding] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onShow = (event: KeyboardEvent) => {
      setVisible(true);
      setPadding(event.endCoordinates.height + bottomInset);
    };

    const onHide = () => {
      setVisible(false);
      setPadding(0);
    };

    const showSubscription = Keyboard.addListener(showEvent, onShow);
    const hideSubscription = Keyboard.addListener(hideEvent, onHide);

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [bottomInset]);

  return { padding, visible };
}
