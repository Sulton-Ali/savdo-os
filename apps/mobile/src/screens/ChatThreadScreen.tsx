import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type MessageDto } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";
import { cacheMessages, clearUnreadLocal, readMessages } from "../db/local";
import { subscribe } from "../ws";
import { ProductPickerModal } from "./ProductPickerModal";

export function ChatThreadScreen({ conversationId }: { conversationId: string }) {
  const [items, setItems] = useState<MessageDto[]>(() => readMessages(conversationId));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const listRef = useRef<FlatList<MessageDto>>(null);

  const refresh = useCallback(async () => {
    try {
      const fresh = await api<MessageDto[]>(`/conversations/${conversationId}/messages`);
      cacheMessages(fresh);
      setItems(fresh);
    } catch {
      // offline — cached thread stays visible
    }
  }, [conversationId]);

  // optimistic local zero + fire-and-forget server sync; safe to repeat (server no-ops)
  const markRead = useCallback(() => {
    clearUnreadLocal(conversationId);
    void api(`/conversations/${conversationId}/read`, { method: "POST" }).catch(() => {});
  }, [conversationId]);

  useEffect(() => {
    void refresh();
    markRead();
    const unsubscribe = subscribe((event) => {
      if (event.type === "message.new") {
        const payload = event.payload as { conversationId?: string; message?: MessageDto };
        if (payload.conversationId === conversationId && payload.message) {
          const message = payload.message;
          cacheMessages([message]);
          setItems((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
          // the thread is on screen, so an arriving customer message is read immediately
          if (message.direction === "inbound") markRead();
        }
      }
    });
    return unsubscribe;
  }, [conversationId, refresh, markRead]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const message = await api<MessageDto>(`/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      cacheMessages([message]);
      setItems((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  const appendMessages = useCallback((messages: MessageDto[]) => {
    cacheMessages(messages);
    setItems((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...messages.filter((m) => !seen.has(m.id))];
    });
  }, []);

  async function shareCard() {
    try {
      const message = await api<MessageDto>(`/conversations/${conversationId}/share-card`, {
        method: "POST",
      });
      appendMessages([message]);
    } catch (e) {
      const text = e instanceof Error ? e.message : "";
      if (text.includes("card_not_set")) {
        Alert.alert(
          "Karta kiritilmagan",
          "Avval Sozlamalar bo'limida karta ma'lumotlarini kiriting.",
        );
      } else {
        Alert.alert("Xato", "Karta ma'lumotlarini yuborib bo'lmadi.");
      }
    }
  }

  function confirmShareCard() {
    setAttachOpen(false);
    Alert.alert("Tasdiqlash", "Karta raqami mijozga yuborilsinmi?", [
      { text: "Yo'q", style: "cancel" },
      { text: "Ha", onPress: () => void shareCard() },
    ]);
  }

  return (
    <KeyboardScreen style={styles.container}>
      <FlatList
        ref={listRef}
        style={styles.list}
        data={items}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        onLayout={() => listRef.current?.scrollToEnd({ animated: false })}
        renderItem={({ item }) => (
          <View
            style={[
              styles.bubble,
              item.direction === "outbound" ? styles.bubbleOut : styles.bubbleIn,
            ]}
          >
            {item.kind === "photo" &&
              (item.mediaUrl?.startsWith("http") ? (
                <Image source={{ uri: item.mediaUrl }} style={styles.photo} resizeMode="cover" />
              ) : (
                // inbound Telegram file_id — not resolvable to a URL yet
                <Text style={styles.kindTag}>📷 Rasm</Text>
              ))}
            {item.kind === "location" && <Text style={styles.kindTag}>📍 Lokatsiya</Text>}
            <Text style={item.direction === "outbound" ? styles.textOut : styles.textIn}>
              {item.body ?? ""}
            </Text>
            <Text style={item.direction === "outbound" ? styles.timeOut : styles.timeIn}>
              {new Date(item.createdAt).toLocaleTimeString("uz-UZ", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </Text>
          </View>
        )}
      />
      <View style={styles.composer}>
        <TouchableOpacity style={styles.attachBtn} onPress={() => setAttachOpen(true)}>
          <Text style={styles.attachText}>＋</Text>
        </TouchableOpacity>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Xabar yozing…"
          multiline
        />
        <TouchableOpacity
          style={[styles.sendBtn, (!draft.trim() || sending) && styles.sendBtnDisabled]}
          onPress={send}
          disabled={!draft.trim() || sending}
        >
          <Text style={styles.sendText}>➤</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={attachOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setAttachOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setAttachOpen(false)}>
          <View style={styles.sheet}>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setAttachOpen(false);
                setPickerOpen(true);
              }}
            >
              <Text style={styles.sheetText}>🛍 Mahsulot ulashish</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.sheetRow} onPress={confirmShareCard}>
              <Text style={styles.sheetText}>💳 Karta raqamini yuborish</Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Modal>

      <ProductPickerModal
        visible={pickerOpen}
        conversationId={conversationId}
        onClose={() => setPickerOpen(false)}
        onShared={appendMessages}
      />
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f6f8" },
  list: { flex: 1, paddingHorizontal: 12 },
  bubble: {
    maxWidth: "80%",
    borderRadius: 14,
    padding: 10,
    marginVertical: 3,
  },
  bubbleIn: { alignSelf: "flex-start", backgroundColor: "#fff" },
  bubbleOut: { alignSelf: "flex-end", backgroundColor: "#1a73e8" },
  textIn: { fontSize: 15, color: "#222" },
  textOut: { fontSize: 15, color: "#fff" },
  timeIn: { fontSize: 10, color: "#999", alignSelf: "flex-end", marginTop: 3 },
  timeOut: { fontSize: 10, color: "#cfe0fb", alignSelf: "flex-end", marginTop: 3 },
  kindTag: { fontSize: 12, marginBottom: 3, color: "#888" },
  photo: { width: 200, height: 200, borderRadius: 10, marginBottom: 6 },
  composer: {
    flexDirection: "row",
    padding: 8,
    backgroundColor: "#fff",
    alignItems: "flex-end",
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 15,
    maxHeight: 110,
    marginRight: 8,
  },
  sendBtn: {
    backgroundColor: "#1a73e8",
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { opacity: 0.4 },
  sendText: { color: "#fff", fontSize: 18 },
  attachBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#e8f0fe",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 8,
  },
  attachText: { fontSize: 20, color: "#1a73e8", fontWeight: "700" },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingVertical: 8,
    paddingBottom: 28,
  },
  sheetRow: { paddingVertical: 16, paddingHorizontal: 22 },
  sheetText: { fontSize: 16, fontWeight: "600" },
});
