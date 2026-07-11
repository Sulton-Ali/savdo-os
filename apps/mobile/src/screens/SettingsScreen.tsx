import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type ChannelDto, getBaseUrl, logout, type PairingDto } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";

interface Settings {
  name?: string;
  warehouseAddress: string | null;
  warehouseLat: number | null;
  warehouseLng: number | null;
  cardNumber: string | null;
  cardHolder: string | null;
}

export function SettingsScreen({ onLogout }: { onLogout: () => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [card, setCard] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [saving, setSaving] = useState(false);
  const [channels, setChannels] = useState<ChannelDto[]>([]);
  const [botToken, setBotToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [pairing, setPairing] = useState<PairingDto | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);

  const refreshChannels = useCallback(() => {
    void api<ChannelDto[]>("/channels")
      .then(setChannels)
      .catch(() => {});
  }, []);

  useEffect(() => {
    void api<Settings>("/merchant/settings")
      .then((s) => {
        setName(s.name ?? "");
        setAddress(s.warehouseAddress ?? "");
        setLat(s.warehouseLat?.toString() ?? "");
        setLng(s.warehouseLng?.toString() ?? "");
        setCard(s.cardNumber ?? "");
        setCardHolder(s.cardHolder ?? "");
      })
      .catch(() => {});
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshChannels();
    }, [refreshChannels]),
  );

  // poll active pairing until connected / expired
  useEffect(() => {
    if (!pairing || pairing.status === "connected" || pairing.status === "expired") return;
    const t = setInterval(() => {
      void api<PairingDto>(`/channels/telegram/business/pair/${pairing.id}`)
        .then((p) => {
          setPairing(p);
          if (p.status === "connected") refreshChannels();
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(t);
  }, [pairing, refreshChannels]);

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
    const cardDigits = card.replace(/\s/g, "");
    if (cardDigits && !/^\d{16}$/.test(cardDigits)) {
      Alert.alert("Xato", "Karta raqami 16 ta raqamdan iborat bo'lishi kerak");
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
          ...(cardDigits ? { cardNumber: cardDigits } : {}),
          ...(cardHolder.trim() ? { cardHolder: cardHolder.trim() } : {}),
        }),
      });
      Alert.alert("Saqlandi", "Sozlamalar yangilandi");
    } catch {
      Alert.alert("Xato", "Saqlab bo'lmadi");
    } finally {
      setSaving(false);
    }
  }

  async function connectBot() {
    if (botToken.trim().length < 20) {
      Alert.alert("Xato", "BotFather tokenini kiriting");
      return;
    }
    setConnecting(true);
    try {
      await api("/channels/telegram/bot", {
        method: "POST",
        body: JSON.stringify({ token: botToken.trim() }),
      });
      setBotToken("");
      refreshChannels();
      Alert.alert("Ulandi", "Telegram bot muvaffaqiyatli ulandi");
    } catch (e) {
      Alert.alert("Xato", e instanceof Error ? e.message : "Ulab bo'lmadi");
    } finally {
      setConnecting(false);
    }
  }

  async function startBusinessPair() {
    setPairingBusy(true);
    try {
      const p = await api<PairingDto>("/channels/telegram/business/pair", { method: "POST" });
      setPairing(p);
      if (p.deepLink) await Linking.openURL(p.deepLink);
    } catch (e) {
      Alert.alert("Xato", e instanceof Error ? e.message : "Juftlashni boshlab bo'lmadi");
    } finally {
      setPairingBusy(false);
    }
  }

  async function disconnect(channelId: string) {
    try {
      await api(`/channels/${channelId}`, { method: "DELETE" });
      refreshChannels();
    } catch (e) {
      Alert.alert("Xato", e instanceof Error ? e.message : "Uzib bo'lmadi");
    }
  }

  const typeLabel = (t: string) =>
    t === "telegram_business" ? "Telegram Business" : t === "telegram_bot" ? "Telegram bot" : t;

  return (
    <KeyboardScreen>
      <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.shop}>{name}</Text>
        <Text style={styles.server}>Server: {getBaseUrl()}</Text>

        <Text style={styles.sectionTitle}>Telegram kanallar</Text>
        {channels.length === 0 ? (
          <Text style={styles.hint}>Hali kanal ulanmagan</Text>
        ) : (
          channels.map((c) => (
            <View key={c.id} style={styles.channelRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.channelTitle}>{typeLabel(c.type)}</Text>
                <Text style={styles.channelMeta}>
                  {c.externalId} · {c.status}
                </Text>
              </View>
              {c.status === "active" && (
                <TouchableOpacity onPress={() => disconnect(c.id)}>
                  <Text style={styles.disconnect}>Uzish</Text>
                </TouchableOpacity>
              )}
            </View>
          ))
        )}

        <Text style={styles.sectionTitle}>O'z botini ulash (Mode A)</Text>
        <Text style={styles.hint}>BotFather dan olingan tokenni joylashtiring</Text>
        <TextInput
          style={styles.input}
          placeholder="123456:AA..."
          value={botToken}
          onChangeText={setBotToken}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity style={styles.saveBtn} onPress={connectBot} disabled={connecting}>
          <Text style={styles.saveText}>{connecting ? "…" : "Botni ulash"}</Text>
        </TouchableOpacity>

        <Text style={styles.sectionTitle}>Telegram Business (Mode B)</Text>
        <Text style={styles.hint}>
          Premium akkauntingizga platforma botini ulang. Ochilgan havola orqali /start bosing, so'ng
          Business → Chatbots dan botni qo'shing.
        </Text>
        <TouchableOpacity style={styles.saveBtn} onPress={startBusinessPair} disabled={pairingBusy}>
          <Text style={styles.saveText}>{pairingBusy ? "…" : "Telegram Business ulash"}</Text>
        </TouchableOpacity>
        {pairing && (
          <Text style={styles.pairingStatus}>
            Holat: {pairing.status}
            {pairing.status === "pending" || pairing.status === "started" ? " — kutilyapti…" : ""}
          </Text>
        )}

        <Text style={styles.sectionTitle}>To'lov kartasi</Text>
        <Text style={styles.hint}>Mijozga chatda yuboriladigan karta (Humo/Uzcard)</Text>
        <TextInput
          style={styles.input}
          placeholder="Karta raqami (8600 1234 5678 9012)"
          value={card}
          onChangeText={setCard}
          keyboardType="number-pad"
        />
        <TextInput
          style={styles.input}
          placeholder="Karta egasi (Ism Familiya)"
          value={cardHolder}
          onChangeText={setCardHolder}
          autoCapitalize="words"
        />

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
  sectionTitle: { fontSize: 14, fontWeight: "700", color: "#888", marginBottom: 10, marginTop: 8 },
  hint: { fontSize: 13, color: "#888", marginBottom: 10 },
  channelRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#eee",
    marginBottom: 6,
  },
  channelTitle: { fontSize: 15, fontWeight: "600" },
  channelMeta: { fontSize: 12, color: "#999", marginTop: 2 },
  disconnect: { color: "#c62828", fontWeight: "600", padding: 8 },
  pairingStatus: { fontSize: 13, color: "#1a73e8", marginTop: 8, marginBottom: 4 },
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
    marginBottom: 8,
  },
  saveText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  logoutBtn: {
    marginTop: 40,
    marginBottom: 40,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#c62828",
    alignItems: "center",
  },
  logoutText: { color: "#c62828", fontWeight: "600" },
});
