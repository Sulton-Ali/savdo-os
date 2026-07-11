import { useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type MessageDto, type ProductDto } from "../api/client";
import { formatTiyin } from "../money";

const MAX_SELECTION = 10;

/** Price label for a product: single price or min–max across variants. */
function priceLabel(p: ProductDto): string {
  if (p.variants.length === 0) return "";
  const prices = p.variants.map((v) => BigInt(v.price));
  let min = prices[0] as bigint;
  let max = prices[0] as bigint;
  for (const n of prices) {
    if (n < min) min = n;
    if (n > max) max = n;
  }
  return min === max
    ? formatTiyin(min.toString())
    : `${formatTiyin(min.toString())} – ${formatTiyin(max.toString())}`;
}

/** Multi-select product list → POST /conversations/:id/share-products. */
export function ProductPickerModal({
  visible,
  conversationId,
  onClose,
  onShared,
}: {
  visible: boolean;
  conversationId: string;
  onClose: () => void;
  onShared: (messages: MessageDto[]) => void;
}) {
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setSelected(new Set());
    void api<ProductDto[]>("/products")
      .then(setProducts)
      .catch(() => {});
  }, [visible]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_SELECTION) next.add(id);
      return next;
    });
  }

  async function share() {
    if (selected.size === 0 || sending) return;
    setSending(true);
    try {
      const messages = await api<MessageDto[]>(`/conversations/${conversationId}/share-products`, {
        method: "POST",
        body: JSON.stringify({ productIds: [...selected] }),
      });
      onShared(messages);
      onClose();
    } catch {
      Alert.alert("Xato", "Mahsulotlarni yuborib bo'lmadi. Qayta urinib ko'ring.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Mahsulot ulashish</Text>
          <TouchableOpacity onPress={onClose}>
            <Text style={styles.closeText}>Yopish</Text>
          </TouchableOpacity>
        </View>
        <FlatList
          data={products}
          keyExtractor={(p) => p.id}
          renderItem={({ item }) => {
            const checked = selected.has(item.id);
            return (
              <TouchableOpacity
                style={[styles.row, checked && styles.rowChecked]}
                onPress={() => toggle(item.id)}
              >
                {item.photos[0] ? (
                  <Image source={{ uri: item.photos[0] }} style={styles.thumb} />
                ) : (
                  <View style={styles.thumbPlaceholder}>
                    <Text style={styles.thumbEmoji}>🛍</Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={styles.price}>{priceLabel(item)}</Text>
                </View>
                <Text style={styles.check}>{checked ? "☑" : "☐"}</Text>
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={<Text style={styles.empty}>Katalog bo'sh</Text>}
        />
        <TouchableOpacity
          style={[styles.shareBtn, (selected.size === 0 || sending) && styles.shareBtnDisabled]}
          onPress={share}
          disabled={selected.size === 0 || sending}
        >
          <Text style={styles.shareText}>
            {sending ? "Yuborilmoqda…" : `Yuborish (${selected.size})`}
          </Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f6f8" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    backgroundColor: "#fff",
    borderBottomWidth: 0.5,
    borderBottomColor: "#e5e5e5",
  },
  headerTitle: { fontSize: 17, fontWeight: "700" },
  closeText: { fontSize: 15, color: "#1a73e8" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    marginHorizontal: 8,
    marginTop: 8,
    borderRadius: 12,
    padding: 10,
    gap: 10,
  },
  rowChecked: { borderWidth: 1.5, borderColor: "#1a73e8" },
  thumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: "#eee" },
  thumbPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: "#e8f0fe",
    alignItems: "center",
    justifyContent: "center",
  },
  thumbEmoji: { fontSize: 20 },
  title: { fontSize: 15, fontWeight: "600" },
  price: { fontSize: 13, color: "#777", marginTop: 2 },
  check: { fontSize: 20, color: "#1a73e8" },
  empty: { textAlign: "center", color: "#999", marginTop: 40 },
  shareBtn: {
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    margin: 14,
    paddingVertical: 13,
    alignItems: "center",
  },
  shareBtnDisabled: { opacity: 0.4 },
  shareText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
