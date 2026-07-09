import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { api, type ConversationDto } from "../api/client";
import { cacheConversations, readConversations } from "../db/local";
import { subscribe } from "../ws";

function timeLabel(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("uz-UZ", { day: "2-digit", month: "2-digit" });
}

export function ConversationListScreen({
  onOpen,
}: {
  onOpen: (conversation: ConversationDto) => void;
}) {
  // local-first: render the SQLite cache immediately, refresh from network after
  const [items, setItems] = useState<ConversationDto[]>(() => readConversations());
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const fresh = await api<ConversationDto[]>("/conversations");
      cacheConversations(fresh);
      setItems(fresh);
    } catch {
      // offline — keep showing cache
    }
  }, []);

  useEffect(() => {
    return subscribe((event) => {
      if (event.type === "message.new" || event.type === "conversation.updated") {
        void refresh();
      }
    });
  }, [refresh]);

  // fires on mount AND on back-navigation from a thread: show the optimistic
  // cache state (unread already zeroed locally) instantly, then reconcile
  useFocusEffect(
    useCallback(() => {
      setItems(readConversations());
      void refresh();
    }, [refresh]),
  );

  return (
    <FlatList
      style={styles.list}
      data={items}
      keyExtractor={(c) => c.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await refresh();
            setRefreshing(false);
          }}
        />
      }
      ListEmptyComponent={
        <Text style={styles.empty}>Hozircha xabarlar yo'q — mijoz yozishini kuting</Text>
      }
      renderItem={({ item }) => (
        <TouchableOpacity style={styles.row} onPress={() => onOpen(item)}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{item.customerName.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={styles.rowBody}>
            <View style={styles.rowTop}>
              <Text style={styles.name} numberOfLines={1}>
                {item.customerName}
              </Text>
              <Text style={styles.time}>{timeLabel(item.lastMessageAt)}</Text>
            </View>
            <View style={styles.rowTop}>
              <Text style={styles.preview} numberOfLines={1}>
                {item.lastMessageBody ?? "…"}
              </Text>
              {item.unreadCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{item.unreadCount}</Text>
                </View>
              )}
            </View>
          </View>
        </TouchableOpacity>
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: "#fff" },
  empty: { textAlign: "center", color: "#999", marginTop: 48, paddingHorizontal: 24 },
  row: { flexDirection: "row", padding: 12, borderBottomWidth: 0.5, borderBottomColor: "#eee" },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#1a73e8",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  avatarText: { color: "#fff", fontSize: 20, fontWeight: "700" },
  rowBody: { flex: 1, justifyContent: "center" },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { fontSize: 16, fontWeight: "600", flex: 1, marginRight: 8 },
  time: { fontSize: 12, color: "#999" },
  preview: { fontSize: 14, color: "#666", flex: 1, marginRight: 8, marginTop: 2 },
  badge: {
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  badgeText: { color: "#fff", fontSize: 12, fontWeight: "700" },
});
