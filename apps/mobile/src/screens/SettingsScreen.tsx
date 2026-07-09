import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity } from "react-native";
import { api, getBaseUrl, logout } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";

interface Settings {
  name?: string;
  warehouseAddress: string | null;
  warehouseLat: number | null;
  warehouseLng: number | null;
}

export function SettingsScreen({ onLogout }: { onLogout: () => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<Settings>("/merchant/settings")
      .then((s) => {
        setName(s.name ?? "");
        setAddress(s.warehouseAddress ?? "");
        setLat(s.warehouseLat?.toString() ?? "");
        setLng(s.warehouseLng?.toString() ?? "");
      })
      .catch(() => {});
  }, []);

  async function save() {
    const latN = Number(lat);
    const lngN = Number(lng);
    if (lat && (Number.isNaN(latN) || latN < -90 || latN > 90)) {
      Alert.alert("Xato", "Kenglik (lat) noto'g'ri");
      return;
    }
    if (lng && (Number.isNaN(lngN) || lngN < -180 || lngN > 180)) {
      Alert.alert("Xato", "Uzunlik (lng) noto'g'ri");
      return;
    }
    setSaving(true);
    try {
      await api("/merchant/settings", {
        method: "PATCH",
        body: JSON.stringify({
          ...(address ? { warehouseAddress: address } : {}),
          ...(lat ? { warehouseLat: latN } : {}),
          ...(lng ? { warehouseLng: lngN } : {}),
        }),
      });
      Alert.alert("Saqlandi", "Ombor manzili yangilandi");
    } catch {
      Alert.alert("Xato", "Saqlab bo'lmadi");
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardScreen>
      <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.shop}>{name}</Text>
        <Text style={styles.server}>Server: {getBaseUrl()}</Text>

        <Text style={styles.sectionTitle}>Ombor (kuryer olib ketadigan joy)</Text>
        <TextInput
          style={styles.input}
          placeholder="Manzil"
          value={address}
          onChangeText={setAddress}
        />
        <TextInput
          style={styles.input}
          placeholder="Kenglik (lat), masalan 41.2856"
          value={lat}
          onChangeText={setLat}
          keyboardType="numbers-and-punctuation"
        />
        <TextInput
          style={styles.input}
          placeholder="Uzunlik (lng), masalan 69.2034"
          value={lng}
          onChangeText={setLng}
          keyboardType="numbers-and-punctuation"
        />
        <TouchableOpacity style={styles.saveBtn} onPress={save} disabled={saving}>
          <Text style={styles.saveText}>{saving ? "…" : "Saqlash"}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={async () => {
            await logout();
            onLogout();
          }}
        >
          <Text style={styles.logoutText}>Chiqish</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff", padding: 20 },
  shop: { fontSize: 22, fontWeight: "800" },
  server: { fontSize: 12, color: "#999", marginBottom: 24 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#888", marginBottom: 10 },
  input: {
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    marginBottom: 10,
  },
  saveBtn: {
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    padding: 14,
    alignItems: "center",
    marginTop: 6,
  },
  saveText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  logoutBtn: {
    marginTop: 40,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#c62828",
    alignItems: "center",
  },
  logoutText: { color: "#c62828", fontWeight: "600" },
});
