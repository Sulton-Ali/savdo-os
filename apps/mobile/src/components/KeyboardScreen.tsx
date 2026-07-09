import type { PropsWithChildren } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

/**
 * Screen wrapper that keeps inputs above the soft keyboard on both platforms.
 * Uses keyboard-controller's frame-relative KeyboardAvoidingView (works under
 * Android edge-to-edge, where RN core's resize mode is ignored) — no manual
 * keyboardVerticalOffset needed for headers/tab bars.
 */
export function KeyboardScreen({
  children,
  style,
}: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <KeyboardAvoidingView style={[{ flex: 1 }, style]} behavior="padding">
      {children}
    </KeyboardAvoidingView>
  );
}
