import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { api, type ProductDto } from "../api/client";
import { formatTiyin } from "../money";

/** In-chat order assembly: pick variants + quantities, stock reserved on create. */
export function NewOrderScreen({
  conversationId,
  onDone,
}: {
  conversationId: string;
  onDone: () => void;
}) {
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<ProductDto[]>("/products")
      .then(setProducts)
      .catch(() => {});
  }, []);

  const totalTiyin = useMemo(() => {
    // display-only sum; the server recomputes authoritative totals
    let sum = 0n;
    for (const p of products) {
      for (const v of p.variants) {
        const n = qty[v.id] ?? 0;
        if (n > 0) sum += BigInt(v.price) * BigInt(n);
      }
    }
    return sum.toString();
  }, [products, qty]);

  const itemCount = Object.values(qty).reduce((a, b) => a + b, 0);

  function bump(variantId: string, delta: number, max: number) {
    setQty((q) => {
      const next = Math.max(0, Math.min(max, (q[variantId] ?? 0) + delta));
      return { ...q, [variantId]: next };
    });
  }

  async function create() {
    const items = Object.entries(qty)
      .filter(([, n]) => n > 0)
      .map(([variantId, quantity]) => ({ variantId, quantity }));
    if (items.length === 0) return;
    setSaving(true);
    try {
      await api("/orders", {
        method: "POST",
        body: JSON.stringify({ conversationId, items }),
      });
      onDone();
    } catch (e) {
      Alert.alert("Xato", e instanceof Error ? e.message : "Buyurtma yaratilmadi");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.container}>
      <ScrollView style={{ flex: 1 }}>
        {products.map((p) => (
          <View key={p.id} style={styles.product}>
            <Text style={styles.title}>{p.title}</Text>
            {p.variants.map((v) => {
              const available = v.quantityOnHand;
              const n = qty[v.id] ?? 0;
              return (
                <View key={v.id} style={styles.variantRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sku}>
                      {v.sku}
                      {Object.values(v.attrs).length > 0 &&
                        ` · ${Object.values(v.attrs).join("/")}`}
                    </Text>
                    <Text style={styles.meta}>
                      {formatTiyin(v.price)} · {available} dona mavjud
                    </Text>
                  </View>
                  <View style={styles.stepper}>
                    <TouchableOpacity
                      style={[styles.stepBtn, n === 0 && styles.stepBtnDisabled]}
                      onPress={() => bump(v.id, -1, available)}
                    >
                      <Text style={styles.stepText}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.qty}>{n}</Text>
                    <TouchableOpacity
                      style={[styles.stepBtn, n >= available && styles.stepBtnDisabled]}
                      onPress={() => bump(v.id, 1, available)}
                    >
                      <Text style={styles.stepText}>＋</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        ))}
      </ScrollView>
      <View style={styles.footer}>
        <View>
          <Text style={styles.footerCount}>{itemCount} ta mahsulot</Text>
          <Text style={styles.footerTotal}>{formatTiyin(totalTiyin)}</Text>
        </View>
        <TouchableOpacity
          style={[styles.createBtn, (itemCount === 0 || saving) && styles.createBtnDisabled]}
          onPress={create}
          disabled={itemCount === 0 || saving}
        >
          <Text style={styles.createText}>{saving ? "…" : "Buyurtma yaratish"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f6f8" },
  product: { backgroundColor: "#fff", borderRadius: 12, margin: 8, marginBottom: 0, padding: 12 },
  title: { fontSize: 15, fontWeight: "700", marginBottom: 4 },
  variantRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 0.5,
    borderTopColor: "#f0f0f0",
  },
  sku: { fontSize: 14, fontWeight: "600" },
  meta: { fontSize: 12, color: "#777", marginTop: 2 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#e8f0fe",
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnDisabled: { opacity: 0.35 },
  stepText: { fontSize: 18, color: "#1a73e8", fontWeight: "700" },
  qty: { fontSize: 16, fontWeight: "700", minWidth: 22, textAlign: "center" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    backgroundColor: "#fff",
    borderTopWidth: 0.5,
    borderTopColor: "#e5e5e5",
  },
  footerCount: { fontSize: 12, color: "#777" },
  footerTotal: { fontSize: 17, fontWeight: "800" },
  createBtn: {
    backgroundColor: "#1a73e8",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 22,
  },
  createBtnDisabled: { opacity: 0.4 },
  createText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
