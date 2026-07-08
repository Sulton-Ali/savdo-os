import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type InvoiceDto, type OrderDto } from "../api/client";
import { formatTiyin } from "../money";
import { subscribe } from "../ws";

export const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  draft: { label: "Qoralama", color: "#757575" },
  awaiting_payment: { label: "To'lov kutilmoqda", color: "#ef6c00" },
  paid: { label: "To'landi", color: "#2e7d32" },
  dispatched: { label: "Yo'lda", color: "#1565c0" },
  delivered: { label: "Yetkazildi", color: "#4527a0" },
  cancelled: { label: "Bekor qilindi", color: "#c62828" },
};

export function StatusChip({ status }: { status: string }) {
  const meta = STATUS_LABELS[status] ?? { label: status, color: "#555" };
  return (
    <View style={[chip.container, { backgroundColor: `${meta.color}18` }]}>
      <Text style={[chip.text, { color: meta.color }]}>{meta.label}</Text>
    </View>
  );
}

const chip = StyleSheet.create({
  container: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, alignSelf: "flex-start" },
  text: { fontSize: 12, fontWeight: "700" },
});

export function OrdersScreen() {
  const [orders, setOrders] = useState<OrderDto[]>([]);
  const [invoicesList, setInvoicesList] = useState<InvoiceDto[]>([]);
  const [view, setView] = useState<"orders" | "invoices">("orders");
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<OrderDto | null>(null);

  const refresh = useCallback(async () => {
    try {
      setOrders(await api<OrderDto[]>("/orders"));
      setInvoicesList(await api<InvoiceDto[]>("/invoices"));
    } catch {
      // offline
    }
  }, []);

  useEffect(() => {
    void refresh();
    return subscribe((event) => {
      if (event.type === "order.updated" || event.type === "invoice.updated") void refresh();
    });
  }, [refresh]);

  async function openDetail(id: string) {
    try {
      setSelected(await api<OrderDto>(`/orders/${id}`));
    } catch {
      Alert.alert("Xato", "Buyurtma yuklanmadi");
    }
  }

  function action(order: OrderDto, endpoint: string, confirmText: string) {
    Alert.alert("Tasdiqlash", confirmText, [
      { text: "Yo'q" },
      {
        text: "Ha",
        onPress: async () => {
          try {
            await api(`/orders/${order.id}/${endpoint}`, { method: "POST" });
            setSelected(await api<OrderDto>(`/orders/${order.id}`));
            await refresh();
          } catch {
            Alert.alert("Xato", "Amal bajarilmadi");
          }
        },
      },
    ]);
  }

  async function cancel(order: OrderDto) {
    Alert.alert("Bekor qilish", "Buyurtma bekor qilinadi, band qilingan mahsulotlar qaytadi.", [
      { text: "Yo'q" },
      {
        text: "Ha, bekor qilish",
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/orders/${order.id}/cancel`, { method: "POST" });
            setSelected(null);
            await refresh();
          } catch {
            Alert.alert("Xato", "Bekor qilib bo'lmadi");
          }
        },
      },
    ]);
  }

  if (selected) {
    return (
      <ScrollView style={styles.detail}>
        <TouchableOpacity onPress={() => setSelected(null)}>
          <Text style={styles.back}>‹ Orqaga</Text>
        </TouchableOpacity>
        <View style={styles.detailHeader}>
          <Text style={styles.detailTitle}>{selected.customerName ?? "Mijoz"}</Text>
          <StatusChip status={selected.status} />
        </View>
        {selected.items?.map((i) => (
          <View key={i.id} style={styles.itemRow}>
            <Text style={styles.itemTitle}>
              {i.title}
              {Object.values(i.attrs).length > 0 && ` (${Object.values(i.attrs).join("/")})`} ×{" "}
              {i.quantity}
            </Text>
            <Text style={styles.itemPrice}>{formatTiyin(i.unitPrice)}</Text>
          </View>
        ))}
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Jami</Text>
          <Text style={styles.totalValue}>{formatTiyin(selected.total)}</Text>
        </View>
        <Text style={styles.timelineTitle}>Tarix</Text>
        {selected.events?.map((e) => (
          <Text key={e.at} style={styles.event}>
            {new Date(e.at).toLocaleString("uz-UZ")} — {STATUS_LABELS[e.to]?.label ?? e.to}{" "}
            <Text style={styles.eventActor}>({e.actor})</Text>
          </Text>
        ))}
        {(selected.status === "draft" || selected.status === "awaiting_payment") && (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() =>
              action(selected, "invoice", "Mijozga to'lov havolasi chatda yuborilsinmi?")
            }
          >
            <Text style={styles.primaryBtnText}>💳 To'lov havolasini yuborish</Text>
          </TouchableOpacity>
        )}
        {(selected.status === "draft" || selected.status === "awaiting_payment") && (
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => action(selected, "mark-paid", "To'lov qabul qilindi deb belgilansinmi?")}
          >
            <Text style={styles.secondaryBtnText}>✅ To'lovni qo'lda qabul qildim</Text>
          </TouchableOpacity>
        )}
        {selected.status === "paid" && (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() =>
              action(selected, "mark-dispatched", "Buyurtma jo'natildi deb belgilansinmi?")
            }
          >
            <Text style={styles.primaryBtnText}>📦 Jo'natdim</Text>
          </TouchableOpacity>
        )}
        {selected.status === "dispatched" && (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() =>
              action(selected, "mark-delivered", "Buyurtma yetkazildi deb belgilansinmi?")
            }
          >
            <Text style={styles.primaryBtnText}>🎉 Yetkazildi</Text>
          </TouchableOpacity>
        )}
        {(selected.status === "draft" || selected.status === "awaiting_payment") && (
          <TouchableOpacity style={styles.cancelBtn} onPress={() => cancel(selected)}>
            <Text style={styles.cancelBtnText}>Buyurtmani bekor qilish</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    );
  }

  const INVOICE_COLORS: Record<string, string> = {
    pending: "#ef6c00",
    paid: "#2e7d32",
    expired: "#757575",
    cancelled: "#c62828",
  };

  async function recheck(invoice: InvoiceDto) {
    try {
      const result = await api<InvoiceDto>(`/invoices/${invoice.id}/recheck`, { method: "POST" });
      Alert.alert(
        "Provider holati",
        `SavdoOS: ${result.status}\nProvider: ${result.providerStatus ?? "?"}`,
      );
      await refresh();
    } catch {
      Alert.alert("Xato", "Tekshirib bo'lmadi");
    }
  }

  const segments = (
    <View style={styles.segments}>
      {(["orders", "invoices"] as const).map((s) => (
        <TouchableOpacity
          key={s}
          style={[styles.segment, view === s && styles.segmentActive]}
          onPress={() => setView(s)}
        >
          <Text style={[styles.segmentText, view === s && styles.segmentTextActive]}>
            {s === "orders" ? "Buyurtmalar" : "Invoyslar"}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  if (view === "invoices") {
    return (
      <View style={styles.list}>
        {segments}
        <FlatList
          data={invoicesList}
          keyExtractor={(i) => i.id}
          ListEmptyComponent={<Text style={styles.empty}>Invoyslar yo'q</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowName}>{formatTiyin(item.amount)}</Text>
                <Text style={styles.rowDate}>
                  {new Date(item.createdAt).toLocaleString("uz-UZ")} · {item.provider}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 6 }}>
                <Text
                  style={{
                    color: INVOICE_COLORS[item.status] ?? "#555",
                    fontWeight: "700",
                    fontSize: 13,
                  }}
                >
                  {item.status}
                </Text>
                <TouchableOpacity onPress={() => recheck(item)}>
                  <Text style={{ color: "#1a73e8", fontSize: 13 }}>Tekshirish ↻</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        />
      </View>
    );
  }

  return (
    <View style={styles.list}>
      {segments}
      <FlatList
        style={styles.list}
        data={orders}
        keyExtractor={(o) => o.id}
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
          <Text style={styles.empty}>Buyurtmalar yo'q — chatdan buyurtma yarating</Text>
        }
        renderItem={({ item }) => (
          <TouchableOpacity style={styles.row} onPress={() => openDetail(item.id)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowName}>{item.customerName ?? "Mijoz"}</Text>
              <Text style={styles.rowDate}>{new Date(item.createdAt).toLocaleString("uz-UZ")}</Text>
            </View>
            <View style={{ alignItems: "flex-end", gap: 4 }}>
              <Text style={styles.rowTotal}>{formatTiyin(item.total)}</Text>
              <StatusChip status={item.status} />
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: "#fff" },
  empty: { textAlign: "center", color: "#999", marginTop: 48, paddingHorizontal: 24 },
  row: {
    flexDirection: "row",
    padding: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: "#eee",
    alignItems: "center",
  },
  rowName: { fontSize: 15, fontWeight: "600" },
  rowDate: { fontSize: 12, color: "#999", marginTop: 3 },
  rowTotal: { fontSize: 15, fontWeight: "700" },
  detail: { flex: 1, backgroundColor: "#fff", padding: 16 },
  back: { color: "#1a73e8", fontSize: 16, marginBottom: 12 },
  detailHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  detailTitle: { fontSize: 20, fontWeight: "700" },
  itemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: "#f0f0f0",
  },
  itemTitle: { fontSize: 14, flex: 1, marginRight: 8 },
  itemPrice: { fontSize: 14, fontWeight: "600" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 12 },
  totalLabel: { fontSize: 16, fontWeight: "700" },
  totalValue: { fontSize: 16, fontWeight: "800" },
  timelineTitle: { fontSize: 14, fontWeight: "700", color: "#888", marginTop: 10, marginBottom: 6 },
  event: { fontSize: 13, color: "#555", marginBottom: 4 },
  eventActor: { color: "#999" },
  primaryBtn: {
    marginTop: 20,
    padding: 14,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  secondaryBtn: {
    marginTop: 12,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1a73e8",
    alignItems: "center",
  },
  secondaryBtnText: { color: "#1a73e8", fontWeight: "600", fontSize: 15 },
  segments: {
    flexDirection: "row",
    margin: 10,
    backgroundColor: "#eef1f5",
    borderRadius: 10,
    padding: 3,
  },
  segment: { flex: 1, padding: 8, borderRadius: 8, alignItems: "center" },
  segmentActive: { backgroundColor: "#fff", elevation: 1 },
  segmentText: { fontSize: 14, color: "#777", fontWeight: "600" },
  segmentTextActive: { color: "#1a73e8" },
  cancelBtn: {
    marginTop: 12,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#c62828",
    alignItems: "center",
    marginBottom: 40,
  },
  cancelBtnText: { color: "#c62828", fontWeight: "600" },
});
