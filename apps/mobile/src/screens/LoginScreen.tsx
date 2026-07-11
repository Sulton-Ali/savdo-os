import { useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { defaultBaseUrl, login } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";

export function LoginScreen({
  onLoggedIn,
  onRegister,
}: {
  onLoggedIn: () => void;
  onRegister: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [apiUrl, setApiUrl] = useState(defaultBaseUrl());
  const [phone, setPhone] = useState("+998901234567");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleLogin() {
    setBusy(true);
    setError(null);
    try {
      await login(apiUrl, phone.trim(), password);
      onLoggedIn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Xatolik yuz berdi");
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardScreen
      style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
    >
      <Text style={styles.logo}>SavdoOS</Text>
      <Text style={styles.subtitle}>Sotuvchi paneli</Text>

      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={setPhone}
        placeholder="Telefon raqam"
        keyboardType="phone-pad"
        autoCapitalize="none"
      />
      <TextInput
        style={styles.input}
        value={password}
        onChangeText={setPassword}
        placeholder="Parol"
        secureTextEntry
      />
      <TextInput
        style={[styles.input, styles.inputSmall]}
        value={apiUrl}
        onChangeText={setApiUrl}
        placeholder="Server manzili"
        autoCapitalize="none"
        autoCorrect={false}
      />

      {error && <Text style={styles.error}>{error}</Text>}

      <TouchableOpacity style={styles.button} onPress={handleLogin} disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Kirish</Text>}
      </TouchableOpacity>

      <TouchableOpacity style={styles.linkBtn} onPress={onRegister} disabled={busy}>
        <Text style={styles.linkText}>Yangi do'kon ochish</Text>
      </TouchableOpacity>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "#fff" },
  logo: { fontSize: 34, fontWeight: "800", textAlign: "center", color: "#1a73e8" },
  subtitle: { fontSize: 15, textAlign: "center", color: "#666", marginBottom: 32 },
  input: {
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    marginBottom: 12,
  },
  inputSmall: { fontSize: 12, color: "#888" },
  error: { color: "#c0392b", marginBottom: 12, textAlign: "center" },
  button: {
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    padding: 15,
    alignItems: "center",
  },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "600" },
  linkBtn: { marginTop: 18, alignItems: "center" },
  linkText: { color: "#1a73e8", fontSize: 14, fontWeight: "600" },
});
