import { type PropsWithChildren, useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, type StyleProp, View, type ViewStyle } from "react-native";

/**
 * Screen wrapper that keeps inputs above the soft keyboard.
 * Pure-JS: on Android 16 edge-to-edge the window never resizes for the
 * keyboard (and react-native-keyboard-controller's KeyboardAvoidingView does
 * not animate inside Expo Go), so we pad the screen bottom ourselves.
 * The keyboard's bottom edge always coincides with the window's bottom edge,
 * so the overlap is keyboardHeight minus whatever already sits below this
 * view (tab bar, etc.) — computed purely in window coordinates, which avoids
 * the status-bar offset mismatch between measureInWindow and the keyboard
 * event's screen coordinates. No per-screen offset constants.
 */
export function KeyboardScreen({
  children,
  style,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const [padding, setPadding] = useState(0);
  const ref = useRef<View>(null);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      ref.current?.measureInWindow((_x, y, _w, h) => {
        const gapBelowView = Dimensions.get("window").height - (y + h);
        setPadding(Math.max(0, e.endCoordinates.height - gapBelowView));
      });
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setPadding(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <View ref={ref} collapsable={false} style={[{ flex: 1 }, style, { paddingBottom: padding }]}>
      {children}
    </View>
  );
}
